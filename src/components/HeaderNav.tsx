import { useRef } from 'react';
import {
  Building2,
  ClipboardList,
  Coins,
  Eye,
  EyeOff,
  Home,
  Moon,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Settings,
  Sun,
  TrendingUp
} from 'lucide-react';
import type { CurrencyCode, PortfolioData, TabKey } from '../types/portfolio';

interface HeaderNavProps {
  data: PortfolioData | null;
  currency: CurrencyCode;
  isLight: boolean;
  isPrivate: boolean;
  isRefreshing: boolean;
  activeTab: TabKey;
  freshnessText: string;
  isFresh: boolean;
  onToggleCurrency: () => void;
  onToggleTheme: () => void;
  onTogglePrivacy: () => void;
  onRefresh: () => void;
  onOpenSettings: () => void;
  onOpenTx: () => void;
  onSwitchTab: (tab: TabKey) => void;
}

const TABS: { key: TabKey; label: string; Icon: typeof Home }[] = [
  { key: 'overview', label: 'Genel', Icon: Home },
  { key: 'funds', label: 'Fonlar', Icon: TrendingUp },
  { key: 'assets', label: 'Varlıklar', Icon: Coins },
  { key: 'custody', label: 'Saklama', Icon: Building2 },
  { key: 'history', label: 'İşlemler', Icon: ClipboardList }
];

