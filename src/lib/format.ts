import type { CurrencyCode } from '../types/portfolio';

export function formatMoney(
  tryAmount: number,
  currency: CurrencyCode,
  usdRate: number,
  isPrivate: boolean
): string {
  if (isPrivate) return '••••••';
  if (currency === 'USD') {
    if (!usdRate || !Number.isFinite(usdRate)) return '$--';
    const usdVal = Number(tryAmount || 0) / usdRate;
    return '$' + usdVal.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return '₺' + Number(tryAmount || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatSignedMoney(
  diffTry: number,
  currency: CurrencyCode,
  usdRate: number,
  isPrivate: boolean
): string {
  if (isPrivate) return '••••••';
  const sign = diffTry > 0.01 ? '+' : diffTry < -0.01 ? '-' : '';
  return sign + formatMoney(Math.abs(diffTry), currency, usdRate, false);
}

export function formatSignedPct(pctRatio: number): string {
  const pct = (Number(pctRatio) || 0) * 100;
  const sign = pct > 0.005 ? '+' : pct < -0.005 ? '-' : '';
  return sign + '%' + Math.abs(pct).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatQty(val: number, decimals: number, isPrivate: boolean): string {
  if (isPrivate) return '•••';
  return Number(val || 0).toLocaleString('tr-TR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

export function parseHistDate(str: string): Date | null {
  const m = String(str || '').match(/(\d{2})\.(\d{2})(?:\.(\d{4}))?(?:\s+(\d{2}):(\d{2}))?/);
  if (!m) return null;
  return new Date(
    m[3] ? parseInt(m[3], 10) : new Date().getFullYear(),
    parseInt(m[2], 10) - 1,
    parseInt(m[1], 10),
    m[4] ? parseInt(m[4], 10) : 12,
    m[5] ? parseInt(m[5], 10) : 0
  );
}

export function parseTxTime(createdAt?: string, dateStr?: string): Date | null {
  if (createdAt) {
    const d = new Date(createdAt);
    if (!Number.isNaN(d.getTime())) return d;
  }
  const s = String(dateStr || '').trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 23, 59, 59);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2,4})/);
  if (!m) return null;
  const year = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
  const d = new Date(year, Number(m[2]) - 1, Number(m[1]), 23, 59, 59);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function isWeekday(dt: Date): boolean {
  const day = dt.getDay();
  return day !== 0 && day !== 6;
}

export function formatShortDate(dt: Date): string {
  return String(dt.getDate()).padStart(2, '0') + '.' + String(dt.getMonth() + 1).padStart(2, '0');
}

export function toLocalDateInputValue(date = new Date()): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('-');
}

export function csvCell(value: unknown): string {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(?:[.,]\d+)?$/.test(s)) {
    s = "'" + s;
  }
  return `"${s.replace(/"/g, '""')}"`;
}
