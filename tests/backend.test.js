const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const source = fs.readFileSync(path.join(__dirname, '..', 'portfolioHistory.gs'), 'utf8');

function formatDateStub(dt, tz, fmt) {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  if (fmt === 'yyyy-MM-dd') return `${y}-${m}-${d}`;
  if (fmt === 'yyyy-ww') return `${y}-${Math.ceil(dt.getUTCDate() / 7)}`;
  if (fmt === 'H') return String(dt.getUTCHours());
  if (fmt === 'u') return String(dt.getUTCDay() || 7);
  if (fmt === 'dd.MM.yyyy HH:mm') return `${d}.${m}.${y} 00:00`;
  return `${d}.${m}.${y}`;
}

const context = {
  console,
  Date,
  Math,
  JSON,
  isFinite,
  isNaN,
  Number,
  String,
  Object,
  Array,
  Utilities: {
    DigestAlgorithm: { SHA_256: 'SHA_256' },
    computeDigest: (alg, value) => Array.from(crypto.createHash('sha256').update(String(value)).digest()),
    formatDate: formatDateStub,
    getUuid: () => '00000000-0000-4000-8000-000000000000'
  },
  PropertiesService: {
    getScriptProperties: () => ({
      getProperty: key => (key === 'PF_API_TOKEN' ? 'secret-token' : null),
      setProperty: () => {},
      deleteProperty: () => {}
    })
  },
  SpreadsheetApp: {},
  CacheService: {},
  UrlFetchApp: {},
  LockService: {},
  ScriptApp: {},
  MailApp: {},
  Session: {},
  Logger: { log: () => {} }
};
vm.createContext(context);
vm.runInContext(source, context);

test('token doğrulaması sabit zamanlı ve doğru çalışır', () => {
  assert.equal(context.verifyApiToken('secret-token'), true);
  assert.equal(context.verifyApiToken('secret-tokeX'), false);
  assert.equal(context.verifyApiToken(''), false);
});

test('API token proje özelliğine kullanıcı penceresinden kaydedilir', () => {
  const previousSpreadsheetApp = context.SpreadsheetApp;
  const previousPropertiesService = context.PropertiesService;
  let savedToken = '';
  context.SpreadsheetApp = {
    getUi: () => ({
      ButtonSet: { OK_CANCEL: 'ok-cancel' },
      prompt: () => ({
        getSelectedButton: () => 'ok',
        getResponseText: () => 'a-strong-test-token'
      }),
      Button: { OK: 'ok' }
    })
  };
  context.PropertiesService = {
    getScriptProperties: () => ({
      setProperty: (key, value) => { if (key === 'PF_API_TOKEN') savedToken = value; }
    })
  };

  context.setupScriptProperties();

  assert.equal(savedToken, 'a-strong-test-token');
  context.SpreadsheetApp = previousSpreadsheetApp;
  context.PropertiesService = previousPropertiesService;
});

