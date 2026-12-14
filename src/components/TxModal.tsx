import { useEffect, useMemo, useState } from 'react';
import type {
  AssetClass,
  CurrencyCode,
  PortfolioData,
  TransactionInput,
  TransactionItem,
  TxType
} from '../types/portfolio';
import { formatMoney, formatQty, toLocalDateInputValue } from '../lib/format';
import { calculateAvailableQuantity } from '../lib/transactions';
import { useModalAccessibility } from '../lib/useModalAccessibility';

interface TxModalProps {
  isOpen: boolean;
  editingTx: TransactionItem | null;
  initialDraft: TransactionInput | null;
  data: PortfolioData | null;
  currency: CurrencyCode;
  isPrivate: boolean;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmit: (payload: TransactionInput, editingTx: TransactionItem | null) => void;
}

const DEFAULT_INSTITUTIONS = [
  'İş Bankası',
  'Fiziki/Diğer',
  'Garanti',
  'Kuveyt Türk',
  'Midas',
  'Paycell',
  'İyzico',
  'TK'
];

function isCashType(t: TxType): boolean {
  return t === 'Nakit Girişi' || t === 'Nakit Çıkışı';
}

function defaultInstFor(cls: AssetClass, code: string): string {
  if (cls === 'Fon') return 'İş Bankası';
  if (cls === 'Altın') return 'Fiziki/Diğer';
  if (cls === 'Döviz') {
    const c = code.trim().toUpperCase();
    return c === 'USD' || c === 'EUR' ? 'İş Bankası' : 'Fiziki/Diğer';
  }
  return 'İş Bankası';
}

