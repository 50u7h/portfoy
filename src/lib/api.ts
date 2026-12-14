import type { PortfolioData, UiPrefs } from '../types/portfolio';

export const PREFS_KEY = 'pf_ui_prefs_v5';
export const CACHE_KEY = 'pf_cached_data_v1';
export const CACHE_TS_KEY = 'pf_cached_ts_v1';
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const TOKEN_KEY = 'pf_api_token';
export const TOKEN_PERSIST_KEY = 'pf_token_remember';
export const URL_KEY = 'pf_script_url';
export const THEME_KEY = 'pf_theme';
export const CURRENCY_KEY = 'pf_currency';
export const PRIVACY_KEY = 'pf_privacy';
export const SCRIPT_URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

export class ApiError extends Error {
  code: string;
  cause?: unknown;

  constructor(code: string, message?: string, cause?: unknown) {
    super(message || code || 'API_ERROR');
    this.name = 'ApiError';
    this.code = code || 'API_ERROR';
    this.cause = cause;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function hasNumbers(value: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((key) => isFiniteNumber(value[key]));
}

function hasStrings(value: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((key) => isString(value[key]));
}

function isNullableNumber(value: unknown): boolean {
  return value === null || isFiniteNumber(value);
}

function isCustodyBreakdown(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (slice) =>
        isRecord(slice) &&
        hasStrings(slice, ['institution']) &&
        hasNumbers(slice, ['qty', 'value'])
    )
  );
}

export function isPortfolioData(value: unknown): value is PortfolioData {
  if (!isRecord(value) || !isRecord(value.ticker)) return false;
  if (value.ok !== undefined && typeof value.ok !== 'boolean') return false;
  if (!hasNumbers(value, ['totalValue']) || !hasNumbers(value.ticker, ['usd', 'eur', 'gram24'])) return false;
  if (!hasStrings(value, ['updatedAt'])) return false;

  if (
    !Array.isArray(value.allocation) ||
    !Array.isArray(value.custody) ||
    !Array.isArray(value.funds) ||
    !Array.isArray(value.fx) ||
    !Array.isArray(value.gold) ||
    !Array.isArray(value.cash) ||
    !Array.isArray(value.transactions) ||
    !Array.isArray(value.history)
  ) {
    return false;
  }
  const allocation = value.allocation;
  const custody = value.custody;
  const funds = value.funds;
  const fx = value.fx;
  const gold = value.gold;
  const cash = value.cash;
  const transactions = value.transactions;
  const history = value.history;
  if (value.institutions !== undefined && (!Array.isArray(value.institutions) || !value.institutions.every(isString))) {
    return false;
  }
  if (
    value.transactionWarnings !== undefined &&
    (!Array.isArray(value.transactionWarnings) || !value.transactionWarnings.every(isString))
  ) {
    return false;
  }

  return (
    allocation.every(
      (item: unknown) =>
        isRecord(item) &&
        hasStrings(item, ['name']) &&
        hasNumbers(item, ['value', 'currentPct']) &&
        isNullableNumber(item.targetPct)
    ) &&
    custody.every(
      (item: unknown) =>
        isRecord(item) && hasStrings(item, ['institution']) && hasNumbers(item, ['value', 'share'])
    ) &&
    funds.every(
      (item: unknown) =>
        isRecord(item) &&
        hasStrings(item, ['code', 'name', 'institution']) &&
        hasNumbers(item, ['lots', 'avgCost', 'totalCost', 'price', 'marketValue', 'pnl', 'pnlPct']) &&
        (item.custodyBreakdown === undefined || isCustodyBreakdown(item.custodyBreakdown))
    ) &&
    fx.every(
      (item: unknown) =>
        isRecord(item) &&
        hasStrings(item, ['code', 'name', 'institution']) &&
        hasNumbers(item, ['amount', 'rate', 'value']) &&
        ['avgCost', 'totalCost', 'pnl', 'pnlPct'].every((key) => isNullableNumber(item[key])) &&
        (item.custodyBreakdown === undefined || isCustodyBreakdown(item.custodyBreakdown))
    ) &&
    gold.every(
      (item: unknown) =>
        isRecord(item) &&
        hasStrings(item, ['code', 'name', 'institution']) &&
        hasNumbers(item, ['amount', 'price', 'value']) &&
        ['avgCost', 'totalCost', 'pnl', 'pnlPct'].every((key) => isNullableNumber(item[key])) &&
        (item.custodyBreakdown === undefined || isCustodyBreakdown(item.custodyBreakdown))
    ) &&
    cash.every(
      (item: unknown) =>
        isRecord(item) && hasStrings(item, ['institution']) && hasNumbers(item, ['amount'])
    ) &&
    transactions.every(
      (item: unknown) =>
        isRecord(item) &&
        hasStrings(item, [
          'id',
          'date',
          'assetClass',
          'code',
          'name',
          'type',
          'qty',
          'unitPrice',
          'totalCost',
          'institution',
          'notes'
        ]) &&
        hasNumbers(item, ['rowNum', 'qtyNum', 'unitPriceNum', 'totalCostNum']) &&
        (item.dateIso === undefined || isString(item.dateIso)) &&
        (item.createdAt === undefined || isString(item.createdAt))
    ) &&
    history.every(
      (item: unknown) =>
        isRecord(item) &&
        hasStrings(item, ['date']) &&
        hasNumbers(item, ['total', 'gold', 'funds', 'fx', 'cash', 'netCashFlow', 'organicReturn']) &&
        (item.usdRate === undefined || isFiniteNumber(item.usdRate)) &&
        (item.fundMap === null ||
          (isRecord(item.fundMap) && Object.values(item.fundMap).every(isFiniteNumber)))
    )
  );
}