test('formül enjeksiyonu engellenir, sayılar korunur', () => {
  assert.equal(context.safeSheetText_('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(context.safeSheetText_('+90'), "'+90");
  assert.equal(context.safeSheetText_('@cmd'), "'@cmd");
  assert.equal(context.safeSheetText_('-42.5'), '-42.5');
  assert.equal(context.safeSheetText_('Normal not'), 'Normal not');
});

test('işlem doğrulaması geçersiz sınıf/tür/miktarı reddeder', () => {
  const base = { date: '2026-12-09', assetClass: 'Fon', type: 'Alış', code: 'TTE', qty: 10, unitPrice: 2.5 };
  const ok = context.validateTransactionInput_(base);
  assert.equal(ok.code, 'TTE');
  assert.equal(ok.qty, 10);
  assert.equal(ok.unitPrice, 2.5);

  assert.throws(() => context.validateTransactionInput_({ ...base, assetClass: 'Kripto' }), /INVALID_ASSET_CLASS/);
  assert.throws(() => context.validateTransactionInput_({ ...base, type: 'Transfer' }), /INVALID_TX_TYPE/);
  assert.throws(() => context.validateTransactionInput_({ ...base, qty: 0 }), /INVALID_QTY/);
  assert.throws(() => context.validateTransactionInput_({ ...base, date: '1990-01-01' }), /INVALID_DATE/);
  assert.throws(() => context.validateTransactionInput_({ ...base, date: '' }), /INVALID_DATE/);
  assert.throws(() => context.validateTransactionInput_({ ...base, date: '2026-02-30' }), /INVALID_DATE/);
  assert.throws(() => context.validateTransactionInput_({ ...base, date: 'not-a-date' }), /INVALID_DATE/);
  assert.throws(() => context.validateTransactionInput_({ ...base, date: '2099-01-01' }), /INVALID_DATE/);
  assert.throws(() => context.validateTransactionInput_({ ...base, date: '09.12.2026' }), /INVALID_DATE/);
  assert.throws(() => context.validateTransactionInput_({ ...base, assetClass: 'Nakit TL', type: 'Satış' }), /INVALID_TX_TYPE/);
});

test('nakit işlemleri TL varlığına zorlanır', () => {
  const v = context.validateTransactionInput_({
    date: '2026-12-09', assetClass: 'Fon', type: 'Nakit Girişi', code: 'X', qty: 5000, unitPrice: ''
  });
  assert.equal(v.assetClass, 'Nakit TL');
  assert.equal(v.code, 'TL');
  assert.equal(v.unitPrice, 1);
  assert.equal(v.isCash, true);
});

test('maliyet analizi silinmiş satırları yok sayar', () => {
  const rows = [
    ['Tarih', 'Sınıf', 'Kod', 'Ad', 'Tür', 'Miktar', 'Birim', 'Toplam', 'Kurum', 'Not', 'ID', 'Oluşturulma', 'Silinme'],
    ['2026-01-01', 'Döviz', 'USD', 'Dolar', 'Alış', 100, 50, 5000, 'İş Bankası', '', 'a', '', ''],
    ['2026-01-02', 'Döviz', 'USD', 'Dolar', 'Satış', 40, 60, 2400, 'İş Bankası', '', 'b', '', ''],
    ['2026-01-03', 'Döviz', 'EUR', 'Euro', 'Alış', 100, 55, 5500, 'İş Bankası', '', 'c', '', new Date()]
  ];
  const audit = { id: 11, created: 12, deleted: 13 };
  const meta = context.analyzeTransactionsMeta(rows, audit);
  assert.equal(meta.costMap.USD.qty, 60);
  assert.equal(meta.costMap.USD.totalCost, 3000);
  assert.equal(meta.costMap.EUR, undefined);
});

test('tablo tarihleri Türkçe ve ISO biçimlerinde okunur', () => {
  const tr = context.parseSheetDate_('09.12.2026 14:30');
  assert.ok(tr instanceof Date);
  assert.equal(tr.getFullYear(), 2026);
  assert.equal(tr.getMonth(), 11);
  assert.equal(tr.getDate(), 9);
  assert.equal(tr.getHours(), 14);

  const iso = context.parseSheetDate_('2026-12-09T12:00:00.000Z');
  assert.ok(iso instanceof Date);
  assert.equal(iso.getUTCFullYear(), 2026);
  assert.equal(context.parseSheetDate_('geçersiz tarih'), null);
  assert.equal(context.parseSheetDate_(''), null);
});

function createFakeSheet(rows, maxCols = 26) {
  const grid = rows.map(r => r.slice());
  let cols = maxCols;

  function lastRow() {
    for (let i = grid.length - 1; i >= 0; i--) {
      if (grid[i].some(v => v !== '' && v !== null && v !== undefined)) return i + 1;
    }
    return 0;
  }
  function lastCol() {
    let max = 0;
    grid.forEach(row => {
      for (let i = row.length - 1; i >= 0; i--) {
        if (row[i] !== '' && row[i] !== null && row[i] !== undefined) {
          max = Math.max(max, i + 1);
          break;
        }
      }
    });
    return max;
  }
  function ensure(row, col, numRows, numCols) {
    while (grid.length < row + numRows - 1) grid.push([]);
    for (let i = row - 1; i < row - 1 + numRows; i++) {
      while (grid[i].length < col + numCols - 1) grid[i].push('');
    }
  }

  return {
    getLastRow: lastRow,
    getLastColumn: lastCol,
    getMaxColumns: () => cols,
    getRange(row, col, numRows, numCols = 1) {
      ensure(row, col, numRows, numCols);
      const snapshot = grid.slice(row - 1, row - 1 + numRows)
        .map(r => r.slice(col - 1, col - 1 + numCols));
      return {
        getValues: () => snapshot.map(r => r.slice()),
        getDisplayValues: () => snapshot.map(r => r.map(v => String(v === null || v === undefined ? '' : v))),
        setValues(values) {
          values.forEach((rowValues, ri) => {
            rowValues.forEach((value, ci) => {
              grid[row - 1 + ri][col - 1 + ci] = value;
            });
          });
        },
        setValue(value) {
          grid[row - 1][col - 1] = value;
        },
        setFontWeight() { return this; }
      };
    },
    insertColumnsAfter(after, count) {
      grid.forEach(row => {
        while (row.length < after) row.push('');
        row.splice(after, 0, ...Array(count).fill(''));
      });
      cols += count;
    },
    appendRow(values) {
      grid.push(values.slice());
    },
    getMaxRows: () => Math.max(1000, grid.length),
    insertRowsAfter() {},
    setFrozenRows() {}
  };
}

function createFakeSpreadsheet(initialSheets) {
  const sheets = { ...initialSheets };
  return {
    getSheetByName: name => sheets[name] || null,
    insertSheet(name) {
      if (!sheets[name]) sheets[name] = createFakeSheet([[]]);
      return sheets[name];
    },
    getSheets: () => Object.values(sheets)
  };
}

test('denetim kolonları ilk boş üçlüye eklenir ve ikinci çağrıda korunur', () => {
  const header = ['Tarih', 'Sınıf', 'Kod', 'Ad', 'Tür', 'Miktar', 'Birim', 'Toplam', 'Kurum', 'Not'];
  const sheet = createFakeSheet([
    header.slice(),
    ['2026-01-01', 'Fon', 'TTE', 'Test', 'Alış', 10, 2, 20, 'İş Bankası', '']
  ]);
  const first = context.ensureTransactionAuditColumns(sheet);
  assert.equal(first.id, 11);
  assert.equal(first.created, 12);
  assert.equal(first.deleted, 13);
  assert.deepEqual(sheet.getRange(1, 11, 1, 3).getDisplayValues()[0], ['İşlem ID', 'Oluşturulma', 'Silinme']);

  const second = context.ensureTransactionAuditColumns(sheet);
  assert.equal(second.id, first.id);
  assert.equal(second.created, first.created);
  assert.equal(second.deleted, first.deleted);
});

test('denetim kolonları dolu K kolonunu atlar', () => {
  const header = ['Tarih', 'Sınıf', 'Kod', 'Ad', 'Tür', 'Miktar', 'Birim', 'Toplam', 'Kurum', 'Not'];
  const sheet = createFakeSheet([
    header.slice(),
    ['2026-01-01', 'Fon', 'TTE', 'Test', 'Alış', 10, 2, 20, 'İş Bankası', '', 'elle eklenmiş veri']
  ]);
  const cols = context.ensureTransactionAuditColumns(sheet);
  assert.equal(cols.id, 12);
  assert.equal(cols.created, 13);
  assert.equal(cols.deleted, 14);
  assert.equal(sheet.getRange(2, 11, 1, 1).getDisplayValues()[0][0], 'elle eklenmiş veri');
});

test('işlem ekleme istemci kimliğiyle tekilleştirilir ve silme yumuşaktır', () => {
  const header = ['Tarih', 'Sınıf', 'Kod', 'Ad', 'Tür', 'Miktar', 'Birim', 'Toplam', 'Kurum', 'Not'];
  const txSheet = createFakeSheet([header.slice()]);
  const ss = createFakeSpreadsheet({ 'İşlemler': txSheet });

  context.SpreadsheetApp = {
    getActiveSpreadsheet: () => ss,
    flush: () => {}
  };
  context.LockService = {
    getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} })
  };
  context.getPortfolioData = () => ({ totalValue: 1, transactions: [] });

  const tx = {
    date: '2026-12-09',
    assetClass: 'Fon',
    code: 'TTE',
    name: 'Test Fonu',
    type: 'Alış',
    qty: 10,
    unitPrice: 2.5,
    institution: 'İş Bankası',
    notes: 'deneme'
  };

  context.addTransaction(tx, 'client-123');
  const cols = context.ensureTransactionAuditColumns(txSheet);
  assert.equal(txSheet.getLastRow(), 2);
  assert.equal(txSheet.getRange(2, cols.id, 1, 1).getDisplayValues()[0][0], 'client-123');
  assert.ok(txSheet.getRange(2, cols.created, 1, 1).getValues()[0][0] instanceof Date);
  assert.equal(txSheet.getRange(2, 1, 1, 10).getDisplayValues()[0][2], 'TTE');

  context.addTransaction(tx, 'client-123');
  assert.equal(txSheet.getLastRow(), 2, 'aynı clientId ikinci satırı yazmamalı');

  context.addTransaction(tx, 'client-456');
  assert.equal(txSheet.getLastRow(), 3);

  context.deleteTransaction(3);
  assert.ok(txSheet.getRange(3, cols.deleted, 1, 1).getValues()[0][0] instanceof Date);
  assert.equal(txSheet.getRange(3, cols.id, 1, 1).getDisplayValues()[0][0], 'client-456');
  assert.equal(txSheet.getLastRow(), 3, 'yumuşak silme satırı kaldırmamalı');
});

