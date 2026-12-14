import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildCleanHistorySeries,
  computeCustodyFromAssets,
  computePeriodAnalysis
} from './lib/analytics';
import {
  apiErrorMessage,
  CACHE_TS_KEY,
  callApi,
  clearCachedData,
  clearStoredToken,
  CURRENCY_KEY,
  loadCachedData,
  loadUiPrefs,
  migrateLegacyToken,
  persistCache,
  PRIVACY_KEY,
  readStoredToken,
  saveStoredCredentials,
  saveUiPrefs,
  THEME_KEY,
  URL_KEY
} from './lib/api';
import { formatMoney, formatSignedMoney, formatSignedPct, formatQty } from './lib/format';
import type {
  ChartMode,
  CurrencyCode,
  HistoryRange,
  PeriodKey,
  PortfolioData,
  SortKey,
  TabKey,
  ToastItem,
  TransactionInput,
  TransactionItem,
  UiPrefs
} from './types/portfolio';
import { HeaderNav } from './components/HeaderNav';
import { HeroSummary } from './components/HeroSummary';
import { AllocationChart } from './components/AllocationChart';
import { HistoryChart } from './components/HistoryChart';
import { FundsTab } from './components/FundsTab';
import { AssetsTab } from './components/AssetsTab';
import { CustodyTab } from './components/CustodyTab';
import { CustodyModal } from './components/CustodyModal';
import { TransactionsTab } from './components/TransactionsTab';
import { TxModal } from './components/TxModal';
import { LoginView } from './components/LoginView';
import { SettingsModal } from './components/SettingsModal';
import { ToastContainer } from './components/ToastContainer';

const AUTO_REFRESH_MS = 5 * 60 * 1000;

