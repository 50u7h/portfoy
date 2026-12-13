import { useEffect, useMemo, useState } from 'react';
import { Download, Pencil } from 'lucide-react';
import type { TransactionItem } from '../types/portfolio';
import { csvCell } from '../lib/format';

interface TransactionsTabProps {
  transactions: TransactionItem[];
  isPrivate: boolean;
  onOpenAdd: () => void;
  onOpenEdit: (tx: TransactionItem) => void;
  onDelete: (tx: TransactionItem) => void;
}

const FILTER_OPTIONS = ['ALL', 'Fon', 'Altın', 'Döviz', 'Nakit TL'] as const;

export function TransactionsTab({
  transactions,
  isPrivate,
  onOpenAdd,
  onOpenEdit,
  onDelete
}: TransactionsTabProps) {
  const [classFilter, setClassFilter] = useState<string>('ALL');
  const [query, setQuery] = useState<string>('');
  const [pendingDeleteKey, setPendingDeleteKey] = useState<string | null>(null);

  useEffect(() => {
    if (!pendingDeleteKey) return;
    const t = setTimeout(() => setPendingDeleteKey(null), 3000);
    return () => clearTimeout(t);
  }, [pendingDeleteKey]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (transactions || []).filter((t) => {
      if (classFilter !== 'ALL' && String(t.assetClass).trim() !== classFilter) return false;
      if (q) {
        const hay = `${t.code} ${t.name} ${t.institution} ${t.type} ${t.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, classFilter, query]);

  function handleExportCsv() {
    const headers = [
      'Tarih',
      'Varlık Sınıfı',
      'Kod',
      'Varlık Adı',
      'İşlem Türü',
      'Miktar',
      'Birim Fiyat',
      'Toplam Tutar',
      'Saklama Yeri',
      'Not',
      'İşlem ID'
    ];
    const lines = [
      headers.map(csvCell).join(','),
      ...filtered.map((t) =>
        [
          t.date,
          t.assetClass,
          t.code,
          t.name,
          t.type,
          t.qty,
          t.unitPrice,
          t.totalCost,
          t.institution,
          t.notes,
          t.id
        ]
          .map(csvCell)
          .join(',')
      )
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `portfoy-islemler-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function renderDeleteBtn(t: TransactionItem, isDesktop: boolean) {
    const key = t.id || String(t.rowNum);
    const isArmed = pendingDeleteKey === key;
    return (
      <button
        type="button"
        onClick={() => {
          if (isArmed) {
            setPendingDeleteKey(null);
            onDelete(t);
          } else {
            setPendingDeleteKey(key);
          }
        }}
        className={
          isArmed
            ? `text-xs font-bold bg-rose-600 text-white px-3 ${isDesktop ? 'py-1' : 'py-1.5'} rounded-lg shrink-0 transition animate-pulse`
            : `text-xs text-rose-500 ${isDesktop ? 'hover:bg-rose-500/15 py-1' : 'py-1.5'} border border-rose-500/30 px-3 rounded-lg shrink-0 transition`
        }
      >
        {isArmed ? 'Onayla?' : 'Sil'}
      </button>
    );
  }

  return (
    <section>
      <div className="card p-4 lg:p-6 space-y-4">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <h2 className="t-primary text-base font-bold">İşlem &amp; Varlık Kayıtları</h2>
            <p className="t-muted text-xs">
              {filtered.length} kayıt gösteriliyor (toplam {transactions.length})
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="ctrl-btn text-xs lg:text-sm px-3 py-2 rounded-lg font-semibold transition inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={onOpenAdd}
              className="text-xs lg:text-sm bg-blue-600/15 hover:bg-blue-600/25 text-blue-500 border border-blue-500/30 px-3.5 py-2 rounded-lg font-semibold transition"
            >
              + Ekle
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row justify-between gap-2.5">
          <div className="inline-flex flex-wrap sub-box p-1 rounded-xl text-xs font-semibold gap-1">
            {FILTER_OPTIONS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setClassFilter(f)}
                className={`${classFilter === f ? 'range-active' : 't-muted'} px-2.5 py-1.5 rounded-lg`}
              >
                {f === 'ALL' ? 'Tümü' : f}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Kod, varlık adı veya saklama yeri ara..."
            className="ctrl-btn rounded-xl px-3 py-2 text-xs sm:text-sm w-full sm:w-64 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="lg:hidden divide-y b-soft">
          {filtered.length === 0 ? (
            <p className="t-muted text-sm py-4 text-center">Eşleşen işlem kaydı bulunamadı.</p>
          ) : (
            filtered.map((t) => (
              <div key={t.id || t.rowNum} className="py-3.5 flex justify-between items-center gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="t-primary font-bold text-sm">{t.code}</span>
                    <span className="sub-box t-secondary text-[11px] px-2 py-0.5 rounded">{t.type}</span>
                    <span className="t-muted text-[11px]">{t.date}</span>
                  </div>
                  <div className="t-secondary text-xs truncate mt-1">
                    {t.name} • {t.institution}
                  </div>
                  <div className="t-muted text-xs mt-0.5">
                    Miktar: {isPrivate ? '•••' : t.qty}
                    {t.unitPrice && t.unitPrice !== '-' && ` • Birim: ${isPrivate ? '•••' : t.unitPrice}`}
                    {t.totalCost && t.totalCost !== '-' && ` • Toplam: ${isPrivate ? '•••' : t.totalCost}`}
                    {t.notes ? ` • ${t.notes}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenEdit(t)}
                    title="Düzenle"
                    aria-label="Düzenle"
                    className="ctrl-btn p-1.5 rounded-lg"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  {renderDeleteBtn(t, false)}
                </div>
              </div>
            ))
          )}
        </div>

        <div className="hidden lg:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b b-soft t-muted text-xs uppercase">
                <th className="py-3 px-3">Tarih</th>
                <th className="py-3 px-3">Sınıf</th>
                <th className="py-3 px-3">Kod</th>
                <th className="py-3 px-3">Varlık Adı</th>
                <th className="py-3 px-3">İşlem</th>
                <th className="py-3 px-3 text-right">Miktar</th>
                <th className="py-3 px-3 text-right">Birim Fiyat</th>
                <th className="py-3 px-3 text-right">Toplam Tutar</th>
                <th className="py-3 px-3">Saklama Yeri</th>
                <th className="py-3 px-3">Not</th>
                <th className="py-3 px-3 text-right">İşlem</th>
              </tr>
            </thead>
            <tbody className="divide-y b-soft">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={11} className="t-muted py-6 text-center text-xs">
                    Eşleşen işlem kaydı bulunamadı.
                  </td>
                </tr>
              ) : (
                filtered.map((t) => (
                  <tr key={t.id || t.rowNum} className="hover:bg-blue-500/5 transition">
                    <td className="t-muted py-3 px-3 whitespace-nowrap">{t.date}</td>
                    <td className="t-secondary py-3 px-3 whitespace-nowrap">{t.assetClass}</td>
                    <td className="t-primary py-3 px-3 font-bold whitespace-nowrap">{t.code}</td>
                    <td className="t-primary py-3 px-3">{t.name}</td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className="sub-box t-secondary text-xs px-2 py-0.5 rounded">{t.type}</span>
                    </td>
                    <td className="t-primary py-3 px-3 text-right font-semibold tabular-nums whitespace-nowrap">
                      {isPrivate ? '•••' : t.qty}
                    </td>
                    <td className="t-secondary py-3 px-3 text-right tabular-nums whitespace-nowrap">
                      {isPrivate ? '•••' : t.unitPrice || '-'}
                    </td>
                    <td className="t-secondary py-3 px-3 text-right tabular-nums whitespace-nowrap">
                      {isPrivate ? '•••' : t.totalCost || '-'}
                    </td>
                    <td className="t-secondary py-3 px-3 whitespace-nowrap">{t.institution}</td>
                    <td className="t-muted py-3 px-3 text-xs">{t.notes || '-'}</td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenEdit(t)}
                          title="Düzenle"
                          className="ctrl-btn px-2 py-1 rounded-lg text-xs inline-flex items-center gap-1"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        {renderDeleteBtn(t, true)}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
