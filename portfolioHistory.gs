/**
 * Portföy Takip Sistemi - Google Apps Script Backend (v2.5.1)
 *
 * Güvenlik ve veri bütünlüğü özellikleri:
 * 1. Token yalnızca ScriptProperties ('PF_API_TOKEN') üzerinden, sabit zamanlı SHA-256 karşılaştırmayla doğrulanır.
 * 2. Yazma işlemleri yalnızca POST gövdesiyle kabul edilir; GET istekleri reddedilir.
 * 3. İşlem kayıtları doğrulanır, formül enjeksiyonuna karşı temizlenir, istemci kimliğiyle tekilleştirilir.
 * 4. Silme ve güncelleme işlemleri benzersiz İşlem ID (UUID) üzerinden yapılır; silme yumuşaktır ve İşlem Günlüğü tutulur.
 * 5. İşlemler sayfasında gerçek son veri satırı A:E kolonlarına göre bulunur (H kolonundaki boş formüller atlanır).
 * 6. Maliyet ve saklama dağılımı tarihe göre sıralanıp (Varlık + Kurum) bazında hesaplanır; maliyetsiz eski girişler satışlarda ortalamayı bozmaz.
 * 7. Tarihçe C kolonunda o anki USD/TRY kuru saklanır; böylece USD bazlı geçmiş grafikler doğrudur.
 * 8. Piyasa verilerindeki formüller asla statik değerle ezilmez; eksik fon/kur için en güncel tarihli canlı yedek çekim yapılır.
 * 9. Snapshot alımında formül hataları (#N/A, #ERROR! vb.) ve anlık sınıf sıfırlanmaları engellenir; tüm dış sermaye hareketleri (Alış, Satış, Mevcut Varlık, Nakit Girişi/Çıkışı) netCashFlow içinde uzlaştırılır.
 * 10. İşlem tarihleri doğrulanır; tarihsel olarak negatif bakiye oluşturan satışlar engellenir ve mevcut ihlaller API uyarısı olarak bildirilir.
 */

const SHEET_NAMES = {
  DASHBOARD: 'Dashboard',
  FUNDS: 'Yatırım Fonları',
  ASSETS: 'Döviz & Altın & Nakit',
  TRANSACTIONS: 'İşlemler',
  MARKET: 'Piyasa Verileri',
  HISTORY: 'Tarihçe'
};

const TZ = 'Europe/Istanbul';
const TX_BASE_COLS = 10;
const TX_AUDIT_HEADERS = ['İşlem ID', 'Oluşturulma', 'Silinme'];
const AUDIT_SHEET_NAME = 'İşlem Günlüğü';
const MAX_HISTORY_ROWS_TO_READ = 20000;
const MAX_HISTORY_POINTS = 1200;

// Tarihçe snapshot politikası: günde 8-12 kayıt.
const HISTORY_START_HOUR = 8;
const HISTORY_BUCKET_HOURS = 2;
const HISTORY_TAIL_ROWS = 20;
const HISTORY_MIN_GAP_MINUTES = 60;
const HISTORY_MAX_EXTRA_SNAPSHOTS = 4;
const HISTORY_DAILY_CAP = 12;
const HISTORY_TOTAL_MIN_DIFF = 250;
const HISTORY_FUND_MIN_DIFF = 100;
const HISTORY_CHANGE_PCT = 0.0025; // %0,25

const VALID_ASSET_CLASSES = ['Fon', 'Altın', 'Döviz', 'Nakit TL'];
const VALID_TX_TYPES = ['Alış', 'Satış', 'Mevcut Varlık', 'Nakit Girişi', 'Nakit Çıkışı'];

const SHEET_ERROR_TOKENS = [
  '#N/A',
  '#ERROR!',
  '#VALUE!',
  '#REF!',
  '#NAME?',
  '#NUM!',
  '#DIV/0!',
  '#NULL!',
  'LOADING...'
];

/**
 * Token doğrulama: Yalnızca ScriptProperties ('PF_API_TOKEN') kasasından, sabit zamanlı olarak kontrol edilir.
 */
function verifyApiToken(providedToken) {
  if (!providedToken) return false;
  var props = PropertiesService.getScriptProperties();
  var storedToken = props.getProperty('PF_API_TOKEN');
  if (!storedToken) return false;

  var a = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(providedToken).trim());
  var b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(storedToken).trim());
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= (a[i] ^ b[i]);
  return diff === 0;
}

function jsonOk(payload) {
  var body = payload || {};
  body.ok = true;
  return jsonOut(body);
}

function jsonError(code, message) {
  return jsonOut({
    ok: false,
    error: code || 'SERVER_ERROR',
    code: code || 'SERVER_ERROR',
    message: message || 'İşlem tamamlanamadı.'
  });
}

function textValue_(value, maxLen) {
  var s = String(value === null || value === undefined ? '' : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  var limit = maxLen || 250;
  return s.length > limit ? s.slice(0, limit) : s;
}

// Google Sheets formül enjeksiyonunu engeller; sayısal değerlere dokunmaz.
function safeSheetText_(value, maxLen) {
  var s = textValue_(value, maxLen);
  if (!s) return '';
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(?:[.,]\d+)?$/.test(s)) {
    return "'" + s;
  }
  return s;
}

function parseInputDate_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return value;
  var s = String(value || '').trim();
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  var year = Number(m[1]);
  var month = Number(m[2]);
  var day = Number(m[3]);
  var check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  return new Date(year, month - 1, day, 12, 0, 0);
}

