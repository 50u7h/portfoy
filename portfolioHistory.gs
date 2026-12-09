/**
 * Portföy Takip Sistemi - Google Apps Script Backend (v2.3.2)
 *
 * Güvenlik ve veri bütünlüğü iyileştirmeleri (v2.3):
 * 1. Token yalnızca ScriptProperties ('PF_API_TOKEN') üzerinden, sabit zamanlı karşılaştırmayla doğrulanır.
 * 2. Yazma işlemleri yalnızca POST gövdesiyle kabul edilir; GET üzerinden yazma reddedilir.
 * 3. İşlem kayıtları doğrulanır, formül enjeksiyonuna karşı temizlenir, istemci kimliğiyle tekilleştirilir.
 * 4. İşlem satırları yumuşak silinir (audit kolonları) ve işlem günlüğü tutulur.
 * 5. Piyasa verilerindeki formüller asla statik değerle ezilmez; bozuk formüller yalnızca raporlanır.
 * 6. Nakit akışı, işlemin kayıt zamanı (createdAt) üzerinden hesaplanır; aynı gün girilen işlemler kaçmaz.
 * 7. Tarihçe, 400 satırla sınırlanmaz; eski kayıtlar günlük olarak toplanarak 1Y/ALL grafikleri korunur.
 * 8. Tarihçe günde 8-12 kayıtla sınırlanır: 2 saatlik dilimlerde en az bir kayıt,
 *    anlamlı değişimde en fazla 4 ek kayıt; hafta sonu günde 1, gece 0.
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
const MAX_TRANSACTIONS_IN_RESPONSE = 300;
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
  if (!s) return null;
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    // Öğlen 12:00: saat dilimi kaynaklı gün kaymalarını önler.
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
  }
  var d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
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

function endOfDay_(date) {
  var d = new Date(date.getTime());
  d.setHours(23, 59, 59, 999);
  return d;
}

function readHistoryPoints_(histSheet) {
  var histLast = histSheet.getLastRow();
  if (histLast < 2) return [];

  var startRow = Math.max(2, histLast - MAX_HISTORY_ROWS_TO_READ + 1);
  var values = histSheet.getRange(startRow, 1, histLast - startRow + 1, 10).getValues();
  var points = [];

  values.forEach(function(r) {
    var dt = parseSheetDate_(r[0]);
    if (!dt) return;
    var total = Number(r[1]) || 0;
    if (total <= 0) return;

    var fundsObj = null;
    if (r[9]) {
      try { fundsObj = JSON.parse(String(r[9])); } catch (err) { fundsObj = null; }
    }

    points.push({
      dt: dt,
      total: total,
      gold: Number(r[3]) || 0,
      funds: Number(r[4]) || 0,
      fx: Number(r[5]) || 0,
      cash: Number(r[6]) || 0,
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

  var dateObj = parseInputDate_(tx.date) || new Date();
  var minDate = new Date(2000, 0, 1);
  var maxDate = new Date(Date.now() + 36 * 3600 * 1000);
  if (dateObj < minDate || dateObj > maxDate) throw new Error('INVALID_DATE');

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

  // Aday kolonları tek okumada kontrol et: her aday için ayrı getRange çağrısı yapmayız.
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
 * Kullanım: Kendi token'ınızı tırnak içine yazıp bu fonksiyonu bir kez çalıştırın, ardından anahtarı koddan silebilirsiniz.
 */
