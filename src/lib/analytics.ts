import type {
  CleanHistoryPoint,
  CurrencyCode,
  CustodyItem,
  HistoryRange,
  PeriodKey,
  PortfolioData,
  TransactionItem
} from '../types/portfolio';
import { formatShortDate, isWeekday, parseHistDate, parseTxTime } from './format';

export interface ClassTotals {
  funds: number;
  gold: number;
  fx: number;
  cash: number;
}

export interface PeriodBaseline {
  label: string;
  sub: string;
  pt: CleanHistoryPoint;
  netFlow: number;
  classFlows: ClassTotals | null;
  diffTry: number;
  baseTry: number;
}

export interface PeriodAnalysis {
  baseDate: Date;
  baseShortLabel: string;
  baseFullLabel: string;
  baselines: Record<PeriodKey, PeriodBaseline>;
}

export interface AttributionCardItem {
  name: string;
  subTag: string;
  color: string;
  diff: number;
  pct: number;
}

export function getCurrentClassTotals(data: PortfolioData): ClassTotals {
  const res: ClassTotals = { funds: 0, gold: 0, fx: 0, cash: 0 };
  (data.allocation || []).forEach((a) => {
    const nm = String(a.name || '').toLowerCase();
    if (nm.includes('fon')) res.funds = Number(a.value) || 0;
    else if (nm.includes('altın') || nm.includes('altin')) res.gold = Number(a.value) || 0;
    else if (nm.includes('döviz') || nm.includes('doviz')) res.fx = Number(a.value) || 0;
    else if (nm.includes('nakit') || nm === 'tl') res.cash = Number(a.value) || 0;
  });
  return res;
}

function getTxExternalFlowAmount(t: TransactionItem): number {
  const type = String(t.type || '').trim();
  const amount = Number(t.totalCostNum) || Number(t.qtyNum) * Number(t.unitPriceNum) || 0;
  if (amount <= 0) return 0;

  // Sadece portföy dışından giren/çıkan nakit veya ilk kez eklenen mevcut varlık
  // net dış nakit akışı sayılır; portföy içi Alış/Satış dönüşümleri net 0'dır.
  if (type === 'Nakit Girişi' || type === 'Mevcut Varlık') return amount;
  if (type === 'Nakit Çıkışı') return -amount;
  return 0;
}

export function computeTransactionExternalFlow(
  transactions: TransactionItem[],
  startExclusive: Date,
  endInclusive?: Date | null
): number {
  const startMs = startExclusive.getTime();
  const endMs = endInclusive ? endInclusive.getTime() : Number.POSITIVE_INFINITY;

  return (transactions || []).reduce((sum, t) => {
    const delta = getTxExternalFlowAmount(t);
    if (delta === 0) return sum;
    const when = parseTxTime(t.createdAt, t.date);
    if (!when) return sum;
    const ms = when.getTime();
    if (ms > startMs && ms <= endMs) {
      return sum + delta;
    }
    return sum;
  }, 0);
}