function parseSheetDate_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return value;
  if (typeof value !== 'string' || !value.trim()) return null;

  var s = value.trim();
  var tr = s.match(/^(\d{1,2})[.\/](\d{1,2})[.\/](\d{2,4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (tr) {
    var year = Number(tr[3]) < 100 ? 2000 + Number(tr[3]) : Number(tr[3]);
    var trDate = new Date(year, Number(tr[2]) - 1, Number(tr[1]), Number(tr[4] || 0), Number(tr[5] || 0));
    if (!isNaN(trDate.getTime())) return trDate;
  }

  var d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

function midDay_(date) {
  var d = new Date(date.getTime());
  if (d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0) {
    d.setHours(12, 0, 0, 0);
  }
  return d;
}

function isFormulaErrorValue_(val) {
  if (typeof val !== 'string') return false;
  var up = val.trim().toUpperCase();
  if (!up) return false;
  for (var i = 0; i < SHEET_ERROR_TOKENS.length; i++) {
    if (up === SHEET_ERROR_TOKENS[i] || up.indexOf('#') === 0) return true;
  }
  return false;
}

function findFormulaErrorsInMatrix_(matrix, label) {
  if (!matrix || !matrix.length) return '';
  for (var r = 0; r < matrix.length; r++) {
    for (var c = 0; c < matrix[r].length; c++) {
      if (isFormulaErrorValue_(matrix[r][c])) {
        return label + ' (' + colToLetter_(c + 1) + (r + 1) + ': ' + String(matrix[r][c]).trim() + ')';
      }
    }
  }
  return '';
}

function readHistoryPoints_(histSheet) {
  if (!histSheet) return [];
  var histLast = histSheet.getLastRow();
  if (histLast < 2) return [];

  var startRow = Math.max(2, histLast - MAX_HISTORY_ROWS_TO_READ + 1);
  var values = histSheet.getRange(startRow, 1, histLast - startRow + 1, 10).getValues();
  var points = [];

  values.forEach(function(r) {
    var dt = parseSheetDate_(r[0]);
    if (!dt) return;
    var total = Number(r[1]) || 0;
    var gold = Number(r[3]) || 0;
    var funds = Number(r[4]) || 0;
    var fx = Number(r[5]) || 0;
    var cash = Number(r[6]) || 0;
    if (total <= 0 || (gold <= 0 && funds <= 0 && fx <= 0 && cash <= 0)) return;

    var fundsObj = null;
    if (r[9]) {
      try { fundsObj = JSON.parse(String(r[9])); } catch (err) { fundsObj = null; }
    }

    var rawUsd = Number(r[2]) || 0;
    var usdRate = rawUsd > 10 ? rawUsd : 0;
    points.push({
      dt: dt,
      total: total,
      usdRate: usdRate,
      gold: gold,
      funds: funds,
      fx: fx,
      cash: cash,
      netCashFlow: Number(r[7]) || 0,
      organicReturn: Number(r[8]) || 0,
      fundMap: fundsObj
    });
  });

  points.sort(function(a, b) { return a.dt.getTime() - b.dt.getTime(); });
  return points;
}

function aggregateHistoryPoints_(points) {
  if (!points || points.length === 0) return [];
  if (points.length <= MAX_HISTORY_POINTS) return points;

  var recentCount = 200;
  var split = Math.max(0, points.length - recentCount);
  var older = points.slice(0, split);
  var recent = points.slice(split);

  function aggregate(list, keyFn) {
    var map = {};
    var order = [];
    list.forEach(function(p) {
      var key = keyFn(p.dt);
      var agg = map[key];
      if (!agg) {
        agg = {
          dt: p.dt,
          total: p.total,
          usdRate: p.usdRate || 0,
          gold: p.gold,
          funds: p.funds,
          fx: p.fx,
          cash: p.cash,
          netCashFlow: p.netCashFlow,
          organicReturn: p.organicReturn,
          fundMap: p.fundMap,
          _firstDt: p.dt
        };
        map[key] = agg;
        order.push(agg);
      } else {
        agg.netCashFlow += p.netCashFlow;
        agg.organicReturn += p.organicReturn;
      }
      // Gün/hafta sonundaki gerçek portföy değerleri korunur.
      agg.dt = p.dt;
      agg.total = p.total;
      if (p.usdRate > 0) agg.usdRate = p.usdRate;
      agg.gold = p.gold;
      agg.funds = p.funds;
      agg.fx = p.fx;
      agg.cash = p.cash;
      agg.fundMap = p.fundMap;
    });
    return order;
  }

  var daily = aggregate(older, function(dt) {
    return Utilities.formatDate(dt, TZ, 'yyyy-MM-dd');
  });

  if (daily.length <= MAX_HISTORY_POINTS - recentCount) {
    return daily.concat(recent);
  }

  // İki yıldan eski kayıtları haftalık toplayarak yükü sınırla.
  var cutoff = Date.now() - 730 * 86400000;
  var oldDaily = [];
  var newDaily = [];
  daily.forEach(function(p) {
    if (p.dt.getTime() >= cutoff) newDaily.push(p);
    else oldDaily.push(p);
  });

  var weekly = aggregate(oldDaily, function(dt) {
    return Utilities.formatDate(dt, TZ, 'yyyy-ww');
  });

  return weekly.concat(newDaily, recent);
}

function validateTransactionInput_(tx) {
  if (!tx || typeof tx !== 'object') {
    throw new Error('INVALID_PAYLOAD');
  }

  var assetClass = textValue_(tx.assetClass, 40);
  var type = textValue_(tx.type, 40);
  var code = textValue_(tx.code, 30).toUpperCase();
  var name = textValue_(tx.name, 200);
  var institution = textValue_(tx.institution, 100);
  var notes = textValue_(tx.notes, 500);

  if (VALID_ASSET_CLASSES.indexOf(assetClass) === -1) throw new Error('INVALID_ASSET_CLASS');
  if (VALID_TX_TYPES.indexOf(type) === -1) throw new Error('INVALID_TX_TYPE');

  var isCash = (type === 'Nakit Girişi' || type === 'Nakit Çıkışı');
  if (!isCash && assetClass === 'Nakit TL') throw new Error('INVALID_TX_TYPE');
  if (isCash) {
    assetClass = 'Nakit TL';
    code = 'TL';
    name = name || 'Nakit Türk Lirası';
  }

  if (!code) throw new Error('MISSING_CODE');

  var qty = Number(tx.qty);
  if (!isFinite(qty) || qty <= 0 || qty > 1e12) throw new Error('INVALID_QTY');

  var unitPrice = null;
  if (tx.unitPrice !== '' && tx.unitPrice !== null && tx.unitPrice !== undefined && tx.unitPrice !== '-') {
    unitPrice = Number(tx.unitPrice);
    if (!isFinite(unitPrice) || unitPrice < 0 || unitPrice > 1e12) throw new Error('INVALID_UNIT_PRICE');
  }
  if (isCash) unitPrice = 1;

  var dateObj = parseInputDate_(tx.date);
  if (!dateObj) throw new Error('INVALID_DATE');
  var inputDateKey = Utilities.formatDate(dateObj, TZ, 'yyyy-MM-dd');
  var todayDateKey = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  if (inputDateKey < '2000-01-01' || inputDateKey > todayDateKey) throw new Error('INVALID_DATE');

  return {
    date: dateObj,
    assetClass: assetClass,
    code: code,
    name: name || code,
    type: type,
    qty: qty,
    unitPrice: unitPrice,
    institution: normalizeCustodyName(assetClass, code, institution),
    notes: notes,
    isCash: isCash
  };
}

/**
 * İşlem sayfasına audit kolonlarını (ID / oluşturulma / silinme) ekler.
 * Var olan başka verilerin üzerine yazmaz; uygun boş üçlü kolonu bulur.
 */
function ensureTransactionAuditColumns(sheet) {
  var lastRow = Math.max(sheet.getLastRow(), 1);
  var maxCols = sheet.getMaxColumns();
  var scanCols = Math.min(Math.max(sheet.getLastColumn(), TX_BASE_COLS + 3, 20), maxCols);
  var headers = sheet.getRange(1, 1, 1, scanCols).getDisplayValues()[0];

  var wanted = TX_AUDIT_HEADERS.map(function(h) { return h.toUpperCase(); });
  var found = [0, 0, 0];

  for (var c = 0; c < headers.length; c++) {
    var h = String(headers[c] || '').trim().toUpperCase();
    for (var w = 0; w < wanted.length; w++) {
      if (!found[w] && h === wanted[w]) found[w] = c + 1;
    }
  }
  if (found[0] && found[1] && found[2]) {
    return { id: found[0], created: found[1], deleted: found[2] };
  }

  var dataBlock = null;
  function columnHasData(col) {
    if (lastRow < 2) return false;
    if (!dataBlock) {
      var width = Math.max(0, maxCols - TX_BASE_COLS);
      if (width <= 0) return false;
      dataBlock = sheet.getRange(2, TX_BASE_COLS + 1, lastRow - 1, width).getValues();
    }
    var offset = col - (TX_BASE_COLS + 1);
    if (offset < 0 || offset >= dataBlock[0].length) return false;
    for (var i = 0; i < dataBlock.length; i++) {
      if (dataBlock[i][offset] !== '' && dataBlock[i][offset] !== null) return true;
    }
    return false;
  }

  var start = 0;
  for (var cand = TX_BASE_COLS + 1; cand + 2 <= maxCols; cand++) {
    var allFree = true;
    for (var k = 0; k < 3; k++) {
      var idx = cand + k - 1;
      var headerEmpty = idx >= headers.length || !String(headers[idx] || '').trim();
      if (!headerEmpty || columnHasData(cand + k)) { allFree = false; break; }
    }
    if (allFree) { start = cand; break; }
  }
  if (!start) {
    start = Math.max(sheet.getLastColumn(), TX_BASE_COLS) + 1;
    if (start + 2 > sheet.getMaxColumns()) {
      sheet.insertColumnsAfter(sheet.getMaxColumns(), start + 2 - sheet.getMaxColumns());
    }
  }

  var targetRange = sheet.getRange(1, start, 1, 3);
  var existing = targetRange.getDisplayValues()[0];
  if (!existing[0] && !existing[1] && !existing[2]) {
    targetRange.setValues([TX_AUDIT_HEADERS]);
  }
  return { id: start, created: start + 1, deleted: start + 2 };
}

/**
 * İşlemler sayfasında A:E kolonlarına bakarak gerçek son dolu veri satırını bulur.
 * H kolonundaki önceden doldurulmuş boş formüller nedeniyle getLastRow()'un 100 dönmesini önler.
 */
function findLastTxDataRow_(sheet) {
  if (!sheet) return 1;
  var last = sheet.getLastRow();
  if (last < 2) return last;
  var vals = sheet.getRange(1, 1, last, 5).getValues();
  for (var i = vals.length - 1; i >= 1; i--) {
    var row = vals[i];
    if (String(row[0] || '').trim() || String(row[1] || '').trim() || String(row[2] || '').trim() || String(row[3] || '').trim() || String(row[4] || '').trim()) {
      return i + 1;
    }
  }
  return 1;
}

function validateTransactionBalances_(sheet, auditCols, tx, excludedRow, txId, createdAt) {
  if (tx.type !== 'Satış' && !(excludedRow > 1)) return;
  var lastDataRow = findLastTxDataRow_(sheet);
  var width = Math.max(TX_BASE_COLS, auditCols.id, auditCols.created, auditCols.deleted);
  var rows = lastDataRow >= 1 ? sheet.getRange(1, 1, lastDataRow, width).getValues() : [];
  var beforeSales = analyzeTransactionsMeta(rows, auditCols).negativeSales;
  var candidateRow = new Array(width).fill('');
  candidateRow[0] = tx.date;
  candidateRow[1] = tx.assetClass;
  candidateRow[2] = tx.code;
  candidateRow[3] = tx.name;
  candidateRow[4] = tx.type;
  candidateRow[5] = tx.qty;
  candidateRow[6] = tx.unitPrice === null ? '-' : tx.unitPrice;
  candidateRow[7] = tx.unitPrice === null ? '-' : Math.round(tx.qty * tx.unitPrice * 100) / 100;
  candidateRow[8] = tx.institution;
  candidateRow[9] = tx.notes;
  candidateRow[auditCols.id - 1] = txId || '';
  candidateRow[auditCols.created - 1] = createdAt || new Date();
  candidateRow[auditCols.deleted - 1] = '';

  if (excludedRow > 1) {
    rows[excludedRow - 1] = candidateRow;
  } else {
    rows.push(candidateRow);
  }

  var afterSales = analyzeTransactionsMeta(rows, auditCols).negativeSales;
  var saleIds = Object.keys(afterSales);
  for (var i = 0; i < saleIds.length; i++) {
    var saleId = saleIds[i];
    if (!beforeSales[saleId] || afterSales[saleId].qty < beforeSales[saleId].qty - 0.0001) {
      throw new Error('INSUFFICIENT_HOLDING');
    }
  }
}

function getNegativeHoldingWarnings_(negativeSales) {
  var byAsset = {};
  Object.keys(negativeSales || {}).forEach(function(id) {
    var sale = negativeSales[id];
    if (!byAsset[sale.assetKey] || Number(sale.qty) < Number(byAsset[sale.assetKey].qty)) {
      byAsset[sale.assetKey] = sale;
    }
  });
  return Object.keys(byAsset).map(function(key) {
    var sale = byAsset[key];
    var parts = key.split('||');
    var date = parseSheetDate_(sale.date);
    var dateLabel = date ? Utilities.formatDate(date, TZ, 'dd.MM.yyyy') : 'tarih bilinmiyor';
    return parts[0] + ' ' + parts[1] + ': ' + dateLabel + ' tarihinde satış sonrası net miktar ' + sale.qty;
  });
}

/**
 * İşlem ID'si eksik olan mevcut aktif satırlara kalıcı UUID atar.
 */
function backfillTransactionIds_(sheet, auditCols, lastDataRow) {
  if (!sheet || !auditCols || lastDataRow < 2) return;
  try {
    var count = lastDataRow - 1;
    var coreVals = sheet.getRange(2, 1, count, 5).getValues();
    var idRange = sheet.getRange(2, auditCols.id, count, 1);
    var idVals = idRange.getDisplayValues();
    var changed = false;
    var out = [];
    for (var i = 0; i < count; i++) {
      var hasCore = String(coreVals[i][1] || '').trim() || String(coreVals[i][2] || '').trim() || String(coreVals[i][3] || '').trim();
      var curId = String(idVals[i][0] || '').trim();
      if (hasCore && !curId) {
        curId = Utilities.getUuid();
        changed = true;
      }
      out.push([curId]);
    }
    if (changed) {
      idRange.setValues(out);
    }
  } catch (e) {}
}

function findTransactionRowById_(sheet, auditCols, txId) {
  var id = textValue_(txId, 80);
  if (!id || !sheet || !auditCols) return 0;
  var lastRow = findLastTxDataRow_(sheet);
  if (lastRow < 2) return 0;
  var ids = sheet.getRange(2, auditCols.id, lastRow - 1, 1).getDisplayValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || '').trim() === id) {
      return i + 2;
    }
  }
  return 0;
}

function appendAuditLog_(action, detail) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(AUDIT_SHEET_NAME);
    if (!sheet) {
      sheet = ss.insertSheet(AUDIT_SHEET_NAME);
      sheet.appendRow(['Zaman', 'Eylem', 'Kullanıcı', 'Detay']);
      sheet.getRange(1, 1, 1, 4).setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
    var email = '';
    try { email = Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail() || ''; } catch (e) {}
    sheet.appendRow([
      new Date(),
      safeSheetText_(action, 40),
      safeSheetText_(email, 120),
      safeSheetText_(typeof detail === 'string' ? detail : JSON.stringify(detail), 500)
    ]);
  } catch (e) {
    Logger.log('Audit log yazılamadı: ' + e);
  }
}

/**
 * Kurulum yardımcısı: Apps Script editöründen tek tıkla çalıştırılarak token'ı ScriptProperties'e kaydeder.
 */
function setupScriptProperties() {
  var props = PropertiesService.getScriptProperties();
  var ui = SpreadsheetApp.getUi();
  var response = ui.prompt(
    'Apps Script API token',
    'En az 16 karakterli token değerini girin. Token proje özelliklerine kaydedilir; koda yazılmaz.',
    ui.ButtonSet.OK_CANCEL
  );
  if (response.getSelectedButton() !== ui.Button.OK) return;
  var token = String(response.getResponseText() || '').trim();
  if (token.length < 16) throw new Error('INVALID_TOKEN');
  props.setProperty('PF_API_TOKEN', token);
  Logger.log('PF_API_TOKEN Script Properties alanına kaydedildi.');
}

function normalizeCustodyName(assetClass, code, rawInstitution) {
  var inst = String(rawInstitution || '').trim();
  if (inst && inst !== '-' && inst.toLowerCase() !== 'belirtilmemiş') {
    return inst;
  }

  var cls = String(assetClass || '').trim().toLowerCase();
  var c = String(code || '').trim().toUpperCase();

  if (cls === 'fon') return 'İş Bankası';
  if (cls === 'altın' || cls === 'altin') return 'Fiziki/Diğer';
  if (cls === 'döviz' || cls === 'doviz') {
    return (c === 'USD' || c === 'EUR') ? 'İş Bankası' : 'Fiziki/Diğer';
  }
  return 'Fiziki/Diğer';
}

function normalizeAssetClassKey_(rawClass) {
  var cls = String(rawClass || '').trim().toLowerCase();
  if (cls === 'fon') return 'fon';
  if (cls === 'altın' || cls === 'altin') return 'altın';
  if (cls === 'döviz' || cls === 'doviz') return 'döviz';
  if (cls === 'nakit tl' || cls === 'nakit') return 'nakit tl';
  return cls;
}

/**
 * Sütun numarasını (1 -> A, 13 -> M) harfe çevirir.
 */
function colToLetter_(col) {
  var letter = '';
  while (col > 0) {
    var temp = (col - 1) % 26;
    letter = String.fromCharCode(temp + 65) + letter;
    col = (col - temp - 1) / 26;
  }
  return letter;
}

/**
 * Yatırım Fonları sayfasında veri başlangıç satırını dinamik bulur ('Fon Kodu' başlığının bir altı).
 */
function findFundsStartRow_(fundsSheet) {
  if (!fundsSheet) return 4;
  var lastRow = Math.min(fundsSheet.getLastRow(), 15);
  if (lastRow < 1) return 4;
  var colA = fundsSheet.getRange(1, 1, lastRow, 1).getDisplayValues();
  for (var i = 0; i < colA.length; i++) {
    if (String(colA[i][0] || '').trim().toLowerCase() === 'fon kodu') {
      return i + 2;
    }
  }
  return 4;
}

/**
 * Dashboard üzerindeki Varlık Sınıfı ve Kurum Saklama Dağılımı tablolarının koordinatlarını dinamik bulur.
 */
function parseDashboardLayout_(dashVals) {
  var layout = {
    totalRow: 5,
    totalCol: 2,
    assetHeaderRow: -1,
    assetNameCol: 1,
    assetValCol: 2,
    custodyHeaderRow: -1,
    custodyNameCol: 1,
    custodyValCol: 2
  };
  if (!dashVals || !dashVals.length) return layout;

  for (var r = 0; r < dashVals.length; r++) {
    for (var c = 0; c < Math.min(dashVals[r].length, 5); c++) {
      var cell = String(dashVals[r][c] || '').trim().toLowerCase();
      if (cell === 'varlık sınıfı') {
        layout.assetHeaderRow = r;
        layout.assetNameCol = c;
        layout.assetValCol = c + 1;
      } else if (cell === 'kurum / platform') {
        layout.custodyHeaderRow = r;
        layout.custodyNameCol = c;
        layout.custodyValCol = c + 1;
      }
    }
  }
  return layout;
}