test('satış bakiyesi sunucuda doğrulanır ve güncellemede mevcut satır hariç tutulur', () => {
  const header = [
    'Tarih', 'Sınıf', 'Kod', 'Ad', 'Tür', 'Miktar', 'Birim', 'Toplam', 'Kurum', 'Not',
    'İşlem ID', 'Oluşturulma', 'Silinme'
  ];
  const txSheet = createFakeSheet([
    header,
    ['2020-01-01', 'Fon', 'TTE', 'Test Fonu', 'Alış', 10, 2, 20, 'İş Bankası', '', 'buy-1', new Date('2020-01-01T10:00:00Z'), ''],
    ['2020-01-02', 'Fon', 'TTE', 'Test Fonu', 'Satış', 4, 2, 8, 'İş Bankası', '', 'sale-1', new Date('2020-01-02T10:00:00Z'), '']
  ]);
  const ss = createFakeSpreadsheet({ 'İşlemler': txSheet });
  context.SpreadsheetApp = { getActiveSpreadsheet: () => ss, flush: () => {} };
  context.LockService = {
    getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} })
  };
  context.getPortfolioData = () => ({ totalValue: 1, transactions: [] });

  const tx = {
    date: context.Utilities.formatDate(new Date(), 'Europe/Istanbul', 'yyyy-MM-dd'),
    assetClass: 'Fon',
    code: 'TTE',
    name: 'Test Fonu',
    type: 'Satış',
    qty: 7,
    unitPrice: 2,
    institution: 'İş Bankası',
    notes: ''
  };
  assert.throws(() => context.addTransaction(tx, 'sale-too-large'), /INSUFFICIENT_HOLDING/);
  assert.equal(txSheet.getLastRow(), 3);

  context.updateTransaction(3, 'sale-1', { ...tx, date: '2020-01-02', qty: 10 });
  assert.equal(txSheet.getRange(3, 6, 1, 1).getValues()[0][0], 10);
});

