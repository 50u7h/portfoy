import type { CurrencyCode, PortfolioData, SortKey } from '../types/portfolio';
import { getCurrentClassTotals, type PeriodAnalysis } from '../lib/analytics';
import { formatMoney, formatQty, formatSignedMoney, formatSignedPct } from '../lib/format';
import { CostProgressBar } from './CostProgressBar';

interface AssetsTabProps {
  data: PortfolioData;
  analysis: PeriodAnalysis;
  sortBy: SortKey;
  currency: CurrencyCode;
  isPrivate: boolean;
  onSelectSort: (sort: SortKey) => void;
}

export function AssetsTab({
  data,
  analysis,
  sortBy,
  currency,
  isPrivate,
  onSelectSort
}: AssetsTabProps) {
  const usdRate = Number(data.ticker?.usd) || 0;
  const curClasses = getCurrentClassTotals(data);

  const sortFn = <T extends { value: number; pnl: number | null; pnlPct: number | null }>(a: T, b: T) => {
    if (sortBy === 'pnlPct') return (Number(b.pnlPct) || -999) - (Number(a.pnlPct) || -999);
    if (sortBy === 'pnl') return (Number(b.pnl) || -999999999) - (Number(a.pnl) || -999999999);
    return (Number(b.value) || 0) - (Number(a.value) || 0);
  };

  const sortedFx = [...(data.fx || [])].sort(sortFn);
  const sortedGold = [...(data.gold || [])].sort(sortFn);
  const sortedCash = [...(data.cash || [])].sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0));

  const fxSum = sortedFx.reduce((s, x) => s + x.value, 0);
  const fxTrackedPnl = sortedFx.reduce((s, x) => s + (x.pnl !== null && x.pnl !== undefined ? Number(x.pnl) : 0), 0);
  const goldSum = sortedGold.reduce((s, g) => s + g.value, 0);
  const cashSum = sortedCash.reduce((s, c) => s + c.amount, 0);

  const goldBaseDiff = curClasses.gold - (analysis.baselines.total.pt.gold || curClasses.gold);

  return (
    <section className="space-y-4">
      <div className="card p-3.5 lg:px-5 lg:py-3 flex flex-wrap items-center justify-between gap-2">
        <span className="t-muted text-xs font-semibold">Varlık Kartları Sıralaması:</span>
        <div role="group" aria-label="Varlık sıralama ölçütü" className="inline-flex flex-wrap sub-box p-1 rounded-xl text-xs font-bold gap-1">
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
              className={`${sortBy === s.k ? 'range-active' : 't-muted'} min-h-11 px-3 py-1.5 rounded-lg transition`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-6 items-start">
        <div className="card p-4 lg:p-6">
          <div className="flex justify-between items-start gap-2 mb-3">
            <div>
              <h2 className="t-primary text-base font-bold">Döviz Varlıkları</h2>
              <p className="t-muted text-xs mt-0.5">
                Alış ort. bazlı net:{' '}
                <span className={`font-bold ${fxTrackedPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                  {formatSignedMoney(fxTrackedPnl, currency, usdRate, isPrivate)}
                </span>
              </p>
            </div>
            <span className="text-xs sm:text-sm font-bold text-emerald-500 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-lg tabular-nums shrink-0">
              {formatMoney(fxSum, currency, usdRate, isPrivate)}
            </span>
          </div>
          <div className="divide-y b-soft">
            {sortedFx.length === 0 ? (
              <p className="t-muted py-4 text-sm">Henüz döviz varlığı yok.</p>
            ) : sortedFx.map((x) => {
              const hasPnl = x.pnl !== null && x.pnl !== undefined && x.avgCost;
              const pnlCls = hasPnl ? ((x.pnl ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500') : 't-muted';
              const costVal = hasPnl ? Number(x.totalCost) || Number(x.amount) * Number(x.avgCost) : 0;

              return (
                <div key={x.code} className="py-3.5 space-y-2">
                  <div className="flex justify-between items-center gap-2">
                    <div className="min-w-0">
                      <div className="t-primary font-bold text-sm">
                        {x.code} <span className="t-muted text-xs font-normal">• {x.name}</span>
                      </div>
                      <div className="t-muted text-xs mt-0.5">
                        {formatQty(x.amount, 2, isPrivate)} adet • Kur: ₺{x.rate.toFixed(4)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="t-primary font-bold text-sm whitespace-nowrap tabular-nums">
                        {formatMoney(x.value, currency, usdRate, isPrivate)}
                      </div>
                      {hasPnl && x.pnl !== null && x.pnlPct !== null && (
                        <div className={`text-xs font-semibold ${pnlCls} whitespace-nowrap tabular-nums mt-0.5`}>
                          {formatSignedMoney(x.pnl, currency, usdRate, isPrivate)} ({formatSignedPct(x.pnlPct)})
                        </div>
                      )}
                    </div>
                  </div>
                  {hasPnl && x.pnl !== null && x.avgCost && (
                    <CostProgressBar
                      costVal={costVal}
                      currentVal={x.value}
                      pnlVal={x.pnl}
                      currency={currency}
                      usdRate={usdRate}
                      isPrivate={isPrivate}
                      extraLeftText={`(₺${Number(x.avgCost).toFixed(4)})`}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="card p-4 lg:p-6">
          <div className="flex justify-between items-start gap-2 mb-3">
            <div>
              <h2 className="t-primary text-base font-bold">Altın &amp; Kıymetli Madenler</h2>
              <p className="t-muted text-xs mt-0.5">
                {analysis.baseShortLabel}&apos;den beri:{' '}
                <span className={`font-bold ${goldBaseDiff >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                  {formatSignedMoney(goldBaseDiff, currency, usdRate, isPrivate)}
                </span>
              </p>
            </div>
            <span className="text-xs sm:text-sm font-bold text-amber-500 bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 rounded-lg tabular-nums shrink-0">
              {formatMoney(goldSum, currency, usdRate, isPrivate)}
            </span>
          </div>
          <div className="divide-y b-soft">
            {sortedGold.length === 0 ? (
              <p className="t-muted py-4 text-sm">Henüz altın varlığı yok.</p>
            ) : sortedGold.map((g) => {
              const sharePct = goldSum > 0 ? ((g.value / goldSum) * 100).toFixed(1) : '0.0';
              const hasPnl = g.pnl !== null && g.pnl !== undefined && g.avgCost;
              const pnlCls = hasPnl ? ((g.pnl ?? 0) >= 0 ? 'text-emerald-500' : 'text-rose-500') : 't-muted';
              const costVal = hasPnl ? Number(g.totalCost) || Number(g.amount) * Number(g.avgCost) : 0;

              return (
                <div key={g.code} className="py-3.5 space-y-2">
                  <div className="flex justify-between items-center gap-2">
                    <div className="min-w-0">
                      <div className="t-primary font-bold text-sm">
                        {g.code} <span className="t-muted text-xs font-normal">• {g.name}</span>
                      </div>
                      <div className="t-muted text-xs mt-0.5">
                        {formatQty(g.amount, 2, isPrivate)} • Birim: ₺
                        {g.price.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="t-primary font-bold text-sm whitespace-nowrap tabular-nums">
                        {formatMoney(g.value, currency, usdRate, isPrivate)}
                      </div>
                      {hasPnl && g.pnl !== null && g.pnlPct !== null ? (
                        <div className={`text-xs font-semibold ${pnlCls} whitespace-nowrap tabular-nums mt-0.5`}>
                          {formatSignedMoney(g.pnl, currency, usdRate, isPrivate)} ({formatSignedPct(g.pnlPct)})
                        </div>
                      ) : (
                        <div className="t-muted text-[11px] tabular-nums mt-0.5">Altın Payı: %{sharePct}</div>
                      )}
                    </div>
                  </div>
                  {hasPnl && g.pnl !== null && (
                    <CostProgressBar
                      costVal={costVal}
                      currentVal={g.value}
                      pnlVal={g.pnl}
                      currency={currency}
                      usdRate={usdRate}
                      isPrivate={isPrivate}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="card p-4 lg:p-6">
          <div className="flex justify-between items-start gap-2 mb-3">
            <div>
              <h2 className="t-primary text-base font-bold">Nakit TL Bakiyeleri</h2>
              <p className="t-muted text-xs mt-0.5">Kurum bazlı likit bakiye</p>
            </div>
            <span className="text-xs sm:text-sm font-bold text-blue-500 bg-blue-500/10 border border-blue-500/20 px-2.5 py-1 rounded-lg tabular-nums shrink-0">
              {formatMoney(cashSum, currency, usdRate, isPrivate)}
            </span>
          </div>
          <div className="divide-y b-soft">
            {sortedCash.length === 0 ? (
              <p className="t-muted py-4 text-sm">Henüz nakit bakiyesi yok.</p>
            ) : sortedCash.map((c) => (
              <div key={c.institution} className="py-3.5 flex justify-between items-center">
                <span className="t-secondary font-medium text-sm">{c.institution}</span>
                <span className="t-primary font-bold text-sm tabular-nums">
                  {formatMoney(c.amount, currency, usdRate, isPrivate)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