/**
 * Piyasa Verileri sayfasını tek seferde okuyup USD, EUR, GBP satır ve sütun koordinatlarını dinamik tespit eder.
 */
function parseMarketSheetData(marketSheet) {
  if (!marketSheet) {
    return { usd: 0, eur: 0, gbp: 0, cells: {} };
  }
  var lastRow = marketSheet.getLastRow();
  var lastCol = marketSheet.getLastColumn();
  if (lastRow < 1 || lastCol < 1) {
    return { usd: 0, eur: 0, gbp: 0, cells: {} };
  }

  var values = marketSheet.getRange(1, 1, lastRow, lastCol).getValues();
  var formulas = marketSheet.getRange(1, 1, lastRow, lastCol).getFormulas();
  var found = { usd: 0, eur: 0, gbp: 0, cells: {} };

  var codePatterns = {
    USD: ['USD', 'USD/TRY', 'USDTRY', 'DOLAR', 'ABD DOLARI'],
    EUR: ['EUR', 'EUR/TRY', 'EURTRY', 'EURO'],
    GBP: ['GBP', 'GBP/TRY', 'GBPTRY', 'STERLİN', 'STERLIN']
  };

  for (var r = 0; r < values.length; r++) {
    for (var c = 0; c < values[r].length; c++) {
      var cellText = String(values[r][c] || '').trim().toUpperCase();
      if (!cellText) continue;

      ['USD', 'EUR', 'GBP'].forEach(function(curKey) {
        if (found.cells[curKey]) return;
        if (codePatterns[curKey].indexOf(cellText) !== -1) {
          for (var sc = c + 1; sc < values[r].length; sc++) {
            var rawVal = values[r][sc];
            var numVal = Number(rawVal);
            var isErr = isFormulaErrorValue_(rawVal);
            if ((!isNaN(numVal) && numVal > 10) || isErr || formulas[r][sc]) {
              found.cells[curKey] = {
                row: r + 1,
                col: sc + 1,
                val: (!isNaN(numVal) && numVal > 10) ? numVal : 0,
                formula: formulas[r][sc] || ''
              };
              if (!isNaN(numVal) && numVal > 10) {
                found[curKey.toLowerCase()] = numVal;
              }
              break;
            }
          }
        }
      });
    }
  }

  if (!found.cells.USD && lastRow >= 12 && lastCol >= 4) {
    var d12 = Number(values[11][3]);
    found.cells.USD = { row: 12, col: 4, val: d12 > 10 ? d12 : 0, formula: formulas[11][3] || '' };
    if (d12 > 10) found.usd = d12;
  }
  if (!found.cells.EUR && lastRow >= 13 && lastCol >= 4) {
    var d13 = Number(values[12][3]);
    found.cells.EUR = { row: 13, col: 4, val: d13 > 10 ? d13 : 0, formula: formulas[12][3] || '' };
    if (d13 > 10) found.eur = d13;
  }
  if (!found.cells.GBP && lastRow >= 14 && lastCol >= 4) {
    var d14 = Number(values[13][3]);
    found.cells.GBP = { row: 14, col: 4, val: d14 > 10 ? d14 : 0, formula: formulas[13][3] || '' };
    if (d14 > 10) found.gbp = d14;
  }

  return found;
}

/**
 * Canlı kurları önbellekli olarak çeker; tüm döviz kodları için TRY karşılığını da döner.
 */
function getLiveRatesWithFallback(ss, forceSheetUpdate, preParsedMarket) {
  var cache = CacheService.getScriptCache();
  var cachedJson = cache.get('live_fx_rates_v3');
  var rates = null;

  if (cachedJson) {
    try { rates = JSON.parse(cachedJson); } catch (e) { rates = null; }
  }

  if (!rates) {
    try {
      var resp = UrlFetchApp.fetch('https://open.er-api.com/v6/latest/USD', {
        muteHttpExceptions: true,
        followRedirects: true
      });
      if (resp.getResponseCode() === 200) {
        var json = JSON.parse(resp.getContentText());
        if (json && json.rates && Number(json.rates.TRY) > 20) {
          var usdTry = Number(json.rates.TRY);
          var byCode = { TRY: 1, USD: usdTry };
          Object.keys(json.rates).forEach(function(cur) {
            var r = Number(json.rates[cur]);
            if (r > 0 && cur !== 'TRY') {
              byCode[cur] = usdTry / r;
            }
          });
          rates = {
            usd: usdTry,
            eur: byCode.EUR || null,
            gbp: byCode.GBP || null,
            byCode: byCode,
            ts: Date.now()
          };
          cache.put('live_fx_rates_v3', JSON.stringify(rates), 300); // 5 dk önbellek
        }
      }
    } catch (e) {
      // Ağ hatasında sayfadaki mevcut değerlere düş
    }
  }

  if (rates && forceSheetUpdate && ss) {
    try {
      var marketSheet = ss.getSheetByName(SHEET_NAMES.MARKET);
      if (marketSheet) {
        var mInfo = preParsedMarket || parseMarketSheetData(marketSheet);
        var updatedAny = false;

        ['USD', 'EUR', 'GBP'].forEach(function(curKey) {
          var cellMeta = mInfo.cells[curKey];
          var rateVal = rates[curKey.toLowerCase()];
          if (cellMeta && rateVal) {
            // Formül varsa asla statik değerle ezme.
            if (cellMeta.formula) return;
            var current = Number(cellMeta.val) || 0;
            if (!current || Math.abs(current - rateVal) > 0.01) {
              marketSheet.getRange(cellMeta.row, cellMeta.col).setValue(rateVal);
              updatedAny = true;
            }
          }
        });

        if (updatedAny) {
          SpreadsheetApp.flush();
        }
      }
    } catch (err) {}
  }

  return rates;
}

function parseTefasTimestamp_(rawTarih) {
  if (rawTarih === null || rawTarih === undefined) return 0;
  var num = Number(rawTarih);
  if (isFinite(num) && num > 1e10) return num;
  var d = parseSheetDate_(String(rawTarih));
  return d ? d.getTime() : 0;
}

/**
 * Eksik veya yeni eklenen TEFAS fonu için önbellekli fiyat çekimi (en güncel tarihli kaydı seçer).
 */
function fetchTefasFundPrice_(fundCode) {
  var code = String(fundCode || '').trim().toUpperCase();
  if (!code || !/^[A-Z0-9]{2,6}$/.test(code)) return 0;

  try {
    var cache = CacheService.getScriptCache();
    var cacheKey = 'tefas_px_v2_' + code;
    var cached = cache.get(cacheKey);
    if (cached !== null) return Number(cached) || 0;

    var now = new Date();
    var weekAgo = new Date(now.getTime() - 7 * 86400000);
    var fmt = function(d) { return Utilities.formatDate(d, TZ, 'dd.MM.yyyy'); };

    var resp = UrlFetchApp.fetch('https://www.tefas.gov.tr/api/DB/BindHistoryInfo', {
      method: 'post',
      payload: {
        fontip: 'YAT',
        sfontur: '',
        fonkod: code,
        fongrup: '',
        bastarih: fmt(weekAgo),
        bittarih: fmt(now),
        fonturkod: '',
        fonunvantip: '',
        kurucukod: ''
      },
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        'Referer': 'https://www.tefas.gov.tr/TarihselVeriler.aspx'
      },
      muteHttpExceptions: true
    });

    if (resp.getResponseCode() === 200) {
      var parsed = JSON.parse(resp.getContentText());
      var list = parsed && Array.isArray(parsed.data) ? parsed.data.slice() : [];
      if (list.length > 0) {
        list.sort(function(a, b) {
          return parseTefasTimestamp_(b.TARIH) - parseTefasTimestamp_(a.TARIH);
        });
        for (var i = 0; i < list.length; i++) {
          var px = Number(list[i].FIYAT) || 0;
          if (px > 0) {
            cache.put(cacheKey, String(px), 900); // 15 dk önbellek
            return px;
          }
        }
      }
    }
  } catch (e) {}
  return 0;
}

/**
 * Dinamik Blok Okuyucu: Belirtilen başlık satırından sonraki verileri "TOPLAM" veya boş blok gelene kadar okur.
 */
function readDynamicSection(sheet, startRow, numCols, stopKeywords) {
  if (!sheet) return [];
  var lastRow = sheet.getLastRow();
  if (lastRow < startRow) return [];
  var values = sheet.getRange(startRow, 1, lastRow - startRow + 1, numCols).getValues();
  var result = [];
  var stops = (stopKeywords || ['TOPLAM', 'TOPLAM FON', 'GENEL TOPLAM']).map(function(s) {
    return s.toUpperCase();
  });

  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var colA = String(row[0] || '').trim();
    var colB = numCols > 1 ? String(row[1] || '').trim() : '';

    if (stops.indexOf(colA.toUpperCase()) !== -1 || stops.indexOf(colB.toUpperCase()) !== -1) {
      break;
    }
    if (!colA && !colB) {
      var nextColA = (i + 1 < values.length) ? String(values[i + 1][0] || '').trim() : '';
      var nextColB = (i + 1 < values.length && numCols > 1) ? String(values[i + 1][1] || '').trim() : '';
      if (!nextColA && !nextColB) break;
      continue;
    }
    result.push(row);
  }
  return result;
}

function findSectionStartIndexInMatrix(matrix, headerKeyword, defaultZeroIdx) {
  var maxSearch = Math.min(matrix.length, 60);
  var target = String(headerKeyword || '').toLowerCase();
  for (var i = 0; i < maxSearch; i++) {
    var val = String(matrix[i][0] || '').trim().toLowerCase();
    if (val === target || val.indexOf(target) === 0) {
      for (var j = i + 1; j < Math.min(i + 4, matrix.length); j++) {
        var subVal = String(matrix[j][0] || '').trim();
        var subLow = subVal.toLowerCase();
        if (subVal && subLow !== 'kod' && subLow !== 'döviz kodu' && subLow !== 'varlık kodu' && subLow !== 'kurum' && subLow !== 'kurum / platform' && subLow !== 'varlık') {
          return j;
        }
      }
    }
  }
  return defaultZeroIdx;
}

function readDynamicSectionFromMatrix(matrix, startIdx, stopKeywords) {
  var result = [];
  var stops = (stopKeywords || ['TOPLAM', 'TOPLAM FON', 'GENEL TOPLAM']).map(function(s) {
    return s.toUpperCase();
  });

  for (var i = startIdx; i < matrix.length; i++) {
    var row = matrix[i];
    var colA = String(row[0] || '').trim();
    var colB = row.length > 1 ? String(row[1] || '').trim() : '';

    if (stops.indexOf(colA.toUpperCase()) !== -1 || stops.indexOf(colB.toUpperCase()) !== -1) {
      break;
    }
    if (!colA && !colB) {
      var nextColA = (i + 1 < matrix.length) ? String(matrix[i + 1][0] || '').trim() : '';
      var nextColB = (i + 1 < matrix.length && matrix[i + 1].length > 1) ? String(matrix[i + 1][1] || '').trim() : '';
      if (!nextColA && !nextColB) break;
      continue;
    }
    result.push(row);
  }
  return result;
}

function trackHealthAndAlert(isHealthy, reason) {
  var props = PropertiesService.getScriptProperties();
  if (isHealthy) {
    if (props.getProperty('PF_ERR_COUNT')) {
      props.deleteProperty('PF_ERR_COUNT');
      props.deleteProperty('PF_ALERT_SENT');
    }
    return;
  }

  var count = Number(props.getProperty('PF_ERR_COUNT') || 0) + 1;
  props.setProperty('PF_ERR_COUNT', String(count));

  if (count >= 3 && !props.getProperty('PF_ALERT_SENT')) {
    try {
      var email = Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail();
      if (email) {
        MailApp.sendEmail({
          to: email,
          subject: '⚠️ Portföy Tablosu Veri / Formül Uyarısı',
          body: 'Portföy takip betiği arka arkaya ' + count + ' kez eksik veya hatalı veri tespit etti.\n\n' +
                'Neden: ' + reason + '\n' +
                'Zaman: ' + Utilities.formatDate(new Date(), 'Europe/Istanbul', 'dd.MM.yyyy HH:mm') + '\n\n' +
                'Lütfen Google E-Tablonuzdaki GOOGLEFINANCE / IMPORTXML formüllerini kontrol edin.'
        });
        props.setProperty('PF_ALERT_SENT', '1');
      }
    } catch (e) {}
  }
}