test('negatif tarihsel pozisyonlar için düzeltme uyarısı üretilir', () => {
  assert.equal(
    JSON.stringify(context.getNegativeHoldingWarnings_({
      'sale-1': { assetKey: 'fon||TTE', qty: -5, date: '2026-12-01' }
    })),
    JSON.stringify(['fon TTE: 01.12.2026 tarihinde satış sonrası net miktar -5'])
  );
});

test('sonraki alışla kapanan tarihsel fazla satış yine uyarı üretir', () => {
  const rows = [
    ['Tarih', 'Sınıf', 'Kod', 'Ad', 'Tür', 'Miktar', 'Birim', 'Toplam', 'Kurum', 'Not', 'ID', 'Oluşturulma', 'Silinme'],
    ['2020-01-01', 'Fon', 'TTE', 'Test Fonu', 'Alış', 5, 2, 10, 'İş Bankası', '', 'buy-1', new Date('2020-01-01T10:00:00Z'), ''],
    ['2020-01-02', 'Fon', 'TTE', 'Test Fonu', 'Satış', 8, 2, 16, 'İş Bankası', '', 'sale-1', new Date('2020-01-02T10:00:00Z'), ''],
    ['2020-01-03', 'Fon', 'TTE', 'Test Fonu', 'Alış', 5, 2, 10, 'İş Bankası', '', 'buy-2', new Date('2020-01-03T10:00:00Z'), '']
  ];
  const meta = context.analyzeTransactionsMeta(rows, { id: 11, created: 12, deleted: 13 });

  assert.equal(meta.holdingsByKey['fon||TTE'], 2);
  assert.deepEqual(
    Array.from(context.getNegativeHoldingWarnings_(meta.negativeSales)),
    ['fon TTE: 02.01.2020 tarihinde satış sonrası net miktar -3']
  );
});

