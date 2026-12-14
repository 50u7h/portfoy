import type { CurrencyCode, PeriodKey, PortfolioData, TabKey } from '../types/portfolio';
import { computeAttributionItems, type PeriodAnalysis } from '../lib/analytics';
import { formatMoney, formatSignedMoney, formatSignedPct } from '../lib/format';

interface HeroSummaryProps {
  data: PortfolioData;
  analysis: PeriodAnalysis;
  activeTab: TabKey;
  selectedPeriod: PeriodKey;
  currency: CurrencyCode;
  isPrivate: boolean;
  onSelectPeriod: (period: PeriodKey) => void;
  onSwitchTab: (tab: TabKey) => void;
}

const PERIOD_KEYS: { key: PeriodKey; title: string }[] = [
  { key: 'daily', title: 'Günlük' },
  { key: 'weekly', title: 'Haftalık' },
  { key: 'monthly', title: 'Aylık' },
  { key: 'total', title: 'Toplam' }
];

export function HeroSummary({
  data,
  analysis,
  activeTab,
  selectedPeriod,
  currency,
  isPrivate,
  onSelectPeriod,
  onSwitchTab
}: HeroSummaryProps) {
  const usdRate = Number(data.ticker?.usd) || 0;
  const primaryFormatted = formatMoney(data.totalValue, currency, usdRate, isPrivate);
  const secondaryFormatted =
    currency === 'TRY'
      ? `${formatMoney(data.totalValue, 'USD', usdRate, isPrivate)} USD`
      : `${formatMoney(data.totalValue, 'TRY', usdRate, isPrivate)} TRY`;

  const daily = analysis.baselines.daily;
  const dailyPct = daily.baseTry > 0 ? daily.diffTry / daily.baseTry : 0;
  const dailyColor =
    daily.diffTry > 0.01 ? 'text-emerald-500' : daily.diffTry < -0.01 ? 'text-rose-500' : 't-primary';
  const dailyPill =
    daily.diffTry > 0.01
      ? 'bg-emerald-500/15 text-emerald-500'
      : daily.diffTry < -0.01
        ? 'bg-rose-500/15 text-rose-500'
        : 'bg-slate-500/15 t-muted';

  const activeInfo = analysis.baselines[selectedPeriod];
  const attrItems = computeAttributionItems(data, analysis, selectedPeriod);
  const attrSubtitle =
    selectedPeriod === 'total'
      ? `Fon & Döviz alış maliyeti, Altın ${analysis.baseShortLabel} bazlı net kâr/zarar`
      : `${activeInfo.sub} varlık sınıfı bazında etki (alım/satım arındırılmış)`;

  return (
    <>
      {activeTab !== 'overview' && (
        <button
          type="button"
          onClick={() => onSwitchTab('overview')}
          aria-label="Genel bakışa dön"
          className="lg:hidden card hero-card w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer active:scale-[0.99] transition"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="t-muted text-[10px] font-semibold uppercase tracking-wider">Toplam Portföy</span>
              <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded tabular-nums ${dailyPill}`}>
                {formatSignedPct(dailyPct)}
              </span>
            </div>
            <div className="t-primary text-base font-extrabold tabular-nums truncate mt-0.5">
              {primaryFormatted}
            </div>
          </div>
          <div className="text-right shrink-0">
            <div className="t-muted text-[10px] font-semibold whitespace-nowrap">Günlük Değişim</div>
            <div className={`text-xs font-bold whitespace-nowrap tabular-nums mt-0.5 ${dailyColor}`}>
              {formatSignedMoney(daily.diffTry, currency, usdRate, isPrivate)}
            </div>
          </div>
        </button>
      )}

      <div
        className={`${
          activeTab === 'overview' ? '' : 'hidden lg:block'
        } card hero-card p-4 lg:p-6 space-y-4`}
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6 items-center">
          <div className="lg:col-span-4 flex items-start justify-between lg:block gap-2">
            <div>
              <div className="flex items-center gap-2">
                <span className="t-muted text-xs font-semibold uppercase tracking-wider">
                  Toplam Portföy Değeri
                </span>
                <span className="hidden lg:inline-block t-secondary sub-box text-[11px] px-2.5 py-0.5 rounded-lg">
                  Baz: {analysis.baseFullLabel}
                </span>
              </div>
              <div className="t-primary text-[32px] leading-tight sm:text-4xl lg:text-4xl font-extrabold tracking-tight mt-1.5 tabular-nums">
                {primaryFormatted}
              </div>
              <div className="text-sm sm:text-base text-emerald-500 font-semibold mt-1 tabular-nums">
                {secondaryFormatted}
              </div>
            </div>
            <span className="lg:hidden t-secondary sub-box text-[11px] px-2.5 py-1 rounded-lg whitespace-nowrap">
              Baz: {analysis.baseFullLabel}
            </span>
          </div>

          <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-2 lg:gap-3 pt-3.5 lg:pt-0 border-t lg:border-t-0 lg:border-l b-soft lg:pl-6">
            {PERIOD_KEYS.map(({ key, title }) => {
              const b = analysis.baselines[key];
              const pct = b.baseTry > 0 ? b.diffTry / b.baseTry : 0;
              const isPos = b.diffTry > 0.01;
              const isNeg = b.diffTry < -0.01;
              const valCls = isPos ? 'text-emerald-500' : isNeg ? 'text-rose-500' : 't-primary';
              const pctCls = isPos ? 'text-emerald-500' : isNeg ? 'text-rose-500' : 't-muted';

              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onSelectPeriod(key)}
                  aria-pressed={selectedPeriod === key}
                  className={`text-left sub-box rounded-xl p-2.5 lg:p-3.5 min-w-0 cursor-pointer transition ${
                    selectedPeriod === key ? 'period-box-active' : 'hover:border-blue-500/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="t-muted text-[11px] lg:text-xs font-semibold truncate">{title}</span>
                    <span className="text-[10px] text-blue-500 font-bold">Detay</span>
                  </div>
                  <div className={`text-sm sm:text-base font-bold mt-1 whitespace-nowrap tabular-nums ${valCls}`}>
                    {formatSignedMoney(b.diffTry, currency, usdRate, isPrivate)}
                  </div>
                  <div className={`text-xs font-semibold mt-0.5 whitespace-nowrap tabular-nums ${pctCls}`}>
                    {formatSignedPct(pct)}
                  </div>
                  <div className="t-muted text-[11px] mt-0.5 truncate">{b.sub}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-3.5 border-t b-soft">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-blue-500" />
              <span className="t-secondary text-xs font-bold">{activeInfo.label} Değişim Katkı Analizi</span>
            </div>
            <span className="t-muted text-[11px]">{attrSubtitle}</span>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 lg:gap-3">
            {attrItems.map((it) => {
              const colorCls =
                it.diff > 0.01 ? 'text-emerald-500' : it.diff < -0.01 ? 'text-rose-500' : 't-primary';
              return (
                <div key={it.name} className="sub-box rounded-xl px-3 py-2.5 flex flex-col justify-between gap-1">
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: it.color }} />
                      <span className="t-secondary text-xs font-semibold truncate">{it.name}</span>
                    </div>
                    <span className={`text-[11px] font-bold ${colorCls} whitespace-nowrap tabular-nums shrink-0`}>
                      {formatSignedPct(it.pct)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 mt-0.5">
                    <div className={`text-sm font-extrabold ${colorCls} whitespace-nowrap tabular-nums`}>
                      {formatSignedMoney(it.diff, currency, usdRate, isPrivate)}
                    </div>
                    {it.subTag && <span className="t-muted text-[10px] whitespace-nowrap">{it.subTag}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}
