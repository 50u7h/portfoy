import type { CurrencyCode } from '../types/portfolio';
import { formatMoney, formatSignedMoney } from '../lib/format';

interface CostProgressBarProps {
  costVal: number;
  currentVal: number;
  pnlVal: number;
  currency: CurrencyCode;
  usdRate: number;
  isPrivate: boolean;
  extraLeftText?: string;
}

export function CostProgressBar({
  costVal,
  currentVal,
  pnlVal,
  currency,
  usdRate,
  isPrivate,
  extraLeftText = ''
}: CostProgressBarProps) {
  const costRatio = currentVal > 0 ? Math.min(100, Math.max(0, (costVal / currentVal) * 100)) : 100;
  const profitRatio = Math.max(0, 100 - costRatio);
  const pnlCls = pnlVal >= 0 ? 'text-emerald-500' : 'text-rose-500';
  const barCls = pnlVal >= 0 ? 'bg-emerald-500' : 'bg-rose-500';

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap justify-between gap-x-2 text-[11px] t-muted">
        <span className="whitespace-nowrap">
          Maliyet:{' '}
          <strong className="t-secondary tabular-nums">
            {formatMoney(costVal, currency, usdRate, isPrivate)}
          </strong>
          {extraLeftText ? ` ${extraLeftText}` : ''}
        </span>
        <span className={`${pnlCls} font-semibold whitespace-nowrap tabular-nums`}>
          {formatSignedMoney(pnlVal, currency, usdRate, isPrivate)}
        </span>
      </div>
      <div className="w-full h-1.5 rounded-full bg-slate-500/20 overflow-hidden flex">
        <div className="bg-blue-500 h-1.5 transition-all" style={{ width: `${costRatio.toFixed(1)}%` }} />
        <div className={`${barCls} h-1.5 transition-all`} style={{ width: `${profitRatio.toFixed(1)}%` }} />
      </div>
    </div>
  );
}