test('işlem güncellemesi yeni tarihsel negatif bakiye oluşturamaz ama eskisini iyileştirebilir', () => {
  const header = [
    'Tarih', 'Sınıf', 'Kod', 'Ad', 'Tür', 'Miktar', 'Birim', 'Toplam', 'Kurum', 'Not',
    'İşlem ID', 'Oluşturulma', 'Silinme'
  ];
  const txSheet = createFakeSheet([
    header,
    ['2020-01-01', 'Fon', 'TTE', 'Test Fonu', 'Alış', 10, 2, 20, 'İş Bankası', '', 'buy-1', new Date('2020-01-01T10:00:00Z'), ''],
    ['2020-01-02', 'Fon', 'TTE', 'Test Fonu', 'Satış', 8, 2, 16, 'İş Bankası', '', 'sale-1', new Date('2020-01-02T10:00:00Z'), '']
  ]);
  const cols = { id: 11, created: 12, deleted: 13 };
  const updatedPurchase = {
    date: '2020-01-01',
    assetClass: 'Fon',
    code: 'TTE',
    name: 'Test Fonu',
    type: 'Alış',
    qty: 5,
    unitPrice: 2,
    institution: 'İş Bankası',
    notes: ''
  };
  assert.throws(
    () => context.validateTransactionBalances_(txSheet, cols, updatedPurchase, 2, 'buy-1', new Date('2020-01-01T10:00:00Z')),
    /INSUFFICIENT_HOLDING/
  );

  const oldViolation = createFakeSheet([
    header,
    ['2020-01-01', 'Fon', 'TTE', 'Test Fonu', 'Alış', 5, 2, 10, 'İş Bankası', '', 'buy-1', new Date('2020-01-01T10:00:00Z'), ''],
    ['2020-01-02', 'Fon', 'TTE', 'Test Fonu', 'Satış', 8, 2, 16, 'İş Bankası', '', 'sale-1', new Date('2020-01-02T10:00:00Z'), '']
  ]);
  assert.doesNotThrow(
    () => context.validateTransactionBalances_(oldViolation, cols, { ...updatedPurchase, qty: 8 }, 2, 'buy-1', new Date('2020-01-01T10:00:00Z'))
  );
});

test('API yalnızca POST kabul eder ve ok hata zarfı döner', () => {
  context.ContentService = {
    MimeType: { JSON: 'application/json' },
    createTextOutput: text => ({
      text,
      setMimeType() { return this; }
    })
  };

  const okBody = JSON.parse(context.handleRequest({ token: 'secret-token', action: 'get' }).text);
  assert.equal(okBody.ok, true);
  assert.equal(okBody.totalValue, 1);

  const unauthorized = JSON.parse(context.handleRequest({ token: 'yanlis', action: 'get' }).text);
  assert.equal(unauthorized.ok, false);
  assert.equal(unauthorized.code, 'UNAUTHORIZED');

  const noBody = JSON.parse(context.handleRequest(null).text);
  assert.equal(noBody.code, 'METHOD_NOT_ALLOWED');

  const unknown = JSON.parse(context.handleRequest({ token: 'secret-token', action: 'nope' }).text);
  assert.equal(unknown.code, 'UNKNOWN_ACTION');

  const get = JSON.parse(context.doGet({ parameter: { token: 'secret-token', action: 'get' } }).text);
  assert.equal(get.code, 'METHOD_NOT_ALLOWED');
});