function analyzeHistoryTail_(rows, tz, todayStr) {
  var stats = { count: 0, coveredBuckets: {}, extras: 0 };
  if (!rows || !rows.length) return stats;

  rows.forEach(function(row) {
    var d = parseSheetDate_(row[0]);
    if (!d) return;
    if (Utilities.formatDate(d, tz, 'yyyy-MM-dd') !== todayStr) return;

    stats.count++;
    var h = Number(Utilities.formatDate(d, tz, 'H'));
    var bucket = Math.floor((h - HISTORY_START_HOUR) / HISTORY_BUCKET_HOURS);
    if (bucket >= 0) stats.coveredBuckets[bucket] = true;
  });

  var coveredCount = Object.keys(stats.coveredBuckets).length;
  stats.extras = Math.max(0, stats.count - coveredCount);
  return stats;
}

function shouldWriteHistorySnapshot_(ctx) {
  if (ctx.forceManual) return true;
  if (ctx.isFirstRecordToday && !ctx.isWeekend) return true;
  if (ctx.isWeekend) return false;
  if (ctx.todayCount >= HISTORY_DAILY_CAP) return false;
  if (ctx.elapsedMinutes < HISTORY_MIN_GAP_MINUTES) return false;

  if (!ctx.bucketCovered) return true;
  if (ctx.extrasToday >= HISTORY_MAX_EXTRA_SNAPSHOTS) return false;

  var prevTotal = Math.abs(Number(ctx.prevTotal) || 0);
  var prevFund = Math.abs(Number(ctx.prevFund) || 0);
  var totalDiff = Math.abs((Number(ctx.total) || 0) - (Number(ctx.prevTotal) || 0));
  var fundDiff = Math.abs((Number(ctx.fund) || 0) - (Number(ctx.prevFund) || 0));
  var totalThreshold = Math.max(HISTORY_TOTAL_MIN_DIFF, prevTotal * HISTORY_CHANGE_PCT);
  var fundThreshold = Math.max(HISTORY_FUND_MIN_DIFF, prevFund * HISTORY_CHANGE_PCT);

  return totalDiff >= totalThreshold || fundDiff >= fundThreshold;
}

/**
 * İki snapshot arasında gerçekleşen net dış sermaye akışını hesaplar.
 * Portföy sisteminde Nakit TL ayrı bir varlık sınıfı olarak tutulduğundan:
 * - Alış, Mevcut Varlık, Nakit Girişi -> +tutar (dış kaynak girişi)
 * - Satış, Nakit Çıkışı -> -tutar (portföy dışı çıkış)
 * Ayrıca önceki snapshot'tan sonra silinen eski işlemlerin etkisini tersine çevirir.
 */
function computeSnapshotNetCashFlow_(txSheet, prevDate, nowDate) {
  if (!txSheet || !prevDate) return 0;
  var txLastRow = findLastTxDataRow_(txSheet);
  if (txLastRow <= 1) return 0;

  var auditCols = ensureTransactionAuditColumns(txSheet);
  var readCols = Math.max(TX_BASE_COLS, auditCols.id, auditCols.created, auditCols.deleted);
  var txData = txSheet.getRange(2, 1, txLastRow - 1, readCols).getValues();
  var netCashFlow = 0;

  txData.forEach(function(row) {
    var txType = String(row[4] || '').trim();
    if (VALID_TX_TYPES.indexOf(txType) === -1) return;

    var qty = Math.abs(Number(row[5]) || 0);
    var unitPrice = Math.abs(Number(row[6]) || 0);
    var totalCost = Math.abs(Number(row[7]) || 0);
    var isCash = (txType === 'Nakit Girişi' || txType === 'Nakit Çıkışı' || normalizeAssetClassKey_(row[1]) === 'nakit tl');
    var amount = totalCost || (qty * unitPrice) || (isCash ? qty : 0);
    if (!amount || !isFinite(amount)) return;

    var sign = (txType === 'Satış' || txType === 'Nakit Çıkışı') ? -1 : 1;

    var valueDate = parseSheetDate_(row[0]);
    var recordedAt = parseSheetDate_(row[auditCols.created - 1]);
    var deletedAt = parseSheetDate_(row[auditCols.deleted - 1]);
    var eventAt = recordedAt || (valueDate ? midDay_(valueDate) : null);

    if (deletedAt) {
      // İşlem önceki snapshot'tan sonra silindiyse, mevcut toplamdan çıkan tutarı nakit akışında dengele.
      if (deletedAt > prevDate && deletedAt <= nowDate) {
        if (!eventAt || eventAt <= prevDate) {
          netCashFlow -= sign * amount;
        }
      }
      return;
    }

    if (!eventAt) return;
    if (eventAt > prevDate && eventAt <= nowDate) {
      netCashFlow += sign * amount;
    }
  });

  return Math.round(netCashFlow * 100) / 100;
}

/**
 * Geçici formül/fiyat sıfırlanmalarının Tarihçe'ye bozuk satır olarak yazılmasını engeller.
 */
function detectSnapshotAnomaly_(cur, prev, netCashFlow) {
  if (!prev || prev.total <= 0) return '';

  // Aktif varlık sınıfı 1.000 TL üzerindeyken tek aralıkta aniden 0'a düştüyse formül/fiyat hatası vardır.
  if (prev.funds > 1000 && cur.funds <= 0) {
    return 'Yatırım Fonları aniden 0 oldu (önceki: ' + Math.round(prev.funds) + ')';
  }
  if (prev.gold > 1000 && cur.gold <= 0) {
    return 'Altın değeri aniden 0 oldu (önceki: ' + Math.round(prev.gold) + ')';
  }
  if (prev.fx > 1000 && cur.fx <= 0) {
    return 'Döviz değeri aniden 0 oldu (önceki: ' + Math.round(prev.fx) + ')';
  }

  // Nakit çıkışı/satış hariç organik değer tek aralıkta %25'ten fazla çöktüyse anlık veri hatasıdır.
  var organicDelta = (cur.total - prev.total) - (Number(netCashFlow) || 0);
  if (organicDelta < -(prev.total * 0.25)) {
    return 'Organik değerde ani olağandışı düşüş tespit edildi (' + Math.round(organicDelta) + ' TL)';
  }

  return '';
}

function runPortfolioHistory_(forceManual) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return;

  try {
    var date = new Date();
    var hour = Number(Utilities.formatDate(date, TZ, 'H'));
    var dayOfWeek = Number(Utilities.formatDate(date, TZ, 'u'));
    var todayStr = Utilities.formatDate(date, TZ, 'yyyy-MM-dd');

    if (!forceManual && hour < HISTORY_START_HOUR) return;

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var marketSheet = ss.getSheetByName(SHEET_NAMES.MARKET);
    var dash = ss.getSheetByName(SHEET_NAMES.DASHBOARD);
    var fundsSheet = ss.getSheetByName(SHEET_NAMES.FUNDS);
    var assetsSheet = ss.getSheetByName(SHEET_NAMES.ASSETS);
    var hist = ss.getSheetByName(SHEET_NAMES.HISTORY);
    var txSheet = ss.getSheetByName(SHEET_NAMES.TRANSACTIONS);

    if (!dash || !hist) {
      trackHealthAndAlert(false, 'Dashboard veya Tarihçe sekmesi bulunamadı.');
      return;
    }

    var marketInfo = parseMarketSheetData(marketSheet);
    var liveRates = getLiveRatesWithFallback(ss, true, marketInfo);
    var usdRateSnapshot = (marketInfo.usd > 20) ? marketInfo.usd : (liveRates && liveRates.usd ? liveRates.usd : 0);

    // Tarihçe C1 başlığı boşsa USD/TRY olarak etiketle
    if (hist.getLastRow() >= 1) {
      var c1 = String(hist.getRange(1, 3).getDisplayValue() || '').trim();
      if (!c1) hist.getRange(1, 3).setValue('USD/TRY');
    }

    var dashVals = dash.getDataRange().getValues();
    var dashErr = findFormulaErrorsInMatrix_(dashVals, 'Dashboard');
    if (dashErr) {
      trackHealthAndAlert(false, 'Formül hatası: ' + dashErr);
      return;
    }

    var dashLayout = parseDashboardLayout_(dashVals);
    var fon = 0, altin = 0, doviz = 0, tl = 0;

    var assetStartRow = dashLayout.assetHeaderRow >= 0 ? dashLayout.assetHeaderRow + 1 : 9;
    var assetEndRow = Math.min(assetStartRow + 8, dashVals.length - 1);
    for (var r = assetStartRow; r <= assetEndRow; r++) {
      var name = String(dashVals[r][dashLayout.assetNameCol] || '').trim().toLowerCase();
      var val = Number(dashVals[r][dashLayout.assetValCol]) || 0;
      if (!name || name === 'toplam') break;

      if (name.indexOf('fon') !== -1) fon += val;
      else if (name.indexOf('altın') !== -1 || name.indexOf('altin') !== -1) altin += val;
      else if (name.indexOf('döviz') !== -1 || name.indexOf('doviz') !== -1) doviz += val;
      else if (name.indexOf('nakit') !== -1 || name === 'tl') tl += val;
    }

    var dashB5 = (dashVals.length >= 5 && dashVals[4].length >= 2) ? Number(dashVals[4][1]) : 0;
    var toplam = dashB5 || (fon + altin + doviz + tl);

    if (isNaN(toplam) || toplam <= 0 || (fon <= 0 && altin <= 0 && doviz <= 0 && tl <= 0)) {
      trackHealthAndAlert(false, 'Toplam: ' + toplam + ', Fon: ' + fon + ', Altın: ' + altin + ', Döviz: ' + doviz);
      return;
    }

    var lastRow = hist.getLastRow();
    var tailRows = [];
    var prevSnap = null;

    if (lastRow > 1) {
      var tailStart = Math.max(2, lastRow - HISTORY_TAIL_ROWS + 1);
      tailRows = hist.getRange(tailStart, 1, lastRow - tailStart + 1, 9).getValues();
      for (var ti = tailRows.length - 1; ti >= 0; ti--) {
        var candDt = parseSheetDate_(tailRows[ti][0]);
        var candTotal = Number(tailRows[ti][1]) || 0;
        if (candDt && candTotal > 0) {
          prevSnap = {
            dt: candDt,
            total: candTotal,
            usdRate: Number(tailRows[ti][2]) || 0,
            gold: Number(tailRows[ti][3]) || 0,
            funds: Number(tailRows[ti][4]) || 0,
            fx: Number(tailRows[ti][5]) || 0,
            cash: Number(tailRows[ti][6]) || 0
          };
          break;
        }
      }
    }

    var prevDate = prevSnap ? prevSnap.dt : null;
    var prevTotal = prevSnap ? prevSnap.total : toplam;
    var prevFon = prevSnap ? prevSnap.funds : 0;

    var todayStats = analyzeHistoryTail_(tailRows, TZ, todayStr);
    var elapsedMinutes = prevDate ? (date.getTime() - prevDate.getTime()) / 60000 : Infinity;
    var currentBucket = Math.floor((hour - HISTORY_START_HOUR) / HISTORY_BUCKET_HOURS);

    if (!shouldWriteHistorySnapshot_({
      forceManual: !!forceManual,
      isFirstRecordToday: todayStats.count === 0,
      isWeekend: dayOfWeek === 6 || dayOfWeek === 7,
      todayCount: todayStats.count,
      extrasToday: todayStats.extras,
      bucketCovered: !!todayStats.coveredBuckets[currentBucket],
      elapsedMinutes: elapsedMinutes,
      total: toplam,
      prevTotal: prevTotal,
      fund: fon,
      prevFund: prevFon
    })) {
      return;
    }

    var netCashFlow = computeSnapshotNetCashFlow_(txSheet, prevDate, date);
    var anomaly = detectSnapshotAnomaly_(
      { total: toplam, gold: altin, funds: fon, fx: doviz, cash: tl },
      prevSnap,
      netCashFlow
    );
    if (anomaly) {
      trackHealthAndAlert(false, anomaly);
      return;
    }

    var fundStartRow = findFundsStartRow_(fundsSheet);
    var fundRows = readDynamicSection(fundsSheet, fundStartRow, 11, ['TOPLAM', 'TOPLAM FON']);
    var fundErr = findFormulaErrorsInMatrix_(fundRows, 'Yatırım Fonları');
    if (fundErr) {
      trackHealthAndAlert(false, 'Formül hatası: ' + fundErr);
      return;
    }

    if (assetsSheet) {
      var assetVals = assetsSheet.getDataRange().getValues();
      var assetErr = findFormulaErrorsInMatrix_(assetVals, 'Döviz & Altın & Nakit');
      if (assetErr) {
        trackHealthAndAlert(false, 'Formül hatası: ' + assetErr);
        return;
      }
    }

    trackHealthAndAlert(true, '');

    var fundSnap = {};
    fundRows.forEach(function(row) {
      var code = String(row[0] || '').trim().toUpperCase();
      var lots = Number(row[2]) || 0;
      var price = Number(row[5]) || 0;
      var val = Number(row[6]) || (lots * price);
      if (code && val > 0) {
        fundSnap[code] = Math.round(val * 100) / 100;
      }
    });

    var organicReturn = prevSnap && prevTotal > 0
      ? Math.round(((toplam - prevTotal) - netCashFlow) * 100) / 100
      : 0;

    hist.appendRow([
      date,
      toplam,
      usdRateSnapshot > 20 ? Math.round(usdRateSnapshot * 10000) / 10000 : '',
      altin,
      fon,
      doviz,
      tl,
      netCashFlow,
      organicReturn,
      JSON.stringify(fundSnap)
    ]);
  } finally {
    lock.releaseLock();
  }
}

