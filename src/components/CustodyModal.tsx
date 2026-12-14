import type { CurrencyCode, CustodyItem, PortfolioData } from '../types/portfolio';
import { formatMoney, formatQty } from '../lib/format';
import { useModalAccessibility } from '../lib/useModalAccessibility';

interface CustodyModalProps {
  institution: string | null;
  data: PortfolioData;
  custodyList: CustodyItem[];
  currency: CurrencyCode;
  isPrivate: boolean;
  onClose: () => void;
}

interface DetailGroup {
  label: string;
  color: string;
  items: { title: string; subtitle: string; meta: string; value: number }[];
}

export function CustodyModal({
  institution,
  data,
  custodyList,
  currency,
  isPrivate,
  onClose
}: CustodyModalProps) {
  const dialogRef = useModalAccessibility<HTMLDivElement>(!!institution, onClose);

  if (!institution) return null;

  const target = institution.trim();
  const usdRate = Number(data.ticker?.usd) || 0;
  const custodyItem = custodyList.find((c) => c.institution === target);
  const totalVal = custodyItem ? custodyItem.value : 0;
  const sharePct = custodyItem ? (custodyItem.share * 100).toFixed(1) : '0.0';

  const groups: DetailGroup[] = [];

  const fundItems: DetailGroup['items'] = [];
  (data.funds || []).forEach((f) => {
    const slices = f.custodyBreakdown?.length
      ? f.custodyBreakdown
      : [{ institution: f.institution || 'İş Bankası', qty: f.lots, value: f.marketValue }];
    const match = slices.find((s) => s.institution.trim() === target);
    if (match && match.value > 0) {
      fundItems.push({
        title: f.code,
        subtitle: f.name,
        meta: `${formatQty(match.qty, 0, isPrivate)} lot`,
        value: match.value
      });
    }
  });
  if (fundItems.length > 0) {
    groups.push({ label: 'Yatırım Fonları', color: 'text-blue-500', items: fundItems });
  }

  const fxItems: DetailGroup['items'] = [];
  (data.fx || []).forEach((x) => {
    const code = String(x.code || '').trim().toUpperCase();
    const fallbackInst = code === 'USD' || code === 'EUR' ? 'İş Bankası' : 'Fiziki/Diğer';
    const slices = x.custodyBreakdown?.length
      ? x.custodyBreakdown
      : [{ institution: x.institution || fallbackInst, qty: x.amount, value: x.value }];
    const match = slices.find((s) => s.institution.trim() === target);
    if (match && match.value > 0) {
      fxItems.push({
        title: x.code,
        subtitle: x.name,
        meta: `${formatQty(match.qty, 2, isPrivate)} adet • ₺${Number(x.rate).toFixed(4)}`,
        value: match.value
      });
    }
  });
  if (fxItems.length > 0) {
    groups.push({ label: 'Döviz Varlıkları', color: 'text-emerald-500', items: fxItems });
  }

  const goldItems: DetailGroup['items'] = [];
  (data.gold || []).forEach((g) => {
    const slices = g.custodyBreakdown?.length
      ? g.custodyBreakdown
      : [{ institution: g.institution || 'Fiziki/Diğer', qty: g.amount, value: g.value }];
    const match = slices.find((s) => s.institution.trim() === target);
    if (match && match.value > 0) {
      goldItems.push({
        title: g.code,
        subtitle: g.name,
        meta: `${formatQty(match.qty, 2, isPrivate)} birim`,
        value: match.value
      });
    }
  });
  if (goldItems.length > 0) {
    groups.push({ label: 'Altın & Kıymetli Madenler', color: 'text-amber-500', items: goldItems });
  }

  const matchingCash = (data.cash || []).filter(
    (c) => String(c.institution || '').trim() === target && Number(c.amount) > 0
  );
  if (matchingCash.length > 0) {
    groups.push({
      label: 'Nakit TL',
      color: 'text-purple-500',
      items: matchingCash.map((c) => ({
        title: 'TRY',
        subtitle: 'Nakit Türk Lirası',
        meta: 'Vadesiz / Nakit Bakiye',
        value: c.amount
      }))
    });
  }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-40 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="custody-modal-title"
        tabIndex={-1}
        className="card w-full max-w-lg lg:max-w-xl p-5 space-y-4 max-h-[86vh] flex flex-col"
      >
        <div className="flex justify-between items-start gap-3 border-b b-soft pb-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 id="custody-modal-title" className="t-primary font-bold text-base lg:text-lg">{target}</h3>
              <span className="text-xs font-bold text-blue-500 bg-blue-500/10 border border-blue-500/25 px-2 py-0.5 rounded-lg">
                %{sharePct}
              </span>
            </div>
            <p className="t-secondary text-sm font-semibold mt-1 tabular-nums">
              {formatMoney(totalVal, 'TRY', usdRate, isPrivate)} • {formatMoney(totalVal, 'USD', usdRate, isPrivate)} USD
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="t-muted hover:t-primary text-2xl leading-none px-1"
          >
            &times;
          </button>
        </div>

        <div className="space-y-3 overflow-y-auto pr-1 text-sm">
          {groups.length === 0 ? (
            <div className="sub-box rounded-xl p-6 text-center t-muted text-sm">
              Bu saklama yerinde şu an kayıtlı aktif varlık bulunmuyor.
            </div>
          ) : (
            groups.map((g) => {
              const groupSum = g.items.reduce((s, it) => s + Number(it.value || 0), 0);
              return (
                <div key={g.label} className="sub-box rounded-xl p-3.5 space-y-2.5">
                  <div className="flex justify-between items-center border-b b-soft pb-2">
                    <span className={`text-xs font-bold uppercase tracking-wider ${g.color}`}>{g.label}</span>
                    <span className="t-primary text-sm font-bold tabular-nums">
                      {formatMoney(groupSum, currency, usdRate, isPrivate)}
                    </span>
                  </div>
                  <div className="divide-y b-soft">
                    {g.items.map((it) => (
                      <div key={it.title} className="py-2 first:pt-0 last:pb-0 flex justify-between items-center gap-3">
                        <div className="min-w-0">
                          <div className="t-primary font-bold text-sm">
                            {it.title} <span className="t-muted font-normal text-xs">• {it.subtitle}</span>
                          </div>
                          <div className="t-muted text-xs mt-0.5">{it.meta}</div>
                        </div>
                        <div className="t-primary font-bold text-sm whitespace-nowrap tabular-nums shrink-0">
                          {formatMoney(it.value, currency, usdRate, isPrivate)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