export function apiErrorMessage(err: unknown): string {
  if (!err || typeof err !== 'object') return 'Bilinmeyen bir hata oluştu.';
  const e = err as { code?: string; message?: string };
  const code = String(e.code || '');
  if (code === 'UNAUTHORIZED') return 'API şifresi hatalı. Lütfen şifrenizi kontrol edin.';
  if (code === 'TIMEOUT') return 'Sunucu zamanında yanıt vermedi. Tekrar deneyin.';
  if (code === 'NETWORK') return 'Sunucuya ulaşılamadı. Bağlantınızı kontrol edin.';
  if (code === 'INVALID_RESPONSE') return 'Sunucudan geçersiz bir yanıt geldi. Apps Script dağıtımını kontrol edin.';
  if (code === 'INVALID_ASSET_CLASS' || code === 'INVALID_TX_TYPE') return 'Varlık sınıfı veya işlem türü geçersiz.';
  if (code === 'INVALID_QTY') return 'Miktar 0’dan büyük ve geçerli olmalı.';
  if (code === 'INSUFFICIENT_HOLDING') return 'Satış miktarı mevcut varlık bakiyesini aşıyor.';
  if (code === 'INVALID_UNIT_PRICE') return 'Birim fiyat geçersiz.';
  if (code === 'INVALID_DATE') return 'Tarih geçersiz.';
  if (code === 'MISSING_CODE') return 'Varlık kodu zorunlu.';
  if (code === 'INVALID_ROW' || code === 'MISSING_ROW_NUM') return 'İşlem kaydı bulunamadı.';
  if (code === 'MISSING_PAYLOAD' || code === 'INVALID_PAYLOAD') return 'İşlem verisi eksik veya geçersiz.';
  if (code === 'MISSING_SHEET') return 'E-tabloda İşlemler sekmesi bulunamadı.';
  if (code === 'INVALID_JSON') return 'Gönderilen veri geçerli JSON değil.';
  if (code === 'UNKNOWN_ACTION') return 'Bilinmeyen işlem isteği. Apps Script kodunu güncellemeyi unutmayın.';
  if (code === 'METHOD_NOT_ALLOWED') return 'Sunucu bu isteği kabul etmiyor. Sayfayı yenileyip tekrar deneyin.';
  if (code === 'LOCK_TIMEOUT') return 'Tabloya şu anda başka bir işlem yazıyor. Tekrar deneyin.';
  if (code === 'SERVER_ERROR') return 'Sunucu hatası. Lütfen tekrar deneyin.';
  if (code.startsWith('HTTP_')) return `Sunucu hatası (${code.replace('HTTP_', '')}).`;
  return e.message || 'İşlem tamamlanamadı.';
}

export function migrateLegacyToken(): void {
  try {
    const legacy = localStorage.getItem(TOKEN_KEY);
    if (!legacy || localStorage.getItem(TOKEN_PERSIST_KEY) === '1') return;
    if (!sessionStorage.getItem(TOKEN_KEY)) {
      sessionStorage.setItem(TOKEN_KEY, legacy);
    }
    localStorage.removeItem(TOKEN_KEY);
  } catch (_) {}
}

export function readStoredToken(): string {
  try {
    const sessionToken = sessionStorage.getItem(TOKEN_KEY);
    if (sessionToken) return sessionToken;
    if (localStorage.getItem(TOKEN_PERSIST_KEY) === '1') {
      return localStorage.getItem(TOKEN_KEY) || '';
    }
    return '';
  } catch (_) {
    return '';
  }
}