test('tarihçe toplulaştırması akışları korur ve son değerleri tutar', () => {
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);
  const points = [];
  for (let i = 0; i < 1300; i++) {
    points.push({
      dt: new Date(start + i * 3600 * 1000),
      total: 1000 + i,
      gold: 0,
      funds: 0,
      fx: 0,
      cash: 1000 + i,
      netCashFlow: i === 0 ? 0 : 1,
      organicReturn: i === 0 ? 0 : 2,
      fundMap: null
    });
  }
  const out = context.aggregateHistoryPoints_(points);
  assert.ok(out.length < points.length);
  assert.ok(out.length <= 1200);
  const last = out[out.length - 1];
  assert.equal(last.total, points[points.length - 1].total);
  assert.equal(last.dt.getTime(), points[points.length - 1].dt.getTime());
  const first = out[0];
  assert.ok(first.netCashFlow > 0);
  assert.ok(first.organicReturn > 0);
});

const snapshotBase = {
  isFirstRecordToday: false,
  isWeekend: false,
  todayCount: 3,
  extrasToday: 0,
  bucketCovered: false,
  elapsedMinutes: 60,
  total: 100000,
  prevTotal: 100000,
  fund: 50000,
  prevFund: 50000
};

function snapshotDecision(overrides) {
  return context.shouldWriteHistorySnapshot_({ ...snapshotBase, ...overrides });
}

test('snapshot: hafta içi günün ilk kaydı yazılır', () => {
  assert.equal(snapshotDecision({ isFirstRecordToday: true, isWeekend: false, elapsedMinutes: 1 }), true);
});

test('snapshot: hafta sonu ilk kaydı yalnızca elle tetiklenirse yazılır', () => {
  assert.equal(snapshotDecision({ isFirstRecordToday: true, isWeekend: true, elapsedMinutes: 1 }), false);
  assert.equal(snapshotDecision({ isFirstRecordToday: true, isWeekend: true, forceManual: true }), true);
});

test('snapshot: hafta sonu ilk kayıttan sonra yazılmaz', () => {
  assert.equal(snapshotDecision({ isWeekend: true, elapsedMinutes: 180 }), false);
});

test('snapshot: yeni 2 saatlik dilimde 60 dakika dolmadan yazılmaz', () => {
  assert.equal(snapshotDecision({ elapsedMinutes: 59.9 }), false);
  assert.equal(snapshotDecision({ elapsedMinutes: 60 }), true);
});

test('snapshot: dilim doluysa eşik altı değişim yazılmaz', () => {
  assert.equal(snapshotDecision({
    bucketCovered: true,
    elapsedMinutes: 61,
    total: 100200,
    prevTotal: 100000
  }), false);
});

test('snapshot: toplam portföydeki anlamlı değişim ek kayıt yazar', () => {
  assert.equal(snapshotDecision({
    bucketCovered: true,
    elapsedMinutes: 61,
    total: 100300,
    prevTotal: 100000
  }), true);
});

test('snapshot: fondaki anlamlı değişim ek kayıt yazar', () => {
  assert.equal(snapshotDecision({
    bucketCovered: true,
    elapsedMinutes: 61,
    fund: 50200,
    prevFund: 50000
  }), true);
});

test('snapshot: büyük portföyde yüzde eşiği uygulanır', () => {
  assert.equal(snapshotDecision({
    bucketCovered: true,
    elapsedMinutes: 61,
    total: 1002000,
    prevTotal: 1000000
  }), false);
  assert.equal(snapshotDecision({
    bucketCovered: true,
    elapsedMinutes: 61,
    total: 1003000,
    prevTotal: 1000000
  }), true);
});

test('snapshot: dört ek kayıttan sonra yazılmaz', () => {
  assert.equal(snapshotDecision({
    bucketCovered: true,
    extrasToday: 4,
    elapsedMinutes: 120,
    total: 200000
  }), false);
});