function portfolioHistory() {
  runPortfolioHistory_(false);
}

function takeManualSnapshot() {
  runPortfolioHistory_(true);
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Ortak İstek Yönlendirici
 * Güvenlik: API şifresi yalnızca POST gövdesinde kabul edilir; URL sorgusuna yazılmaz.
 */
function handleRequest(postBody) {
  try {
    if (!postBody || typeof postBody !== 'object') {
      return jsonError('METHOD_NOT_ALLOWED', 'API yalnızca POST istekleriyle kullanılabilir.');
    }

    if (!verifyApiToken(postBody.token || '')) {
      return jsonError('UNAUTHORIZED', 'Geçersiz API şifresi.');
    }

    var action = String(postBody.action || 'get').toLowerCase();

    if (action === 'get') {
      return jsonOk(getPortfolioData());
    }

    if (action === 'add') {
      var rawPayload = postBody && postBody.payload;
      var tx = rawPayload;
      if (typeof rawPayload === 'string') {
        try { tx = JSON.parse(rawPayload); } catch (parseErr) { tx = null; }
      }
      if (!tx) return jsonError('MISSING_PAYLOAD', 'İşlem verisi eksik.');
      var clientId = textValue_(postBody.clientId, 80);
      return jsonOk(addTransaction(tx, clientId));
    }

    if (action === 'update') {
      var rawUpd = postBody && postBody.payload;
      var updTx = rawUpd;
      if (typeof rawUpd === 'string') {
        try { updTx = JSON.parse(rawUpd); } catch (parseErr2) { updTx = null; }
      }
      if (!updTx) return jsonError('MISSING_PAYLOAD', 'Güncellenecek işlem verisi eksik.');
      var updId = textValue_(postBody.id || updTx.id, 80);
      var updRowNum = Number(postBody.rowNum || updTx.rowNum || 0);
      if (!updId && !updRowNum) return jsonError('MISSING_ROW_NUM', 'Güncellenecek kayıt belirtilmedi.');
      return jsonOk(updateTransaction(updRowNum, updId, updTx));
    }

    if (action === 'delete') {
      var delId = textValue_(postBody.id, 80);
      var rowNum = postBody && postBody.rowNum;
      if (!delId && !rowNum) return jsonError('MISSING_ROW_NUM', 'Silinecek satır belirtilmedi.');
      return jsonOk(deleteTransaction(Number(rowNum || 0), delId));
    }

    return jsonError('UNKNOWN_ACTION', 'Bilinmeyen işlem: ' + action);
  } catch (err) {
    Logger.log('handleRequest hata: ' + (err && err.stack ? err.stack : err));
    var code = (err && err.message) ? String(err.message) : 'SERVER_ERROR';
    if (/^[A-Z_]{3,60}$/.test(code)) {
      return jsonError(code, 'İstek doğrulanamadı: ' + code);
    }
    return jsonError('SERVER_ERROR', 'Sunucu hatası. Lütfen tekrar deneyin.');
  }
}

function doGet(e) {
  return jsonError('METHOD_NOT_ALLOWED', 'API yalnızca POST istekleriyle kullanılabilir.');
}

function doPost(e) {
  var body = null;
  if (e && e.postData && e.postData.contents) {
    try {
      body = JSON.parse(e.postData.contents);
    } catch (err) {
      return jsonError('INVALID_JSON', 'İstek gövdesi geçerli JSON değil.');
    }
  }
  if (!body || typeof body !== 'object') {
    return jsonError('INVALID_JSON', 'İstek gövdesi boş veya geçersiz.');
  }
  return handleRequest(body);
}

/**
 * İşlemler sayfasını tarihe göre sıralayarak:
 * - Ağırlıklı ortalama maliyeti (Döviz, Altın, Fon)
 * - (Sınıf + Kod + Kurum) bazlı net miktarları ve saklama dağılımını
 * - Son bilinen varlık adını/birim fiyatını çıkarır.
 */
function analyzeTransactionsMeta(txValues, auditCols) {
  var costMap = {};
  var costByClassCode = {};
  var costByClassCodeInst = {};
  var holdingsByKey = {};
  var custodyQtyByClassCode = {};
  var custodyByCode = {};
  var assetMetaByClassCode = {};
  var cashByInst = {};
  var negativeSales = {};

  if (!txValues || txValues.length < 2) {
    return {
      costMap: costMap,
      costByClassCode: costByClassCode,
      costByClassCodeInst: costByClassCodeInst,
      holdingsByKey: holdingsByKey,
      custodyQtyByClassCode: custodyQtyByClassCode,
      custodyByCode: custodyByCode,
      assetMetaByClassCode: assetMetaByClassCode,
      cashByInst: cashByInst,
      negativeSales: negativeSales
    };
  }

  var activeRows = [];
  for (var i = 1; i < txValues.length; i++) {
    var r = txValues[i];
    if (!r || (!r[1] && !r[2] && !r[3])) continue;
    if (auditCols && r[auditCols.deleted - 1]) continue;

    var dt = parseSheetDate_(r[0]);
    var created = (auditCols && r[auditCols.created - 1]) ? parseSheetDate_(r[auditCols.created - 1]) : null;
    activeRows.push({
      row: r,
      idx: i,
      ts: dt ? dt.getTime() : 0,
      createdTs: created ? created.getTime() : i
    });
  }

  activeRows.sort(function(a, b) {
    if (a.ts !== b.ts) return a.ts - b.ts;
    if (a.createdTs !== b.createdTs) return a.createdTs - b.createdTs;
    return a.idx - b.idx;
  });

  function applyCost(map, key, type, qty, totalCost) {
    if (!map[key]) map[key] = { qty: 0, totalCost: 0, totalQty: 0 };
    var entry = map[key];
    if (type === 'Alış' || type === 'Mevcut Varlık') {
      entry.totalQty += qty;
      if (totalCost > 0) {
        entry.qty += qty;
        entry.totalCost += totalCost;
      }
    } else if (type === 'Satış') {
      if (entry.totalQty > 0) {
        var sellRatio = Math.min(1, qty / entry.totalQty);
        entry.qty = Math.max(0, entry.qty * (1 - sellRatio));
        entry.totalCost = Math.max(0, entry.totalCost * (1 - sellRatio));
        entry.totalQty = Math.max(0, entry.totalQty - qty);
      }
      if (entry.qty <= 1e-8 || entry.totalQty <= 1e-8) {
        entry.qty = 0;
        entry.totalCost = 0;
        if (entry.totalQty <= 1e-8) entry.totalQty = 0;
      }
    }
  }

  activeRows.forEach(function(item) {
    var r = item.row;
    var rawCls = String(r[1] || '').trim();
    var cls = normalizeAssetClassKey_(rawCls);
    var code = String(r[2] || '').trim().toUpperCase();
    var name = String(r[3] || '').trim();
    var type = String(r[4] || '').trim();
    var qty = Number(r[5]) || 0;
    var unitPrice = Number(r[6]) || 0;
    var totalCost = Number(r[7]) || (unitPrice > 0 ? qty * unitPrice : 0);
    var inst = normalizeCustodyName(rawCls, code, r[8]);

    if (!code || qty <= 0) return;

    if (cls === 'nakit tl' || type === 'Nakit Girişi' || type === 'Nakit Çıkışı') {
      var deltaCash = (type === 'Nakit Çıkışı' || type === 'Satış') ? -qty : qty;
      cashByInst[inst] = (cashByInst[inst] || 0) + deltaCash;
      return;
    }

    custodyByCode[code] = inst;

    var ccKey = cls + '||' + code;
    var cciKey = ccKey + '||' + inst;

    if (!assetMetaByClassCode[ccKey]) {
      assetMetaByClassCode[ccKey] = { code: code, name: name || code, lastPrice: unitPrice || 0 };
    } else {
      if (name) assetMetaByClassCode[ccKey].name = name;
      if (unitPrice > 0) assetMetaByClassCode[ccKey].lastPrice = unitPrice;
    }

    var deltaQty = (type === 'Satış') ? -qty : qty;
    holdingsByKey[ccKey] = (holdingsByKey[ccKey] || 0) + deltaQty;
    if (type === 'Satış' && holdingsByKey[ccKey] < -0.0001) {
      var saleId = auditCols && r[auditCols.id - 1]
        ? String(r[auditCols.id - 1])
        : 'row-' + (item.idx + 1);
      negativeSales[saleId] = {
        assetKey: ccKey,
        qty: holdingsByKey[ccKey],
        date: r[0]
      };
    }
    if (!custodyQtyByClassCode[ccKey]) custodyQtyByClassCode[ccKey] = {};
    custodyQtyByClassCode[ccKey][inst] = (custodyQtyByClassCode[ccKey][inst] || 0) + deltaQty;

    applyCost(costByClassCode, ccKey, type, qty, totalCost);
    applyCost(costByClassCodeInst, cciKey, type, qty, totalCost);

    if (cls === 'döviz' || cls === 'altın') {
      applyCost(costMap, code, type, qty, totalCost);
    }
  });

  return {
    costMap: costMap,
    costByClassCode: costByClassCode,
    costByClassCodeInst: costByClassCodeInst,
    holdingsByKey: holdingsByKey,
    custodyQtyByClassCode: custodyQtyByClassCode,
    custodyByCode: custodyByCode,
    assetMetaByClassCode: assetMetaByClassCode,
    cashByInst: cashByInst,
    negativeSales: negativeSales
  };
}

function buildCustodyBreakdown_(custodyMapForAsset, totalQty, totalValue, fallbackInst) {
  if (!custodyMapForAsset) {
    return [{ institution: fallbackInst, qty: totalQty, value: totalValue }];
  }
  var entries = [];
  var posSum = 0;
  Object.keys(custodyMapForAsset).forEach(function(inst) {
    var q = Number(custodyMapForAsset[inst]) || 0;
    if (q > 0.0001) {
      posSum += q;
      entries.push({ institution: inst, qty: q });
    }
  });
  if (entries.length === 0 || posSum <= 0) {
    return [{ institution: fallbackInst, qty: totalQty, value: totalValue }];
  }
  return entries
    .map(function(e) {
      return {
        institution: e.institution,
        qty: e.qty,
        value: totalValue * (e.qty / posSum)
      };
    })
    .sort(function(a, b) { return b.value - a.value; });
}

function resolveGram24Price_(goldList) {
  if (!goldList || !goldList.length) return 0;
  for (var i = 0; i < goldList.length; i++) {
    var g = goldList[i];
    var code = String(g.code || '').toUpperCase();
    var name = String(g.name || '').toUpperCase();
    if (
      code === 'GRAM' ||
      code === 'GAU' ||
      code === 'XAU' ||
      code === 'HAS' ||
      name.indexOf('GRAM') !== -1 ||
      name.indexOf('24 AYAR') !== -1 ||
      name.indexOf('HAS ALTIN') !== -1
    ) {
      if (Number(g.price) > 0) return Number(g.price);
    }
  }
  return Number(goldList[0].price) || 0;
}

function getPortfolioData() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  var dash = ss.getSheetByName(SHEET_NAMES.DASHBOARD);
  var fundsSheet = ss.getSheetByName(SHEET_NAMES.FUNDS);
  var assetsSheet = ss.getSheetByName(SHEET_NAMES.ASSETS);
  var histSheet = ss.getSheetByName(SHEET_NAMES.HISTORY);
  var txSheet = ss.getSheetByName(SHEET_NAMES.TRANSACTIONS);
  var marketSheet = ss.getSheetByName(SHEET_NAMES.MARKET);

  var dashVals = dash ? dash.getDataRange().getValues() : [];
  var dashLayout = parseDashboardLayout_(dashVals);
  var assetsVals = assetsSheet ? assetsSheet.getDataRange().getValues() : [];
  var marketInfo = parseMarketSheetData(marketSheet);
  var liveRates = getLiveRatesWithFallback(ss, false, marketInfo);

  var txLast = findLastTxDataRow_(txSheet);
  var txAudit = txSheet ? ensureTransactionAuditColumns(txSheet) : { id: 11, created: 12, deleted: 13 };
  if (txSheet && txLast >= 2) backfillTransactionIds_(txSheet, txAudit, txLast);

  var txReadCols = Math.max(TX_BASE_COLS, txAudit.id, txAudit.created, txAudit.deleted);
  var txValsRaw = (txSheet && txLast >= 1) ? txSheet.getRange(1, 1, txLast, txReadCols).getValues() : [];
  var txValsDisp = (txSheet && txLast >= 2) ? txSheet.getRange(2, 1, txLast - 1, txReadCols).getDisplayValues() : [];

  var txMeta = analyzeTransactionsMeta(txValsRaw, txAudit);
  var costMap = txMeta.costMap;
  var custodyByCode = txMeta.custodyByCode;
  var transactionWarnings = getNegativeHoldingWarnings_(txMeta.negativeSales);

  // 1. Hedef Pay Oranlarını Dashboard'dan oku
  var targetPctByClass = {};
  var assetStartRow = dashLayout.assetHeaderRow >= 0 ? dashLayout.assetHeaderRow + 1 : 9;
  var assetEndRow = Math.min(assetStartRow + 8, dashVals.length - 1);
  for (var dr = assetStartRow; dr <= assetEndRow; dr++) {
    var row = dashVals[dr];
    var nm = String(row[dashLayout.assetNameCol] || '').trim();
    if (!nm || nm.toUpperCase() === 'TOPLAM') break;
    var targetPct = null;
    for (var tc = dashLayout.assetNameCol + 3; tc <= Math.min(dashLayout.assetNameCol + 7, row.length - 1); tc++) {
      var cand = row[tc];
      if (typeof cand === 'number' && cand > 0 && cand <= 1) {
        targetPct = cand;
        break;
      }
    }
    targetPctByClass[normalizeAssetClassKey_(nm)] = targetPct;
  }

  // 2. Yatırım Fonları (Sheet + İşlemler'den keşfedilen yeni fonlar + kurum kırılımı)
  var fundStartRow = findFundsStartRow_(fundsSheet);
  var rawFundRows = readDynamicSection(fundsSheet, fundStartRow, 11, ['TOPLAM', 'TOPLAM FON']);
  var seenFundCodes = {};
  var funds = [];

  rawFundRows.forEach(function(r) {
    var code = String(r[0] || '').trim().toUpperCase();
    if (!code) return;
    seenFundCodes[code] = true;

    var ccKey = 'fon||' + code;
    var txQty = txMeta.holdingsByKey[ccKey];
    var sheetLots = Number(r[2]) || 0;
    var lots = (typeof txQty === 'number') ? txQty : sheetLots;
    if (lots <= 0.0001) return;

    var sheetPrice = Number(r[5]) || 0;
    var price = sheetPrice > 0 ? sheetPrice : fetchTefasFundPrice_(code);
    var costInfo = txMeta.costByClassCode[ccKey];
    var totalCost = (costInfo && costInfo.qty > 0) ? (costInfo.totalCost * (lots / costInfo.qty)) : (Number(r[4]) || 0);
    var avgCost = lots > 0 && totalCost > 0 ? (totalCost / lots) : (Number(r[3]) || 0);
    var marketValue = price > 0 ? lots * price : (Number(r[6]) || 0);
    var pnl = totalCost > 0 ? (marketValue - totalCost) : (Number(r[7]) || 0);
    var pnlPct = totalCost > 0 ? (pnl / totalCost) : (Number(r[8]) || 0);

    var fallbackInst = String(r[10] || '').trim() || custodyByCode[code] || normalizeCustodyName('Fon', code, '');
    var breakdown = buildCustodyBreakdown_(txMeta.custodyQtyByClassCode[ccKey], lots, marketValue, fallbackInst);

    funds.push({
      code: code,
      name: String(r[1] || '').trim() || (txMeta.assetMetaByClassCode[ccKey] ? txMeta.assetMetaByClassCode[ccKey].name : code),
      lots: lots,
      avgCost: avgCost,
      totalCost: totalCost,
      price: price,
      marketValue: marketValue,
      pnl: pnl,
      pnlPct: pnlPct,
      institution: breakdown[0].institution,
      custodyBreakdown: breakdown
    });
  });

  // İşlemler'de olup Yatırım Fonları sekmesinde henüz satırı olmayan yeni fonları ekle
  Object.keys(txMeta.holdingsByKey).forEach(function(ccKey) {
    if (ccKey.indexOf('fon||') !== 0) return;
    var code = ccKey.split('||')[1];
    if (seenFundCodes[code]) return;
    var lots = txMeta.holdingsByKey[ccKey] || 0;
    if (lots <= 0.0001) return;

    var meta = txMeta.assetMetaByClassCode[ccKey] || { name: code, lastPrice: 0 };
    var price = fetchTefasFundPrice_(code) || meta.lastPrice || 0;
    var costInfo = txMeta.costByClassCode[ccKey];
    var totalCost = (costInfo && costInfo.qty > 0) ? (costInfo.totalCost * (lots / costInfo.qty)) : 0;
    var avgCost = lots > 0 && totalCost > 0 ? (totalCost / lots) : 0;
    var marketValue = price > 0 ? lots * price : totalCost;
    var pnl = totalCost > 0 ? (marketValue - totalCost) : 0;
    var pnlPct = totalCost > 0 ? (pnl / totalCost) : 0;
    var fallbackInst = custodyByCode[code] || normalizeCustodyName('Fon', code, '');
    var breakdown = buildCustodyBreakdown_(txMeta.custodyQtyByClassCode[ccKey], lots, marketValue, fallbackInst);

    funds.push({
      code: code,
      name: meta.name,
      lots: lots,
      avgCost: avgCost,
      totalCost: totalCost,
      price: price,
      marketValue: marketValue,
      pnl: pnl,
      pnlPct: pnlPct,
      institution: breakdown[0].institution,
      custodyBreakdown: breakdown
    });
  });

  // 3. Döviz, Altın ve Nakit
  var fxStartIdx = findSectionStartIndexInMatrix(assetsVals, 'döviz', 3);
  var rawFxRows = readDynamicSectionFromMatrix(assetsVals, fxStartIdx, ['TOPLAM', 'TOPLAM DÖVİZ', 'ALTIN', 'ALTIN & KIYMETLİ MADENLER', 'KURUM / PLATFORM']);
  var seenFxCodes = {};
  var fx = [];

  function buildFxEntry(code, name, amount, sheetRate, sheetValue) {
    var ccKey = 'döviz||' + code;
    var liveRate = liveRates && liveRates.byCode ? (liveRates.byCode[code] || 0) : 0;
    var rate = sheetRate > 0 ? sheetRate : liveRate;
    var value = sheetRate > 0 ? (sheetValue > 0 ? sheetValue : amount * rate) : (amount * rate);

    var cInfo = txMeta.costByClassCode[ccKey] || costMap[code];
    var avgCost = (cInfo && cInfo.qty > 0) ? (cInfo.totalCost / cInfo.qty) : 0;
    var totalCost = avgCost > 0 ? avgCost * amount : 0;
    var pnl = avgCost > 0 ? (value - totalCost) : null;
    var pnlPct = totalCost > 0 ? (pnl / totalCost) : null;
    var fallbackInst = custodyByCode[code] || normalizeCustodyName('Döviz', code, '');
    var breakdown = buildCustodyBreakdown_(txMeta.custodyQtyByClassCode[ccKey], amount, value, fallbackInst);

    return {
      code: code,
      name: name,
      amount: amount,
      rate: rate,
      value: value,
      avgCost: avgCost > 0 ? avgCost : null,
      totalCost: totalCost > 0 ? totalCost : null,
      pnl: pnl,
      pnlPct: pnlPct,
      institution: breakdown[0].institution,
      custodyBreakdown: breakdown
    };
  }

  rawFxRows.forEach(function(r) {
    var code = String(r[0] || '').trim().toUpperCase();
    if (!code) return;
    seenFxCodes[code] = true;
    var ccKey = 'döviz||' + code;
    var txAmt = txMeta.holdingsByKey[ccKey];
    var amount = (typeof txAmt === 'number') ? txAmt : (Number(r[2]) || 0);
    if (amount <= 0.0001) return;
    var sheetRate = Number(r[3]) || 0;
    var sheetVal = (typeof txAmt === 'number' && Math.abs(txAmt - (Number(r[2]) || 0)) > 0.0001) ? 0 : (Number(r[4]) || 0);
    fx.push(buildFxEntry(code, String(r[1] || '').trim() || code, amount, sheetRate, sheetVal));
  });

  Object.keys(txMeta.holdingsByKey).forEach(function(ccKey) {
    if (ccKey.indexOf('döviz||') !== 0) return;
    var code = ccKey.split('||')[1];
    if (seenFxCodes[code]) return;
    var amount = txMeta.holdingsByKey[ccKey] || 0;
    if (amount <= 0.0001) return;
    var meta = txMeta.assetMetaByClassCode[ccKey] || { name: code, lastPrice: 0 };
    fx.push(buildFxEntry(code, meta.name, amount, 0, 0));
  });

  var goldStartIdx = findSectionStartIndexInMatrix(assetsVals, 'altın', 14);
  var rawGoldRows = readDynamicSectionFromMatrix(assetsVals, goldStartIdx, ['TOPLAM', 'TOPLAM ALTIN', 'NAKİT', 'NAKİT TL']);
  var seenGoldCodes = {};
  var gold = [];

  function buildGoldEntry(code, name, amount, price, sheetValue) {
    var codeUpper = code.toUpperCase();
    var ccKey = 'altın||' + codeUpper;
    var value = sheetValue > 0 ? sheetValue : (amount * price);
    var cInfo = txMeta.costByClassCode[ccKey] || costMap[codeUpper];
    var avgCost = (cInfo && cInfo.qty > 0) ? (cInfo.totalCost / cInfo.qty) : 0;
    var totalCost = avgCost > 0 ? avgCost * amount : 0;
    var pnl = avgCost > 0 ? (value - totalCost) : null;
    var pnlPct = totalCost > 0 ? (pnl / totalCost) : null;
    var fallbackInst = custodyByCode[codeUpper] || normalizeCustodyName('Altın', codeUpper, '');
    var breakdown = buildCustodyBreakdown_(txMeta.custodyQtyByClassCode[ccKey], amount, value, fallbackInst);

    return {
      code: code,
      name: name,
      amount: amount,
      price: price,
      value: value,
      avgCost: avgCost > 0 ? avgCost : null,
      totalCost: totalCost > 0 ? totalCost : null,
      pnl: pnl,
      pnlPct: pnlPct,
      institution: breakdown[0].institution,
      custodyBreakdown: breakdown
    };
  }

  rawGoldRows.forEach(function(r) {
    var code = String(r[0] || '').trim();
    if (!code) return;
    var codeUpper = code.toUpperCase();
    seenGoldCodes[codeUpper] = true;
    var ccKey = 'altın||' + codeUpper;
    var txAmt = txMeta.holdingsByKey[ccKey];
    var amount = (typeof txAmt === 'number') ? txAmt : (Number(r[2]) || 0);
    if (amount <= 0.0001) return;
    var price = Number(r[3]) || 0;
    var sheetVal = (typeof txAmt === 'number' && Math.abs(txAmt - (Number(r[2]) || 0)) > 0.0001) ? 0 : (Number(r[4]) || 0);
    gold.push(buildGoldEntry(code, String(r[1] || '').trim() || code, amount, price, sheetVal));
  });

  Object.keys(txMeta.holdingsByKey).forEach(function(ccKey) {
    if (ccKey.indexOf('altın||') !== 0) return;
    var codeUpper = ccKey.split('||')[1];
    if (seenGoldCodes[codeUpper]) return;
    var amount = txMeta.holdingsByKey[ccKey] || 0;
    if (amount <= 0.0001) return;
    var meta = txMeta.assetMetaByClassCode[ccKey] || { code: codeUpper, name: codeUpper, lastPrice: 0 };
    gold.push(buildGoldEntry(meta.code || codeUpper, meta.name, amount, meta.lastPrice || 0, 0));
  });

  var cashStartIdx = findSectionStartIndexInMatrix(assetsVals, 'nakit', 26);
  var rawCashRows = readDynamicSectionFromMatrix(assetsVals, cashStartIdx, ['TOPLAM', 'TOPLAM NAKİT', 'TOPLAM NAKİT TL']);
  var seenCashInst = {};
  var cash = [];

  rawCashRows.forEach(function(r) {
    var inst = String(r[0] || '').trim();
    if (!inst) return;
    seenCashInst[inst] = true;
    var amt = (typeof txMeta.cashByInst[inst] === 'number') ? txMeta.cashByInst[inst] : (Number(r[2]) || 0);
    if (amt > 0.01) cash.push({ institution: inst, amount: amt });
  });
  Object.keys(txMeta.cashByInst).forEach(function(inst) {
    if (seenCashInst[inst]) return;
    var amt = txMeta.cashByInst[inst];
    if (amt > 0.01) cash.push({ institution: inst, amount: amt });
  });

  // 4. Dinamik Saklama Yeri Dağılımı (varlıklar çoklu kurumda bölünmüşse gerçek tutarıyla dağıt)
  var custodyMap = {
    'İş Bankası': 0,
    'Fiziki/Diğer': 0
  };
  var addCustody = function(inst, val) {
    var key = (inst && String(inst).trim()) ? String(inst).trim() : 'Fiziki/Diğer';
    custodyMap[key] = (custodyMap[key] || 0) + (Number(val) || 0);
  };

  funds.forEach(function(f) {
    (f.custodyBreakdown || [{ institution: f.institution, value: f.marketValue }]).forEach(function(b) {
      addCustody(b.institution, b.value);
    });
  });
  gold.forEach(function(g) {
    (g.custodyBreakdown || [{ institution: g.institution, value: g.value }]).forEach(function(b) {
      addCustody(b.institution, b.value);
    });
  });
  fx.forEach(function(x) {
    (x.custodyBreakdown || [{ institution: x.institution, value: x.value }]).forEach(function(b) {
      addCustody(b.institution, b.value);
    });
  });
  cash.forEach(function(c) { addCustody(c.institution, c.amount); });

  var custStartRow = dashLayout.custodyHeaderRow >= 0 ? dashLayout.custodyHeaderRow + 1 : 17;
  var custEndRow = Math.min(custStartRow + 12, dashVals.length - 1);
  for (var cr = custStartRow; cr <= custEndRow; cr++) {
    var instName = String(dashVals[cr][dashLayout.custodyNameCol] || '').trim();
    if (!instName || instName.toUpperCase().indexOf('TOPLAM') === 0) break;
    if (!(instName in custodyMap)) {
      custodyMap[instName] = 0;
    }
  }

  var totalCustody = Object.keys(custodyMap).reduce(function(sum, k) {
    return sum + custodyMap[k];
  }, 0);

  var custodyRows = Object.keys(custodyMap)
    .map(function(inst) {
      return {
        institution: inst,
        value: custodyMap[inst],
        share: totalCustody > 0 ? custodyMap[inst] / totalCustody : 0
      };
    })
    .sort(function(a, b) { return b.value - a.value; });

  // 5. Varlık Sınıfı Dağılımı (hesaplanan gerçek toplamlar üzerinden)
  var sumFunds = funds.reduce(function(s, f) { return s + (Number(f.marketValue) || 0); }, 0);
  var sumGold = gold.reduce(function(s, g) { return s + (Number(g.value) || 0); }, 0);
  var sumFx = fx.reduce(function(s, x) { return s + (Number(x.value) || 0); }, 0);
  var sumCash = cash.reduce(function(s, c) { return s + (Number(c.amount) || 0); }, 0);
  var computedTotal = sumFunds + sumGold + sumFx + sumCash;

  var allocationRows = [
    { name: 'Fon', value: sumFunds, targetPct: targetPctByClass['fon'] !== undefined ? targetPctByClass['fon'] : null },
    { name: 'Altın', value: sumGold, targetPct: targetPctByClass['altın'] !== undefined ? targetPctByClass['altın'] : null },
    { name: 'Döviz', value: sumFx, targetPct: targetPctByClass['döviz'] !== undefined ? targetPctByClass['döviz'] : null },
    { name: 'Nakit TL', value: sumCash, targetPct: targetPctByClass['nakit tl'] !== undefined ? targetPctByClass['nakit tl'] : null }
  ].filter(function(a) { return a.value > 0; }).map(function(a) {
    a.currentPct = computedTotal > 0 ? a.value / computedTotal : 0;
    return a;
  });

  var usdRate = (marketInfo.usd > 20) ? marketInfo.usd : (liveRates && liveRates.usd ? liveRates.usd : 0);
  var eurRate = (marketInfo.eur > 20) ? marketInfo.eur : (liveRates && liveRates.eur ? liveRates.eur : 0);
  var gram24Price = resolveGram24Price_(gold);

  // 6. Son İşlemler (yumuşak silinenler hariç)
  var transactions = [];
  for (var i = txValsDisp.length - 1; i >= 0; i--) {
    var tRow = txValsDisp[i];
    if (!tRow[1] && !tRow[2] && !tRow[3]) continue;
    if (txAudit && tRow[txAudit.deleted - 1]) continue;
    var rawRow = txValsRaw[i + 1] || [];
    var rawQty = Number(rawRow[5]) || 0;
    var rawUnitPrice = Number(rawRow[6]) || 0;
    var rawTotalCost = Number(rawRow[7]) || (rawQty * rawUnitPrice) || 0;
    var rawDate = parseSheetDate_(rawRow[0]);
    var dateIso = rawDate ? Utilities.formatDate(rawDate, TZ, 'yyyy-MM-dd') : '';
    var createdAt = txAudit && rawRow[txAudit.created - 1] instanceof Date
      ? rawRow[txAudit.created - 1].toISOString()
      : '';
    transactions.push({
      rowNum: i + 2,
      id: tRow[txAudit.id - 1] || '',
      date: tRow[0] || '',
      dateIso: dateIso,
      assetClass: tRow[1] || '',
      code: tRow[2] || '',
      name: tRow[3] || '',
      type: tRow[4] || '',
      qty: tRow[5] || '0',
      unitPrice: tRow[6] || '-',
      totalCost: tRow[7] || '-',
      qtyNum: rawQty,
      unitPriceNum: rawUnitPrice,
      totalCostNum: rawTotalCost,
      createdAt: createdAt,
      institution: normalizeCustodyName(tRow[1], tRow[2], tRow[8]),
      notes: tRow[9] || ''
    });
  }

  // 7. Tarihçe
  var historyPoints = aggregateHistoryPoints_(readHistoryPoints_(histSheet));
  var history = historyPoints.map(function(p) {
    return {
      date: Utilities.formatDate(p.dt, TZ, 'dd.MM.yyyy HH:mm'),
      total: p.total,
      usdRate: p.usdRate || 0,
      gold: p.gold,
      funds: p.funds,
      fx: p.fx,
      cash: p.cash,
      netCashFlow: p.netCashFlow,
      organicReturn: p.organicReturn,
      fundMap: p.fundMap
    };
  });

  var institutionsList = Object.keys(custodyMap);

  return {
    totalValue: computedTotal > 0 ? computedTotal : totalCustody,
    ticker: { usd: usdRate, eur: eurRate, gram24: gram24Price },
    allocation: allocationRows,
    custody: custodyRows,
    institutions: institutionsList,
    funds: funds,
    fx: fx,
    gold: gold,
    cash: cash,
    transactions: transactions,
    transactionWarnings: transactionWarnings,
    history: history,
    updatedAt: Utilities.formatDate(new Date(), 'Europe/Istanbul', 'dd.MM.yyyy HH:mm')
  };
}

