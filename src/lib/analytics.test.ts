import { describe, expect, it } from 'vitest';
import {
  buildCleanHistorySeries,
  computeCustodyFromAssets,
  computeOrganicSeriesTry,
  computePeriodAnalysis,
  convertPointToCurrency
} from './analytics';
import { csvCell, formatMoney, formatSignedPct } from './format';
import type { PortfolioData } from '../types/portfolio';

const sampleData: PortfolioData = {
  totalValue: 150000,
  ticker: { usd: 50, eur: 55, gram24: 6000 },
  allocation: [
    { name: 'Fon', value: 100000, currentPct: 100000 / 150000, targetPct: 0.5 },
    { name: 'Döviz', value: 50000, currentPct: 50000 / 150000, targetPct: 0.5 }
  ],
  custody: [],
  funds: [
    {
      code: 'KPI',
      name: 'Test Fonu',
      lots: 1000,
      avgCost: 90,
      totalCost: 90000,
      price: 100,
      marketValue: 100000,
      pnl: 10000,
      pnlPct: 10000 / 90000,
      institution: 'İş Bankası'
    }
  ],
  fx: [
    {
      code: 'USD',
      name: 'Amerikan Doları',
      amount: 1000,
      rate: 50,
      value: 50000,
      avgCost: 45,
      totalCost: 45000,
      pnl: 5000,
      pnlPct: 5000 / 45000,
      institution: 'Midas',
      custodyBreakdown: [
        { institution: 'Midas', qty: 600, value: 30000 },
        { institution: 'İş Bankası', qty: 400, value: 20000 }
      ]
    }
  ],
  gold: [],
  cash: [],
  transactions: [],
  history: [
    {
      date: '04.12.2026 10:00',
      total: 100000,
      usdRate: 40,
      gold: 0,
      funds: 60000,
      fx: 40000,
      cash: 0,
      netCashFlow: 0,
      organicReturn: 0,
      fundMap: { KPI: 60000 }
    },
    {
      date: '10.12.2026 10:00',
      total: 150000,
      usdRate: 50,
      gold: 0,
      funds: 100000,
      fx: 50000,
      cash: 0,
      netCashFlow: 20000,
      organicReturn: 30000,
      fundMap: { KPI: 100000 }
    }
  ],
  updatedAt: '10.12.2026 10:00'
};

describe('frontend analytics & formatting', () => {
  it('converts historical points using point-in-time USD rate when available', () => {
    expect(convertPointToCurrency(100000, 40, 50, 'USD')).toBe(2500);
    expect(convertPointToCurrency(100000, 0, 50, 'USD')).toBe(2000);
    expect(convertPointToCurrency(100000, 40, 50, 'TRY')).toBe(100000);
  });

  it('splits multi-institution assets proportionally in custody summary', () => {
    const custody = computeCustodyFromAssets(sampleData);
    const isBank = custody.find((c) => c.institution === 'İş Bankası');
    const midas = custody.find((c) => c.institution === 'Midas');
    expect(isBank?.value).toBe(120000);
    expect(midas?.value).toBe(30000);
  });

  it('computes period analysis subtracting external cash flows', () => {
    const series = buildCleanHistorySeries(sampleData, new Date(2026, 11, 10, 12, 0));
    const analysis = computePeriodAnalysis(sampleData, series, new Date(2026, 11, 10, 12, 0));
    expect(analysis.baselines.daily.diffTry).toBe(30000);
    expect(analysis.baselines.total.diffTry).toBe(15000);
  });

  it('reconciles cash flows from transactions and ignores internal asset buys/sells', () => {
    const txData: PortfolioData = {
      ...sampleData,
      totalValue: 123000,
      allocation: [
        { name: 'Fon', value: 113000, currentPct: 113000 / 123000, targetPct: 0.5 },
        { name: 'Nakit TL', value: 10000, currentPct: 10000 / 123000, targetPct: 0.5 }
      ],
      transactions: [
        {
          rowNum: 2,
          id: 'tx-1',
          date: '10.12.2026',
          assetClass: 'Nakit TL',
          code: 'TL',
          name: 'Nakit Girişi',
          type: 'Nakit Girişi',
          qty: '20000',
          unitPrice: '1',
          totalCost: '20000',
          qtyNum: 20000,
          unitPriceNum: 1,
          totalCostNum: 20000,
          createdAt: '2026-12-10T08:00:00.000Z',
          institution: 'İş Bankası',
          notes: ''
        },
        {
          rowNum: 3,
          id: 'tx-2',
          date: '10.12.2026',
          assetClass: 'Fon',
          code: 'KPI',
          name: 'Test Fonu',
          type: 'Alış',
          qty: '100',
          unitPrice: '100',
          totalCost: '10000',
          qtyNum: 100,
          unitPriceNum: 100,
          totalCostNum: 10000,
          createdAt: '2026-12-10T08:30:00.000Z',
          institution: 'İş Bankası',
          notes: ''
        }
      ],
      history: [
        {
          date: '09.12.2026 18:00',
          total: 100000,
          usdRate: 50,
          gold: 0,
          funds: 100000,
          fx: 0,
          cash: 0,
          netCashFlow: 0,
          organicReturn: 0,
          fundMap: { KPI: 100000 }
        },
        {
          date: '10.12.2026 14:00',
          total: 123000,
          usdRate: 50,
          gold: 0,
          funds: 113000,
          fx: 0,
          cash: 10000,
          // Bozuk Tarihçe kaydını simüle et: piyasa getirisini yanlışlıkla netCashFlow yazmış olsun
          netCashFlow: 23000,
          organicReturn: 0,
          fundMap: { KPI: 113000 }
        }
      ]
    };

    const now = new Date(2026, 11, 10, 15, 0);
    const series = buildCleanHistorySeries(txData, now);
    const analysis = computePeriodAnalysis(txData, series, now);
    // 123.000 - 100.000 - 20.000 (Nakit Girişi) = 3.000 TL gerçek organik getiri (10.000 TL fon alışı iç dönüşümdür)
    expect(analysis.baselines.daily.netFlow).toBe(20000);
    expect(analysis.baselines.daily.diffTry).toBe(3000);
    expect(computeOrganicSeriesTry(series)).toEqual([0, 3000]);
  });

  it('masks values in privacy mode and escapes CSV formulas', () => {
    expect(formatMoney(1234.5, 'TRY', 50, true)).toBe('••••••');
    expect(formatSignedPct(0.1234)).toBe('+%12,34');
    expect(csvCell('=CMD()')).toBe('"\'=CMD()"');
  });
});