test('snapshot: günlük 12 kayıt sınırı uygulanır', () => {
  assert.equal(snapshotDecision({
    todayCount: 12,
    bucketCovered: false,
    elapsedMinutes: 120
  }), false);
});

test('snapshot: son satır analizi kayıt ve dilimleri doğru sayar', () => {
  const rows = [
    [new Date(Date.UTC(2026, 11, 8, 22, 0)), 1, '', 0, 0],
    [new Date(Date.UTC(2026, 11, 9, 8, 0)), 1, '', 0, 0],
    [new Date(Date.UTC(2026, 11, 9, 9, 0)), 1, '', 0, 0],
    [new Date(Date.UTC(2026, 11, 9, 10, 5)), 1, '', 0, 0],
    [new Date(Date.UTC(2026, 11, 9, 12, 0)), 1, '', 0, 0]
  ];
  const stats = context.analyzeHistoryTail_(rows, 'Europe/Istanbul', '2026-12-09');
  assert.equal(stats.count, 4);
  assert.equal(stats.extras, 1);
  assert.equal(stats.coveredBuckets[0], true);
  assert.equal(stats.coveredBuckets[1], true);
  assert.equal(stats.coveredBuckets[2], true);
  assert.equal(stats.coveredBuckets[3], undefined);
});

test('snapshot: boş veya geçersiz geçmiş sıfır analiz döner', () => {
  const empty = context.analyzeHistoryTail_([], 'Europe/Istanbul', '2026-12-09');
  assert.equal(empty.count, 0);
  assert.equal(empty.extras, 0);
  assert.equal(Object.keys(empty.coveredBuckets).length, 0);

  const invalid = context.analyzeHistoryTail_([['bozuk', 1]], 'Europe/Istanbul', '2026-12-09');
  assert.equal(invalid.count, 0);
  assert.equal(invalid.extras, 0);
  assert.equal(Object.keys(invalid.coveredBuckets).length, 0);
});

test('snapshot: tam gün simülasyonu sakin günde 8, hareketli günde 12 kayıt üretir', () => {
  const tz = 'Europe/Istanbul';
  const dayStart = Date.UTC(2026, 11, 9, 0, 0, 0);

  function simulateDay(volatile) {
    const rows = [];
    for (let minutes = 0; minutes < 24 * 60; minutes += 15) {
      const dt = new Date(dayStart + minutes * 60000);
      const hour = dt.getUTCHours();
      if (hour < 8) continue;

      const stats = context.analyzeHistoryTail_(rows, tz, '2026-12-09');
      const prev = rows.length ? rows[rows.length - 1] : null;
      const total = 100000 + (volatile ? minutes * 100 : 0);
      const bucket = Math.floor((hour - 8) / 2);

      const write = context.shouldWriteHistorySnapshot_({
        isFirstRecordToday: stats.count === 0,
        isWeekend: false,
        todayCount: stats.count,
        extrasToday: stats.extras,
        bucketCovered: !!stats.coveredBuckets[bucket],
        elapsedMinutes: prev ? (dt - prev[0]) / 60000 : Infinity,
        total: total,
        prevTotal: prev ? prev[1] : 0,
        fund: 50000,
        prevFund: 50000
      });

      if (write) rows.push([dt, total, '', 0, 50000]);
    }
    return rows.length;
  }

  assert.equal(simulateDay(false), 8);
  assert.equal(simulateDay(true), 12);
});

test('findLastTxDataRow_ H kolonundaki boş formülleri yok sayar', () => {
  const header = ['Tarih', 'Sınıf', 'Kod', 'Ad', 'Tür', 'Miktar', 'Birim', 'Toplam', 'Kurum', 'Not'];
  const rows = [
    header.slice(),
    ['2026-12-03', 'Fon', 'KPI', 'Test Fon', 'Alış', 100, 1.5, 150, 'İş Bankası', '']
  ];
  for (let i = 0; i < 10; i++) {
    rows.push(['', '', '', '', '', '', '', '', '', '']);
    rows[rows.length - 1][7] = '""';
  }
  const sheet = createFakeSheet(rows);
  assert.equal(sheet.getLastRow(), 12);
  assert.equal(context.findLastTxDataRow_(sheet), 2);
});