export function HeaderNav({
  data,
  currency,
  isLight,
  isPrivate,
  isRefreshing,
  activeTab,
  freshnessText,
  isFresh,
  onToggleCurrency,
  onToggleTheme,
  onTogglePrivacy,
  onRefresh,
  onOpenSettings,
  onOpenTx,
  onSwitchTab
}: HeaderNavProps) {
  const mobileActionsRef = useRef<HTMLDetailsElement | null>(null);
  const closeMobileActions = () => mobileActionsRef.current?.removeAttribute('open');
  const usdTxt = data
    ? '₺' + Number(data.ticker.usd).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
    : '--';
  const eurTxt = data
    ? '₺' + Number(data.ticker.eur).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
    : '--';
  const goldTxt = data
    ? '₺' + Number(data.ticker.gram24).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : '--';

  return (
    <>
      <header className="app-header sticky top-0 z-30 backdrop-blur">
        <div className="w-full max-w-[1720px] mx-auto px-3 lg:px-8 py-2.5 lg:py-3.5 flex flex-nowrap items-center justify-between gap-1.5 lg:gap-5">
          <div className="min-w-0 flex items-center gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="t-primary text-base lg:text-xl font-extrabold truncate">Portföy</h1>
                <span className="text-[10px] lg:text-xs font-extrabold px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-500 border border-blue-500/30 shrink-0">
                  {currency}
                </span>
                <span
                  title="Uygulama senkronizasyonu; piyasa fiyatı kaynağının güncelliğini göstermez"
                  className={`w-2 h-2 rounded-full shrink-0 ${isFresh ? 'bg-emerald-500' : 'bg-amber-400'}`}
                />
              </div>
              <div className="flex items-center gap-1.5 mt-0.5">
                <p className="t-muted text-[10px] lg:text-xs truncate">
                  {data ? data.updatedAt : 'Yükleniyor...'}
                </p>
                <span className="text-[10px] lg:text-xs font-semibold text-blue-500 shrink-0">
                  {freshnessText}
                </span>
              </div>
            </div>
          </div>

          <div className="hidden lg:flex items-center gap-5 sub-box rounded-xl px-5 py-2">
            <div className="flex items-center gap-2.5 pr-4 border-r b-soft">
              <span className="t-muted text-xs font-semibold">USD / TRY</span>
              <span className="t-primary text-sm font-bold tabular-nums">{usdTxt}</span>
            </div>
            <div className="flex items-center gap-2.5 pr-4 border-r b-soft">
              <span className="t-muted text-xs font-semibold">EUR / TRY</span>
              <span className="t-primary text-sm font-bold tabular-nums">{eurTxt}</span>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="t-muted text-xs font-semibold">24K GRAM</span>
              <span className="text-sm font-bold text-amber-500 tabular-nums">{goldTxt}</span>
            </div>
          </div>

          <div className="hidden lg:flex items-center gap-1 lg:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onToggleCurrency}
              aria-label={`Para birimini değiştir; şu an ${currency}`}
              className="ctrl-btn h-8 lg:h-10 px-2 lg:px-3.5 rounded-xl text-[11px] lg:text-sm font-bold whitespace-nowrap transition"
            >
              ₺/$
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              title="Gündüz / Gece Modu"
              aria-label="Gündüz / Gece Modu"
              aria-pressed={isLight}
              className="ctrl-btn h-8 w-8 lg:h-10 lg:w-10 flex items-center justify-center rounded-xl transition"
            >
              {isLight ? (
                <Moon className="w-4 h-4 lg:w-5 lg:h-5 text-slate-600" />
              ) : (
                <Sun className="w-4 h-4 lg:w-5 lg:h-5 text-amber-400" />
              )}
            </button>

            <button
              type="button"
              onClick={onTogglePrivacy}
              title="Tutarları Gizle/Göster"
              aria-label="Tutarları Gizle/Göster"
              aria-pressed={isPrivate}
              className="ctrl-btn h-8 w-8 lg:h-10 lg:w-10 flex items-center justify-center rounded-xl transition"
            >
              {isPrivate ? (
                <EyeOff className="w-4 h-4 lg:w-5 lg:h-5 text-amber-500" />
              ) : (
                <Eye className="w-4 h-4 lg:w-5 lg:h-5" />
              )}
            </button>

            <button
              type="button"
              onClick={onRefresh}
              title="Verileri Yenile (5 dk'da bir otomatik yenilenir)"
              aria-label="Verileri Yenile"
              className="ctrl-btn h-8 w-8 lg:h-10 lg:w-10 flex items-center justify-center rounded-xl transition"
            >
              <RefreshCw className={`w-4 h-4 lg:w-5 lg:h-5 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              title="Ayarlar"
              aria-label="Ayarlar"
              className="ctrl-btn h-8 w-8 lg:h-10 lg:w-10 flex items-center justify-center rounded-xl transition"
            >
              <Settings className="w-4 h-4 lg:w-5 lg:h-5" />
            </button>

            <button
              type="button"
              onClick={onOpenTx}
              className="h-8 lg:h-10 px-2.5 lg:px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-[11px] lg:text-sm font-bold whitespace-nowrap shadow-md shadow-blue-600/25 transition inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5 lg:w-4 lg:h-4" />
              <span>İşlem</span>
            </button>
          </div>

          <div className="lg:hidden flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onToggleCurrency}
              aria-label={`Para birimini değiştir; şu an ${currency}`}
              className="ctrl-btn h-10 min-w-10 px-2 rounded-xl text-xs font-bold whitespace-nowrap"
            >
              ₺/$
            </button>
            <details ref={mobileActionsRef} className="relative">
              <summary
                aria-label="Diğer kontroller"
                className="ctrl-btn h-10 w-10 list-none flex items-center justify-center rounded-xl cursor-pointer"
              >
                <MoreHorizontal className="w-5 h-5" />
              </summary>
              <div className="sub-box absolute right-0 top-full mt-2 w-52 rounded-xl p-1.5 shadow-xl z-50">
                <button
                  type="button"
                  onClick={() => { onToggleTheme(); closeMobileActions(); }}
                  aria-pressed={isLight}
                  className="t-primary w-full min-h-10 rounded-lg px-3 flex items-center gap-2 text-sm text-left"
                >
                  {isLight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
                  {isLight ? 'Koyu tema' : 'Açık tema'}
                </button>
                <button
                  type="button"
                  onClick={() => { onTogglePrivacy(); closeMobileActions(); }}
                  aria-pressed={isPrivate}
                  className="t-primary w-full min-h-10 rounded-lg px-3 flex items-center gap-2 text-sm text-left"
                >
                  {isPrivate ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  {isPrivate ? 'Tutarları göster' : 'Tutarları gizle'}
                </button>
                <button
                  type="button"
                  onClick={() => { onRefresh(); closeMobileActions(); }}
                  disabled={isRefreshing}
                  className="t-primary w-full min-h-10 rounded-lg px-3 flex items-center gap-2 text-sm text-left disabled:opacity-60"
                >
                  <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
                  Verileri yenile
                </button>
                <button
                  type="button"
                  onClick={() => { onOpenSettings(); closeMobileActions(); }}
                  className="t-primary w-full min-h-10 rounded-lg px-3 flex items-center gap-2 text-sm text-left"
                >
                  <Settings className="w-4 h-4" />
                  Ayarlar
                </button>
              </div>
            </details>
            <button
              type="button"
              onClick={onOpenTx}
              className="h-10 px-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold whitespace-nowrap inline-flex items-center gap-1"
            >
              <Plus className="w-4 h-4" />
              <span>İşlem</span>
            </button>
          </div>
        </div>

        <div className="lg:hidden border-t b-soft px-3 py-1">
          <div className="grid grid-cols-3 divide-x b-soft text-center">
            <div className="px-1 flex items-center justify-center gap-1">
              <span className="t-muted text-[10px] font-semibold">USD</span>
              <span className="t-primary text-[11px] font-bold tabular-nums">{usdTxt}</span>
            </div>
            <div className="px-1 flex items-center justify-center gap-1">
              <span className="t-muted text-[10px] font-semibold">EUR</span>
              <span className="t-primary text-[11px] font-bold tabular-nums">{eurTxt}</span>
            </div>
            <div className="px-1 flex items-center justify-center gap-1">
              <span className="t-muted text-[10px] font-semibold">24K</span>
              <span className="text-[11px] font-bold text-amber-500 tabular-nums">{goldTxt}</span>
            </div>
          </div>
        </div>

        <nav className="hidden lg:block border-t b-soft px-8 py-2.5">
          <div className="w-full max-w-[1720px] mx-auto flex justify-center">
            <div className="inline-flex gap-1.5 sub-box p-1 rounded-xl text-sm font-bold">
              {TABS.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => onSwitchTab(key)}
                  aria-current={activeTab === key ? 'page' : undefined}
                  className={`${
                    activeTab === key ? 'tab-btn-active' : 't-muted hover:t-primary'
                  } py-2 px-7 rounded-lg transition text-center`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </nav>
      </header>

      <nav className="mobile-bottom-nav lg:hidden fixed bottom-0 inset-x-0 z-30 backdrop-blur px-1.5 pt-1.5">
        <div className="grid grid-cols-5 gap-0.5 text-[11px] font-bold">
          {TABS.map(({ key, label, Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => onSwitchTab(key)}
              className={`${
                activeTab === key ? 'mob-nav-active' : 't-muted'
              } min-h-12 flex flex-col items-center justify-center py-1 rounded-xl transition`}
              aria-current={activeTab === key ? 'page' : undefined}
            >
              <span className="mob-nav-pill px-3 py-1 rounded-full transition">
                <Icon className="w-4 h-4" />
              </span>
              <span className="mt-0.5">{label}</span>
            </button>
          ))}
        </div>
      </nav>
    </>
  );
}
