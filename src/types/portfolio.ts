export type CurrencyCode = 'TRY' | 'USD';
export type TabKey = 'overview' | 'funds' | 'assets' | 'custody' | 'history';
export type PeriodKey = 'daily' | 'weekly' | 'monthly' | 'total';
export type ChartMode = 'total' | 'organic' | 'stacked' | 'lines';
export type HistoryRange = '1W' | '1M' | '1Y' | 'ALL';
export type SortKey = 'value' | 'pnlPct' | 'pnl';
export type AssetClass = 'Fon' | 'Altın' | 'Döviz' | 'Nakit TL';
export type TxType = 'Alış' | 'Satış' | 'Mevcut Varlık' | 'Nakit Girişi' | 'Nakit Çıkışı';

export interface CustodySlice {
  institution: string;
  qty: number;
  value: number;
}

export interface AllocationItem {
  name: string;
  value: number;
  currentPct: number;
  targetPct: number | null;
}

export interface CustodyItem {
  institution: string;
  value: number;
  share: number;
}

export interface FundItem {
  code: string;
  name: string;
  lots: number;
  avgCost: number;
  totalCost: number;
  price: number;
  marketValue: number;
  pnl: number;
  pnlPct: number;
  institution: string;
  custodyBreakdown?: CustodySlice[];
}

export interface FxItem {
  code: string;
  name: string;
  amount: number;
  rate: number;
  value: number;
  avgCost: number | null;
  totalCost: number | null;
  pnl: number | null;
  pnlPct: number | null;
  institution: string;
  custodyBreakdown?: CustodySlice[];
}

export interface GoldItem {
  code: string;
  name: string;
  amount: number;
  price: number;
  value: number;
  avgCost: number | null;
  totalCost: number | null;
  pnl: number | null;
  pnlPct: number | null;
  institution: string;
  custodyBreakdown?: CustodySlice[];
}

export interface CashItem {
  institution: string;
  amount: number;
}

export interface TransactionItem {
  rowNum: number;
  id: string;
  date: string;
  dateIso?: string;
  assetClass: string;
  code: string;
  name: string;
  type: string;
  qty: string;
  unitPrice: string;
  totalCost: string;
  qtyNum: number;
  unitPriceNum: number;
  totalCostNum: number;
  createdAt?: string;
  institution: string;
  notes: string;
}

export interface TransactionInput {
  date: string;
  assetClass: AssetClass;
  code: string;
  type: TxType;
  name: string;
  qty: number;
  unitPrice: string;
  institution: string;
  notes: string;
}

export interface RawHistoryPoint {
  date: string;
  total: number;
  usdRate?: number;
  gold: number;
  funds: number;
  fx: number;
  cash: number;
  netCashFlow: number;
  organicReturn: number;
  fundMap: Record<string, number> | null;
}

export interface CleanHistoryPoint {
  dt: Date;
  label: string;
  total: number;
  usdRate: number;
  gold: number;
  funds: number;
  fx: number;
  cash: number;
  netCashFlow: number;
  organicReturn: number;
  fundMap: Record<string, number> | null;
}

export interface PortfolioData {
  ok?: boolean;
  totalValue: number;
  ticker: {
    usd: number;
    eur: number;
    gram24: number;
  };
  allocation: AllocationItem[];
  custody: CustodyItem[];
  institutions?: string[];
  funds: FundItem[];
  fx: FxItem[];
  gold: GoldItem[];
  cash: CashItem[];
  transactions: TransactionItem[];
  transactionWarnings?: string[];
  history: RawHistoryPoint[];
  updatedAt: string;
}

export interface UiPrefs {
  currentRange: HistoryRange;
  chartMode: ChartMode;
  fundSortBy: SortKey;
  assetSortBy: SortKey;
  selectedFundPeriod: PeriodKey;
}

export interface ToastItem {
  id: string;
  message: string;
  type: 'info' | 'success' | 'error';
}