test('maliyet ve saklama analizi tarihe göre sıralar ve çoklu kurumu bölüştürür', () => {
  const rows = [
    ['Tarih', 'Sınıf', 'Kod', 'Ad', 'Tür', 'Miktar', 'Birim', 'Toplam', 'Kurum', 'Not', 'ID', 'Oluşturulma', 'Silinme'],
    // Sonraki tarihli satış önce yazılmış olsun
    ['2026-02-01', 'Döviz', 'USD', 'Dolar', 'Satış', 50, 52, 2600, 'İş Bankası', '', 'id-2', '', ''],
    // Önceki tarihli alış sonradan eklenmiş olsun
    ['2026-01-01', 'Döviz', 'USD', 'Dolar', 'Alış', 100, 50, 5000, 'İş Bankası', '', 'id-1', '', ''],
    // İkinci kurumda aynı varlıktan alış
    ['2026-02-05', 'Döviz', 'USD', 'Dolar', 'Alış', 150, 54, 8100, 'Midas', '', 'id-3', '', '']
  ];
  const audit = { id: 11, created: 12, deleted: 13 };
  const meta = context.analyzeTransactionsMeta(rows, audit);
  assert.equal(meta.holdingsByKey['döviz||USD'], 200);
  assert.equal(meta.custodyQtyByClassCode['döviz||USD']['İş Bankası'], 50);
  assert.equal(meta.custodyQtyByClassCode['döviz||USD']['Midas'], 150);

  const breakdown = context.buildCustodyBreakdown_(meta.custodyQtyByClassCode['döviz||USD'], 200, 10000, 'İş Bankası');
  assert.equal(breakdown.length, 2);
  assert.equal(breakdown[0].institution, 'Midas');
  assert.equal(breakdown[0].value, 7500);
  assert.equal(breakdown[1].institution, 'İş Bankası');
  assert.equal(breakdown[1].value, 2500);
});

test('işlem güncelleme ve ID bazlı silme doğru satırı hedefler', () => {
  const header = ['Tarih', 'Sınıf', 'Kod', 'Ad', 'Tür', 'Miktar', 'Birim', 'Toplam', 'Kurum', 'Not'];
  const txSheet = createFakeSheet([header.slice()]);
  const ss = createFakeSpreadsheet({ 'İşlemler': txSheet });

  context.SpreadsheetApp = {
    getActiveSpreadsheet: () => ss,
    flush: () => {}
  };
  context.LockService = {
    getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} })
  };
  context.getPortfolioData = () => ({ totalValue: 1, transactions: [] });

  context.addTransaction({
    date: '2026-12-09', assetClass: 'Fon', code: 'KPI', name: 'Test Fonu',
    type: 'Alış', qty: 100, unitPrice: 1.5, institution: 'İş Bankası', notes: 'ilk'
  }, 'tx-aaa');
  context.addTransaction({
    date: '2026-12-10', assetClass: 'Fon', code: 'AIS', name: 'İkinci Fon',
    type: 'Alış', qty: 200, unitPrice: 2.0, institution: 'Garanti', notes: 'ikinci'
  }, 'tx-bbb');

  context.updateTransaction(0, 'tx-aaa', {
    date: '2026-12-09', assetClass: 'Fon', code: 'KPI', name: 'Test Fonu',
    type: 'Alış', qty: 150, unitPrice: 1.6, institution: 'İş Bankası', notes: 'güncel'
  });
  assert.equal(txSheet.getRange(2, 6, 1, 1).getValues()[0][0], 150);
  assert.equal(txSheet.getRange(2, 10, 1, 1).getDisplayValues()[0][0], 'güncel');

  // Yanlış rowNum (999) verilse bile ID ile doğru satır (3) silinir
  context.deleteTransaction(999, 'tx-bbb');
  const cols = context.ensureTransactionAuditColumns(txSheet);
  assert.equal(txSheet.getRange(2, cols.deleted, 1, 1).getDisplayValues()[0][0], '');
  assert.ok(txSheet.getRange(3, cols.deleted, 1, 1).getValues()[0][0] instanceof Date);
});

