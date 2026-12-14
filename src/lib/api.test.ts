import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CACHE_KEY,
  CACHE_TTL_MS,
  CACHE_TS_KEY,
  callApi,
  clearCachedData,
  isPortfolioData,
  loadCachedData,
  persistCache
} from './api';
import type { PortfolioData } from '../types/portfolio';

const validData: PortfolioData = {
  totalValue: 0,
  ticker: { usd: 0, eur: 0, gram24: 0 },
  allocation: [],
  custody: [],
  institutions: [],
  funds: [],
  fx: [],
  gold: [],
  cash: [],
  transactions: [],
  transactionWarnings: [],
  history: [],
  updatedAt: '14.12.2026 12:00'
};

function createStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, String(value)),
    removeItem: (key: string) => values.delete(key)
  };
}

describe('API response and cache validation', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('accepts a valid portfolio and rejects malformed required fields', () => {
    expect(isPortfolioData(validData)).toBe(true);
    expect(isPortfolioData({ ...validData, totalValue: '1500' })).toBe(false);
    expect(isPortfolioData({ ...validData, transactions: [{ code: 'FND' }] })).toBe(false);
  });

  it('loads a fresh cache and drops it after its expiry', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T12:00:00.000Z'));

    expect(persistCache(validData)).not.toBeNull();
    expect(loadCachedData()).toEqual(validData);

    vi.setSystemTime(Date.now() + CACHE_TTL_MS + 1);
    expect(loadCachedData()).toBeNull();
    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
    expect(localStorage.getItem(CACHE_TS_KEY)).toBeNull();
  });

  it('rejects a successful HTTP response with an invalid portfolio shape', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ...validData, transactions: {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })
      )
    );

    await expect(
      callApi('https://script.google.com/macros/s/test/exec', 'secret-token', { action: 'get' })
    ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('clears both cached payload and timestamp', () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify(validData));
    localStorage.setItem(CACHE_TS_KEY, '123');

    clearCachedData();

    expect(localStorage.getItem(CACHE_KEY)).toBeNull();
    expect(localStorage.getItem(CACHE_TS_KEY)).toBeNull();
  });
});