export function saveStoredCredentials(url: string, token: string, remember: boolean): void {
  localStorage.setItem(URL_KEY, url);
  if (remember) {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(TOKEN_PERSIST_KEY, '1');
    try { sessionStorage.removeItem(TOKEN_KEY); } catch (_) {}
  } else {
    try { sessionStorage.setItem(TOKEN_KEY, token); } catch (_) {}
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_PERSIST_KEY);
  }
}

export function clearStoredToken(): void {
  try { sessionStorage.removeItem(TOKEN_KEY); } catch (_) {}
  try { localStorage.removeItem(TOKEN_KEY); } catch (_) {}
  try { localStorage.removeItem(TOKEN_PERSIST_KEY); } catch (_) {}
}

export function loadUiPrefs(): UiPrefs {
  const defaults: UiPrefs = {
    currentRange: '1W',
    chartMode: 'total',
    fundSortBy: 'value',
    assetSortBy: 'value',
    selectedFundPeriod: 'total'
  };
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    if (!isRecord(raw)) return defaults;
    return {
      currentRange: ['1W', '1M', '1Y', 'ALL'].includes(String(raw.currentRange))
        ? (raw.currentRange as UiPrefs['currentRange'])
        : defaults.currentRange,
      chartMode: ['total', 'organic', 'stacked', 'lines'].includes(String(raw.chartMode))
        ? (raw.chartMode as UiPrefs['chartMode'])
        : defaults.chartMode,
      fundSortBy: ['value', 'pnlPct', 'pnl'].includes(String(raw.fundSortBy))
        ? (raw.fundSortBy as UiPrefs['fundSortBy'])
        : defaults.fundSortBy,
      assetSortBy: ['value', 'pnlPct', 'pnl'].includes(String(raw.assetSortBy))
        ? (raw.assetSortBy as UiPrefs['assetSortBy'])
        : defaults.assetSortBy,
      selectedFundPeriod: ['daily', 'weekly', 'monthly', 'total'].includes(String(raw.selectedFundPeriod))
        ? (raw.selectedFundPeriod as UiPrefs['selectedFundPeriod'])
        : defaults.selectedFundPeriod
    };
  } catch (_) {
    return defaults;
  }
}

export function saveUiPrefs(prefs: UiPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch (_) {}
}

export function persistCache(data: PortfolioData): number | null {
  if (!isPortfolioData(data)) return null;
  try {
    const ts = Date.now();
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
    localStorage.setItem(CACHE_TS_KEY, String(ts));
    return ts;
  } catch (_) {
    return null;
  }
}

export function loadCachedData(): PortfolioData | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const cachedAt = Number(localStorage.getItem(CACHE_TS_KEY));
    if (!Number.isFinite(cachedAt) || cachedAt <= 0 || Date.now() - cachedAt > CACHE_TTL_MS || cachedAt > Date.now()) {
      clearCachedData();
      return null;
    }
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      clearCachedData();
      return null;
    }
    if (!isPortfolioData(data)) {
      clearCachedData();
      return null;
    }
    return data;
  } catch (_) {
    return null;
  }
}

export function clearCachedData(): void {
  localStorage.removeItem(CACHE_KEY);
  localStorage.removeItem(CACHE_TS_KEY);
}

export async function callApi(
  scriptUrl: string,
  apiToken: string,
  paramsObj: Record<string, unknown>,
  onUnauthorized?: () => void
): Promise<PortfolioData> {
  if (!scriptUrl || !apiToken) {
    throw new ApiError('NOT_CONFIGURED', 'Bağlantı bilgileri eksik.');
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25000);
  let resp: Response;
  try {
    resp = await fetch(scriptUrl, {
      method: 'POST',
      redirect: 'follow',
      cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        token: apiToken,
        ...(paramsObj || {})
      }),
      signal: controller.signal
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ApiError('TIMEOUT', 'İstek zaman aşımına uğradı.', err);
    }
    throw new ApiError('NETWORK', 'Sunucuya ulaşılamadı.', err);
  } finally {
    clearTimeout(timeoutId);
  }

  if (!resp.ok) throw new ApiError(`HTTP_${resp.status}`, `HTTP ${resp.status}`);

  let data: unknown;
  try {
    data = await resp.json();
  } catch (err) {
    throw new ApiError('INVALID_RESPONSE', 'Yanıt JSON değil.', err);
  }

  if (isRecord(data) && (data.ok === false || data.error)) {
    const code = String(data.code || data.error || 'API_ERROR');
    if (code === 'UNAUTHORIZED') {
      clearStoredToken();
      onUnauthorized?.();
    }
    throw new ApiError(code, String(data.message || data.error || 'API hatası'));
  }

  if (!isPortfolioData(data)) throw new ApiError('INVALID_RESPONSE', 'Sunucu yanıtı beklenen portföy biçiminde değil.');
  return data;
}
