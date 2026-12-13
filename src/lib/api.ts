import type { PortfolioData, UiPrefs } from '../types/portfolio';

export const PREFS_KEY = 'pf_ui_prefs_v5';
export const CACHE_KEY = 'pf_cached_data_v1';
export const CACHE_TS_KEY = 'pf_cached_ts_v1';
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
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return { ...defaults, ...raw };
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
  if (!data || typeof data !== 'object' || typeof data.totalValue !== 'number') return null;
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
    const data = JSON.parse(raw) as PortfolioData;
    return data && typeof data.totalValue === 'number' ? data : null;
  } catch (_) {
    return null;
  }
}

export async function callApi<T = PortfolioData>(
  scriptUrl: string,
  apiToken: string,
  paramsObj: Record<string, unknown>,
  onUnauthorized?: () => void
): Promise<T> {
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

  let data: T & { ok?: boolean; error?: string; code?: string; message?: string };
  try {
    data = await resp.json();
  } catch (err) {
    throw new ApiError('INVALID_RESPONSE', 'Yanıt JSON değil.', err);
  }

  if (data && (data.ok === false || data.error)) {
    const code = data.code || data.error || 'API_ERROR';
    if (code === 'UNAUTHORIZED') {
      clearStoredToken();
      onUnauthorized?.();
    }
    throw new ApiError(code, data.message || data.error || 'API hatası');
  }

  return data;
}
