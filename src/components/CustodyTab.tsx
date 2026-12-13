import type { CurrencyCode, CustodyItem } from '../types/portfolio';
import { formatMoney } from '../lib/format';

interface CustodyTabProps {
  custody: CustodyItem[];
  showZero: boolean;
  currency: CurrencyCode;
  usdRate: number;
  isPrivate: boolean;
  onToggleZero: () => void;
  onOpenDetail: (institution: string) => void;
}

export function CustodyTab({
  custody,
  showZero,
  currency,
  usdRate,
  isPrivate,
  onToggleZero,
  onOpenDetail
}: CustodyTabProps) {
  const visible = showZero ? custody : custody.filter((c) => Number(c.value) > 0.01);

  return (
    <section>
      <div className="card p-4 lg:p-6">
        <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
          <div>
            <h2 className="t-primary text-base font-bold">Saklama Yeri Dağılımı</h2>
            <p className="t-muted text-xs">İçeriğini görmek için ilgili karta tıklayın</p>
          </div>
          <button
            type="button"
            onClick={onToggleZero}
            className="ctrl-btn text-xs px-3 py-2 rounded-lg font-semibold transition"
          >
            {showZero ? '0 Bakiyeleri Gizle' : '0 Bakiyeleri Göster'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 lg:gap-5">
          {visible.map((c) => {
            const pct = (c.share * 100).toFixed(1);
            return (
              <button
                key={c.institution}
                type="button"
                onClick={() => onOpenDetail(c.institution)}
                className="text-left sub-box rounded-xl p-4 space-y-2.5 cursor-pointer hover:border-blue-500/60 hover:bg-blue-500/5 transition group"
              >
                <div className="flex justify-between items-center text-sm sm:text-base gap-2">
                  <span className="t-primary font-semibold group-hover:text-blue-400 transition">
                    {c.institution} <span className="t-muted text-xs font-normal">(%{pct})</span>
                  </span>
                  <span className="t-primary font-bold tabular-nums">
                    {formatMoney(c.value, currency, usdRate, isPrivate)}
                  </span>
                </div>
                <div className="w-full bg-slate-500/20 rounded-full h-2.5 overflow-hidden">
                  <div
                    className="bg-blue-600 h-2.5 rounded-full"
                    style={{ width: `${Math.min(100, Number(pct))}%` }}
                  />
                </div>
                <div className="flex justify-end">
                  <span className="text-xs text-blue-500/90 group-hover:text-blue-400 font-semibold">
                    Detayları gör →
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
