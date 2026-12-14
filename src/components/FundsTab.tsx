import { useMemo } from 'react';
import type { CleanHistoryPoint, CurrencyCode, PeriodKey, PortfolioData, SortKey } from '../types/portfolio';
import { findBaselineFundRecord, type PeriodAnalysis } from '../lib/analytics';
import { formatMoney, formatQty, formatSignedMoney, formatSignedPct } from '../lib/format';
import { CostProgressBar } from './CostProgressBar';

interface FundsTabProps {
  data: PortfolioData;
  series: CleanHistoryPoint[];
  analysis: PeriodAnalysis;
  selectedPeriod: PeriodKey;
  sortBy: SortKey;
  currency: CurrencyCode;
  isPrivate: boolean;
  onSelectPeriod: (period: PeriodKey) => void;
  onSelectSort: (sort: SortKey) => void;
}

const PERIOD_LABELS: Record<PeriodKey, string> = {
  daily: 'Günlük Net Getiri',
  weekly: 'Haftalık Net Getiri',
  monthly: 'Aylık Net Getiri',
  total: 'Toplam Net Getiri (Maliyet Bazlı)'
};

export function FundsTab({
  data,
  series,
  analysis,
  selectedPeriod,
  sortBy,
  currency,
  isPrivate,
  onSelectPeriod,
  onSelectSort
}: FundsTabProps) {
  const usdRate = Number(data.ticker?.usd) || 0;
  const fundsList = data.funds || [];
  const totalFundsTry = fundsList.reduce((s, f) => s + f.marketValue, 0);
  const totalFundsCost = fundsList.reduce(
    (s, f) => s + (Number(f.totalCost) || f.marketValue - f.pnl),
    0
  );

  const { computedFunds, baseDateTag, periodPnlSum } = useMemo(() => {
    const baseRecord = findBaselineFundRecord(series, analysis, selectedPeriod);
    const baseMap = baseRecord ? baseRecord.fundMap : null;

    let tag = '';
    if (selectedPeriod !== 'total') {
      if (baseRecord && baseRecord.dt) {
        const dStr =
          `${String(baseRecord.dt.getDate()).padStart(2, '0')}.${String(baseRecord.dt.getMonth() + 1).padStart(2, '0')} ` +
          `${String(baseRecord.dt.getHours()).padStart(2, '0')}:${String(baseRecord.dt.getMinutes()).padStart(2, '0')}`;
        tag = ` (Baz: ${dStr})`;
      } else {
        tag = ` (${analysis.baseShortLabel}'den beri kümülatif)`;
      }
    }

    const items = fundsList.map((f) => {
      const costVal = Number(f.totalCost) || Math.max(0, Number(f.marketValue) - Number(f.pnl));
      if (selectedPeriod === 'total') {
        return { ...f, costVal, dispPnl: f.pnl, dispPct: f.pnlPct, isCumulativeFallback: false };
      }
      if (baseMap && baseMap[f.code] !== undefined) {
        const baseVal = Number(baseMap[f.code]);
        const diff = f.marketValue - baseVal;
        const pct = baseVal > 0 ? diff / baseVal : 0;
        return { ...f, costVal, dispPnl: diff, dispPct: pct, isCumulativeFallback: false };
      }
      return { ...f, costVal, dispPnl: f.pnl, dispPct: f.pnlPct, isCumulativeFallback: true };
    });

    items.sort((a, b) => {
      if (sortBy === 'pnlPct') return (b.dispPct || 0) - (a.dispPct || 0);
      if (sortBy === 'pnl') return (b.dispPnl || 0) - (a.dispPnl || 0);
      return (b.marketValue || 0) - (a.marketValue || 0);
    });

    const sum = items.reduce((s, f) => s + f.dispPnl, 0);
    return { computedFunds: items, baseDateTag: tag, periodPnlSum: sum };
  }, [fundsList, series, analysis, selectedPeriod, sortBy]);

  const sumColor =
    periodPnlSum > 0.01 ? 'text-emerald-500' : periodPnlSum < -0.01 ? 'text-rose-500' : 't-primary';

  return (
    <section className="space-y-4 lg:space-y-5">
      <div className="card p-4 lg:p-5 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2.5">
          <div className="min-w-0">
            <div className="t-muted text-xs">
              Toplam Fon Portföyü{' '}
              <span className="opacity-75 whitespace-nowrap">
                (Ana Para: {formatMoney(totalFundsCost, currency, usdRate, isPrivate)})
              </span>
            </div>
            <div className="t-primary text-xl sm:text-2xl font-extrabold mt-0.5 whitespace-nowrap tabular-nums">
              {formatMoney(totalFundsTry, currency, usdRate, isPrivate)}
            </div>
          </div>
          <div className="sm:text-right pt-2 sm:pt-0 border-t sm:border-t-0 b-soft flex sm:block items-baseline justify-between gap-2">
            <div className="t-muted text-xs">
              {PERIOD_LABELS[selectedPeriod]}
              <span className="opacity-75">{baseDateTag}</span>
            </div>
            <div className={`text-base lg:text-lg font-bold ${sumColor} sm:mt-0.5 whitespace-nowrap tabular-nums`}>
              {formatSignedMoney(periodPnlSum, currency, usdRate, isPrivate)}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t b-soft">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="t-muted text-xs font-medium">Dönem:</span>
            <div role="group" aria-label="Fon getiri dönemi" className="inline-flex flex-wrap sub-box p-1 rounded-xl text-xs font-bold gap-1">
              {(['daily', 'weekly', 'monthly', 'total'] as PeriodKey[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => onSelectPeriod(p)}
                  className={`${
                    selectedPeriod === p ? 'range-active' : 't-muted'
                  } min-h-11 px-2.5 py-1 rounded-lg transition`}
                >
                  {p === 'daily' ? 'Günlük' : p === 'weekly' ? 'Haftalık' : p === 'monthly' ? 'Aylık' : 'Toplam'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="t-muted text-xs font-medium">Sırala:</span>
            <div role="group" aria-label="Fon sıralama ölçütü" className="inline-flex flex-wrap sub-box p-1 rounded-xl text-xs font-bold gap-1">
              {(
                [
                  { k: 'value', label: `Tutar (${currency === 'USD' ? '$' : '₺'})` },
                  { k: 'pnlPct', label: 'Getiri (%)' },
                  { k: 'pnl', label: `Net Kâr (${currency === 'USD' ? '$' : '₺'})` }
                ] as { k: SortKey; label: string }[]
              ).map((s) => (
                <button
                  key={s.k}
                  type="button"
                  onClick={() => onSelectSort(s.k)}
                  className={`${
                    sortBy === s.k ? 'range-active' : 't-muted'
                  } min-h-11 px-2.5 py-1 rounded-lg transition`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {computedFunds.length === 0 ? (
        <div className="card p-8 text-center">
          <h2 className="t-primary font-bold">Henüz fon kaydı yok</h2>
          <p className="t-muted text-sm mt-1">Fon bakiyeleri Google E-Tablolarınızdaki verilerden burada görünür.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 lg:gap-5">
          {computedFunds.map((f) => {
          const badgeCls =
            f.dispPnl >= 0
              ? 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20'
              : 'text-rose-500 bg-rose-500/10 border-rose-500/20';
          const pnlTextCls = f.dispPnl >= 0 ? 'text-emerald-500' : 'text-rose-500';
          const instLabel =
            f.custodyBreakdown && f.custodyBreakdown.length > 1
              ? f.custodyBreakdown.map((b) => b.institution).join(' + ')
              : f.institution || 'İş Bankası';

          return (
            <div key={f.code} className="card p-4 lg:p-5 flex flex-col justify-between gap-3">
              <div className="flex justify-between items-start gap-2">
                <div className="min-w-0">
                  <div className="t-primary font-bold text-base">
                    {f.code} <span className="t-muted text-xs font-normal">• {instLabel}</span>
                  </div>
                  <div className="t-muted text-xs sm:text-sm line-clamp-1 mt-0.5">{f.name}</div>
                </div>
                <span className={`text-xs font-bold ${badgeCls} border px-2.5 py-0.5 rounded-lg shrink-0 tabular-nums`}>
                  {formatSignedPct(f.dispPct)}
                </span>
              </div>

              <div className="sub-box rounded-xl p-2.5">
                <CostProgressBar
                  costVal={f.costVal}
                  currentVal={f.marketValue}
                  pnlVal={f.pnl}
                  currency={currency}
                  usdRate={usdRate}
                  isPrivate={isPrivate}
                />
              </div>

              <div className="pt-2.5 border-t b-soft flex justify-between items-end gap-2">
                <div className="t-muted text-xs whitespace-nowrap">
                  {formatQty(f.lots, 0, isPrivate)} lot • ₺{f.price.toFixed(4)}
                </div>
                <div className="text-right shrink-0">
                  <div className="t-primary font-bold text-base whitespace-nowrap tabular-nums">
                    {formatMoney(f.marketValue, currency, usdRate, isPrivate)}
                  </div>
                  <div className={`text-xs ${pnlTextCls} font-semibold whitespace-nowrap tabular-nums`}>
                    {formatSignedMoney(f.dispPnl, currency, usdRate, isPrivate)}
                    {f.isCumulativeFallback && (
                      <span className="t-muted font-normal text-[10px]"> ({analysis.baseShortLabel}&apos;den)</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
          })}
        </div>
      )}
    </section>
  );
}