function setupScriptProperties() {
  var props = PropertiesService.getScriptProperties();
  var existing = props.getProperty('PF_API_TOKEN');
  if (!existing) {
    // İlk kurulumda kendi token'ınızı aşağıya yazıp Çalıştır'a basın:
    var initialToken = 'BURAYA_KENDI_API_TOKENINIZI_YAZIN';
    if (initialToken && initialToken !== 'BURAYA_KENDI_API_TOKENINIZI_YAZIN') {
      props.setProperty('PF_API_TOKEN', initialToken.trim());
      Logger.log('PF_API_TOKEN başarıyla kasaya kaydedildi.');
    } else {
      Logger.log('UYARI: PF_API_TOKEN tanımlı değil. Lütfen initialToken alanına anahtarınızı girip tekrar çalıştırın.');
    }
  } else {
    Logger.log('PF_API_TOKEN zaten tanımlı ve aktif.');
  }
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
          // Aynı satırda sağdaki ilk sayısal/kur değerini bul
          for (var sc = c + 1; sc < values[r].length; sc++) {
            var rawVal = values[r][sc];
            var numVal = Number(rawVal);
            var isErr = (typeof rawVal === 'string' && rawVal.indexOf('#') === 0);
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

  // Geriye dönük uyumluluk: Dinamik bulunamazsa D12/D13/D14 fallback kontrolü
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
 * Canlı kurları önbellekli olarak çeker ve gerekirse Piyasa Verileri sayfasını dinamik hücre koordinatlarıyla günceller.
 */
function getLiveRatesWithFallback(ss, forceSheetUpdate, preParsedMarket) {
  var cache = CacheService.getScriptCache();
  var cachedJson = cache.get('live_fx_rates_v2');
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
          var eurTry = json.rates.EUR ? (usdTry / Number(json.rates.EUR)) : null;
          var gbpTry = json.rates.GBP ? (usdTry / Number(json.rates.GBP)) : null;
          rates = {
            usd: usdTry,
            eur: eurTry,
            gbp: gbpTry,
            ts: Date.now()
          };
          cache.put('live_fx_rates_v2', JSON.stringify(rates), 300); // 5 dk önbellek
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
            // Formül varsa asla statik değerle ezme. Bozuksa frontend canlı kur ile devam eder.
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

/**
 * Dinamik Blok Okuyucu: Belirtilen başlık satırından sonraki verileri "TOPLAM" veya boş blok gelene kadar okur.
 */
function readDynamicSection(sheet, startRow, numCols, stopKeywords) {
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

/**
 * Bellek içi matristen bölüm başlangıç satırını (0-indexed) bulur.
 */
function findSectionStartIndexInMatrix(matrix, headerKeyword, defaultZeroIdx) {
  var maxSearch = Math.min(matrix.length, 60);
  var target = String(headerKeyword || '').toLowerCase();
  for (var i = 0; i < maxSearch; i++) {
    var val = String(matrix[i][0] || '').trim().toLowerCase();
    if (val === target || val.indexOf(target) === 0) {
      for (var j = i + 1; j < Math.min(i + 4, matrix.length); j++) {
        var subVal = String(matrix[j][0] || '').trim();
        if (subVal && subVal.toLowerCase() !== 'kod' && subVal.toLowerCase() !== 'kurum' && subVal.toLowerCase() !== 'varlık') {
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

/**
 * Arka arkaya veri hatası oluşursa e-posta ile tek seferlik uyarı gönderir.
 */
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

/*
 * Tarihçe kayıt sıklığı politikası (günde 8-12 kayıt):
 * - Hafta içi 08:00-23:59 arası 2 saatlik dilimlerin her birinde en az bir kayıt.
 * - Aynı dilimde anlamlı hareket varsa ve son kayıttan en az 60 dk geçtiyse
 *   günde en fazla 4 ek kayıt.
 * - Günün ilk kaydı her zaman; hafta sonu yalnızca ilk kayıt.
 * - 00:00-07:59 arasında kayıt yok.
 */

/**
 * Son Tarihçe satırlarını analiz eder: bugünkü kayıt sayısı, dolu 2 saatlik
 * dilimler ve kullanılan ek kayıt hakkı. Test edilebilir saf fonksiyondur.
 */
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

/**
 * Snapshot yazılıp yazılmayacağına karar verir. Test edilebilir saf fonksiyondur.
 */
function shouldWriteHistorySnapshot_(ctx) {
  if (ctx.isFirstRecordToday) return true;
  if (ctx.isWeekend) return false;
  if (ctx.todayCount >= HISTORY_DAILY_CAP) return false;
  if (ctx.elapsedMinutes < HISTORY_MIN_GAP_MINUTES) return false;

  // İçinde henüz kayıt olmayan 2 saatlik dilim: değişim olmasa da yaz.
  if (!ctx.bucketCovered) return true;

  // Dilim doluysa yalnızca anlamlı değişimde ve ek kayıt hakkı varsa yaz.
  if (ctx.extrasToday >= HISTORY_MAX_EXTRA_SNAPSHOTS) return false;

  var prevTotal = Math.abs(Number(ctx.prevTotal) || 0);
  var prevFund = Math.abs(Number(ctx.prevFund) || 0);
  var totalDiff = Math.abs((Number(ctx.total) || 0) - (Number(ctx.prevTotal) || 0));
  var fundDiff = Math.abs((Number(ctx.fund) || 0) - (Number(ctx.prevFund) || 0));
  var totalThreshold = Math.max(HISTORY_TOTAL_MIN_DIFF, prevTotal * HISTORY_CHANGE_PCT);
  var fundThreshold = Math.max(HISTORY_FUND_MIN_DIFF, prevFund * HISTORY_CHANGE_PCT);

  return totalDiff >= totalThreshold || fundDiff >= fundThreshold;
}

function portfolioHistory() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return;

  try {
    var date = new Date();
    var tz = 'Europe/Istanbul';
    var hour = Number(Utilities.formatDate(date, tz, 'H'));
    var dayOfWeek = Number(Utilities.formatDate(date, tz, 'u'));
    var todayStr = Utilities.formatDate(date, tz, 'yyyy-MM-dd');

    if (hour < 8) return;

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    getLiveRatesWithFallback(ss, true, null);

    var dash = ss.getSheetByName(SHEET_NAMES.DASHBOARD);
    var fundsSheet = ss.getSheetByName(SHEET_NAMES.FUNDS);
    var hist = ss.getSheetByName(SHEET_NAMES.HISTORY);
    var txSheet = ss.getSheetByName(SHEET_NAMES.TRANSACTIONS);

    var dashVals = dash.getDataRange().getValues();
    var fon = 0, altin = 0, doviz = 0, tl = 0;

    for (var r = 9; r <= Math.min(15, dashVals.length - 1); r++) {
      var name = String(dashVals[r][1] || '').trim().toLowerCase();
      var val = Number(dashVals[r][2]) || 0;
      if (!name || name === 'toplam') continue;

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
    trackHealthAndAlert(true, '');

    var lastRow = hist.getLastRow();
    var tailRows = [];
    var prevDate = null;
    var prevTotal = 0;
    var prevFon = 0;

    if (lastRow > 1) {
      var tailStart = Math.max(2, lastRow - HISTORY_TAIL_ROWS + 1);
      tailRows = hist.getRange(tailStart, 1, lastRow - tailStart + 1, 5).getValues();
      var lastSnapshot = tailRows[tailRows.length - 1];
      prevDate = parseSheetDate_(lastSnapshot[0]);
      prevTotal = Number(lastSnapshot[1]) || toplam;
      prevFon = Number(lastSnapshot[4]) || 0;
    }

    var todayStats = analyzeHistoryTail_(tailRows, tz, todayStr);
    var elapsedMinutes = prevDate ? (date.getTime() - prevDate.getTime()) / 60000 : Infinity;
    var currentBucket = Math.floor((hour - HISTORY_START_HOUR) / HISTORY_BUCKET_HOURS);

    if (!shouldWriteHistorySnapshot_({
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

    var fundRows = readDynamicSection(fundsSheet, 4, 11, ['TOPLAM', 'TOPLAM FON']);
    var fundSnap = {};
    fundRows.forEach(function(row) {
      var code = String(row[0] || '').trim().toUpperCase();
      var val = Number(row[6]) || 0;
      if (code && val > 0) {
        fundSnap[code] = Math.round(val * 100) / 100;
      }
    });

    var netCashFlow = 0;
    var txLastRow = txSheet.getLastRow();
    if (txLastRow > 1 && prevDate) {
      var auditCols = ensureTransactionAuditColumns(txSheet);
      var readCols = Math.max(TX_BASE_COLS, auditCols.id, auditCols.created, auditCols.deleted);
      var txData = txSheet.getRange(2, 1, txLastRow - 1, readCols).getValues();
      txData.forEach(function(row) {
        if (row[auditCols.deleted - 1]) return;
        var txType = String(row[4] || '').trim();
        if (txType !== 'Nakit Girişi' && txType !== 'Nakit Çıkışı') return;

        var amount = Math.abs(Number(row[7]) || Number(row[5]) || 0);
        if (!amount) return;

        var valueDate = parseSheetDate_(row[0]);
        // Kayıt zamanı varsa onu kullan: aynı gün snapshot sonrası girilen işlem kaçmaz.
        // Eski kayıtlarda createdAt yoksa değer tarihini gün sonu kabul et.
        var recordedAt = parseSheetDate_(row[auditCols.created - 1]);
        var eventAt = recordedAt || (valueDate ? endOfDay_(valueDate) : null);
        if (!eventAt) return;

        if (eventAt > prevDate && eventAt <= date) {
          if (txType === 'Nakit Girişi') netCashFlow += amount;
          else netCashFlow -= amount;
        }
      });
    }

    var organicReturn = prevTotal > 0 ? ((toplam - prevTotal) - netCashFlow) : 0;
    hist.appendRow([
      date,
      toplam,
      '',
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

    if (action === 'delete') {
      var rowNum = postBody && postBody.rowNum;
      if (!rowNum) return jsonError('MISSING_ROW_NUM', 'Silinecek satır belirtilmedi.');
      return jsonOk(deleteTransaction(Number(rowNum)));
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
 * İşlemler sayfasından ağırlıklı ortalama maliyet ve son bilinen saklama kurumunu çıkarır.
 */
function analyzeTransactionsMeta(txValues, auditCols) {
  var costMap = {};
  var custodyByCode = {};
  if (!txValues || txValues.length < 2) return { costMap: costMap, custodyByCode: custodyByCode };

  for (var i = 1; i < txValues.length; i++) {
    var r = txValues[i];
    if (auditCols && r[auditCols.deleted - 1]) continue;
    var cls = String(r[1] || '').trim().toLowerCase();
    var code = String(r[2] || '').trim().toUpperCase();
    var type = String(r[4] || '').trim();
    var qty = Number(r[5]) || 0;
    var unitPrice = Number(r[6]) || 0;
    var totalCost = Number(r[7]) || (unitPrice > 0 ? qty * unitPrice : 0);
    var inst = String(r[8] || '').trim();

    if (code && inst && inst !== '-') {
      custodyByCode[code] = inst;
    }

    if (cls !== 'döviz' && cls !== 'doviz' && cls !== 'altın' && cls !== 'altin') continue;
    if (!code || qty <= 0) continue;
    if (!costMap[code]) costMap[code] = { qty: 0, totalCost: 0 };

    if (type === 'Alış' || type === 'Mevcut Varlık') {
      if (totalCost > 0) {
        costMap[code].qty += qty;
        costMap[code].totalCost += totalCost;
      }
    } else if (type === 'Satış') {
      if (costMap[code].qty > 0) {
        var avg = costMap[code].totalCost / costMap[code].qty;
        costMap[code].qty = Math.max(0, costMap[code].qty - qty);
        costMap[code].totalCost = Math.max(0, costMap[code].totalCost - qty * avg);
      }
    }
  }

  return { costMap: costMap, custodyByCode: custodyByCode };
}

function getPortfolioData() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  var dash = ss.getSheetByName(SHEET_NAMES.DASHBOARD);
  var fundsSheet = ss.getSheetByName(SHEET_NAMES.FUNDS);
  var assetsSheet = ss.getSheetByName(SHEET_NAMES.ASSETS);
  var histSheet = ss.getSheetByName(SHEET_NAMES.HISTORY);
  var txSheet = ss.getSheetByName(SHEET_NAMES.TRANSACTIONS);
  var marketSheet = ss.getSheetByName(SHEET_NAMES.MARKET);

  // Toplu okuma (Bulk Read I/O optimizasyonu)
  var dashVals = dash.getDataRange().getValues();
  var assetsVals = assetsSheet.getDataRange().getValues();
  var marketInfo = parseMarketSheetData(marketSheet);
  var liveRates = getLiveRatesWithFallback(ss, false, marketInfo);

  var txLast = txSheet.getLastRow();
  var txAudit = ensureTransactionAuditColumns(txSheet);
  var txReadCols = Math.max(TX_BASE_COLS, txAudit.id, txAudit.created, txAudit.deleted);
  var txValsRaw = txLast >= 1 ? txSheet.getRange(1, 1, txLast, txReadCols).getValues() : [];
  var txValsDisp = txLast >= 2 ? txSheet.getRange(2, 1, txLast - 1, txReadCols).getDisplayValues() : [];

  var txMeta = analyzeTransactionsMeta(txValsRaw, txAudit);
  var costMap = txMeta.costMap;
  var custodyByCode = txMeta.custodyByCode;

  // 1. Varlık Dağılımı ve Hedef Oranlar (B10:I16 -> 0-indexed satır 9..15)
  var allocationRows = [];
  for (var dr = 9; dr <= Math.min(15, dashVals.length - 1); dr++) {
    var row = dashVals[dr];
    var nm = String(row[1] || '').trim();
    var val = Number(row[2]) || 0;
    if (!nm || nm.toUpperCase() === 'TOPLAM' || val <= 0) continue;

    // Hedef yüzde sütununu dinamik tespit et (D, E veya F sütunlarında 0 < x <= 1 arası hedef oran varsa)
    var targetPct = null;
    for (var tc = 4; tc <= Math.min(8, row.length - 1); tc++) {
      var cand = row[tc];
      if (typeof cand === 'number' && cand > 0 && cand <= 1) {
        targetPct = cand;
        break;
      }
    }

    allocationRows.push({
      name: nm,
      value: val,
      currentPct: Number(row[3]) || 0,
      targetPct: targetPct
    });
  }

  // 2. Yatırım Fonları
  var rawFundRows = readDynamicSection(fundsSheet, 4, 11, ['TOPLAM', 'TOPLAM FON']);
  var funds = rawFundRows
    .filter(function(r) { return String(r[0] || '').trim() !== '' && Number(r[2]) > 0; })
    .map(function(r) {
      var code = String(r[0] || '').trim().toUpperCase();
      var inst = custodyByCode[code] || normalizeCustodyName('Fon', code, '');
      return {
        code: code,
        name: String(r[1] || '').trim(),
        lots: Number(r[2]) || 0,
        avgCost: Number(r[3]) || 0,
        totalCost: Number(r[4]) || 0,
        price: Number(r[5]) || 0,
        marketValue: Number(r[6]) || 0,
        pnl: Number(r[7]) || 0,
        pnlPct: Number(r[8]) || 0,
        institution: inst
      };
    });

  // 3. Döviz, Altın ve Nakit (Bellek içi matris üzerinden)
  var fxStartIdx = findSectionStartIndexInMatrix(assetsVals, 'döviz', 3);
  var rawFxRows = readDynamicSectionFromMatrix(assetsVals, fxStartIdx, ['TOPLAM', 'TOPLAM DÖVİZ', 'ALTIN', 'ALTIN & KIYMETLİ MADENLER']);
  var fx = rawFxRows
    .filter(function(r) { return Number(r[2]) > 0; })
    .map(function(r) {
      var code = String(r[0] || '').trim().toUpperCase();
      var amount = Number(r[2]) || 0;
      var sheetRate = Number(r[3]) || 0;
      var rate = sheetRate > 0 ? sheetRate : (code === 'USD' && liveRates ? liveRates.usd : (code === 'EUR' && liveRates ? liveRates.eur : 0));
      var value = sheetRate > 0 ? (Number(r[4]) || amount * rate) : (amount * rate);

      var avgCost = 0;
      if (costMap[code] && costMap[code].qty > 0) {
        avgCost = costMap[code].totalCost / costMap[code].qty;
      }
      // Maliyet bilgisi yoksa uydurma bir değer kullanılmaz; kâr/zarar "bilinmiyor" kalır.

      var totalCost = avgCost > 0 ? avgCost * amount : 0;
      var pnl = avgCost > 0 ? (value - totalCost) : null;
      var pnlPct = totalCost > 0 ? (pnl / totalCost) : null;
      var inst = custodyByCode[code] || normalizeCustodyName('Döviz', code, '');

      return {
        code: code,
        name: String(r[1] || '').trim(),
        amount: amount,
        rate: rate,
        value: value,
        avgCost: avgCost > 0 ? avgCost : null,
        totalCost: totalCost > 0 ? totalCost : null,
        pnl: pnl,
        pnlPct: pnlPct,
        institution: inst
      };
    });

  var goldStartIdx = findSectionStartIndexInMatrix(assetsVals, 'altın', 16);
  var rawGoldRows = readDynamicSectionFromMatrix(assetsVals, goldStartIdx, ['TOPLAM', 'TOPLAM ALTIN', 'NAKİT', 'NAKİT TL']);
  var gold = rawGoldRows
    .filter(function(r) { return Number(r[2]) > 0; })
    .map(function(r) {
      var code = String(r[0] || '').trim();
      var codeUpper = code.toUpperCase();
      var amount = Number(r[2]) || 0;
      var price = Number(r[3]) || 0;
      var value = Number(r[4]) || 0;

      var avgCost = (costMap[codeUpper] && costMap[codeUpper].qty > 0)
        ? (costMap[codeUpper].totalCost / costMap[codeUpper].qty)
        : 0;
      var totalCost = avgCost > 0 ? avgCost * amount : 0;
      var pnl = avgCost > 0 ? (value - totalCost) : null;
      var pnlPct = totalCost > 0 ? (pnl / totalCost) : null;
      var inst = custodyByCode[codeUpper] || normalizeCustodyName('Altın', codeUpper, '');

      return {
        code: code,
        name: String(r[1] || '').trim(),
        amount: amount,
        price: price,
        value: value,
        avgCost: avgCost > 0 ? avgCost : null,
        totalCost: totalCost > 0 ? totalCost : null,
        pnl: pnl,
        pnlPct: pnlPct,
        institution: inst
      };
    });

  var cashStartIdx = findSectionStartIndexInMatrix(assetsVals, 'nakit', 26);
  var rawCashRows = readDynamicSectionFromMatrix(assetsVals, cashStartIdx, ['TOPLAM', 'TOPLAM NAKİT']);
  var cash = rawCashRows
    .filter(function(r) { return r[0] && Number(r[2]) > 0; })
    .map(function(r) {
      return { institution: String(r[0] || '').trim(), amount: Number(r[2]) || 0 };
    });

  // 4. Dinamik Saklama Yeri Dağılımı
  var custodyMap = {
    'İş Bankası': 0,
    'Fiziki/Diğer': 0
  };
  var addCustody = function(inst, val) {
    var key = (inst && String(inst).trim()) ? String(inst).trim() : 'Fiziki/Diğer';
    custodyMap[key] = (custodyMap[key] || 0) + (Number(val) || 0);
  };

  funds.forEach(function(f) { addCustody(f.institution, f.marketValue); });
  gold.forEach(function(g) { addCustody(g.institution, g.value); });
  fx.forEach(function(x) { addCustody(x.institution, x.value); });
  cash.forEach(function(c) { addCustody(c.institution, c.amount); });

  for (var cr = 17; cr <= Math.min(27, dashVals.length - 1); cr++) {
    var instName = String(dashVals[cr][1] || '').trim();
    if (instName && instName.toUpperCase() !== 'TOPLAM' && !(instName in custodyMap)) {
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

  var usdRate = (marketInfo.usd > 20) ? marketInfo.usd : (liveRates && liveRates.usd ? liveRates.usd : 0);
  var eurRate = (marketInfo.eur > 20) ? marketInfo.eur : (liveRates && liveRates.eur ? liveRates.eur : 0);
  var gram24Price = gold.length > 0 ? gold[0].price : 0;

  // 5. Son İşlemler (yumuşak silinenler hariç)
  var transactions = [];
  for (var i = txValsDisp.length - 1; i >= 0; i--) {
    var tRow = txValsDisp[i];
    if (!tRow[1] && !tRow[2] && !tRow[3]) continue;
    if (txAudit && tRow[txAudit.deleted - 1]) continue;
    var rawRow = txValsRaw[i + 1] || [];
    var rawQty = Number(rawRow[5]) || 0;
    var rawUnitPrice = Number(rawRow[6]) || 0;
    var rawTotalCost = Number(rawRow[7]) || (rawQty * rawUnitPrice) || 0;
    var createdAt = txAudit && rawRow[txAudit.created - 1] instanceof Date
      ? rawRow[txAudit.created - 1].toISOString()
      : '';
    transactions.push({
      rowNum: i + 2,
      id: tRow[txAudit.id - 1] || '',
      date: tRow[0] || '',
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
    if (transactions.length >= MAX_TRANSACTIONS_IN_RESPONSE) break;
  }

  // 6. Tarihçe: eski kayıtlar günlük/haftalık toplanır; 400 satır sınırı yoktur.
  var historyPoints = aggregateHistoryPoints_(readHistoryPoints_(histSheet));
  var history = historyPoints.map(function(p) {
    return {
      date: Utilities.formatDate(p.dt, TZ, 'dd.MM.yyyy HH:mm'),
      total: p.total,
      gold: p.gold,
      funds: p.funds,
      fx: p.fx,
      cash: p.cash,
      netCashFlow: p.netCashFlow,
      organicReturn: p.organicReturn,
      fundMap: p.fundMap
    };
  });

  var dashTotal = (dashVals.length >= 5 && dashVals[4].length >= 2) ? Number(dashVals[4][1]) : 0;

  return {
    totalValue: dashTotal || totalCustody,
    ticker: { usd: usdRate, eur: eurRate, gram24: gram24Price },
    allocation: allocationRows,
    custody: custodyRows,
    funds: funds,
    fx: fx,
    gold: gold,
    cash: cash,
    transactions: transactions,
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

    // Tekilleştirme: aynı istemci kimliğiyle gelen tekrar denemeler ikinci kez yazılmaz.
    var lastRowBefore = sheet.getLastRow();
    if (lastRowBefore > 1) {
      var existingIds = sheet.getRange(2, auditCols.id, lastRowBefore - 1, 1).getDisplayValues();
      for (var i = 0; i < existingIds.length; i++) {
        if (String(existingIds[i][0] || '').trim() === id) {
          return getPortfolioData();
        }
      }
    }

    var v = validateTransactionInput_(tx);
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

    var targetRow = sheet.getLastRow() + 1;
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

function deleteTransaction(rowNum) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error('LOCK_TIMEOUT');

  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(SHEET_NAMES.TRANSACTIONS);
    if (!sheet) throw new Error('MISSING_SHEET');

    var target = Math.floor(Number(rowNum));
    if (!isFinite(target) || target < 2 || target > sheet.getLastRow()) {
      throw new Error('INVALID_ROW');
    }

    var auditCols = ensureTransactionAuditColumns(sheet);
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
 * Zaman tabanlı tetikleyiciyi kurar (15 dakikada bir çalışır; akıllı snapshot
 * fonksiyonu hangi kayıtların yazılacağına kendi karar verir).
 */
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

/** E-tablo menüsüne hızlı işlemler ekler. */
function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('Portföy')
      .addItem('Kurları Şimdi Güncelle', 'refreshMarketRatesNow')
      .addItem('Snapshot Al', 'portfolioHistory')
      .addItem('Tetikleyiciyi Kur', 'installTriggers')
      .addToUi();
  } catch (e) {}
}

/** Menüden çağrılır: canlı kurları çeker, formüllere dokunmadan statik hücreleri günceller. */
function refreshMarketRatesNow() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  getLiveRatesWithFallback(ss, true, null);
  SpreadsheetApp.flush();
}