export function TxModal({
  isOpen,
  editingTx,
  initialDraft,
  data,
  currency,
  isPrivate,
  isSubmitting,
  onClose,
  onSubmit
}: TxModalProps) {
  const [date, setDate] = useState(toLocalDateInputValue());
  const [assetClass, setAssetClass] = useState<AssetClass>('Fon');
  const [code, setCode] = useState('');
  const [txType, setTxType] = useState<TxType>('Alış');
  const [name, setName] = useState('');
  const [qtyStr, setQtyStr] = useState('');
  const [priceStr, setPriceStr] = useState('');
  const [institution, setInstitution] = useState('İş Bankası');
  const [customInst, setCustomInst] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState('');
  const dialogRef = useModalAccessibility<HTMLFormElement>(isOpen, onClose);

  const institutionOptions = useMemo(() => {
    const set = new Set<string>(DEFAULT_INSTITUTIONS);
    (data?.institutions || []).forEach((i) => {
      if (i && i.trim()) set.add(i.trim());
    });
    (data?.custody || []).forEach((c) => {
      if (c.institution && c.institution.trim()) set.add(c.institution.trim());
    });
    return Array.from(set);
  }, [data]);

  useEffect(() => {
    if (!isOpen) return;
    setFormError('');
    if (editingTx) {
      const cls = (['Fon', 'Altın', 'Döviz', 'Nakit TL'].includes(editingTx.assetClass)
        ? editingTx.assetClass
        : 'Fon') as AssetClass;
      const typ = ([
        'Alış',
        'Satış',
        'Mevcut Varlık',
        'Nakit Girişi',
        'Nakit Çıkışı'
      ].includes(editingTx.type)
        ? editingTx.type
        : 'Alış') as TxType;
      setDate(editingTx.dateIso || toLocalDateInputValue());
      setAssetClass(cls);
      setCode(editingTx.code || '');
      setTxType(typ);
      setName(editingTx.name || '');
      setQtyStr(editingTx.qtyNum > 0 ? String(editingTx.qtyNum) : '');
      setPriceStr(editingTx.unitPriceNum > 0 ? String(editingTx.unitPriceNum) : '');
      const inst = editingTx.institution || defaultInstFor(cls, editingTx.code);
      if (institutionOptions.includes(inst)) {
        setInstitution(inst);
        setCustomInst('');
      } else {
        setInstitution('__CUSTOM__');
        setCustomInst(inst);
      }
      setNotes(editingTx.notes || '');
      return;
    }

    if (initialDraft) {
      setDate(initialDraft.date || toLocalDateInputValue());
      setAssetClass(initialDraft.assetClass);
      setCode(initialDraft.code);
      setTxType(initialDraft.type);
      setName(initialDraft.name);
      setQtyStr(String(initialDraft.qty));
      setPriceStr(initialDraft.unitPrice);
      if (institutionOptions.includes(initialDraft.institution)) {
        setInstitution(initialDraft.institution);
        setCustomInst('');
      } else {
        setInstitution('__CUSTOM__');
        setCustomInst(initialDraft.institution);
      }
      setNotes(initialDraft.notes);
      return;
    }

    setDate(toLocalDateInputValue());
    setAssetClass('Fon');
    setCode('');
    setTxType('Alış');
    setName('');
    setQtyStr('');
    setPriceStr('');
    setInstitution('İş Bankası');
    setCustomInst('');
    setNotes('');
  }, [isOpen, editingTx, initialDraft, institutionOptions]);

  const presets = useMemo(() => {
    const list: { code: string; name: string; price: string }[] = [];
    if (!data) return list;
    if (assetClass === 'Fon') {
      (data.funds || []).forEach((f) => list.push({ code: f.code, name: f.name, price: String(f.price || '') }));
    } else if (assetClass === 'Altın') {
      (data.gold || []).forEach((g) => list.push({ code: g.code, name: g.name, price: String(g.price || '') }));
    } else if (assetClass === 'Döviz') {
      (data.fx || []).forEach((x) => list.push({ code: x.code, name: x.name, price: String(x.rate || '') }));
    } else {
      list.push({ code: 'TL', name: 'Nakit Türk Lirası', price: '1' });
    }
    return list;
  }, [data, assetClass]);

  const cash = isCashType(txType);

  const existingHolding = useMemo(() => {
    const codeUpper = code.trim().toUpperCase();
    if (!data || !codeUpper || cash) return null;
    if (assetClass === 'Fon') {
      const f = (data.funds || []).find((item) => item.code.toUpperCase() === codeUpper);
      return f ? { qty: Number(f.lots) || 0, avgCost: Number(f.avgCost) || 0, unit: 'lot' } : null;
    }
    if (assetClass === 'Altın') {
      const g = (data.gold || []).find((item) => item.code.toUpperCase() === codeUpper);
      return g ? { qty: Number(g.amount) || 0, avgCost: Number(g.avgCost) || 0, unit: 'birim' } : null;
    }
    if (assetClass === 'Döviz') {
      const x = (data.fx || []).find((item) => item.code.toUpperCase() === codeUpper);
      return x ? { qty: Number(x.amount) || 0, avgCost: Number(x.avgCost) || 0, unit: 'adet' } : null;
    }
    return null;
  }, [data, assetClass, code, cash]);

  const availableQty = useMemo(
    () =>
      calculateAvailableQuantity(
        existingHolding?.qty || 0,
        data?.transactions || [],
        assetClass,
        code,
        date,
        editingTx
      ),
    [existingHolding, data?.transactions, assetClass, code, date, editingTx]
  );

  if (!isOpen) return null;

  const usdRate = Number(data?.ticker?.usd) || 0;
  const qtyNum = Number(qtyStr) || 0;
  const priceNum = Number(priceStr) || 0;
  const totalTry = qtyNum > 0 ? qtyNum * (cash ? 1 : priceNum) : 0;
  const isOversell = !cash && txType === 'Satış' && qtyNum > availableQty + 0.0001;

  function handleClassChange(nextCls: AssetClass) {
    setAssetClass(nextCls);
    if (nextCls === 'Nakit TL' && !cash) {
      setTxType('Nakit Girişi');
      setCode('TL');
      setName('Nakit Türk Lirası');
      setPriceStr('1');
    } else if (nextCls !== 'Nakit TL' && cash) {
      setTxType('Alış');
      setCode('');
      setName('');
      setPriceStr('');
    }
    setInstitution(defaultInstFor(nextCls, code));
  }

  function handleTypeChange(nextType: TxType) {
    if (assetClass === 'Nakit TL' && !isCashType(nextType)) {
      setFormError('Nakit varlıklar için Nakit Girişi veya Nakit Çıkışı kullanın.');
      return;
    }
    setTxType(nextType);
    if (isCashType(nextType)) {
      setAssetClass('Nakit TL');
      setCode('TL');
      setName('Nakit Türk Lirası');
      setPriceStr('1');
    }
  }

  function handlePresetSelect(idxStr: string) {
    if (!idxStr) return;
    const item = presets[Number(idxStr)];
    if (!item) return;
    setCode(item.code);
    setName(item.name);
    setPriceStr(item.price);
    const nextType: TxType = assetClass === 'Fon' ? 'Alış' : assetClass === 'Nakit TL' ? 'Nakit Girişi' : 'Mevcut Varlık';
    setTxType(nextType);
    setInstitution(defaultInstFor(assetClass, item.code));
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanCode = code.trim().toUpperCase();
    if (!date || !cleanCode || qtyNum <= 0) {
      setFormError('Lütfen geçerli bir kod ve 0’dan büyük miktar girin.');
      return;
    }
    if (isOversell) {
      setFormError(`Seçilen işlem tarihindeki bakiye yetersiz. En fazla ${formatQty(availableQty, 2, false)} satabilirsiniz.`);
      return;
    }
    setFormError('');
    const finalInst =
      institution === '__CUSTOM__' ? customInst.trim() || 'Fiziki/Diğer' : institution;

    onSubmit(
      {
        date,
        assetClass,
        code: cleanCode,
        type: txType,
        name: name.trim(),
        qty: qtyNum,
        unitPrice: cash ? '1' : priceStr.trim(),
        institution: finalInst,
        notes: notes.trim()
      },
      editingTx
    );
  }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-40 bg-black/75 backdrop-blur-sm flex items-start lg:items-center justify-center p-3 pt-8 lg:pt-3"
    >
      <form
        ref={dialogRef}
        onSubmit={handleSubmit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tx-modal-title"
        tabIndex={-1}
        aria-busy={isSubmitting}
        className="card w-full max-w-md lg:max-w-lg p-5 space-y-3.5 max-h-[88vh] overflow-y-auto"
      >
        <div className="flex justify-between items-center">
          <h3 id="tx-modal-title" className="t-primary font-bold text-base">
            {editingTx ? 'İşlem Kaydını Düzenle' : 'Yeni İşlem / Bakiye Kaydı'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="t-muted hover:t-primary text-2xl leading-none px-1"
          >
            &times;
          </button>
        </div>

        <fieldset disabled={isSubmitting} className="grid grid-cols-2 gap-3 text-xs sm:text-sm min-w-0 border-0 p-0">
          <legend className="sr-only">İşlem bilgileri</legend>
          <div>
            <label htmlFor="tx-date" className="t-muted text-xs">Tarih</label>
            <input
              id="tx-date"
              type="date"
              value={date}
              max={toLocalDateInputValue()}
              required
              onChange={(e) => setDate(e.target.value)}
              className="ctrl-btn w-full mt-1 rounded-lg px-2.5 py-2.5"
            />
          </div>
          <div>
            <label htmlFor="tx-asset-class" className="t-muted text-xs">Varlık Sınıfı</label>
            <select
              id="tx-asset-class"
              value={assetClass}
              onChange={(e) => handleClassChange(e.target.value as AssetClass)}
              className="ctrl-btn w-full mt-1 rounded-lg px-2.5 py-2.5"
            >
              <option value="Fon">Fon</option>
              <option value="Altın">Altın</option>
              <option value="Döviz">Döviz</option>
              <option value="Nakit TL">Nakit TL</option>
            </select>
          </div>

          <div className="col-span-2">
            <label htmlFor="tx-preset" className="t-muted text-xs">Hızlı Varlık Seçimi</label>
            <select
              id="tx-preset"
              value=""
              onChange={(e) => handlePresetSelect(e.target.value)}
              className="ctrl-btn w-full mt-1 border-blue-500/40 rounded-lg px-2.5 py-2.5"
            >
              <option value="">-- Mevcut varlıktan hızlı seç --</option>
              {presets.map((item, idx) => (
                <option key={`${item.code}-${idx}`} value={String(idx)}>
                  {item.code} — {item.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="tx-code" className="t-muted text-xs">Kod</label>
            <input
              id="tx-code"
              required
              value={code}
              onChange={(e) => {
                const val = e.target.value;
                setCode(val);
                if (assetClass === 'Döviz') {
                  setInstitution(defaultInstFor('Döviz', val));
                }
              }}
              placeholder="PPK"
              className="ctrl-btn w-full mt-1 rounded-lg px-2.5 py-2.5 uppercase"
            />
          </div>
          <div>
            <label htmlFor="tx-type" className="t-muted text-xs">İşlem Türü</label>
            <select
              id="tx-type"
              value={txType}
              onChange={(e) => handleTypeChange(e.target.value as TxType)}
              className="ctrl-btn w-full mt-1 rounded-lg px-2.5 py-2.5"
            >
              <option value="Alış">Alış</option>
              <option value="Satış">Satış</option>
              <option value="Mevcut Varlık">Mevcut Varlık</option>
              <option value="Nakit Girişi">Nakit Girişi</option>
              <option value="Nakit Çıkışı">Nakit Çıkışı</option>
            </select>
          </div>

          {existingHolding && existingHolding.qty > 0 && (
            <div className="col-span-2 sub-box rounded-xl px-3 py-2 text-xs flex items-center justify-between gap-2">
              <span className="t-secondary font-medium">
                Mevcut Bakiye: {formatQty(existingHolding.qty, assetClass === 'Fon' ? 0 : 2, isPrivate)}{' '}
                {existingHolding.unit}
              </span>
              {existingHolding.avgCost > 0 && (
                <span className="t-muted tabular-nums">
                  Ort. Maliyet: ₺
                  {existingHolding.avgCost.toLocaleString('tr-TR', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 4
                  })}
                </span>
              )}
            </div>
          )}

          <div className="col-span-2">
            <label htmlFor="tx-name" className="t-muted text-xs">Varlık Adı</label>
            <input
              id="tx-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="QNB Portföy Para Piyasası Fonu"
              className="ctrl-btn w-full mt-1 rounded-lg px-2.5 py-2.5"
            />
          </div>

          <div>
            <label htmlFor="tx-quantity" className="t-muted text-xs">{cash ? 'Tutar (TL)' : 'Miktar / Lot'}</label>
            <input
              id="tx-quantity"
              type="number"
              min="0.00000001"
              step="any"
              required
              value={qtyStr}
              onChange={(e) => setQtyStr(e.target.value)}
              placeholder={cash ? 'Örn. 10000' : '0'}
              className="ctrl-btn w-full mt-1 rounded-lg px-2.5 py-2.5"
            />
          </div>
          <div>
            <label htmlFor="tx-unit-price" className="t-muted text-xs">{cash ? 'Birim Fiyat' : 'Birim Maliyet (TL)'}</label>
            <input
              id="tx-unit-price"
              type="number"
              step="any"
              disabled={cash}
              value={cash ? '1' : priceStr}
              onChange={(e) => setPriceStr(e.target.value)}
              placeholder="Opsiyonel"
              className={`ctrl-btn w-full mt-1 rounded-lg px-2.5 py-2.5 ${cash ? 'opacity-50' : ''}`}
            />
          </div>

          {(totalTry > 0 || isOversell) && (
            <div className="col-span-2 sub-box rounded-xl px-3 py-2.5 space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="t-muted font-medium">Toplam İşlem Tutarı:</span>
                <span className="t-primary font-extrabold text-sm tabular-nums">
                  {totalTry > 0 ? formatMoney(totalTry, currency, usdRate, isPrivate) : '₺0,00'}
                </span>
              </div>
              {isOversell && (
                <p className="text-[11px] font-semibold text-rose-400" role="alert">
                  Seçilen tarihte en fazla {formatQty(availableQty, 2, false)} satılabilir.
                </p>
              )}
            </div>
          )}

          {txType === 'Mevcut Varlık' && priceNum <= 0 && (
            <p className="col-span-2 t-muted text-[11px] leading-relaxed">
              Maliyet bilinmiyorsa boş bırakabilirsiniz; ancak bu kaydın dış katkısı hesaplanamaz ve
              dönem getiri dağılımı etkilenebilir.
            </p>
          )}

          <div>
            <label htmlFor="tx-institution" className="t-muted text-xs">Saklama Yeri</label>
            <select
              id="tx-institution"
              value={institution}
              onChange={(e) => setInstitution(e.target.value)}
              className="ctrl-btn w-full mt-1 rounded-lg px-2.5 py-2.5"
            >
              {institutionOptions.map((inst) => (
                <option key={inst} value={inst}>
                  {inst}
                </option>
              ))}
              <option value="__CUSTOM__">+ Yeni Kurum Yaz...</option>
            </select>
            {institution === '__CUSTOM__' && (
              <>
                <label htmlFor="tx-custom-institution" className="sr-only">Yeni saklama yeri</label>
                <input
                  id="tx-custom-institution"
                  value={customInst}
                  onChange={(e) => setCustomInst(e.target.value)}
                  placeholder="Kurum adı"
                  className="ctrl-btn w-full mt-1.5 rounded-lg px-2.5 py-2 text-xs"
                />
              </>
            )}
          </div>
          <div>
            <label htmlFor="tx-notes" className="t-muted text-xs">Not</label>
            <input
              id="tx-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Mobil giriş"
              className="ctrl-btn w-full mt-1 rounded-lg px-2.5 py-2.5"
            />
          </div>
        </fieldset>

        {formError && <p className="text-xs text-rose-400 text-center" role="alert" aria-live="polite">{formError}</p>}
        {isSubmitting && <p className="t-muted text-xs text-center" role="status" aria-live="polite">Kaydediliyor; lütfen bekleyin.</p>}

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-60 py-3 rounded-xl font-bold text-sm text-white transition"
        >
          {isSubmitting ? 'Kaydediliyor...' : editingTx ? 'Değişiklikleri Kaydet' : 'Tabloya Kaydet'}
        </button>
      </form>
    </div>
  );
}