function addTransaction(tx, clientId) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error('LOCK_TIMEOUT');

  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(SHEET_NAMES.TRANSACTIONS);
    if (!sheet) throw new Error('MISSING_SHEET');

    var auditCols = ensureTransactionAuditColumns(sheet);
    var id = textValue_(clientId, 80).replace(/[^A-Za-z0-9_-]/g, '') || Utilities.getUuid();

    var lastRowBefore = findLastTxDataRow_(sheet);
    if (lastRowBefore > 1) {
      var existingIds = sheet.getRange(2, auditCols.id, lastRowBefore - 1, 1).getDisplayValues();
      for (var i = 0; i < existingIds.length; i++) {
        if (String(existingIds[i][0] || '').trim() === id) {
          return getPortfolioData();
        }
      }
    }

    var v = validateTransactionInput_(tx);
    validateTransactionBalances_(sheet, auditCols, v, null, id, new Date());
    var unitPriceCell = v.unitPrice === null ? '-' : v.unitPrice;
    var totalCost = v.unitPrice === null ? '-' : Math.round(v.qty * v.unitPrice * 100) / 100;

    var width = Math.max(TX_BASE_COLS, auditCols.id, auditCols.created, auditCols.deleted);
    var row = new Array(width).fill('');
    row[0] = v.date;
    row[1] = safeSheetText_(v.assetClass, 40);
    row[2] = safeSheetText_(v.code, 30);
    row[3] = safeSheetText_(v.name, 200);
    row[4] = safeSheetText_(v.type, 40);
    row[5] = v.qty;
    row[6] = unitPriceCell;
    row[7] = totalCost;
    row[8] = safeSheetText_(v.institution, 100);
    row[9] = safeSheetText_(v.notes || 'Mobil giriş', 500);
    row[auditCols.id - 1] = id;
    row[auditCols.created - 1] = new Date();
    row[auditCols.deleted - 1] = '';

    var targetRow = lastRowBefore + 1;
    if (targetRow > sheet.getMaxRows()) {
      sheet.insertRowsAfter(sheet.getMaxRows(), targetRow - sheet.getMaxRows());
    }
    sheet.getRange(targetRow, 1, 1, width).setValues([row]);
    appendAuditLog_('Ekle', {
      id: id,
      code: v.code,
      type: v.type,
      qty: v.qty,
      totalCost: totalCost
    });

    SpreadsheetApp.flush();
    return getPortfolioData();
  } finally {
    lock.releaseLock();
  }
}