function newClientId(): string {
  if (typeof window !== 'undefined' && window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }
  return `tx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatFreshness(ts: number): { text: string; fresh: boolean } {
  if (!ts) return { text: '• Güncel değil', fresh: false };
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return { text: '• Az önce', fresh: true };
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return { text: `• ${mins} dk önce`, fresh: mins <= 10 };
  }
  const hrs = Math.floor(diffSec / 3600);
  return { text: `• ${hrs} sa önce`, fresh: false };
}

export function App() {
  migrateLegacyToken();

  const [scriptUrl, setScriptUrl] = useState<string>(() => localStorage.getItem(URL_KEY) || '');
  const [apiToken, setApiToken] = useState<string>(() => readStoredToken());
  const [showLogin, setShowLogin] = useState<boolean>(() => !localStorage.getItem(URL_KEY) || !readStoredToken());
  const [loginError, setLoginError] = useState<string>('');

  const [appData, setAppData] = useState<PortfolioData | null>(() => loadCachedData());
  const [lastSyncTs, setLastSyncTs] = useState<number>(() => Number(localStorage.getItem(CACHE_TS_KEY) || 0));
  const [freshness, setFreshness] = useState(() =>
    formatFreshness(Number(localStorage.getItem(CACHE_TS_KEY) || 0))
  );

  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [currency, setCurrency] = useState<CurrencyCode>(() =>
    localStorage.getItem(CURRENCY_KEY) === 'USD' ? 'USD' : 'TRY'
  );
  const [isLight, setIsLight] = useState<boolean>(() => localStorage.getItem(THEME_KEY) === 'light');
  const [isPrivate, setIsPrivate] = useState<boolean>(() => localStorage.getItem(PRIVACY_KEY) === 'true');
  const [showZeroCustody, setShowZeroCustody] = useState<boolean>(false);
  const [selectedAttrPeriod, setSelectedAttrPeriod] = useState<PeriodKey>('daily');
  const [prefs, setPrefs] = useState<UiPrefs>(() => loadUiPrefs());

  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isSubmittingTx, setIsSubmittingTx] = useState<boolean>(false);
  const [custodyModalInst, setCustodyModalInst] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [txModalOpen, setTxModalOpen] = useState<boolean>(false);
  const [editingTx, setEditingTx] = useState<TransactionItem | null>(null);
  const [txDraft, setTxDraft] = useState<TransactionInput | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const requestSeqRef = useRef(0);
  const pendingTxRef = useRef<{ key: string; clientId: string } | null>(null);
  const mainContentRef = useRef<HTMLElement | null>(null);

  const showToast = useCallback((message: string, type: ToastItem['type'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const updatePrefs = useCallback((patch: Partial<UiPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveUiPrefs(next);
      return next;
    });
  }, []);

  const handleUnauthorized = useCallback(() => {
    setApiToken('');
    setLoginError('API şifresi geçersiz. Lütfen yeniden giriş yapın.');
    setShowLogin(true);
  }, []);

  const fetchPortfolio = useCallback(
    async (url: string, token: string, silent = false, keepLoginOnError = false) => {
      if (!url || !token) return;
      const seq = ++requestSeqRef.current;
      if (!silent) setIsRefreshing(true);
      try {
        const res = await callApi(url, token, { action: 'get' }, handleUnauthorized);
        if (seq !== requestSeqRef.current) return;
        const ts = persistCache(res);
        if (ts) {
          setLastSyncTs(ts);
          setFreshness(formatFreshness(ts));
        }
        setAppData(res);
        setShowLogin(false);
        setLoginError('');
        if (!silent && appData) showToast('Portföy verileri güncellendi', 'info');
      } catch (e) {
        const err = e as { code?: string };
        if (err.code !== 'UNAUTHORIZED') {
          if (!appData || keepLoginOnError) {
            setLoginError(apiErrorMessage(e));
            setShowLogin(true);
          } else if (!silent) {
            showToast(apiErrorMessage(e), 'error');
          }
        }
      } finally {
        if (!silent) setIsRefreshing(false);
      }
    },
    [appData, handleUnauthorized, showToast]
  );

  // İlk açılış senkronizasyonu
  useEffect(() => {
    if (scriptUrl && apiToken) {
      fetchPortfolio(scriptUrl, apiToken, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Arka plan senkronizasyonu & güncellik sayacı
  useEffect(() => {
    setFreshness(formatFreshness(lastSyncTs));
    const freshTimer = setInterval(() => setFreshness(formatFreshness(lastSyncTs)), 15000);
    const autoTimer = setInterval(() => {
      if (!document.hidden && scriptUrl && apiToken) {
        fetchPortfolio(scriptUrl, apiToken, true);
      }
    }, AUTO_REFRESH_MS);

    const onVisibility = () => {
      if (!document.hidden && scriptUrl && apiToken && Date.now() - lastSyncTs > AUTO_REFRESH_MS) {
        fetchPortfolio(scriptUrl, apiToken, true);
      }
    };
    const onOnline = () => showToast('Bağlantı yeniden kuruldu', 'success');
    const onOffline = () => showToast('Çevrimdışısınız; önbellekteki veriler gösteriliyor', 'error');

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      clearInterval(freshTimer);
      clearInterval(autoTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [scriptUrl, apiToken, lastSyncTs, fetchPortfolio, showToast]);

  const custodyList = useMemo(() => (appData ? computeCustodyFromAssets(appData) : []), [appData]);
  const cleanSeries = useMemo(() => (appData ? buildCleanHistorySeries(appData) : []), [appData]);
  const analysis = useMemo(
    () => (appData ? computePeriodAnalysis(appData, cleanSeries) : null),
    [appData, cleanSeries]
  );

  function handleConnect(url: string, token: string, remember: boolean) {
    saveStoredCredentials(url, token, remember);
    setScriptUrl(url);
    setApiToken(token);
    setLoginError('');
    fetchPortfolio(url, token, false, true);
  }

  function handleToggleTheme() {
    const next = !isLight;
    document.documentElement.classList.toggle('light', next);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', next ? '#f1f5f9' : '#0b1120');
    localStorage.setItem(THEME_KEY, next ? 'light' : 'dark');
    setIsLight(next);
  }

  function handleToggleCurrency() {
    const next: CurrencyCode = currency === 'TRY' ? 'USD' : 'TRY';
    if (next === 'USD' && !Number(appData?.ticker?.usd)) {
      showToast('USD kuru alınamadığı için dolar görünümü açılamıyor', 'error');
      return;
    }
    localStorage.setItem(CURRENCY_KEY, next);
    setCurrency(next);
  }

  function handleTogglePrivacy() {
    const next = !isPrivate;
    localStorage.setItem(PRIVACY_KEY, String(next));
    setIsPrivate(next);
  }

  function handleSwitchTab(tab: TabKey) {
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    window.requestAnimationFrame(() => mainContentRef.current?.focus({ preventScroll: true }));
  }

  async function handleTxSubmit(payload: TransactionInput, editing: TransactionItem | null) {
    if (!scriptUrl || !apiToken) return;
    setIsSubmittingTx(true);
    if (editing) {
      showToast('İşlem güncelleniyor...', 'info');
      try {
        const res = await callApi(
          scriptUrl,
          apiToken,
          {
            action: 'update',
            id: editing.id,
            rowNum: editing.rowNum,
            payload
          },
          handleUnauthorized
        );
        const ts = persistCache(res);
        if (ts) setLastSyncTs(ts);
        setAppData(res);
        setEditingTx(null);
        setTxDraft(null);
        setTxModalOpen(false);
        showToast('İşlem kaydı güncellendi', 'success');
      } catch (e) {
        showToast(apiErrorMessage(e), 'error');
        const err = e as { code?: string };
        if (err.code === 'UNAUTHORIZED') setTxModalOpen(false);
      } finally {
        setIsSubmittingTx(false);
      }
      return;
    }

    const payloadKey = JSON.stringify(payload);
    if (!pendingTxRef.current || pendingTxRef.current.key !== payloadKey) {
      pendingTxRef.current = { key: payloadKey, clientId: newClientId() };
    }
    const clientId = pendingTxRef.current.clientId;

    const backup = appData;
    const unitP = Number(payload.unitPrice) || 0;
    const optimisticItem: TransactionItem = {
      rowNum: Date.now(),
      id: clientId,
      date: payload.date,
      dateIso: payload.date,
      assetClass: payload.assetClass,
      code: payload.code,
      name: payload.name || payload.code,
      type: payload.type,
      qty: String(payload.qty),
      unitPrice: unitP > 0 ? String(unitP) : '-',
      totalCost: unitP > 0 ? String((payload.qty * unitP).toFixed(2)) : '-',
      qtyNum: payload.qty,
      unitPriceNum: unitP,
      totalCostNum: unitP > 0 ? payload.qty * unitP : 0,
      institution: payload.institution,
      notes: payload.notes || 'Kaydediliyor...'
    };

    if (appData) {
      setAppData({ ...appData, transactions: [optimisticItem, ...(appData.transactions || [])] });
    }
    showToast('İşlem tabloya kaydediliyor...', 'info');

    try {
      const res = await callApi(
        scriptUrl,
        apiToken,
        { action: 'add', payload, clientId },
        handleUnauthorized
      );
      pendingTxRef.current = null;
      const ts = persistCache(res);
      if (ts) setLastSyncTs(ts);
      setAppData(res);
      setTxDraft(null);
      setTxModalOpen(false);
      showToast('İşlem başarıyla kaydedildi', 'success');
    } catch (e) {
      if (backup) setAppData(backup);
      showToast(apiErrorMessage(e), 'error');
      const err = e as { code?: string };
      if (err.code === 'UNAUTHORIZED') setTxModalOpen(false);
    } finally {
      setIsSubmittingTx(false);
    }
  }

  async function handleDeleteTx(tx: TransactionItem) {
    if (!appData || !scriptUrl || !apiToken) return;
    const backup = appData;
    setAppData({
      ...appData,
      transactions: (appData.transactions || []).filter((item) =>
        tx.id ? item.id !== tx.id : item.rowNum !== tx.rowNum
      )
    });
    showToast('Kayıt siliniyor...', 'info');

    try {
      const res = await callApi(
        scriptUrl,
        apiToken,
        { action: 'delete', id: tx.id, rowNum: tx.rowNum },
        handleUnauthorized
      );
      const ts = persistCache(res);
      if (ts) setLastSyncTs(ts);
      setAppData(res);
      showToast('İşlem kaydı silindi', 'success');
    } catch (e) {
      setAppData(backup);
      showToast(`${apiErrorMessage(e)} Kayıt geri yüklendi.`, 'error');
    }
  }

  function handleClearCache() {
    try {
      clearCachedData();
    } catch {
      showToast('Yerel önbellek temizlenemedi', 'error');
      return;
    }
    setLastSyncTs(0);
    setFreshness(formatFreshness(0));
    showToast('Yerel önbellek temizlendi', 'success');
  }

  function handleDisconnect() {
    clearStoredToken();
    try {
      localStorage.removeItem(URL_KEY);
      clearCachedData();
    } catch (_) {}
    setScriptUrl('');
    setApiToken('');
    setAppData(null);
    setSettingsOpen(false);
    setShowLogin(true);
  }

  const usdRate = Number(appData?.ticker?.usd) || 0;
  const totalFundsTry = (appData?.funds || []).reduce((s, f) => s + f.marketValue, 0);
  const totalFundsPnl = (appData?.funds || []).reduce((s, f) => s + f.pnl, 0);
  const activeCustody = custodyList.filter((c) => Number(c.value) > 0.01);

  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only fixed left-3 top-3 z-[60] rounded-lg bg-blue-600 px-4 py-3 font-bold text-white"
      >
        Ana içeriğe geç
      </a>
      {showLogin && (
        <LoginView
          initialUrl={scriptUrl}
          errorMessage={loginError}
          isConnecting={isRefreshing}
          onConnect={handleConnect}
        />
      )}

      <ToastContainer toasts={toasts} />

      <HeaderNav
        data={appData}
        currency={currency}
        isLight={isLight}
        isPrivate={isPrivate}
        isRefreshing={isRefreshing}
        activeTab={activeTab}
        freshnessText={freshness.text}
        isFresh={freshness.fresh}
        onToggleCurrency={handleToggleCurrency}
        onToggleTheme={handleToggleTheme}
        onTogglePrivacy={handleTogglePrivacy}
        onRefresh={() => fetchPortfolio(scriptUrl, apiToken, false)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenTx={() => {
          setEditingTx(null);
          setTxDraft(null);
          setTxModalOpen(true);
        }}
        onSwitchTab={handleSwitchTab}
      />

      {!appData ? (
        <main
          ref={mainContentRef}
          id="main-content"
          tabIndex={-1}
          aria-label="Portföy içeriği yükleniyor"
          aria-busy="true"
          className="w-full max-w-[1720px] mx-auto px-3.5 lg:px-8 pt-4 pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-6 lg:pt-6 space-y-4"
        >
          <p className="sr-only" role="status">Portföy verileri yükleniyor.</p>
          <div className="card p-5 space-y-3">
            <div className="skeleton h-4 w-36" />
            <div className="skeleton h-10 w-64" />
            <div className="grid grid-cols-4 gap-2 pt-2">
              <div className="skeleton h-20" />
              <div className="skeleton h-20" />
              <div className="skeleton h-20" />
              <div className="skeleton h-20" />
            </div>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="card p-5">
              <div className="skeleton h-64 w-full" />
            </div>
            <div className="card p-5">
              <div className="skeleton h-64 w-full" />
            </div>
          </div>
        </main>
      ) : (
        <main
          ref={mainContentRef}
          id="main-content"
          tabIndex={-1}
          aria-label="Portföy içeriği"
          className="w-full max-w-[1720px] mx-auto px-3.5 lg:px-8 pt-3.5 pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-6 lg:pt-6 space-y-3.5 lg:space-y-6"
        >
          {!!appData.transactionWarnings?.length && (
            <section role="alert" className="card border-rose-500/40 bg-rose-500/10 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-rose-500">
                  Geçmiş işlem kayıtlarında negatif miktar var; bazı varlıkların toplamı eksik olabilir.
                </h2>
                <button
                  type="button"
                  onClick={() => handleSwitchTab('history')}
                  className="text-xs font-bold text-rose-500 underline underline-offset-2"
                >
                  Kayıtları incele
                </button>
              </div>
              <ul className="mt-2 list-inside list-disc text-xs t-secondary">
                {appData.transactionWarnings.map((warning) => <li key={warning}>{warning}</li>)}
              </ul>
            </section>
          )}
          {analysis && (
            <HeroSummary
              data={appData}
              analysis={analysis}
              activeTab={activeTab}
              selectedPeriod={selectedAttrPeriod}
              currency={currency}
              isPrivate={isPrivate}
              onSelectPeriod={setSelectedAttrPeriod}
              onSwitchTab={handleSwitchTab}
            />
          )}

          {activeTab === 'overview' && analysis && (
            <section className="space-y-4 lg:space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6">
                <div className="lg:col-span-5">
                  <AllocationChart
                    allocation={appData.allocation || []}
                    totalValue={appData.totalValue}
                    currency={currency}
                    usdRate={usdRate}
                    isPrivate={isPrivate}
                    themeKey={isLight ? 'light' : 'dark'}
                  />
                </div>
                <HistoryChart
                  series={cleanSeries}
                  baseDate={analysis.baseDate}
                  baseShortLabel={analysis.baseShortLabel}
                  chartMode={prefs.chartMode}
                  historyRange={prefs.currentRange}
                  currency={currency}
                  usdRate={usdRate}
                  isPrivate={isPrivate}
                  themeKey={isLight ? 'light' : 'dark'}
                  onModeChange={(chartMode: ChartMode) => updatePrefs({ chartMode })}
                  onRangeChange={(currentRange: HistoryRange) => updatePrefs({ currentRange })}
                />
              </div>

              <div className="hidden lg:grid lg:grid-cols-12 gap-6 items-stretch">
                <div className="lg:col-span-5 card p-6 flex flex-col justify-between">
                  <div className="flex justify-between items-center mb-4">
                    <h3 className="t-primary text-base font-bold">Saklama Yeri Dağılımı</h3>
                    <button
                      type="button"
                      onClick={() => handleSwitchTab('custody')}
                      className="text-xs text-blue-500 hover:underline font-semibold"
                    >
                      Tümü →
                    </button>
                  </div>
                  <div className="space-y-3 my-auto">
                    {activeCustody.slice(0, 4).map((c) => {
                      const pct = (c.share * 100).toFixed(1);
                      return (
                        <button
                          key={c.institution}
                          type="button"
                          onClick={() => setCustodyModalInst(c.institution)}
                          className="w-full text-left cursor-pointer rounded-xl p-2 -mx-2 hover:bg-blue-500/10 transition space-y-1.5"
                        >
                          <div className="flex justify-between text-xs">
                            <span className="t-primary font-semibold">
                              {c.institution} <span className="t-muted">(%{pct})</span>
                            </span>
                            <span className="t-primary font-bold tabular-nums">
                              {formatMoney(c.value, currency, usdRate, isPrivate)}
                            </span>
                          </div>
                          <div className="w-full bg-slate-500/20 rounded-full h-2 overflow-hidden">
                            <div
                              className="bg-blue-600 h-2 rounded-full"
                              style={{ width: `${Math.min(100, Number(pct))}%` }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="lg:col-span-7 card p-6 flex flex-col">
                  <div className="flex justify-between items-center mb-4">
                    <div>
                      <h3 className="t-primary text-base font-bold">Yatırım Fonları Özeti</h3>
                      <p className="t-muted text-xs mt-0.5">
                        {appData.funds.length} aktif fon • Toplam{' '}
                        {formatMoney(totalFundsTry, currency, usdRate, isPrivate)} (
                        {formatSignedMoney(totalFundsPnl, currency, usdRate, isPrivate)})
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSwitchTab('funds')}
                      className="text-xs text-blue-500 hover:underline font-semibold"
                    >
                      Detaylı Kartlar →
                    </button>
                  </div>
                  <div className="flex-1 grid grid-cols-2 xl:grid-cols-3 gap-3.5">
                    {appData.funds.map((f) => {
                      const pos = f.pnl >= 0;
                      const badgeCls = pos
                        ? 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20'
                        : 'text-rose-500 bg-rose-500/10 border-rose-500/20';
                      const pnlCls = pos ? 'text-emerald-500' : 'text-rose-500';
                      return (
                        <button
                          key={f.code}
                          type="button"
                          onClick={() => handleSwitchTab('funds')}
                          className="text-left sub-box rounded-xl p-4 flex flex-col justify-between gap-3 cursor-pointer hover:border-blue-500/50 transition"
                        >
                          <div className="w-full">
                            <div className="flex items-center justify-between gap-2">
                              <span className="t-primary font-extrabold text-sm">{f.code}</span>
                              <span
                                className={`text-[11px] ${badgeCls} border px-2 py-0.5 rounded-md font-bold tabular-nums`}
                              >
                                {formatSignedPct(f.pnlPct)}
                              </span>
                            </div>
                            <div className="t-muted text-[11px] line-clamp-1 mt-1">{f.name}</div>
                          </div>
                          <div className="w-full flex items-end justify-between gap-2 pt-2.5 border-t b-soft">
                            <div>
                              <div className="t-muted text-[10px] tabular-nums">
                                {formatQty(f.lots, 0, isPrivate)} lot
                              </div>
                              <div className="t-muted text-[10px] tabular-nums">₺{f.price.toFixed(4)}</div>
                            </div>
                            <div className="text-right">
                              <div className="t-primary font-bold text-sm tabular-nums">
                                {formatMoney(f.marketValue, currency, usdRate, isPrivate)}
                              </div>
                              <div className={`text-[10px] ${pnlCls} font-semibold tabular-nums`}>
                                {formatSignedMoney(f.pnl, currency, usdRate, isPrivate)}
                              </div>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>
          )}

          {activeTab === 'funds' && analysis && (
            <FundsTab
              data={appData}
              series={cleanSeries}
              analysis={analysis}
              selectedPeriod={prefs.selectedFundPeriod}
              sortBy={prefs.fundSortBy}
              currency={currency}
              isPrivate={isPrivate}
              onSelectPeriod={(selectedFundPeriod: PeriodKey) => updatePrefs({ selectedFundPeriod })}
              onSelectSort={(fundSortBy: SortKey) => updatePrefs({ fundSortBy })}
            />
          )}

          {activeTab === 'assets' && analysis && (
            <AssetsTab
              data={appData}
              analysis={analysis}
              sortBy={prefs.assetSortBy}
              currency={currency}
              isPrivate={isPrivate}
              onSelectSort={(assetSortBy: SortKey) => updatePrefs({ assetSortBy })}
            />
          )}

          {activeTab === 'custody' && (
            <CustodyTab
              custody={custodyList}
              showZero={showZeroCustody}
              currency={currency}
              usdRate={usdRate}
              isPrivate={isPrivate}
              onToggleZero={() => setShowZeroCustody((prev) => !prev)}
              onOpenDetail={setCustodyModalInst}
            />
          )}

          {activeTab === 'history' && (
            <TransactionsTab
              transactions={appData.transactions || []}
              isPrivate={isPrivate}
              onOpenAdd={() => {
                setEditingTx(null);
                setTxDraft(null);
                setTxModalOpen(true);
              }}
              onOpenEdit={(tx) => {
                setEditingTx(tx);
                setTxDraft(null);
                setTxModalOpen(true);
              }}
              onDelete={handleDeleteTx}
            />
          )}
        </main>
      )}

      {appData && (
        <CustodyModal
          institution={custodyModalInst}
          data={appData}
          custodyList={custodyList}
          currency={currency}
          isPrivate={isPrivate}
          onClose={() => setCustodyModalInst(null)}
        />
      )}

      <TxModal
        isOpen={txModalOpen}
        editingTx={editingTx}
        initialDraft={txDraft}
        data={appData}
        currency={currency}
        isPrivate={isPrivate}
        isSubmitting={isSubmittingTx}
        onClose={() => {
          setTxModalOpen(false);
          setEditingTx(null);
        }}
        onSubmit={handleTxSubmit}
      />

      <SettingsModal
        isOpen={settingsOpen}
        scriptUrl={scriptUrl}
        hasToken={Boolean(apiToken)}
        onClose={() => setSettingsOpen(false)}
        onClearCache={handleClearCache}
        onDisconnect={handleDisconnect}
      />
    </>
  );
}

export default App;