export function buildCleanHistorySeries(data: PortfolioData, now = new Date()): CleanHistoryPoint[] {
  const curClasses = getCurrentClassTotals(data);
  const currentUsd = Number(data.ticker?.usd) || 0;

  const series: CleanHistoryPoint[] = (data.history || [])
    .map((h) => {
      const dt = parseHistDate(h.date);
      if (!dt) return null;
      const shortLabel =
        `${String(dt.getDate()).padStart(2, '0')}.${String(dt.getMonth() + 1).padStart(2, '0')} ` +
        `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      return {
        dt,
        label: shortLabel,
        total: Number(h.total) || 0,
        usdRate: Number(h.usdRate) || 0,
        gold: Number(h.gold) || 0,
        funds: Number(h.funds) || 0,
        fx: Number(h.fx) || 0,
        cash: Number(h.cash) || 0,
        netCashFlow: Number(h.netCashFlow) || 0,
        organicReturn: Number(h.organicReturn) || 0,
        fundMap: h.fundMap || null
      };
    })
    .filter(
      (p): p is CleanHistoryPoint =>
        Boolean(p && p.total > 0 && (p.gold > 0 || p.funds > 0 || p.fx > 0 || p.cash > 0))
    );

  if (series.length === 0) {
    series.push({
      dt: now,
      label: `${formatShortDate(now)} Baz`,
      total: data.totalValue,
      usdRate: currentUsd,
      gold: curClasses.gold,
      funds: curClasses.funds,
      fx: curClasses.fx,
      cash: curClasses.cash,
      netCashFlow: 0,
      organicReturn: 0,
      fundMap: null
    });
  } else {
    const last = series[series.length - 1];
    if (Math.abs(last.total - data.totalValue) > 1) {
      series.push({
        dt: now,
        label: 'Şimdi',
        total: data.totalValue,
        usdRate: currentUsd,
        gold: curClasses.gold,
        funds: curClasses.funds,
        fx: curClasses.fx,
        cash: curClasses.cash,
        netCashFlow: 0,
        organicReturn: data.totalValue - last.total,
        fundMap: null
      });
    }
  }

  const txs = data.transactions || [];
  if (txs.length > 0 && series.length > 1) {
    for (let i = 1; i < series.length; i++) {
      const prev = series[i - 1];
      const curr = series[i];
      const isLast = i === series.length - 1;
      const flow = computeTransactionExternalFlow(txs, prev.dt, isLast ? null : curr.dt);
      curr.netCashFlow = flow;
      curr.organicReturn = curr.total - prev.total - flow;
    }
  }

  return series;
}

export function computePeriodNetCashFlow(series: CleanHistoryPoint[], baseDt: Date): number {
  return series
    .filter((p) => p.dt > baseDt)
    .reduce((sum, p) => sum + (Number(p.netCashFlow) || 0), 0);
}

export function computePeriodClassFlows(transactions: TransactionItem[], baseDt: Date): ClassTotals {
  const flows: ClassTotals = { funds: 0, gold: 0, fx: 0, cash: 0 };
  (transactions || []).forEach((t) => {
    const when = parseTxTime(t.createdAt, t.date);
    if (!when || when <= baseDt) return;

    const type = String(t.type || '').trim();
    const amount = Number(t.totalCostNum) || Number(t.qtyNum) * Number(t.unitPriceNum) || 0;
    if (amount <= 0) return;

    if (type === 'Nakit Girişi' || type === 'Nakit Çıkışı') {
      flows.cash += type === 'Nakit Girişi' ? amount : -amount;
      return;
    }

    const cls = String(t.assetClass || '').toLowerCase();
    const key: keyof ClassTotals | null = cls.includes('fon')
      ? 'funds'
      : cls.includes('altın') || cls.includes('altin')
      ? 'gold'
      : cls.includes('döviz') || cls.includes('doviz')
      ? 'fx'
      : cls.includes('nakit')
      ? 'cash'
      : null;
    if (!key) return;

    if (type === 'Alış' || type === 'Mevcut Varlık') {
      flows[key] += amount;
      if (key !== 'cash' && type === 'Alış') flows.cash -= amount;
    } else if (type === 'Satış') {
      flows[key] -= amount;
      if (key !== 'cash') flows.cash += amount;
    }
  });
  return flows;
}

export function computePeriodAnalysis(
  data: PortfolioData,
  series: CleanHistoryPoint[],
  now = new Date()
): PeriodAnalysis {
  const currentTotal = data.totalValue;
  const curClasses = getCurrentClassTotals(data);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
  const weekAgo = new Date(now.getTime() - 7 * 86400000);
  const monthAgo = new Date(now.getTime() - 30 * 86400000);

  const fallbackPoint: CleanHistoryPoint = {
    dt: now,
    label: 'Baz',
    total: currentTotal,
    usdRate: Number(data.ticker?.usd) || 0,
    gold: curClasses.gold,
    funds: curClasses.funds,
    fx: curClasses.fx,
    cash: curClasses.cash,
    netCashFlow: 0,
    organicReturn: 0,
    fundMap: null
  };

  const firstBasePoint = series.length > 0 ? series[0] : fallbackPoint;
  const baseShortLabel = formatShortDate(firstBasePoint.dt);
  const baseFullLabel = `${baseShortLabel}.${firstBasePoint.dt.getFullYear()}`;
  const spanDays = (now.getTime() - firstBasePoint.dt.getTime()) / 86400000;

  const beforeTodayPoints = series.filter((p) => p.dt < startOfToday);
  const prevBusinessDayPoints = beforeTodayPoints.filter((p) => isWeekday(p.dt));
  const todayPoints = series.filter((p) => p.dt >= startOfToday);

  let dailyBasePt = firstBasePoint;
  let dailySub = 'Son iş günü';
  if (prevBusinessDayPoints.length > 0) {
    dailyBasePt = prevBusinessDayPoints[prevBusinessDayPoints.length - 1];
    dailySub = `${formatShortDate(dailyBasePt.dt)} kapanış`;
  } else if (todayPoints.length > 0) {
    dailyBasePt = todayPoints[0];
    dailySub = 'Bugün ilk kayıt';
  } else {
    dailyBasePt = firstBasePoint;
    dailySub = `${baseShortLabel} baz`;
  }

  const weeklyCandidates = series.filter((p) => p.dt >= weekAgo);
  const weeklyBasePt = weeklyCandidates.length > 0 ? weeklyCandidates[0] : firstBasePoint;

  const monthlyCandidates = series.filter((p) => p.dt >= monthAgo);
  const monthlyBasePt = monthlyCandidates.length > 0 ? monthlyCandidates[0] : firstBasePoint;

  const txs = data.transactions || [];
  const hasTxs = txs.length > 0;
  const dailyFlow = hasTxs
    ? computeTransactionExternalFlow(txs, dailyBasePt.dt)
    : computePeriodNetCashFlow(series, dailyBasePt.dt);
  const weeklyFlow = hasTxs
    ? computeTransactionExternalFlow(txs, weeklyBasePt.dt)
    : computePeriodNetCashFlow(series, weeklyBasePt.dt);
  const monthlyFlow = hasTxs
    ? computeTransactionExternalFlow(txs, monthlyBasePt.dt)
    : computePeriodNetCashFlow(series, monthlyBasePt.dt);

  const dailyClassFlows = computePeriodClassFlows(txs, dailyBasePt.dt);
  const weeklyClassFlows = computePeriodClassFlows(txs, weeklyBasePt.dt);
  const monthlyClassFlows = computePeriodClassFlows(txs, monthlyBasePt.dt);

  const dailyOrganicDiff = currentTotal - dailyBasePt.total - dailyFlow;
  const weeklyOrganicDiff = currentTotal - weeklyBasePt.total - weeklyFlow;
  const monthlyOrganicDiff = currentTotal - monthlyBasePt.total - monthlyFlow;

  const weeklySubBase = spanDays < 7 ? `${baseShortLabel}'den beri` : 'Son 7 gün';
  const monthlySubBase = spanDays < 30 ? `${baseShortLabel}'den beri` : 'Son 30 gün';

  const dailyFinalSub = Math.abs(dailyFlow) > 1 ? `${dailySub} • Nakit hariç` : dailySub;
  const weeklyFinalSub = Math.abs(weeklyFlow) > 1 ? `${weeklySubBase} • Nakit hariç` : weeklySubBase;
  const monthlyFinalSub = Math.abs(monthlyFlow) > 1 ? `${monthlySubBase} • Nakit hariç` : monthlySubBase;

  const fundsTotalCost = (data.funds || []).reduce((s, f) => s + (Number(f.totalCost) || 0), 0);
  const fundsTotalPnl = (data.funds || []).reduce((s, f) => s + (Number(f.pnl) || 0), 0);
  const fxTrackedCost = (data.fx || []).reduce((s, x) => s + (x.totalCost ? Number(x.totalCost) : 0), 0);
  const fxTrackedPnl = (data.fx || []).reduce(
    (s, x) => s + (x.pnl !== null && x.pnl !== undefined ? Number(x.pnl) : 0),
    0
  );
  const goldBase = firstBasePoint.gold || curClasses.gold;
  const goldDiff = curClasses.gold - goldBase;

  const trueTotalDiff = fundsTotalPnl + fxTrackedPnl + goldDiff;
  const trueTotalBase = fundsTotalCost + fxTrackedCost + goldBase + curClasses.cash;

  return {
    baseDate: firstBasePoint.dt,
    baseShortLabel,
    baseFullLabel,
    baselines: {
      daily: {
        label: 'Günlük',
        sub: dailyFinalSub,
        pt: dailyBasePt,
        netFlow: dailyFlow,
        classFlows: dailyClassFlows,
        diffTry: dailyOrganicDiff,
        baseTry: dailyBasePt.total + Math.max(0, dailyFlow)
      },
      weekly: {
        label: 'Haftalık',
        sub: weeklyFinalSub,
        pt: weeklyBasePt,
        netFlow: weeklyFlow,
        classFlows: weeklyClassFlows,
        diffTry: weeklyOrganicDiff,
        baseTry: weeklyBasePt.total + Math.max(0, weeklyFlow)
      },
      monthly: {
        label: 'Aylık',
        sub: monthlyFinalSub,
        pt: monthlyBasePt,
        netFlow: monthlyFlow,
        classFlows: monthlyClassFlows,
        diffTry: monthlyOrganicDiff,
        baseTry: monthlyBasePt.total + Math.max(0, monthlyFlow)
      },
      total: {
        label: 'Toplam (Maliyet & Baz)',
        sub: `Maliyet / ${baseFullLabel} bazlı`,
        pt: firstBasePoint,
        netFlow: 0,
        classFlows: null,
        diffTry: trueTotalDiff,
        baseTry: trueTotalBase
      }
    }
  };
}

export function computeAttributionItems(
  data: PortfolioData,
  analysis: PeriodAnalysis,
  period: PeriodKey
): AttributionCardItem[] {
  const info = analysis.baselines[period];
  const basePt = info.pt;
  const cur = getCurrentClassTotals(data);

  if (period === 'total') {
    const fundsCost = (data.funds || []).reduce((s, f) => s + (Number(f.totalCost) || 0), 0);
    const fundsPnl = (data.funds || []).reduce((s, f) => s + (Number(f.pnl) || 0), 0);
    const fxCost = (data.fx || []).reduce((s, x) => s + (x.totalCost ? Number(x.totalCost) : 0), 0);
    const fxPnl = (data.fx || []).reduce(
      (s, x) => s + (x.pnl !== null && x.pnl !== undefined ? Number(x.pnl) : 0),
      0
    );
    const goldBase = basePt.gold || cur.gold;
    const goldDiff = cur.gold - goldBase;

    return [
      {
        name: 'Yatırım Fonları',
        subTag: 'Maliyet bazlı',
        color: '#3b82f6',
        diff: fundsPnl,
        pct: fundsCost > 0 ? fundsPnl / fundsCost : 0
      },
      {
        name: 'Altın',
        subTag: `${analysis.baseShortLabel} bazlı`,
        color: '#f59e0b',
        diff: goldDiff,
        pct: goldBase > 0 ? goldDiff / goldBase : 0
      },
      {
        name: 'Döviz',
        subTag: 'Alış ort. bazlı',
        color: '#10b981',
        diff: fxPnl,
        pct: fxCost > 0 ? fxPnl / fxCost : 0
      },
      {
        name: 'Nakit TL',
        subTag: 'Sabit',
        color: '#8b5cf6',
        diff: 0,
        pct: 0
      }
    ];
  }

  const cf = info.classFlows || { funds: 0, gold: 0, fx: 0, cash: 0 };
  const cashFlow = Math.abs(cf.cash) > 0.001 ? cf.cash : info.netFlow;
  const cashOrganicDiff = cur.cash - (basePt.cash || cur.cash) - cashFlow;
  const fundsDiff = cur.funds - (basePt.funds || cur.funds) - cf.funds;
  const goldDiff = cur.gold - (basePt.gold || cur.gold) - cf.gold;
  const fxDiff = cur.fx - (basePt.fx || cur.fx) - cf.fx;

  return [
    {
      name: 'Yatırım Fonları',
      subTag: Math.abs(cf.funds) > 1 ? 'Alım/satım hariç' : '',
      color: '#3b82f6',
      diff: fundsDiff,
      pct: basePt.funds > 0 ? fundsDiff / basePt.funds : 0
    },
    {
      name: 'Altın',
      subTag: Math.abs(cf.gold) > 1 ? 'Alım/satım hariç' : '',
      color: '#f59e0b',
      diff: goldDiff,
      pct: basePt.gold > 0 ? goldDiff / basePt.gold : 0
    },
    {
      name: 'Döviz',
      subTag: Math.abs(cf.fx) > 1 ? 'Alım/satım hariç' : '',
      color: '#10b981',
      diff: fxDiff,
      pct: basePt.fx > 0 ? fxDiff / basePt.fx : 0
    },
    {
      name: 'Nakit TL',
      subTag: Math.abs(cashFlow) > 1 ? 'Nakit akışı hariç' : '',
      color: '#8b5cf6',
      diff: Math.abs(cashOrganicDiff) > 0.5 ? cashOrganicDiff : 0,
      pct: 0
    }
  ];
}

export function computeCustodyFromAssets(data: PortfolioData): CustodyItem[] {
  const map: Record<string, number> = {};
  const add = (inst: string, val: number) => {
    const key = inst && inst.trim() ? inst.trim() : 'Fiziki/Diğer';
    map[key] = (map[key] || 0) + (Number(val) || 0);
  };

  (data.funds || []).forEach((f) => {
    if (f.custodyBreakdown && f.custodyBreakdown.length > 0) {
      f.custodyBreakdown.forEach((b) => add(b.institution, b.value));
    } else {
      add(f.institution || 'İş Bankası', f.marketValue);
    }
  });
  (data.gold || []).forEach((g) => {
    if (g.custodyBreakdown && g.custodyBreakdown.length > 0) {
      g.custodyBreakdown.forEach((b) => add(b.institution, b.value));
    } else {
      add(g.institution || 'Fiziki/Diğer', g.value);
    }
  });
  (data.fx || []).forEach((x) => {
    if (x.custodyBreakdown && x.custodyBreakdown.length > 0) {
      x.custodyBreakdown.forEach((b) => add(b.institution, b.value));
    } else {
      const code = String(x.code || '').trim().toUpperCase();
      const fallbackInst = code === 'USD' || code === 'EUR' ? 'İş Bankası' : 'Fiziki/Diğer';
      add(x.institution || fallbackInst, x.value);
    }
  });
  (data.cash || []).forEach((c) => add(c.institution, c.amount));

  (data.custody || []).forEach((c) => {
    if (c.institution && !(c.institution in map)) {
      map[c.institution] = 0;
    }
  });

  const total = Object.values(map).reduce((a, b) => a + b, 0);
  return Object.keys(map)
    .map((institution) => ({
      institution,
      value: map[institution],
      share: total > 0 ? map[institution] / total : 0
    }))
    .sort((a, b) => b.value - a.value);
}

export function findBaselineFundRecord(
  series: CleanHistoryPoint[],
  analysis: PeriodAnalysis,
  period: PeriodKey
): CleanHistoryPoint | null {
  if (period === 'total') return null;
  const info = analysis.baselines[period];
  if (!info) return null;

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
  const validPoints = series.filter((p) => p.fundMap && Object.keys(p.fundMap).length > 0);
  if (validPoints.length === 0) return null;

  for (let i = validPoints.length - 1; i >= 0; i--) {
    const match =
      period === 'daily'
        ? validPoints[i].dt < startOfToday
        : validPoints[i].dt <= info.pt.dt;
    if (match) return validPoints[i];
  }

  if (period === 'daily') {
    const todayFirst = validPoints.find((p) => p.dt >= startOfToday);
    if (todayFirst) return todayFirst;
  }

  return null;
}

export function filterHistoryByRange(
  series: CleanHistoryPoint[],
  baseDate: Date,
  range: HistoryRange,
  now = new Date()
): CleanHistoryPoint[] {
  let cutoff = baseDate;
  if (range === '1W') cutoff = new Date(Math.max(baseDate.getTime(), now.getTime() - 7 * 86400000));
  else if (range === '1M') cutoff = new Date(Math.max(baseDate.getTime(), now.getTime() - 30 * 86400000));
  else if (range === '1Y') cutoff = new Date(Math.max(baseDate.getTime(), now.getTime() - 365 * 86400000));

  return series.filter((p) => p.dt >= cutoff);
}

export function convertPointToCurrency(
  tryVal: number,
  pointUsdRate: number,
  fallbackUsdRate: number,
  currency: CurrencyCode
): number {
  if (currency === 'TRY') return Number(tryVal || 0);
  const rate = pointUsdRate > 0 ? pointUsdRate : fallbackUsdRate;
  return rate > 0 ? Number(tryVal || 0) / rate : 0;
}

export function computeOrganicSeriesTry(filtered: CleanHistoryPoint[]): number[] {
  let cum = 0;
  return filtered.map((pt, idx) => {
    if (idx === 0) return 0;
    const prev = filtered[idx - 1];
    const step =
      typeof pt.organicReturn === 'number' && !Number.isNaN(pt.organicReturn) && Math.abs(pt.organicReturn) > 0.001
        ? pt.organicReturn
        : pt.total - prev.total - (Number(pt.netCashFlow) || 0);
    cum += step;
    return cum;
  });
}