function updateTransaction(rowNum, txId, tx) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error('LOCK_TIMEOUT');

  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(SHEET_NAMES.TRANSACTIONS);
    if (!sheet) throw new Error('MISSING_SHEET');

    var auditCols = ensureTransactionAuditColumns(sheet);
    var target = txId ? findTransactionRowById_(sheet, auditCols, txId) : 0;
    if (!target) target = Math.floor(Number(rowNum));

    var lastData = findLastTxDataRow_(sheet);
    if (!isFinite(target) || target < 2 || target > lastData) {
      throw new Error('INVALID_ROW');
    }

    var width = Math.max(TX_BASE_COLS, auditCols.id, auditCols.created, auditCols.deleted);
    var current = sheet.getRange(target, 1, 1, width).getValues()[0];
    if (!current[1] && !current[2] && !current[3]) throw new Error('INVALID_ROW');
    if (current[auditCols.deleted - 1]) throw new Error('INVALID_ROW');

    var v = validateTransactionInput_(tx);
    validateTransactionBalances_(
      sheet,
      auditCols,
      v,
      target,
      current[auditCols.id - 1] || txId,
      current[auditCols.created - 1]
    );
    var unitPriceCell = v.unitPrice === null ? '-' : v.unitPrice;
    var totalCost = v.unitPrice === null ? '-' : Math.round(v.qty * v.unitPrice * 100) / 100;

    var baseVals = [[
      v.date,
      safeSheetText_(v.assetClass, 40),
      safeSheetText_(v.code, 30),
      safeSheetText_(v.name, 200),
      safeSheetText_(v.type, 40),
      v.qty,
      unitPriceCell,
      totalCost,
      safeSheetText_(v.institution, 100),
      safeSheetText_(v.notes || '', 500)
    ]];
    sheet.getRange(target, 1, 1, TX_BASE_COLS).setValues(baseVals);

    if (!current[auditCols.id - 1]) {
      sheet.getRange(target, auditCols.id).setValue(txId || Utilities.getUuid());
    }

    appendAuditLog_('Güncelle', {
      row: target,
      id: current[auditCols.id - 1] || txId || '',
      code: v.code,
      type: v.type,
      qty: v.qty,
      totalCost: totalCost
    });

    SpreadsheetApp.flush();
    return getPortfolioData();
  } finally {
    lock.releaseLock();
  }
}

function deleteTransaction(rowNum, txId) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error('LOCK_TIMEOUT');

  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(SHEET_NAMES.TRANSACTIONS);
    if (!sheet) throw new Error('MISSING_SHEET');

    var auditCols = ensureTransactionAuditColumns(sheet);
    var target = txId ? findTransactionRowById_(sheet, auditCols, txId) : 0;
    if (!target) target = Math.floor(Number(rowNum));

    var lastData = findLastTxDataRow_(sheet);
    if (!isFinite(target) || target < 2 || target > lastData) {
      throw new Error('INVALID_ROW');
    }

    var width = Math.max(TX_BASE_COLS, auditCols.id, auditCols.created, auditCols.deleted);
    var current = sheet.getRange(target, 1, 1, width).getValues()[0];
    if (!current[1] && !current[2] && !current[3]) throw new Error('INVALID_ROW');
    if (current[auditCols.deleted - 1]) return getPortfolioData();

    sheet.getRange(target, auditCols.deleted).setValue(new Date());
    appendAuditLog_('Sil', {
      row: target,
      id: current[auditCols.id - 1] || '',
      code: current[2] || '',
      type: current[4] || ''
    });

    SpreadsheetApp.flush();
    return getPortfolioData();
  } finally {
    lock.releaseLock();
  }
}

/**
 * E-tablo formüllerini Türkiye yerel ayarına (;) ve mevcut satır/sütun yapısına göre onarır:
 * 1. İşlemler sayfasındaki boş satırların H kolonundaki önceden doldurulmuş formülleri temizler.
 * 2. Yatırım Fonları, Döviz & Altın & Nakit (toplam satırı dahil) ve Dashboard kurum dağılımı
 *    formüllerini Satış/Nakit Çıkışı düşecek ve Silinme kolonu dolu satırları yok sayacak şekilde günceller.
 */
function repairSheetFormulas() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var txSheet = ss.getSheetByName(SHEET_NAMES.TRANSACTIONS);
  var fundsSheet = ss.getSheetByName(SHEET_NAMES.FUNDS);
  var assetsSheet = ss.getSheetByName(SHEET_NAMES.ASSETS);
  var dashSheet = ss.getSheetByName(SHEET_NAMES.DASHBOARD);
  var histSheet = ss.getSheetByName(SHEET_NAMES.HISTORY);

  var delColLetter = 'M';

  // 1. İşlemler sayfası temizliği ve Silinme sütunu tespiti
  if (txSheet) {
    var auditCols = ensureTransactionAuditColumns(txSheet);
    delColLetter = colToLetter_(auditCols.deleted);
    var lastData = findLastTxDataRow_(txSheet);
    if (lastData >= 2) backfillTransactionIds_(txSheet, auditCols, lastData);
    var maxRow = txSheet.getLastRow();
    if (maxRow > lastData) {
      txSheet.getRange(lastData + 1, 8, maxRow - lastData, 1).clearContent();
    }
  }

  // 2. Yatırım Fonları sayfası
  if (fundsSheet) {
    var fundStartRow = findFundsStartRow_(fundsSheet);
    var fundRows = readDynamicSection(fundsSheet, fundStartRow, 11, ['TOPLAM', 'TOPLAM FON']);
    for (var i = 0; i < fundRows.length; i++) {
      var rNum = fundStartRow + i;
      var code = String(fundRows[i][0] || '').trim();
      if (!code) continue;

      fundsSheet.getRange(rNum, 3).setFormula(
        '=SUMIFS(\'İşlemler\'!$F:$F; \'İşlemler\'!$C:$C; A' + rNum + '; \'İşlemler\'!$B:$B; "Fon"; \'İşlemler\'!$E:$E; "Alış"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")' +
        '+SUMIFS(\'İşlemler\'!$F:$F; \'İşlemler\'!$C:$C; A' + rNum + '; \'İşlemler\'!$B:$B; "Fon"; \'İşlemler\'!$E:$E; "Mevcut Varlık"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")' +
        '-SUMIFS(\'İşlemler\'!$F:$F; \'İşlemler\'!$C:$C; A' + rNum + '; \'İşlemler\'!$B:$B; "Fon"; \'İşlemler\'!$E:$E; "Satış"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")'
      );
      fundsSheet.getRange(rNum, 5).setFormula(
        '=SUMIFS(\'İşlemler\'!$H:$H; \'İşlemler\'!$C:$C; A' + rNum + '; \'İşlemler\'!$B:$B; "Fon"; \'İşlemler\'!$E:$E; "Alış"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")' +
        '+SUMIFS(\'İşlemler\'!$H:$H; \'İşlemler\'!$C:$C; A' + rNum + '; \'İşlemler\'!$B:$B; "Fon"; \'İşlemler\'!$E:$E; "Mevcut Varlık"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")' +
        '-SUMIFS(\'İşlemler\'!$H:$H; \'İşlemler\'!$C:$C; A' + rNum + '; \'İşlemler\'!$B:$B; "Fon"; \'İşlemler\'!$E:$E; "Satış"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")'
      );
    }
  }

  // 3. Döviz & Altın & Nakit sayfası
  if (assetsSheet) {
    var vals = assetsSheet.getDataRange().getValues();

    var fxIdx = findSectionStartIndexInMatrix(vals, 'döviz', 3);
    var fxRows = readDynamicSectionFromMatrix(vals, fxIdx, ['TOPLAM', 'TOPLAM DÖVİZ', 'ALTIN', 'ALTIN & KIYMETLİ MADENLER', 'KURUM / PLATFORM']);
    for (var fi = 0; fi < fxRows.length; fi++) {
      var fr = fxIdx + 1 + fi;
      if (!String(fxRows[fi][0] || '').trim()) continue;
      assetsSheet.getRange(fr, 3).setFormula(
        '=SUMIFS(\'İşlemler\'!$F:$F; \'İşlemler\'!$C:$C; A' + fr + '; \'İşlemler\'!$B:$B; "Döviz"; \'İşlemler\'!$E:$E; "Alış"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")' +
        '+SUMIFS(\'İşlemler\'!$F:$F; \'İşlemler\'!$C:$C; A' + fr + '; \'İşlemler\'!$B:$B; "Döviz"; \'İşlemler\'!$E:$E; "Mevcut Varlık"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")' +
        '-SUMIFS(\'İşlemler\'!$F:$F; \'İşlemler\'!$C:$C; A' + fr + '; \'İşlemler\'!$B:$B; "Döviz"; \'İşlemler\'!$E:$E; "Satış"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")'
      );
    }

    var goldIdx = findSectionStartIndexInMatrix(vals, 'altın', 14);
    var goldRows = readDynamicSectionFromMatrix(vals, goldIdx, ['TOPLAM', 'TOPLAM ALTIN', 'NAKİT', 'NAKİT TL']);
    for (var gi = 0; gi < goldRows.length; gi++) {
      var gr = goldIdx + 1 + gi;
      if (!String(goldRows[gi][0] || '').trim()) continue;
      assetsSheet.getRange(gr, 3).setFormula(
        '=SUMIFS(\'İşlemler\'!$F:$F; \'İşlemler\'!$C:$C; A' + gr + '; \'İşlemler\'!$B:$B; "Altın"; \'İşlemler\'!$E:$E; "Alış"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")' +
        '+SUMIFS(\'İşlemler\'!$F:$F; \'İşlemler\'!$C:$C; A' + gr + '; \'İşlemler\'!$B:$B; "Altın"; \'İşlemler\'!$E:$E; "Mevcut Varlık"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")' +
        '-SUMIFS(\'İşlemler\'!$F:$F; \'İşlemler\'!$C:$C; A' + gr + '; \'İşlemler\'!$B:$B; "Altın"; \'İşlemler\'!$E:$E; "Satış"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")'
      );
    }

    var cashIdx = findSectionStartIndexInMatrix(vals, 'nakit', 26);
    var cashRows = readDynamicSectionFromMatrix(vals, cashIdx, ['TOPLAM', 'TOPLAM NAKİT', 'TOPLAM NAKİT TL']);
    for (var ci = 0; ci < cashRows.length; ci++) {
      var cr = cashIdx + 1 + ci;
      if (!String(cashRows[ci][0] || '').trim()) continue;
      assetsSheet.getRange(cr, 3).setFormula(
        '=SUMIFS(\'İşlemler\'!$F:$F; \'İşlemler\'!$B:$B; "Nakit TL"; \'İşlemler\'!$I:$I; A' + cr + '; \'İşlemler\'!$E:$E; "Nakit Girişi"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")' +
        '+SUMIFS(\'İşlemler\'!$F:$F; \'İşlemler\'!$B:$B; "Nakit TL"; \'İşlemler\'!$I:$I; A' + cr + '; \'İşlemler\'!$E:$E; "Mevcut Varlık"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")' +
        '-SUMIFS(\'İşlemler\'!$F:$F; \'İşlemler\'!$B:$B; "Nakit TL"; \'İşlemler\'!$I:$I; A' + cr + '; \'İşlemler\'!$E:$E; "Nakit Çıkışı"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")'
      );
    }
    if (cashRows.length > 0) {
      var cashFirstRow = cashIdx + 1;
      var cashLastRow = cashIdx + cashRows.length;
      var cashTotalRow = cashLastRow + 1;
      if (cashTotalRow <= vals.length && String(vals[cashTotalRow - 1][0] || '').trim().toUpperCase().indexOf('TOPLAM') === 0) {
        assetsSheet.getRange(cashTotalRow, 3).setFormula('=SUM(C' + cashFirstRow + ':C' + cashLastRow + ')');
      }
    }
  }

  // 4. Dashboard Kurum Dağılımı (başlık ve kurum sütununu dinamik tespit eder)
  if (dashSheet) {
    var dVals = dashSheet.getDataRange().getValues();
    var dashLayout = parseDashboardLayout_(dVals);
    if (dashLayout.custodyHeaderRow >= 0) {
      var nameColIdx = dashLayout.custodyNameCol;
      var valColNum = dashLayout.custodyValCol + 1;
      var nameColLetter = colToLetter_(nameColIdx + 1);
      for (var dr = dashLayout.custodyHeaderRow + 1; dr < dVals.length; dr++) {
        var instName = String(dVals[dr][nameColIdx] || '').trim();
        if (!instName || instName.toUpperCase().indexOf('TOPLAM') === 0) break;
        var sheetRow = dr + 1;
        dashSheet.getRange(sheetRow, valColNum).setFormula(
          '=SUMIFS(\'İşlemler\'!$H:$H; \'İşlemler\'!$I:$I; ' + nameColLetter + sheetRow + '; \'İşlemler\'!$E:$E; "Alış"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")' +
          '+SUMIFS(\'İşlemler\'!$H:$H; \'İşlemler\'!$I:$I; ' + nameColLetter + sheetRow + '; \'İşlemler\'!$E:$E; "Mevcut Varlık"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")' +
          '+SUMIFS(\'İşlemler\'!$H:$H; \'İşlemler\'!$I:$I; ' + nameColLetter + sheetRow + '; \'İşlemler\'!$E:$E; "Nakit Girişi"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")' +
          '-SUMIFS(\'İşlemler\'!$H:$H; \'İşlemler\'!$I:$I; ' + nameColLetter + sheetRow + '; \'İşlemler\'!$E:$E; "Satış"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")' +
          '-SUMIFS(\'İşlemler\'!$H:$H; \'İşlemler\'!$I:$I; ' + nameColLetter + sheetRow + '; \'İşlemler\'!$E:$E; "Nakit Çıkışı"; \'İşlemler\'!$' + delColLetter + ':$' + delColLetter + '; "")'
        );
      }
    }
  }

  if (histSheet && histSheet.getLastRow() >= 1) {
    if (!String(histSheet.getRange(1, 3).getDisplayValue() || '').trim()) {
      histSheet.getRange(1, 3).setValue('USD/TRY');
    }
  }

  SpreadsheetApp.flush();
}

function installTriggers() {
  var triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function(t) {
    if (t.getHandlerFunction() === 'portfolioHistory') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('portfolioHistory')
    .timeBased()
    .everyMinutes(15)
    .create();
  Logger.log('portfolioHistory tetikleyicisi 15 dakikada bir olacak şekilde kuruldu.');
}

function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('Portföy')
      .addItem('Kurları Şimdi Güncelle', 'refreshMarketRatesNow')
      .addItem('Snapshot Al', 'takeManualSnapshot')
      .addItem('Tablo Formüllerini Onar', 'repairSheetFormulas')
      .addItem('Tetikleyiciyi Kur', 'installTriggers')
      .addToUi();
  } catch (e) {}
}

function refreshMarketRatesNow() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  getLiveRatesWithFallback(ss, true, null);
  SpreadsheetApp.flush();
}