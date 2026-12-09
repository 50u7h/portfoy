    // Merkezi State & Kalıcı Kullanıcı Tercihleri
    const PREFS_KEY = 'pf_ui_prefs_v5';
    const CACHE_KEY = 'pf_cached_data_v1';
    const CACHE_TS_KEY = 'pf_cached_ts_v1';
    const AUTO_REFRESH_MS = 5 * 60 * 1000;
    const ALLOC_COLORS = ['#3b82f6', '#f59e0b', '#10b981', '#8b5cf6', '#ec4899'];
    const TOKEN_KEY = 'pf_api_token';
    const TOKEN_PERSIST_KEY = 'pf_token_remember';
    const URL_KEY = 'pf_script_url';
    const SCRIPT_URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;

    function esc(value) {
      return String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      }[ch]));
    }

    function readStoredToken() {
      try {
        const sessionToken = sessionStorage.getItem(TOKEN_KEY);
        if (sessionToken) return sessionToken;
        if (localStorage.getItem(TOKEN_PERSIST_KEY) === '1') {
          return localStorage.getItem(TOKEN_KEY) || '';
        }
        return '';
      } catch (e) {
        return '';
      }
    }

    function clearStoredToken() {
      try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) {}
      try { localStorage.removeItem(TOKEN_KEY); } catch (e) {}
      try { localStorage.removeItem(TOKEN_PERSIST_KEY); } catch (e) {}
    }

    // Eski sürümlerde kalıcı yazılmış şifreyi oturum belleğine taşı.
    // Yeni sürümde "hatırla" işaretlenmişse taşıma yapılmaz.
    (function migrateLegacyToken() {
      try {
        const legacy = localStorage.getItem(TOKEN_KEY);
        if (!legacy || localStorage.getItem(TOKEN_PERSIST_KEY) === '1') return;
        if (!sessionStorage.getItem(TOKEN_KEY)) {
          sessionStorage.setItem(TOKEN_KEY, legacy);
        }
        localStorage.removeItem(TOKEN_KEY);
      } catch (e) {}
    })();

    function loadUiPrefs() {
      try {
        return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
      } catch (e) {
        return {};
      }
    }

    const savedPrefs = loadUiPrefs();

    const state = {
      scriptUrl: localStorage.getItem(URL_KEY) || '',
      apiToken: readStoredToken(),
      appData: null,
      activeTab: 'overview',
      displayCurrency: localStorage.getItem('pf_currency') || 'TRY',
      isPrivate: localStorage.getItem('pf_privacy') === 'true',
      showZeroCustody: false,
      txClassFilter: 'ALL',
      currentRange: savedPrefs.currentRange || '1W',
      chartMode: savedPrefs.chartMode || 'total', // 'total' | 'organic' | 'stacked' | 'lines'
      fundSortBy: savedPrefs.fundSortBy || 'value', // 'value' | 'pnlPct' | 'pnl'
      assetSortBy: savedPrefs.assetSortBy || 'value', // 'value' | 'pnlPct' | 'pnl'
      selectedAttrPeriod: 'daily',
      selectedFundPeriod: savedPrefs.selectedFundPeriod || 'total',
      pendingDeleteRow: null,
      pendingDeleteTimer: null,
      pendingTx: null,
      requestSeq: 0
    };

    function saveUiPrefs() {
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify({
          currentRange: state.currentRange,
          chartMode: state.chartMode,
          fundSortBy: state.fundSortBy,
          assetSortBy: state.assetSortBy,
          selectedFundPeriod: state.selectedFundPeriod
        }));
      } catch (e) {}
    }

    let dynamicBaseDate = new Date();
    let dynamicBaseLabel = 'Güncel';
    let allocChartObj = null;
    let histChartObj = null;
    let cleanHistorySeries = [];
    let periodBaselines = {};
    let lastSyncTimestamp = Number(localStorage.getItem(CACHE_TS_KEY) || 0);
    let autoRefreshTimer = null;
    let freshnessTimer = null;

    // Toast Bildirimi
    function showToast(message, type = 'info') {
      const container = document.getElementById('toastContainer');
      if (!container) return;
      const el = document.createElement('div');
      const palette = {
        success: 'bg-emerald-950/95 border-emerald-500/50 text-emerald-200',
        error: 'bg-rose-950/95 border-rose-500/50 text-rose-200',
        info: 'bg-slate-900/95 border-blue-500/40 text-slate-100'
      };
      el.className = `toast-enter pointer-events-auto border rounded-xl px-3.5 py-2.5 text-xs font-semibold shadow-xl backdrop-blur ${palette[type] || palette.info}`;
      el.innerText = message;
      container.appendChild(el);
      setTimeout(() => {
        el.style.opacity = '0';
        el.style.transition = 'opacity 0.25s ease';
        setTimeout(() => el.remove(), 260);
      }, 3200);
    }

    // ESC Tuşu ile Modal Kapatma
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        const cm = document.getElementById('custodyModal');
        const tm = document.getElementById('txModal');
        if (cm && !cm.classList.contains('hidden')) closeCustodyModal();
        if (tm && !tm.classList.contains('hidden')) closeModal();
      }
    });

    function getCssVar(name) {
      return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    }

    function updateThemeIcons() {
      const isLight = document.documentElement.classList.contains('light');
      document.getElementById('sunIcon').classList.toggle('hidden', isLight);
      document.getElementById('moonIcon').classList.toggle('hidden', !isLight);
    }

    function toggleTheme() {
      const isLight = document.documentElement.classList.toggle('light');
      localStorage.setItem('pf_theme', isLight ? 'light' : 'dark');
      updateThemeIcons();
      if (state.appData) render(state.appData);
    }

    function toggleZeroCustody() {
      state.showZeroCustody = !state.showZeroCustody;
      document.getElementById('toggleZeroCustodyBtn').innerText = state.showZeroCustody ? '0 Bakiyeleri Gizle' : '0 Bakiyeleri Göster';
      if (state.appData) renderCustodyCards();
    }

    function updateFreshnessLabel() {
      const el = document.getElementById('freshnessLabel');
      const dot = document.getElementById('syncStatusDot');
      if (!el) return;
      if (!lastSyncTimestamp) {
        el.innerText = '• Güncel değil';
        if (dot) dot.className = 'w-2 h-2 rounded-full bg-amber-400 shrink-0';
        return;
      }
      const diffSec = Math.max(0, Math.floor((Date.now() - lastSyncTimestamp) / 1000));
      if (diffSec < 60) {
        el.innerText = '• Az önce';
        if (dot) dot.className = 'w-2 h-2 rounded-full bg-emerald-500 shrink-0';
      } else if (diffSec < 3600) {
        const mins = Math.floor(diffSec / 60);
        el.innerText = `• ${mins} dk önce`;
        if (dot) dot.className = mins <= 10 ? 'w-2 h-2 rounded-full bg-emerald-500 shrink-0' : 'w-2 h-2 rounded-full bg-amber-400 shrink-0';
      } else {
        const hrs = Math.floor(diffSec / 3600);
        el.innerText = `• ${hrs} sa önce`;
        if (dot) dot.className = 'w-2 h-2 rounded-full bg-amber-400 shrink-0';
      }
    }

    function startBackgroundSync() {
      if (autoRefreshTimer) clearInterval(autoRefreshTimer);
      if (freshnessTimer) clearInterval(freshnessTimer);

      freshnessTimer = setInterval(updateFreshnessLabel, 15000);
      autoRefreshTimer = setInterval(() => {
        if (!document.hidden && state.scriptUrl && state.apiToken) {
          refreshData(true);
        }
      }, AUTO_REFRESH_MS);

      if (!startBackgroundSync.bound) {
        startBackgroundSync.bound = true;
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden && state.apiToken && Date.now() - lastSyncTimestamp > AUTO_REFRESH_MS) {
            refreshData(true);
          }
        });
        window.addEventListener('online', () => showToast('Bağlantı yeniden kuruldu', 'success'));
        window.addEventListener('offline', () => showToast('Çevrimdışısınız; önbellekteki veriler gösteriliyor', 'error'));
      }
    }

    function persistCache(data) {
      if (!data || typeof data !== 'object' || typeof data.totalValue !== 'number') return false;
      try {
        lastSyncTimestamp = Date.now();
        localStorage.setItem(CACHE_KEY, JSON.stringify(data));
        localStorage.setItem(CACHE_TS_KEY, String(lastSyncTimestamp));
        updateFreshnessLabel();
        return true;
      } catch (e) {
        return false;
      }
    }

    function loadCachedData() {
      try {
        const raw = localStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        const data = JSON.parse(raw);
        return (data && typeof data.totalValue === 'number') ? data : null;
      } catch (e) {
        return null;
      }
    }

    // Backend'den gelen kurum verisini koruyarak saklama dağılımını hesaplar (ezme bug'ı giderildi)
    function computeCustodyFromAssets(data) {
      const map = {};
      const add = (inst, val) => {
        const key = (inst && String(inst).trim()) ? String(inst).trim() : 'Fiziki/Diğer';
        map[key] = (map[key] || 0) + (Number(val) || 0);
      };

      (data.funds || []).forEach(f => add(f.institution || 'İş Bankası', f.marketValue));
      (data.gold || []).forEach(g => add(g.institution || 'Fiziki/Diğer', g.value));
      (data.fx || []).forEach(x => {
        const code = String(x.code || '').trim().toUpperCase();
        const fallbackInst = (code === 'USD' || code === 'EUR') ? 'İş Bankası' : 'Fiziki/Diğer';
        add(x.institution || fallbackInst, x.value);
      });
      (data.cash || []).forEach(c => add(c.institution, c.amount));

      (data.custody || []).forEach(c => {
        if (c.institution && !(c.institution in map)) {
          map[c.institution] = 0;
        }
      });

      const total = Object.values(map).reduce((a, b) => a + b, 0);
      return Object.keys(map)
        .map(inst => ({
          institution: inst,
          value: map[inst],
          share: total > 0 ? map[inst] / total : 0
        }))
        .sort((a, b) => b.value - a.value);
    }

    function openCustodyDetail(instName) {
      if (!state.appData) return;
      const target = String(instName || '').trim();
      const custodyItem = (state.appData.custody || []).find(c => c.institution === target);
      const totalVal = custodyItem ? custodyItem.value : 0;
      const sharePct = custodyItem ? (custodyItem.share * 100).toFixed(1) : '0.0';

      document.getElementById('cm-title').innerText = target;
      document.getElementById('cm-share').innerText = '%' + sharePct;
      document.getElementById('cm-total').innerText =
        formatMoney(totalVal, 'TRY') + '  •  ' + formatMoney(totalVal, 'USD') + ' USD';

      const groups = [];

      const matchingFunds = (state.appData.funds || []).filter(f =>
        String(f.institution || 'İş Bankası').trim() === target
      );
      if (matchingFunds.length > 0) {
        groups.push({
          label: 'Yatırım Fonları',
          color: 'text-blue-500',
          items: matchingFunds.map(f => ({
            title: f.code,
            subtitle: f.name,
            meta: `${formatQty(f.lots, 0)} lot`,
            value: f.marketValue
          }))
        });
      }

      const matchingFx = (state.appData.fx || []).filter(x => {
        const code = String(x.code || '').trim().toUpperCase();
        const owner = String(x.institution || ((code === 'USD' || code === 'EUR') ? 'İş Bankası' : 'Fiziki/Diğer')).trim();
        return owner === target;
      });
      if (matchingFx.length > 0) {
        groups.push({
          label: 'Döviz Varlıkları',
          color: 'text-emerald-500',
          items: matchingFx.map(x => ({
            title: x.code,
            subtitle: x.name,
            meta: `${formatQty(x.amount, 2)} adet • ₺${Number(x.rate).toFixed(4)}`,
            value: x.value
          }))
        });
      }

      const matchingGold = (state.appData.gold || []).filter(g =>
        String(g.institution || 'Fiziki/Diğer').trim() === target
      );
      if (matchingGold.length > 0) {
        groups.push({
          label: 'Altın & Kıymetli Madenler',
          color: 'text-amber-500',
          items: matchingGold.map(g => ({
            title: g.code,
            subtitle: g.name,
            meta: `${formatQty(g.amount, 2)} birim`,
            value: g.value
          }))
        });
      }

      const matchingCash = (state.appData.cash || []).filter(c =>
        String(c.institution || '').trim() === target && Number(c.amount) > 0
      );
      if (matchingCash.length > 0) {
        groups.push({
          label: 'Nakit TL',
          color: 'text-purple-500',
          items: matchingCash.map(c => ({
            title: 'TRY',
            subtitle: 'Nakit Türk Lirası',
            meta: 'Vadesiz / Nakit Bakiye',
            value: c.amount
          }))
        });
      }

      const bodyEl = document.getElementById('cm-body');
      if (groups.length === 0) {
        bodyEl.innerHTML = `<div class="sub-box rounded-xl p-6 text-center t-muted text-sm">Bu saklama yerinde şu an kayıtlı aktif varlık bulunmuyor.</div>`;
      } else {
        bodyEl.innerHTML = groups.map(g => {
          const groupSum = g.items.reduce((s, it) => s + Number(it.value || 0), 0);
          return `
            <div class="sub-box rounded-xl p-3.5 space-y-2.5">
              <div class="flex justify-between items-center border-b b-soft pb-2">
                <span class="text-xs font-bold uppercase tracking-wider ${g.color}">${g.label}</span>
                <span class="t-primary text-sm font-bold tabular-nums">${formatMoney(groupSum)}</span>
              </div>
              <div class="divide-y b-soft">
                ${g.items.map(it => `
                  <div class="py-2 first:pt-0 last:pb-0 flex justify-between items-center gap-3">
                    <div class="min-w-0">
                      <div class="t-primary font-bold text-sm">${esc(it.title)} <span class="t-muted font-normal text-xs">• ${esc(it.subtitle)}</span></div>
                      <div class="t-muted text-xs mt-0.5">${esc(it.meta)}</div>
                    </div>
                    <div class="t-primary font-bold text-sm whitespace-nowrap tabular-nums shrink-0">${formatMoney(it.value)}</div>
                  </div>
                `).join('')}
              </div>
            </div>
          `;
        }).join('');
      }

      document.getElementById('custodyModal').classList.remove('hidden');
    }

    function closeCustodyModal() {
      document.getElementById('custodyModal').classList.add('hidden');
    }

    // Tüm API çağrıları POST gövdesiyle yapılır; token URL'ye sızmaz.
    class ApiError extends Error {
      constructor(code, message, cause) {
        super(message || code || 'API_ERROR');
        this.name = 'ApiError';
        this.code = code || 'API_ERROR';
        this.cause = cause;
      }
    }

    function apiErrorMessage(err) {
      if (!err) return 'Bilinmeyen bir hata oluştu.';
      const code = String(err.code || '');
      if (code === 'UNAUTHORIZED') return 'API şifresi hatalı. Lütfen şifrenizi kontrol edin.';
      if (code === 'TIMEOUT') return 'Sunucu zamanında yanıt vermedi. Tekrar deneyin.';
      if (code === 'NETWORK') return 'Sunucuya ulaşılamadı. Bağlantınızı kontrol edin.';
      if (code === 'INVALID_RESPONSE') return 'Sunucudan geçersiz bir yanıt geldi. Apps Script dağıtımını kontrol edin.';
      if (code === 'INVALID_ASSET_CLASS' || code === 'INVALID_TX_TYPE') return 'Varlık sınıfı veya işlem türü geçersiz.';
      if (code === 'INVALID_QTY') return 'Miktar 0’dan büyük ve geçerli olmalı.';
      if (code === 'INVALID_UNIT_PRICE') return 'Birim fiyat geçersiz.';
      if (code === 'INVALID_DATE') return 'Tarih geçersiz.';
      if (code === 'MISSING_CODE') return 'Varlık kodu zorunlu.';
      if (code === 'INVALID_ROW' || code === 'MISSING_ROW_NUM') return 'Silinecek kayıt bulunamadı.';
      if (code === 'MISSING_PAYLOAD' || code === 'INVALID_PAYLOAD') return 'İşlem verisi eksik veya geçersiz.';
      if (code === 'MISSING_SHEET') return 'E-tabloda İşlemler sekmesi bulunamadı.';
      if (code === 'INVALID_JSON') return 'Gönderilen veri geçerli JSON değil.';
      if (code === 'UNKNOWN_ACTION') return 'Bilinmeyen işlem isteği.';
      if (code === 'METHOD_NOT_ALLOWED') return 'Sunucu bu isteği kabul etmiyor. Sayfayı yenileyip tekrar deneyin.';
      if (code === 'LOCK_TIMEOUT') return 'Tabloya şu anda başka bir işlem yazıyor. Tekrar deneyin.';
      if (code === 'SERVER_ERROR') return 'Sunucu hatası. Lütfen tekrar deneyin.';
      if (code.startsWith('HTTP_')) return 'Sunucu hatası (' + code.replace('HTTP_', '') + ').';
      return err.message || 'İşlem tamamlanamadı.';
    }

    async function callApi(paramsObj) {
      if (!state.scriptUrl || !state.apiToken) {
        throw new ApiError('NOT_CONFIGURED', 'Bağlantı bilgileri eksik.');
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 25000);
      let resp;
      try {
        resp = await fetch(state.scriptUrl, {
          method: 'POST',
          redirect: 'follow',
          cache: 'no-store',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            token: state.apiToken,
            ...(paramsObj || {})
          }),
          signal: controller.signal
        });
      } catch (err) {
        if (err && err.name === 'AbortError') throw new ApiError('TIMEOUT', 'İstek zaman aşımına uğradı.', err);
        throw new ApiError('NETWORK', 'Sunucuya ulaşılamadı.', err);
      } finally {
        clearTimeout(timeoutId);
      }

      if (!resp.ok) throw new ApiError('HTTP_' + resp.status, 'HTTP ' + resp.status);

      let data;
      try {
        data = await resp.json();
      } catch (err) {
        throw new ApiError('INVALID_RESPONSE', 'Yanıt JSON değil.', err);
      }

      if (data && (data.ok === false || data.error)) {
        const code = data.code || data.error || 'API_ERROR';
        if (code === 'UNAUTHORIZED') {
          clearStoredToken();
          state.apiToken = '';
          showLogin(true, 'API şifresi geçersiz. Lütfen yeniden giriş yapın.');
        }
        throw new ApiError(code, data.message || data.error || 'API hatası');
      }
      return data;
    }

    function showLogin(hasError, message) {
      document.getElementById('urlInput').value = state.scriptUrl;
      const errEl = document.getElementById('loginError');
      if (message) errEl.textContent = message;
      else if (!hasError) errEl.textContent = 'Bağlantı kurulamadı veya şifre hatalı.';
      errEl.classList.toggle('hidden', !hasError);
      document.getElementById('loginView').classList.remove('hidden');
    }

    function saveCredentials() {
      const u = document.getElementById('urlInput').value.trim();
      const t = document.getElementById('pinInput').value.trim();
      const rememberEl = document.getElementById('rememberDevice');
      const remember = rememberEl ? rememberEl.checked : true;

      if (!SCRIPT_URL_RE.test(u)) {
        showLogin(true, 'Geçerli bir Apps Script Web App URL girin (.../macros/s/.../exec).');
        return;
      }
      if (t.length < 16) {
        showLogin(true, 'API şifresi en az 16 karakter olmalı.');
        return;
      }

      state.scriptUrl = u;
      state.apiToken = t;
      localStorage.setItem(URL_KEY, u);
      if (remember) {
        localStorage.setItem(TOKEN_KEY, t);
        localStorage.setItem(TOKEN_PERSIST_KEY, '1');
        try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) {}
      } else {
        try { sessionStorage.setItem(TOKEN_KEY, t); } catch (e) {}
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(TOKEN_PERSIST_KEY);
      }
      document.getElementById('loginError').classList.add('hidden');
      document.getElementById('loginView').classList.add('hidden');
      loadInitial();
    }

    function syncSavedControlButtons() {
      ['total', 'organic', 'stacked', 'lines'].forEach(m => {
        const btn = document.getElementById('cmode-' + m);
        if (btn) btn.className = m === state.chartMode ? 'range-active px-2.5 py-1 rounded-lg transition' : 't-muted px-2.5 py-1 rounded-lg transition';
      });
      ['1W', '1M', '1Y', 'ALL'].forEach(r => {
        const btn = document.getElementById('rng-' + r);
        if (btn) btn.className = r === state.currentRange ? 'range-active px-2.5 py-1 rounded-lg transition' : 't-muted px-2.5 py-1 rounded-lg transition';
      });
      ['value', 'pnlPct', 'pnl'].forEach(k => {
        const btn = document.getElementById('asort-' + k);
        if (btn) btn.className = k === state.assetSortBy ? 'range-active px-3 py-1.5 rounded-lg transition' : 't-muted px-3 py-1.5 rounded-lg transition';
      });
    }

    async function loadInitial() {
      updateThemeIcons();
      syncSavedControlButtons();
      if (!state.scriptUrl || !state.apiToken) {
        showLogin(false);
        return;
      }

      let cached = null;
      try {
        cached = loadCachedData();
      } catch (e) {
        cached = null;
      }
      if (cached) {
        try {
          render(cached);
          updateFreshnessLabel();
        } catch (e) {
          try { localStorage.removeItem(CACHE_KEY); } catch (err) {}
        }
      }

      startBackgroundSync();
      const seq = ++state.requestSeq;
      const icon = document.getElementById('refreshIcon');
      if (icon) icon.classList.add('animate-spin');
      try {
        const res = await callApi({ action: 'get' });
        if (seq !== state.requestSeq) return;
        persistCache(res);
        render(res);
      } catch (e) {
        if (e.code !== 'UNAUTHORIZED' && !cached) showLogin(true, apiErrorMessage(e));
      } finally {
        if (icon) icon.classList.remove('animate-spin');
      }
    }

    function formatMoney(tryAmount, forceCurrency) {
      if (state.isPrivate) return '••••••';
      const cur = forceCurrency || state.displayCurrency;
      const usdRate = Number(state.appData && state.appData.ticker ? state.appData.ticker.usd : 0);
      if (cur === 'USD') {
        if (!usdRate || !Number.isFinite(usdRate)) return '$--';
        const usdVal = Number(tryAmount || 0) / usdRate;
        return '$' + usdVal.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      }
      return '₺' + Number(tryAmount || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function formatSignedMoney(diffTry) {
      if (state.isPrivate) return '••••••';
      const sign = diffTry > 0.01 ? '+' : (diffTry < -0.01 ? '-' : '');
      return sign + formatMoney(Math.abs(diffTry));
    }

    function formatSignedPct(pctRatio) {
      const pct = pctRatio * 100;
      const sign = pct > 0.005 ? '+' : (pct < -0.005 ? '-' : '');
      return sign + '%' + Math.abs(pct).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function formatQty(val, decimals = 2) {
      if (state.isPrivate) return '•••';
      return Number(val || 0).toLocaleString('tr-TR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    }

    function toggleCurrency() {
      const next = state.displayCurrency === 'TRY' ? 'USD' : 'TRY';
      if (next === 'USD') {
        const usd = Number(state.appData && state.appData.ticker ? state.appData.ticker.usd : 0);
        if (!usd) {
          showToast('USD kuru alınamadığı için dolar görünümü açılamıyor', 'error');
          return;
        }
      }
      state.displayCurrency = next;
      localStorage.setItem('pf_currency', state.displayCurrency);
      if (state.appData) render(state.appData);
    }

    function togglePrivacy() {
      state.isPrivate = !state.isPrivate;
      localStorage.setItem('pf_privacy', String(state.isPrivate));
      document.getElementById('eyeOpenIcon').classList.toggle('hidden', state.isPrivate);
      document.getElementById('eyeClosedIcon').classList.toggle('hidden', !state.isPrivate);
      if (state.appData) render(state.appData);
    }

    async function refreshData(silent = false) {
      const icon = document.getElementById('refreshIcon');
      if (!silent && icon) icon.classList.add('animate-spin');
      const seq = ++state.requestSeq;
      try {
        const res = await callApi({ action: 'get' });
        if (seq !== state.requestSeq) return;
        if (!persistCache(res)) throw new ApiError('INVALID_DATA', 'Sunucu verisi geçersiz.');
        render(res);
        if (!silent) showToast('Portföy verileri güncellendi', 'info');
      } catch (e) {
        if (e.code !== 'UNAUTHORIZED' && !silent) showToast(apiErrorMessage(e), 'error');
      } finally {
        if (!silent && icon) icon.classList.remove('animate-spin');
      }
    }

    function updateHeroVisibility() {
      const fullHero = document.getElementById('fullHeroCard');
      const miniHero = document.getElementById('mobileMiniHero');
      if (!fullHero || !miniHero) return;

      if (state.activeTab === 'overview') {
        fullHero.classList.remove('hidden');
        miniHero.classList.add('hidden');
      } else {
        fullHero.className = 'hidden lg:block card hero-card p-4 lg:p-6 space-y-4';
        miniHero.className = 'lg:hidden card hero-card px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer active:scale-[0.99] transition';
      }
    }

    function switchTab(t) {
      state.activeTab = t;
      ['overview', 'funds', 'assets', 'custody', 'history'].forEach(k => {
        document.getElementById('tab-' + k).classList.toggle('hidden', k !== t);

        const navBtn = document.getElementById('nav-' + k);
        if (navBtn) {
          navBtn.className = k === t
            ? 'tab-btn-active py-2 px-6 rounded-lg transition text-center'
            : 't-muted hover:t-primary py-2 px-6 rounded-lg transition text-center';
        }

        const mNavBtn = document.getElementById('mnav-' + k);
        if (mNavBtn) {
          mNavBtn.className = k === t
            ? 'mob-nav-active flex flex-col items-center justify-center py-1 rounded-xl transition'
            : 't-muted flex flex-col items-center justify-center py-1 rounded-xl transition';
        }
      });

      updateHeroVisibility();
      window.scrollTo({ top: 0, behavior: 'smooth' });

      // Gizli sekmede oluşturulan grafikler görünür olduğunda yeniden boyutlansın.
      requestAnimationFrame(() => {
        if (t === 'overview' && allocChartObj) allocChartObj.resize();
        if (t === 'history' && histChartObj) histChartObj.resize();
      });
    }

    function openModal() {
      const dateEl = document.getElementById('f-date');
      dateEl.valueAsDate = new Date();
      dateEl.max = new Date().toISOString().slice(0, 10);
      document.getElementById('f-qty').value = '';
      document.getElementById('f-price').value = '';
      document.getElementById('f-code').value = '';
      document.getElementById('f-name').value = '';
      document.getElementById('f-notes').value = '';
      document.getElementById('f-type').value = 'Alış';
      onAssetClassChange();
      updateTxTypeUi();
      updateTxModalPreview();
      document.getElementById('txModal').classList.remove('hidden');
    }

    function closeModal() {
      document.getElementById('txModal').classList.add('hidden');
    }

    function newClientId() {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return window.crypto.randomUUID();
      }
      return 'tx-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
    }

    // Başarısız istekte formu aynı değerlerle geri açar; aynı clientId ile tekrar
    // gönderildiğinde backend kaydı ikinci kez oluşturmaz.
    function restoreTxForm(payload) {
      openModal();
      document.getElementById('f-date').value = payload.date || '';
      document.getElementById('f-class').value = payload.assetClass;
      onAssetClassChange();
      document.getElementById('f-code').value = payload.code || '';
      document.getElementById('f-name').value = payload.name || '';
      document.getElementById('f-type').value = payload.type || 'Alış';
      document.getElementById('f-qty').value = payload.qty;
      document.getElementById('f-price').value = payload.unitPrice;
      document.getElementById('f-inst').value = payload.institution || '';
      document.getElementById('f-notes').value = payload.notes || '';
      updateTxTypeUi();
      updateTxModalPreview();
    }

    function openSettings() {
      const urlEl = document.getElementById('settingsUrl');
      if (urlEl) urlEl.textContent = state.scriptUrl || 'Tanımlı değil';
      const tokenEl = document.getElementById('settingsTokenState');
      if (tokenEl) tokenEl.textContent = state.apiToken ? 'Kayıtlı' : 'Tanımlı değil';
      document.getElementById('settingsModal').classList.remove('hidden');
    }

    function closeSettings() {
      document.getElementById('settingsModal').classList.add('hidden');
    }

    function clearLocalCache() {
      try {
        localStorage.removeItem(CACHE_KEY);
        localStorage.removeItem(CACHE_TS_KEY);
      } catch (e) {}
      lastSyncTimestamp = 0;
      updateFreshnessLabel();
      showToast('Yerel önbellek temizlendi', 'success');
    }

    function disconnectAccount() {
      if (!window.confirm('Bağlantı kesilecek ve kayıtlı şifre bu cihazdan silinecek. Devam edilsin mi?')) return;
      clearStoredToken();
      try {
        localStorage.removeItem(URL_KEY);
        localStorage.removeItem(CACHE_KEY);
        localStorage.removeItem(CACHE_TS_KEY);
      } catch (e) {}
      state.apiToken = '';
      state.scriptUrl = '';
      location.reload();
    }

    function isCashType(type) {
      return type === 'Nakit Girişi' || type === 'Nakit Çıkışı';
    }

    function updateTxTypeUi() {
      const type = document.getElementById('f-type').value;
      const cash = isCashType(type);
      const qtyEl = document.getElementById('f-qty');
      const priceEl = document.getElementById('f-price');
      const qtyLabel = document.getElementById('qtyLabel');
      const priceLabel = document.getElementById('priceLabel');

      if (qtyLabel) qtyLabel.textContent = cash ? 'Tutar (TL)' : 'Miktar / Lot';
      if (priceLabel) priceLabel.textContent = cash ? 'Birim Fiyat' : 'Birim Maliyet (TL)';
      qtyEl.placeholder = cash ? 'Örn. 10000' : '0';
      priceEl.disabled = cash;
      priceEl.classList.toggle('opacity-50', cash);
      if (cash) {
        priceEl.value = '1';
        document.getElementById('f-class').value = 'Nakit TL';
        document.getElementById('f-code').value = 'TL';
        document.getElementById('f-name').value = 'Nakit Türk Lirası';
        populatePresetSelect();
      }
    }

    function onAssetClassChange() {
      const cls = document.getElementById('f-class').value;
      const instEl = document.getElementById('f-inst');
      if (cls === 'Fon') instEl.value = 'İş Bankası';
      else if (cls === 'Altın') instEl.value = 'Fiziki/Diğer';
      else if (cls === 'Döviz') autoSelectCustodyByCode();
      populatePresetSelect();
      updateTxTypeUi();
      updateTxModalPreview();
    }

    function onTxCodeInput() {
      autoSelectCustodyByCode();
      updateTxModalPreview();
    }

    function autoSelectCustodyByCode() {
      const cls = document.getElementById('f-class').value;
      if (cls !== 'Döviz') return;
      const code = document.getElementById('f-code').value.trim().toUpperCase();
      document.getElementById('f-inst').value = (code === 'USD' || code === 'EUR') ? 'İş Bankası' : 'Fiziki/Diğer';
    }

    function populatePresetSelect() {
      const cls = document.getElementById('f-class').value;
      const sel = document.getElementById('f-preset');
      const previous = sel.value;
      const list = [];

      if (state.appData) {
        if (cls === 'Fon') {
          (state.appData.funds || []).forEach(f => list.push({ code: f.code, name: f.name, price: f.price }));
        } else if (cls === 'Altın') {
          (state.appData.gold || []).forEach(g => list.push({ code: g.code, name: g.name, price: g.price || '' }));
        } else if (cls === 'Döviz') {
          (state.appData.fx || []).forEach(x => list.push({ code: x.code, name: x.name, price: x.rate || '' }));
        } else if (cls === 'Nakit TL') {
          list.push({ code: 'TL', name: 'Nakit Türk Lirası', price: 1 });
        }
      }

      sel.replaceChildren(new Option('-- Mevcut varlıktan hızlı seç --', ''));
      list.forEach((item, idx) => {
        const label = `${item.code} — ${item.name}`;
        sel.add(new Option(label, String(idx)));
      });
      sel._presetData = list;
      if (previous && list[Number(previous)]) sel.value = previous;
    }

    function applyPreset() {
      const sel = document.getElementById('f-preset');
      const item = sel._presetData ? sel._presetData[Number(sel.value)] : null;
      if (!item) return;
      document.getElementById('f-code').value = item.code || '';
      document.getElementById('f-name').value = item.name || '';
      document.getElementById('f-price').value = item.price || '';
      document.getElementById('f-type').value = document.getElementById('f-class').value === 'Fon' ? 'Alış' : 'Mevcut Varlık';
      autoSelectCustodyByCode();
      updateTxTypeUi();
      updateTxModalPreview();
    }

    // İşlem Modalında Mevcut Bakiye Bilgisi, Canlı Tutar Önizlemesi ve Fazla Satış Uyarısı
    function findExistingHolding(cls, codeUpper) {
      if (!state.appData || !codeUpper) return null;
      if (cls === 'Fon') {
        const f = (state.appData.funds || []).find(item => String(item.code).toUpperCase() === codeUpper);
        return f ? { qty: Number(f.lots) || 0, avgCost: Number(f.avgCost) || 0, unit: 'lot' } : null;
      }
      if (cls === 'Altın') {
        const g = (state.appData.gold || []).find(item => String(item.code).toUpperCase() === codeUpper);
        return g ? { qty: Number(g.amount) || 0, avgCost: Number(g.avgCost) || 0, unit: 'birim' } : null;
      }
      if (cls === 'Döviz') {
        const x = (state.appData.fx || []).find(item => String(item.code).toUpperCase() === codeUpper);
        return x ? { qty: Number(x.amount) || 0, avgCost: Number(x.avgCost) || 0, unit: 'adet' } : null;
      }
      return null;
    }

    function updateTxModalPreview() {
      const cls = document.getElementById('f-class').value;
      const code = document.getElementById('f-code').value.trim().toUpperCase();
      const txType = document.getElementById('f-type').value;
      const qty = Number(document.getElementById('f-qty').value) || 0;
      const price = Number(document.getElementById('f-price').value) || 0;
      const cash = isCashType(txType);

      const holding = cash ? null : findExistingHolding(cls, code);
      const hintBox = document.getElementById('txHoldingHint');
      if (holding && holding.qty > 0) {
        hintBox.classList.remove('hidden');
        document.getElementById('txHoldingText').innerText = `Mevcut Bakiye: ${formatQty(holding.qty, cls === 'Fon' ? 0 : 2)} ${holding.unit}`;
        document.getElementById('txHoldingAvg').innerText = holding.avgCost > 0
          ? `Ort. Maliyet: ₺${holding.avgCost.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
          : '';
      } else {
        hintBox.classList.add('hidden');
      }

      const previewBox = document.getElementById('txPreviewBox');
      const oversellWarn = document.getElementById('txOversellWarn');
      const totalTry = qty > 0 ? (qty * (cash ? 1 : price)) : 0;
      const isOversell = (!cash && txType === 'Satış' && holding && qty > holding.qty + 0.0001);

      if (totalTry > 0 || isOversell) {
        previewBox.classList.remove('hidden');
        document.getElementById('txPreviewTotal').innerText = totalTry > 0 ? formatMoney(totalTry, 'TRY') : '₺0,00';
        oversellWarn.classList.toggle('hidden', !isOversell);
      } else {
        previewBox.classList.add('hidden');
      }
    }

    function parseHistDate(str) {
      const m = String(str || '').match(/(\d{2})\.(\d{2})(?:\.(\d{4}))?(?:\s+(\d{2}):(\d{2}))?/);
      if (!m) return null;
      return new Date(
        m[3] ? parseInt(m[3], 10) : new Date().getFullYear(),
        parseInt(m[2], 10) - 1,
        parseInt(m[1], 10),
        m[4] ? parseInt(m[4], 10) : 12,
        m[5] ? parseInt(m[5], 10) : 0
      );
    }

    function isWeekday(dt) {
      const day = dt.getDay();
      return day !== 0 && day !== 6;
    }

    function updateChangeBox(prefix, diffTry, baseTry, subNote) {
      const valEl = document.getElementById('chg-' + prefix + '-val');
      const pctEl = document.getElementById('chg-' + prefix + '-pct');
      const subEl = document.getElementById('chg-' + prefix + '-sub');
      const pct = baseTry > 0 ? (diffTry / baseTry) * 100 : 0;
      const sign = diffTry > 0.01 ? '+' : (diffTry < -0.01 ? '-' : '');
      const absDiff = Math.abs(diffTry);
      const formattedVal = state.isPrivate ? '••••••' : (sign + formatMoney(absDiff));
      const formattedPct = sign + '%' + Math.abs(pct).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

      valEl.innerText = formattedVal;
      pctEl.innerText = formattedPct;
      subEl.innerText = subNote || '';

      if (diffTry > 0.01) {
        valEl.className = 'text-sm sm:text-base font-bold text-emerald-500 mt-1 whitespace-nowrap tabular-nums';
        pctEl.className = 'text-xs font-semibold text-emerald-500 mt-0.5 whitespace-nowrap tabular-nums';
      } else if (diffTry < -0.01) {
        valEl.className = 'text-sm sm:text-base font-bold text-rose-500 mt-1 whitespace-nowrap tabular-nums';
        pctEl.className = 'text-xs font-semibold text-rose-500 mt-0.5 whitespace-nowrap tabular-nums';
      } else {
        valEl.className = 't-primary text-sm sm:text-base font-bold mt-1 whitespace-nowrap tabular-nums';
        pctEl.className = 't-muted text-xs font-semibold mt-0.5 whitespace-nowrap tabular-nums';
      }

      if (prefix === 'daily') {
        const miniDiff = document.getElementById('miniDailyDiff');
        const miniPct = document.getElementById('miniDailyPct');
        if (miniDiff) {
          miniDiff.innerText = formattedVal;
          miniDiff.className = diffTry > 0.01
            ? 'text-xs font-bold text-emerald-500 tabular-nums mt-0.5'
            : (diffTry < -0.01 ? 'text-xs font-bold text-rose-500 tabular-nums mt-0.5' : 't-primary text-xs font-bold tabular-nums mt-0.5');
        }
        if (miniPct) {
          miniPct.innerText = formattedPct;
          miniPct.className = diffTry > 0.01
            ? 'text-[10px] font-bold px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-500 tabular-nums'
            : (diffTry < -0.01 ? 'text-[10px] font-bold px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-500 tabular-nums' : 'text-[10px] font-bold px-1.5 py-0.2 rounded bg-slate-500/15 t-muted tabular-nums');
        }
      }
    }

    function getCurrentClassTotals(data) {
      const res = { funds: 0, gold: 0, fx: 0, cash: 0 };
      (data.allocation || []).forEach(a => {
        const nm = String(a.name || '').toLowerCase();
        if (nm.indexOf('fon') !== -1) res.funds = Number(a.value) || 0;
        else if (nm.indexOf('altın') !== -1 || nm.indexOf('altin') !== -1) res.gold = Number(a.value) || 0;
        else if (nm.indexOf('döviz') !== -1 || nm.indexOf('doviz') !== -1) res.fx = Number(a.value) || 0;
        else if (nm.indexOf('nakit') !== -1 || nm === 'tl') res.cash = Number(a.value) || 0;
      });
      return res;
    }

    // Seçilen başlangıç noktasından sonraki net nakit giriş/çıkışını hesaplar (nakit akışı arındırma)
    function computePeriodNetCashFlow(series, baseDt) {
      if (!series || series.length === 0 || !baseDt) return 0;
      return series
        .filter(p => p.dt > baseDt)
        .reduce((sum, p) => sum + (Number(p.netCashFlow) || 0), 0);
    }

    function parseTxTime(t) {
      if (t.createdAt) {
        const d = new Date(t.createdAt);
        if (!isNaN(d.getTime())) return d;
      }
      const s = String(t.date || '').trim();
      const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (iso) {
        const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 23, 59, 59);
        return isNaN(d.getTime()) ? null : d;
      }
      const m = s.match(/^(\d{1,2})[.\/](\d{1,2})[.\/](\d{2,4})/);
      if (!m) return null;
      const year = Number(m[3]) < 100 ? 2000 + Number(m[3]) : Number(m[3]);
      const d = new Date(year, Number(m[2]) - 1, Number(m[1]), 23, 59, 59);
      return isNaN(d.getTime()) ? null : d;
    }

    // Alım/satım ve dış nakit akışlarını sınıf bazında arındırır.
    // Böylece yeni alınan bir varlık "kâr" gibi görünmez.
    function computePeriodClassFlows(baseDt) {
      const flows = { funds: 0, gold: 0, fx: 0, cash: 0 };
      if (!baseDt || !state.appData) return flows;

      (state.appData.transactions || []).forEach(t => {
        const when = parseTxTime(t);
        if (!when || when <= baseDt) return;

        const type = String(t.type || '').trim();
        const amount = Number(t.totalCostNum) || (Number(t.qtyNum) * Number(t.unitPriceNum)) || 0;
        if (amount <= 0) return;

        if (type === 'Nakit Girişi' || type === 'Nakit Çıkışı') {
          flows.cash += type === 'Nakit Girişi' ? amount : -amount;
          return;
        }

        const cls = String(t.assetClass || '').toLowerCase();
        const key = (cls.indexOf('fon') !== -1) ? 'funds'
          : ((cls.indexOf('altın') !== -1 || cls.indexOf('altin') !== -1) ? 'gold'
          : ((cls.indexOf('döviz') !== -1 || cls.indexOf('doviz') !== -1) ? 'fx'
          : ((cls.indexOf('nakit') !== -1) ? 'cash' : null)));
        if (!key) return;

        if (type === 'Alış' || type === 'Mevcut Varlık') {
          flows[key] += amount;
          if (key !== 'cash' && type === 'Alış') flows.cash -= amount; // iç transfer
        } else if (type === 'Satış') {
          flows[key] -= amount;
          if (key !== 'cash') flows.cash += amount; // iç transfer
        }
      });

      return flows;
    }

    function computePeriodChanges(data, series) {
      const currentTotal = data.totalValue;
      const curClasses = getCurrentClassTotals(data);
      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      const weekAgo = new Date(now.getTime() - 7 * 86400000);
      const monthAgo = new Date(now.getTime() - 30 * 86400000);

      const fallbackPoint = {
        dt: now,
        total: currentTotal,
        gold: curClasses.gold,
        funds: curClasses.funds,
        fx: curClasses.fx,
        cash: curClasses.cash,
        netCashFlow: 0,
        organicReturn: 0,
        fundMap: null
      };

      const firstBasePoint = series.length > 0 ? series[0] : fallbackPoint;
      const baseShortStr = String(firstBasePoint.dt.getDate()).padStart(2, '0') + '.' + String(firstBasePoint.dt.getMonth() + 1).padStart(2, '0');
      const baseFullStr = baseShortStr + '.' + firstBasePoint.dt.getFullYear();
      dynamicBaseDate = firstBasePoint.dt;
      dynamicBaseLabel = baseShortStr;

      const deskBadge = document.getElementById('baseBadgeDesk');
      const mobBadge = document.getElementById('baseBadgeMob');
      if (deskBadge) deskBadge.innerText = `Baz: ${baseFullStr}`;
      if (mobBadge) mobBadge.innerText = `Baz: ${baseFullStr}`;

      const spanDays = (now.getTime() - firstBasePoint.dt.getTime()) / 86400000;

      const beforeTodayPoints = series.filter(p => p.dt < startOfToday);
      const prevBusinessDayPoints = beforeTodayPoints.filter(p => isWeekday(p.dt));
      const todayPoints = series.filter(p => p.dt >= startOfToday);

      let dailyBasePt = firstBasePoint;
      let dailySub = 'Son iş günü';
      if (prevBusinessDayPoints.length > 0) {
        dailyBasePt = prevBusinessDayPoints[prevBusinessDayPoints.length - 1];
        const dStr = String(dailyBasePt.dt.getDate()).padStart(2, '0') + '.' + String(dailyBasePt.dt.getMonth() + 1).padStart(2, '0');
        dailySub = `${dStr} kapanış`;
      } else if (todayPoints.length > 0) {
        dailyBasePt = todayPoints[0];
        dailySub = 'Bugün ilk kayıt';
      } else {
        dailyBasePt = firstBasePoint;
        dailySub = `${baseShortStr} baz`;
      }

      const weeklyCandidates = series.filter(p => p.dt >= weekAgo);
      const weeklyBasePt = weeklyCandidates.length > 0 ? weeklyCandidates[0] : firstBasePoint;

      const monthlyCandidates = series.filter(p => p.dt >= monthAgo);
      const monthlyBasePt = monthlyCandidates.length > 0 ? monthlyCandidates[0] : firstBasePoint;

      // Dış nakit giriş/çıkışlarını (netCashFlow) dönem kârından arındır
      const dailyFlow = computePeriodNetCashFlow(series, dailyBasePt.dt);
      const weeklyFlow = computePeriodNetCashFlow(series, weeklyBasePt.dt);
      const monthlyFlow = computePeriodNetCashFlow(series, monthlyBasePt.dt);

      const dailyClassFlows = computePeriodClassFlows(dailyBasePt.dt);
      const weeklyClassFlows = computePeriodClassFlows(weeklyBasePt.dt);
      const monthlyClassFlows = computePeriodClassFlows(monthlyBasePt.dt);

      const dailyOrganicDiff = (currentTotal - dailyBasePt.total) - dailyFlow;
      const weeklyOrganicDiff = (currentTotal - weeklyBasePt.total) - weeklyFlow;
      const monthlyOrganicDiff = (currentTotal - monthlyBasePt.total) - monthlyFlow;

      const weeklySubBase = spanDays < 7 ? `${baseShortStr}'den beri` : 'Son 7 gün';
      const monthlySubBase = spanDays < 30 ? `${baseShortStr}'den beri` : 'Son 30 gün';

      const dailyFinalSub = Math.abs(dailyFlow) > 1 ? `${dailySub} • Nakit hariç` : dailySub;
      const weeklyFinalSub = Math.abs(weeklyFlow) > 1 ? `${weeklySubBase} • Nakit hariç` : weeklySubBase;
      const monthlyFinalSub = Math.abs(monthlyFlow) > 1 ? `${monthlySubBase} • Nakit hariç` : monthlySubBase;

      periodBaselines = {
        daily: { label: 'Günlük', sub: dailyFinalSub, pt: dailyBasePt, netFlow: dailyFlow, classFlows: dailyClassFlows },
        weekly: { label: 'Haftalık', sub: weeklyFinalSub, pt: weeklyBasePt, netFlow: weeklyFlow, classFlows: weeklyClassFlows },
        monthly: { label: 'Aylık', sub: monthlyFinalSub, pt: monthlyBasePt, netFlow: monthlyFlow, classFlows: monthlyClassFlows },
        total: { label: 'Toplam (Maliyet & Baz)', sub: `Maliyet / ${baseFullStr} bazlı`, pt: firstBasePoint, netFlow: 0, classFlows: null }
      };

      const fundsTotalCost = (data.funds || []).reduce((s, f) => s + (Number(f.totalCost) || 0), 0);
      const fundsTotalPnl = (data.funds || []).reduce((s, f) => s + (Number(f.pnl) || 0), 0);

      const fxTrackedCost = (data.fx || []).reduce((s, x) => s + (x.totalCost ? Number(x.totalCost) : 0), 0);
      const fxTrackedPnl = (data.fx || []).reduce((s, x) => s + (x.pnl !== null && x.pnl !== undefined ? Number(x.pnl) : 0), 0);

      const goldBase = firstBasePoint.gold || curClasses.gold;
      const goldDiff = curClasses.gold - goldBase;

      const trueTotalDiff = fundsTotalPnl + fxTrackedPnl + goldDiff;
      const trueTotalBase = fundsTotalCost + fxTrackedCost + goldBase + curClasses.cash;

      updateChangeBox('daily', dailyOrganicDiff, dailyBasePt.total + Math.max(0, dailyFlow), dailyFinalSub);
      updateChangeBox('weekly', weeklyOrganicDiff, weeklyBasePt.total + Math.max(0, weeklyFlow), weeklyFinalSub);
      updateChangeBox('monthly', monthlyOrganicDiff, monthlyBasePt.total + Math.max(0, monthlyFlow), monthlyFinalSub);
      updateChangeBox('total', trueTotalDiff, trueTotalBase, periodBaselines.total.sub);
    }

    function selectAttributionPeriod(periodKey) {
      state.selectedAttrPeriod = periodKey;
      ['daily', 'weekly', 'monthly', 'total'].forEach(k => {
        const box = document.getElementById('box-' + k);
        if (box) {
          box.classList.toggle('period-box-active', k === periodKey);
        }
      });
      renderAttributionStrip();
    }

    function renderAttributionStrip() {
      if (!state.appData || !periodBaselines[state.selectedAttrPeriod]) return;
      const info = periodBaselines[state.selectedAttrPeriod];
      const basePt = info.pt;
      const cur = getCurrentClassTotals(state.appData);

      document.getElementById('attrTitle').innerText = `${info.label} Değişim Katkı Analizi`;

      let items = [];

      if (state.selectedAttrPeriod === 'total') {
        document.getElementById('attrSubtitle').innerText = `Fon & Döviz alış maliyeti, Altın ${dynamicBaseLabel} bazlı net kâr/zarar`;

        const fundsCost = (state.appData.funds || []).reduce((s, f) => s + (Number(f.totalCost) || 0), 0);
        const fundsPnl = (state.appData.funds || []).reduce((s, f) => s + (Number(f.pnl) || 0), 0);

        const fxCost = (state.appData.fx || []).reduce((s, x) => s + (x.totalCost ? Number(x.totalCost) : 0), 0);
        const fxPnl = (state.appData.fx || []).reduce((s, x) => s + (x.pnl !== null && x.pnl !== undefined ? Number(x.pnl) : 0), 0);

        const goldBase = basePt.gold || cur.gold;
        const goldDiff = cur.gold - goldBase;

        items = [
          {
            name: 'Yatırım Fonları',
            subTag: 'Maliyet bazlı',
            color: '#3b82f6',
            diff: fundsPnl,
            pct: fundsCost > 0 ? fundsPnl / fundsCost : 0
          },
          {
            name: 'Altın',
            subTag: `${dynamicBaseLabel} bazlı`,
            color: '#f59e0b',
            diff: goldDiff,
            pct: goldBase > 0 ? goldDiff / goldBase : 0
          },
          {
            name: 'Döviz',
            subTag: 'Alış ort. bazlı',
            color: '#10b981',
            diff: fxPnl,
            pct: fxCost > 0 ? fxPnl / fxCost : 0
          },
          {
            name: 'Nakit TL',
            subTag: 'Sabit',
            color: '#8b5cf6',
            diff: 0,
            pct: 0
          }
        ];
      } else {
        document.getElementById('attrSubtitle').innerText = `${info.sub} varlık sınıfı bazında etki (alım/satım arındırılmış)`;
        const cf = info.classFlows || {};
        const cashFlow = (typeof cf.cash === 'number' && Math.abs(cf.cash) > 0.001) ? cf.cash : (info.netFlow || 0);
        const cashOrganicDiff = (cur.cash - (basePt.cash || cur.cash)) - cashFlow;
        const fundsDiff = (cur.funds - (basePt.funds || cur.funds)) - (cf.funds || 0);
        const goldDiff = (cur.gold - (basePt.gold || cur.gold)) - (cf.gold || 0);
        const fxDiff = (cur.fx - (basePt.fx || cur.fx)) - (cf.fx || 0);
        items = [
          {
            name: 'Yatırım Fonları',
            subTag: Math.abs(cf.funds || 0) > 1 ? 'Alım/satım hariç' : '',
            color: '#3b82f6',
            diff: fundsDiff,
            pct: (basePt.funds || 0) > 0 ? fundsDiff / basePt.funds : 0
          },
          {
            name: 'Altın',
            subTag: Math.abs(cf.gold || 0) > 1 ? 'Alım/satım hariç' : '',
            color: '#f59e0b',
            diff: goldDiff,
            pct: (basePt.gold || 0) > 0 ? goldDiff / basePt.gold : 0
          },
          {
            name: 'Döviz',
            subTag: Math.abs(cf.fx || 0) > 1 ? 'Alım/satım hariç' : '',
            color: '#10b981',
            diff: fxDiff,
            pct: (basePt.fx || 0) > 0 ? fxDiff / basePt.fx : 0
          },
          {
            name: 'Nakit TL',
            subTag: Math.abs(cashFlow || 0) > 1 ? 'Nakit akışı hariç' : '',
            color: '#8b5cf6',
            diff: Math.abs(cashOrganicDiff) > 0.5 ? cashOrganicDiff : 0,
            pct: 0
          }
        ];
      }

      document.getElementById('attrGrid').innerHTML = items.map(it => {
        const colorCls = it.diff > 0.01 ? 'text-emerald-500' : (it.diff < -0.01 ? 'text-rose-500' : 't-primary');
        return `
          <div class="sub-box rounded-xl px-3 py-2.5 flex flex-col justify-between gap-1">
            <div class="flex items-center justify-between gap-1.5">
              <div class="flex items-center gap-1.5 min-w-0">
                <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${it.color}"></span>
                <span class="t-secondary text-xs font-semibold truncate">${esc(it.name)}</span>
              </div>
              <span class="text-[11px] font-bold ${colorCls} whitespace-nowrap tabular-nums shrink-0">${formatSignedPct(it.pct)}</span>
            </div>
            <div class="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 mt-0.5">
              <div class="text-sm font-extrabold ${colorCls} whitespace-nowrap tabular-nums">${formatSignedMoney(it.diff)}</div>
              ${it.subTag ? `<span class="t-muted text-[10px] whitespace-nowrap">${esc(it.subTag)}</span>` : ''}
            </div>
          </div>
        `;
      }).join('');
    }

    // Ortak Maliyet / Kâr İlerleme Çubuğu Bileşeni (DRY)
    function renderCostProgressBar(costVal, currentVal, pnlVal, extraLeftText = '') {
      const costRatio = currentVal > 0 ? Math.min(100, Math.max(0, (costVal / currentVal) * 100)) : 100;
      const profitRatio = Math.max(0, 100 - costRatio);
      const pnlCls = pnlVal >= 0 ? 'text-emerald-500' : 'text-rose-500';
      const barCls = pnlVal >= 0 ? 'bg-emerald-500' : 'bg-rose-500';

      return `
        <div class="space-y-1">
          <div class="flex flex-wrap justify-between gap-x-2 text-[11px] t-muted">
            <span class="whitespace-nowrap">Maliyet: <strong class="t-secondary tabular-nums">${formatMoney(costVal)}</strong>${extraLeftText ? ' ' + extraLeftText : ''}</span>
            <span class="${pnlCls} font-semibold whitespace-nowrap tabular-nums">${formatSignedMoney(pnlVal)}</span>
          </div>
          <div class="w-full h-1.5 rounded-full bg-slate-500/20 overflow-hidden flex">
            <div class="bg-blue-500 h-1.5 transition-all" style="width: ${costRatio.toFixed(1)}%"></div>
            <div class="${barCls} h-1.5 transition-all" style="width: ${profitRatio.toFixed(1)}%"></div>
          </div>
        </div>
      `;
    }

    function setFundPeriod(periodKey) {
      state.selectedFundPeriod = periodKey;
      saveUiPrefs();
      renderFundsTab();
    }

    function setFundSort(sortKey) {
      state.fundSortBy = sortKey;
      saveUiPrefs();
      renderFundsTab();
    }

    function setAssetSort(sortKey) {
      state.assetSortBy = sortKey;
      saveUiPrefs();
      ['value', 'pnlPct', 'pnl'].forEach(k => {
        const btn = document.getElementById('asort-' + k);
        if (btn) {
          btn.className = k === sortKey
            ? 'range-active px-3 py-1.5 rounded-lg transition'
            : 't-muted px-3 py-1.5 rounded-lg transition';
        }
      });
      renderAssetsTab();
    }

    function findBaselineFundRecord(periodKey) {
      if (periodKey === 'total') return null;
      const info = periodBaselines[periodKey];
      if (!info) return null;

      const targetDt = info.pt.dt;
      const validPoints = cleanHistorySeries.filter(p => p.fundMap && Object.keys(p.fundMap).length > 0);
      if (validPoints.length === 0) return null;

      // 1) Hedef tarihe (<= targetDt) kadar olan en son fundMap kaydını ara
      let candidate = null;
      for (let i = validPoints.length - 1; i >= 0; i--) {
        if (validPoints[i].dt <= targetDt) {
          candidate = validPoints[i];
          break;
        }
      }
      if (candidate) return candidate;

      // 2) Günlük sekmesi için: Dün kapanışında henüz JSON kaydı yoksa, bugünün ilk JSON kaydını (08.12 08:17) baz al
      if (periodKey === 'daily') {
        const now = new Date();
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
        const todayFirst = validPoints.find(p => p.dt >= startOfToday);
        if (todayFirst) return todayFirst;
      }

      // 3) Haftalık / Aylık için henüz geçmiş JSON yoksa null döndür (05.12'den kümülatif gösterilsin)
      return null;
    }

    function renderFundsTab() {
      if (!state.appData) return;
      const fundsList = state.appData.funds || [];
      const totalFundsTry = fundsList.reduce((s, f) => s + f.marketValue, 0);
      const totalFundsCost = fundsList.reduce((s, f) => s + (Number(f.totalCost) || (f.marketValue - f.pnl)), 0);
      const baseRecord = findBaselineFundRecord(state.selectedFundPeriod);
      const baseMap = baseRecord ? baseRecord.fundMap : null;

      const periodLabels = {
        daily: 'Günlük Net Getiri',
        weekly: 'Haftalık Net Getiri',
        monthly: 'Aylık Net Getiri',
        total: 'Toplam Net Getiri (Maliyet Bazlı)'
      };

      let baseDateTag = '';
      if (state.selectedFundPeriod !== 'total') {
        if (baseRecord && baseRecord.dt) {
          const dStr = `${String(baseRecord.dt.getDate()).padStart(2, '0')}.${String(baseRecord.dt.getMonth() + 1).padStart(2, '0')} ${String(baseRecord.dt.getHours()).padStart(2, '0')}:${String(baseRecord.dt.getMinutes()).padStart(2, '0')}`;
          baseDateTag = ` (Baz: ${dStr})`;
        } else {
          baseDateTag = ` (${dynamicBaseLabel}'den beri kümülatif)`;
        }
      }

      const computedFunds = fundsList.map(f => {
        const costVal = Number(f.totalCost) || Math.max(0, Number(f.marketValue) - Number(f.pnl));
        if (state.selectedFundPeriod === 'total') {
          return { ...f, costVal, dispPnl: f.pnl, dispPct: f.pnlPct, isCumulativeFallback: false };
        }

        if (baseMap && baseMap[f.code] !== undefined) {
          const baseVal = Number(baseMap[f.code]);
          const diff = f.marketValue - baseVal;
          const pct = baseVal > 0 ? (diff / baseVal) : 0;
          return { ...f, costVal, dispPnl: diff, dispPct: pct, isCumulativeFallback: false };
        }

        // Hedef tarih öncesinde henüz JSON kaydı yoksa ilk kayıt tarihinden (05.12) bugüne kümülatif getiriyi göster
        return { ...f, costVal, dispPnl: f.pnl, dispPct: f.pnlPct, isCumulativeFallback: true };
      });

      computedFunds.sort((a, b) => {
        if (state.fundSortBy === 'pnlPct') return (b.dispPct || 0) - (a.dispPct || 0);
        if (state.fundSortBy === 'pnl') return (b.dispPnl || 0) - (a.dispPnl || 0);
        return (b.marketValue || 0) - (a.marketValue || 0);
      });

      const periodPnlSum = computedFunds.reduce((s, f) => s + f.dispPnl, 0);
      const sumColor = periodPnlSum > 0.01 ? 'text-emerald-500' : (periodPnlSum < -0.01 ? 'text-rose-500' : 't-primary');

      document.getElementById('tab-funds').innerHTML = `
        <div class="card p-4 lg:p-5 space-y-3.5">
          <div class="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2.5">
            <div class="min-w-0">
              <div class="t-muted text-xs">Toplam Fon Portföyü <span class="opacity-75 whitespace-nowrap">(Ana Para: ${formatMoney(totalFundsCost)})</span></div>
              <div class="t-primary text-xl sm:text-2xl font-extrabold mt-0.5 whitespace-nowrap tabular-nums">${formatMoney(totalFundsTry)}</div>
            </div>
            <div class="sm:text-right pt-2 sm:pt-0 border-t sm:border-t-0 b-soft flex sm:block items-baseline justify-between gap-2">
              <div class="t-muted text-xs">${esc(periodLabels[state.selectedFundPeriod])}<span class="opacity-75">${esc(baseDateTag)}</span></div>
              <div class="text-base sm:text-base lg:text-lg font-bold ${sumColor} sm:mt-0.5 whitespace-nowrap tabular-nums">${formatSignedMoney(periodPnlSum)}</div>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t b-soft">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="t-muted text-xs font-medium">Dönem:</span>
              <div class="inline-flex sub-box p-1 rounded-xl text-xs font-bold gap-1">
                <button data-action="fund-period" data-period="daily" class="${state.selectedFundPeriod === 'daily' ? 'range-active' : 't-muted'} px-2.5 py-1 rounded-lg transition">Günlük</button>
                <button data-action="fund-period" data-period="weekly" class="${state.selectedFundPeriod === 'weekly' ? 'range-active' : 't-muted'} px-2.5 py-1 rounded-lg transition">Haftalık</button>
                <button data-action="fund-period" data-period="monthly" class="${state.selectedFundPeriod === 'monthly' ? 'range-active' : 't-muted'} px-2.5 py-1 rounded-lg transition">Aylık</button>
                <button data-action="fund-period" data-period="total" class="${state.selectedFundPeriod === 'total' ? 'range-active' : 't-muted'} px-2.5 py-1 rounded-lg transition">Toplam</button>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <span class="t-muted text-xs font-medium">Sırala:</span>
              <div class="inline-flex sub-box p-1 rounded-xl text-xs font-bold gap-1">
                <button data-action="fund-sort" data-sort="value" class="${state.fundSortBy === 'value' ? 'range-active' : 't-muted'} px-2.5 py-1 rounded-lg transition">Tutar (₺)</button>
                <button data-action="fund-sort" data-sort="pnlPct" class="${state.fundSortBy === 'pnlPct' ? 'range-active' : 't-muted'} px-2.5 py-1 rounded-lg transition">Getiri (%)</button>
                <button data-action="fund-sort" data-sort="pnl" class="${state.fundSortBy === 'pnl' ? 'range-active' : 't-muted'} px-2.5 py-1 rounded-lg transition">Net Kâr (₺)</button>
              </div>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 lg:gap-5">
          ${computedFunds.map(f => {
            const badgeCls = f.dispPnl >= 0
              ? 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20'
              : 'text-rose-500 bg-rose-500/10 border-rose-500/20';
            const pnlTextCls = f.dispPnl >= 0 ? 'text-emerald-500' : 'text-rose-500';

            return `
              <div class="card p-4 lg:p-5 flex flex-col justify-between gap-3">
                <div class="flex justify-between items-start gap-2">
                  <div class="min-w-0">
                    <div class="t-primary font-bold text-base">${esc(f.code)} <span class="t-muted text-xs font-normal">• ${esc(f.institution || 'İş Bankası')}</span></div>
                    <div class="t-muted text-xs sm:text-sm line-clamp-1 mt-0.5">${esc(f.name)}</div>
                  </div>
                  <span class="text-xs font-bold ${badgeCls} border px-2.5 py-0.5 rounded-lg shrink-0 tabular-nums">${formatSignedPct(f.dispPct)}</span>
                </div>

                <div class="sub-box rounded-xl p-2.5">
                  ${renderCostProgressBar(f.costVal, f.marketValue, f.pnl)}
                </div>

                <div class="pt-2.5 border-t b-soft flex justify-between items-end gap-2">
                  <div class="t-muted text-xs whitespace-nowrap">${formatQty(f.lots, 0)} lot • ₺${f.price.toFixed(4)}</div>
                  <div class="text-right shrink-0">
                    <div class="t-primary font-bold text-base whitespace-nowrap tabular-nums">${formatMoney(f.marketValue)}</div>
                    <div class="text-xs ${pnlTextCls} font-semibold whitespace-nowrap tabular-nums">${formatSignedMoney(f.dispPnl)}${f.isCumulativeFallback ? ` <span class="t-muted font-normal text-[10px]">(${dynamicBaseLabel}'den)</span>` : ''}</div>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    function setChartMode(mode) {
      state.chartMode = mode;
      saveUiPrefs();
      ['total', 'organic', 'stacked', 'lines'].forEach(m => {
        const btn = document.getElementById('cmode-' + m);
        if (btn) {
          btn.className = m === mode
            ? 'range-active px-2.5 py-1 rounded-lg transition'
            : 't-muted px-2.5 py-1 rounded-lg transition';
        }
      });
      const subMap = {
        total: `${dynamicBaseLabel} bazlı toplam değer değişimi`,
        organic: 'Nakit giriş/çıkışlarından arındırılmış kümülatif organik kâr (tutarsal)',
        stacked: 'Varlık sınıflarının toplam portföye yığılmış katkısı',
        lines: 'Fon, Altın ve Döviz gelişim eğrilerinin karşılaştırması'
      };
      const subEl = document.getElementById('histChartSub');
      if (subEl) subEl.innerText = subMap[mode] || '';
      renderHistoryChart();
    }

    function setHistoryRange(range) {
      state.currentRange = range;
      saveUiPrefs();
      ['1W', '1M', '1Y', 'ALL'].forEach(r => {
        const btn = document.getElementById('rng-' + r);
        if (btn) {
          btn.className = r === range
            ? 'range-active px-2.5 py-1 rounded-lg transition'
            : 't-muted px-2.5 py-1 rounded-lg transition';
        }
      });
      renderHistoryChart();
    }

    function renderHistoryChart() {
      const now = new Date();
      let cutoff = dynamicBaseDate;
      if (state.currentRange === '1W') cutoff = new Date(Math.max(dynamicBaseDate.getTime(), now.getTime() - 7 * 86400000));
      else if (state.currentRange === '1M') cutoff = new Date(Math.max(dynamicBaseDate.getTime(), now.getTime() - 30 * 86400000));
      else if (state.currentRange === '1Y') cutoff = new Date(Math.max(dynamicBaseDate.getTime(), now.getTime() - 365 * 86400000));

      const filtered = cleanHistorySeries.filter(p => p.dt >= cutoff);
      const usdRate = Number(state.appData && state.appData.ticker ? state.appData.ticker.usd : 0) || 0;
      const gridColor = getCssVar('--chart-grid');
      const tickColor = getCssVar('--chart-tick');
      const conv = v => state.displayCurrency === 'USD' ? (usdRate > 0 ? Number(v || 0) / usdRate : 0) : Number(v || 0);

      // Seçili döneme ait kümülatif organik kâr (TWR) serisi oluştur
      let cumOrganic = 0;
      const organicSeriesTry = filtered.map((pt, idx) => {
        if (idx === 0) return 0;
        const prev = filtered[idx - 1];
        const stepOrganic = (typeof pt.organicReturn === 'number' && !isNaN(pt.organicReturn) && Math.abs(pt.organicReturn) > 0.001)
          ? pt.organicReturn
          : ((pt.total - prev.total) - (Number(pt.netCashFlow) || 0));
        cumOrganic += stepOrganic;
        return cumOrganic;
      });

      // Grafik KPI Özet Şeridi Güncelleme
      const kpiLowEl = document.getElementById('chartKpiLow');
      const kpiHighEl = document.getElementById('chartKpiHigh');
      const kpiChgEl = document.getElementById('chartKpiChange');

      if (filtered.length > 0 && kpiLowEl && kpiHighEl && kpiChgEl) {
        const refVals = state.chartMode === 'organic' ? organicSeriesTry : filtered.map(h => h.total);
        const minVal = Math.min(...refVals);
        const maxVal = Math.max(...refVals);
        const firstTotal = filtered[0].total;
        const lastTotal = filtered[filtered.length - 1].total;
        const periodFlow = filtered.slice(1).reduce((s, p) => s + (Number(p.netCashFlow) || 0), 0);
        const netDiff = (lastTotal - firstTotal) - periodFlow;
        const netPct = firstTotal > 0 ? (netDiff / firstTotal) : 0;

        kpiLowEl.innerText = state.chartMode === 'organic' ? formatSignedMoney(minVal) : formatMoney(minVal);
        kpiHighEl.innerText = state.chartMode === 'organic' ? formatSignedMoney(maxVal) : formatMoney(maxVal);
        kpiChgEl.innerText = `${formatSignedMoney(netDiff)} (${formatSignedPct(netPct)})`;
        kpiChgEl.className = netDiff > 0.01
          ? 'text-xs sm:text-sm font-bold text-emerald-500 tabular-nums mt-0.5'
          : (netDiff < -0.01 ? 'text-xs sm:text-sm font-bold text-rose-500 tabular-nums mt-0.5' : 't-primary text-xs sm:text-sm font-bold tabular-nums mt-0.5');
      }

      const ctx = document.getElementById('histChart').getContext('2d');
      const ptRadius = filtered.length <= 20 ? 3.5 : 0;

      let datasets = [];
      let isStacked = false;

      if (state.chartMode === 'total') {
        const gradient = ctx.createLinearGradient(0, 0, 0, 260);
        gradient.addColorStop(0, 'rgba(37, 99, 235, 0.30)');
        gradient.addColorStop(1, 'rgba(37, 99, 235, 0.0)');
        datasets = [{
          label: 'Toplam Portföy',
          data: filtered.map(h => conv(h.total)),
          borderColor: '#2563eb',
          backgroundColor: gradient,
          borderWidth: 2.5,
          fill: true,
          tension: 0.3,
          pointRadius: ptRadius,
          pointHoverRadius: 5,
          pointBackgroundColor: '#3b82f6'
        }];
      } else if (state.chartMode === 'organic') {
        const lastOrg = organicSeriesTry.length > 0 ? organicSeriesTry[organicSeriesTry.length - 1] : 0;
        const lineColor = lastOrg >= 0 ? '#10b981' : '#f43f5e';
        const gradient = ctx.createLinearGradient(0, 0, 0, 260);
        gradient.addColorStop(0, lastOrg >= 0 ? 'rgba(16, 185, 129, 0.30)' : 'rgba(244, 63, 94, 0.30)');
        gradient.addColorStop(1, 'rgba(16, 185, 129, 0.0)');
        datasets = [{
          label: 'Kümülatif Organik Kâr',
          data: organicSeriesTry.map(v => conv(v)),
          borderColor: lineColor,
          backgroundColor: gradient,
          borderWidth: 2.5,
          fill: true,
          tension: 0.3,
          pointRadius: ptRadius,
          pointHoverRadius: 5,
          pointBackgroundColor: lineColor
        }];
      } else if (state.chartMode === 'stacked') {
        isStacked = true;
        datasets = [
          {
            label: 'Yatırım Fonları',
            data: filtered.map(h => conv(h.funds)),
            borderColor: '#3b82f6',
            backgroundColor: 'rgba(59, 130, 246, 0.45)',
            borderWidth: 1.8,
            fill: true,
            tension: 0.3,
            pointRadius: 0,
            pointHoverRadius: 4
          },
          {
            label: 'Altın',
            data: filtered.map(h => conv(h.gold)),
            borderColor: '#f59e0b',
            backgroundColor: 'rgba(245, 158, 11, 0.45)',
            borderWidth: 1.8,
            fill: true,
            tension: 0.3,
            pointRadius: 0,
            pointHoverRadius: 4
          },
          {
            label: 'Döviz',
            data: filtered.map(h => conv(h.fx)),
            borderColor: '#10b981',
            backgroundColor: 'rgba(16, 185, 129, 0.45)',
            borderWidth: 1.8,
            fill: true,
            tension: 0.3,
            pointRadius: 0,
            pointHoverRadius: 4
          },
          {
            label: 'Nakit TL',
            data: filtered.map(h => conv(h.cash)),
            borderColor: '#8b5cf6',
            backgroundColor: 'rgba(139, 92, 246, 0.45)',
            borderWidth: 1.8,
            fill: true,
            tension: 0.3,
            pointRadius: 0,
            pointHoverRadius: 4
          }
        ];
      } else {
        datasets = [
          {
            label: 'Yatırım Fonları',
            data: filtered.map(h => conv(h.funds)),
            borderColor: '#3b82f6',
            backgroundColor: 'transparent',
            borderWidth: 2.3,
            fill: false,
            tension: 0.3,
            pointRadius: ptRadius,
            pointHoverRadius: 5
          },
          {
            label: 'Altın',
            data: filtered.map(h => conv(h.gold)),
            borderColor: '#f59e0b',
            backgroundColor: 'transparent',
            borderWidth: 2.3,
            fill: false,
            tension: 0.3,
            pointRadius: ptRadius,
            pointHoverRadius: 5
          },
          {
            label: 'Döviz',
            data: filtered.map(h => conv(h.fx)),
            borderColor: '#10b981',
            backgroundColor: 'transparent',
            borderWidth: 2.3,
            fill: false,
            tension: 0.3,
            pointRadius: ptRadius,
            pointHoverRadius: 5
          }
        ];
      }

      const chartData = {
        labels: filtered.map(h => h.label),
        datasets: datasets
      };
      const chartOptions = {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false
        },
        plugins: {
          legend: {
            display: state.chartMode === 'stacked' || state.chartMode === 'lines',
            labels: {
              color: tickColor,
              usePointStyle: true,
              boxWidth: 8,
              font: { size: 11, weight: '600' }
            }
          },
          tooltip: {
            callbacks: {
              label: c => {
                if (state.isPrivate) return ` ${c.dataset.label}: ••••••`;
                const prefix = state.displayCurrency === 'USD' ? '$' : '₺';
                const val = Number(c.parsed.y);
                const sign = (state.chartMode === 'organic' && val > 0.01) ? '+' : '';
                return ` ${c.dataset.label}: ` + sign + prefix + val.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
              }
            }
          }
        },
        scales: {
          x: {
            grid: { color: gridColor },
            ticks: { color: tickColor, maxTicksLimit: 4, maxRotation: 0, autoSkip: true, font: { size: 10 } }
          },
          y: {
            stacked: isStacked,
            grid: { color: gridColor },
            ticks: {
              color: tickColor,
              font: { size: 11 },
              callback: v => {
                if (state.isPrivate) return '•••';
                const prefix = state.displayCurrency === 'USD' ? '$' : '₺';
                return prefix + Math.round(Number(v)).toLocaleString('tr-TR');
              }
            }
          }
        }
      };

      if (!histChartObj) {
        histChartObj = new Chart(ctx, { type: 'line', data: chartData, options: chartOptions });
      } else {
        histChartObj.data.labels = chartData.labels;
        histChartObj.data.datasets = chartData.datasets;
        histChartObj.options = chartOptions;
        histChartObj.update('none');
      }
    }

    function renderAssetsTab() {
      if (!state.appData) return;
      const curClasses = getCurrentClassTotals(state.appData);

      const sortFn = (a, b, valKey) => {
        if (state.assetSortBy === 'pnlPct') return (Number(b.pnlPct) || -999) - (Number(a.pnlPct) || -999);
        if (state.assetSortBy === 'pnl') return (Number(b.pnl) || -999999999) - (Number(a.pnl) || -999999999);
        return (Number(b[valKey]) || 0) - (Number(a[valKey]) || 0);
      };

      const sortedFx = [...(state.appData.fx || [])].sort((a, b) => sortFn(a, b, 'value'));
      const sortedGold = [...(state.appData.gold || [])].sort((a, b) => sortFn(a, b, 'value'));
      const sortedCash = [...(state.appData.cash || [])].sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0));

      const fxSum = sortedFx.reduce((s, x) => s + x.value, 0);
      const fxTrackedPnl = sortedFx.reduce((s, x) => s + (x.pnl !== null && x.pnl !== undefined ? Number(x.pnl) : 0), 0);
      const goldSum = sortedGold.reduce((s, g) => s + g.value, 0);
      const cashSum = sortedCash.reduce((s, c) => s + c.amount, 0);

      document.getElementById('fxTotalBadge').innerText = formatMoney(fxSum);
      const fxPnlSubEl = document.getElementById('fxTotalPnlSub');
      const fxPnlColor = fxTrackedPnl >= 0 ? 'text-emerald-500' : 'text-rose-500';
      fxPnlSubEl.innerHTML = `Alış ort. bazlı net: <span class="font-bold ${fxPnlColor}">${formatSignedMoney(fxTrackedPnl)}</span>`;

      document.getElementById('goldTotalBadge').innerText = formatMoney(goldSum);
      const goldBaseDiff = curClasses.gold - (periodBaselines.total ? periodBaselines.total.pt.gold : curClasses.gold);
      const goldBaseColor = goldBaseDiff >= 0 ? 'text-emerald-500' : 'text-rose-500';
      document.getElementById('goldPeriodSub').innerHTML = `${dynamicBaseLabel}'den beri: <span class="font-bold ${goldBaseColor}">${formatSignedMoney(goldBaseDiff)}</span>`;

      document.getElementById('cashTotalBadge').innerText = formatMoney(cashSum);

      document.getElementById('fxList').innerHTML = sortedFx.map(x => {
        const hasPnl = x.pnl !== null && x.pnl !== undefined && x.avgCost;
        const pnlCls = hasPnl ? (x.pnl >= 0 ? 'text-emerald-500' : 'text-rose-500') : 't-muted';
        const costVal = hasPnl ? (Number(x.totalCost) || (Number(x.amount) * Number(x.avgCost))) : 0;

        return `
          <div class="py-3.5 space-y-2">
            <div class="flex justify-between items-center gap-2">
              <div class="min-w-0">
                <div class="t-primary font-bold text-sm">${esc(x.code)} <span class="t-muted text-xs font-normal">• ${esc(x.name)}</span></div>
                <div class="t-muted text-xs mt-0.5">${formatQty(x.amount, 2)} adet • Kur: ₺${x.rate.toFixed(4)}</div>
              </div>
              <div class="text-right shrink-0">
                <div class="t-primary font-bold text-sm whitespace-nowrap tabular-nums">${formatMoney(x.value)}</div>
                ${hasPnl ? `<div class="text-xs font-semibold ${pnlCls} whitespace-nowrap tabular-nums mt-0.5">${formatSignedMoney(x.pnl)} (${formatSignedPct(x.pnlPct)})</div>` : ''}
              </div>
            </div>
            ${hasPnl ? renderCostProgressBar(costVal, x.value, x.pnl, `(₺${Number(x.avgCost).toFixed(4)})`) : ''}
          </div>
        `;
      }).join('');

      document.getElementById('goldList').innerHTML = sortedGold.map(g => {
        const sharePct = goldSum > 0 ? ((g.value / goldSum) * 100).toFixed(1) : '0.0';
        const hasPnl = g.pnl !== null && g.pnl !== undefined && g.avgCost;
        const pnlCls = hasPnl ? (g.pnl >= 0 ? 'text-emerald-500' : 'text-rose-500') : 't-muted';
        const costVal = hasPnl ? (Number(g.totalCost) || (Number(g.amount) * Number(g.avgCost))) : 0;

        return `
          <div class="py-3.5 space-y-2">
            <div class="flex justify-between items-center gap-2">
              <div class="min-w-0">
                <div class="t-primary font-bold text-sm">${esc(g.code)} <span class="t-muted text-xs font-normal">• ${esc(g.name)}</span></div>
                <div class="t-muted text-xs mt-0.5">${formatQty(g.amount, 2)} • Birim: ₺${g.price.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</div>
              </div>
              <div class="text-right shrink-0">
                <div class="t-primary font-bold text-sm whitespace-nowrap tabular-nums">${formatMoney(g.value)}</div>
                ${hasPnl
                  ? `<div class="text-xs font-semibold ${pnlCls} whitespace-nowrap tabular-nums mt-0.5">${formatSignedMoney(g.pnl)} (${formatSignedPct(g.pnlPct)})</div>`
                  : `<div class="t-muted text-[11px] tabular-nums mt-0.5">Altın Payı: %${sharePct}</div>`
                }
              </div>
            </div>
            ${hasPnl ? renderCostProgressBar(costVal, g.value, g.pnl) : ''}
          </div>
        `;
      }).join('');

      document.getElementById('cashList').innerHTML = sortedCash.map(c => `
        <div class="py-3.5 flex justify-between items-center">
          <span class="t-secondary font-medium text-sm">${esc(c.institution)}</span>
          <span class="t-primary font-bold text-sm tabular-nums">${formatMoney(c.amount)}</span>
        </div>
      `).join('');
    }

    function renderCustodyCards() {
      if (!state.appData) return;
      const visibleCustody = state.showZeroCustody
        ? state.appData.custody
        : state.appData.custody.filter(c => Number(c.value) > 0.01);

      document.getElementById('custodyList').innerHTML = visibleCustody.map(c => {
        const pct = (c.share * 100).toFixed(1);
        return `
          <div data-action="custody-detail" data-institution="${esc(c.institution)}" class="sub-box rounded-xl p-4 space-y-2.5 cursor-pointer hover:border-blue-500/60 hover:bg-blue-500/5 transition group">
            <div class="flex justify-between items-center text-sm sm:text-base">
              <span class="t-primary font-semibold group-hover:text-blue-400 transition">
                ${esc(c.institution)} <span class="t-muted text-xs font-normal">(%${pct})</span>
              </span>
              <span class="t-primary font-bold tabular-nums">${formatMoney(c.value)}</span>
            </div>
            <div class="w-full bg-slate-500/20 rounded-full h-2.5 overflow-hidden">
              <div class="bg-blue-600 h-2.5 rounded-full" style="width: ${Math.min(100, pct)}%"></div>
            </div>
            <div class="flex justify-end">
              <span class="text-xs text-blue-500/90 group-hover:text-blue-400 font-semibold">Detayları gör →</span>
            </div>
          </div>
        `;
      }).join('');
    }

    function setTxFilter(cls) {
      state.txClassFilter = cls;
      ['ALL', 'Fon', 'Altın', 'Döviz', 'Nakit TL'].forEach(k => {
        const btn = document.getElementById('txf-' + k);
        if (btn) {
          btn.className = k === cls
            ? 'range-active px-2.5 py-1.5 rounded-lg'
            : 't-muted px-2.5 py-1.5 rounded-lg';
        }
      });
      renderTransactions();
    }

    // Çift Dokunuşlu Güvenli Silme Onayı + Optimistic UI
    function handleDeleteClick(rowNum) {
      if (state.pendingDeleteRow === rowNum) {
        if (state.pendingDeleteTimer) clearTimeout(state.pendingDeleteTimer);
        state.pendingDeleteRow = null;
        executeDeleteTx(rowNum);
        return;
      }

      state.pendingDeleteRow = rowNum;
      if (state.pendingDeleteTimer) clearTimeout(state.pendingDeleteTimer);
      renderTransactions();

      state.pendingDeleteTimer = setTimeout(() => {
        state.pendingDeleteRow = null;
        renderTransactions();
      }, 3000);
    }

    async function executeDeleteTx(rowNum) {
      const backupTxs = [...(state.appData.transactions || [])];
      state.appData.transactions = backupTxs.filter(t => Number(t.rowNum) !== Number(rowNum));
      renderTransactions();
      showToast('Kayıt siliniyor...', 'info');

      try {
        const res = await callApi({ action: 'delete', rowNum: rowNum });
        persistCache(res);
        render(res);
        showToast('İşlem kaydı silindi', 'success');
      } catch (e) {
        state.appData.transactions = backupTxs;
        renderTransactions();
        showToast(apiErrorMessage(e) + ' Kayıt geri yüklendi.', 'error');
      }
    }

    function renderTransactions() {
      if (!state.appData) return;
      const query = (document.getElementById('txSearchInput').value || '').trim().toLowerCase();
      const allTxs = state.appData.transactions || [];
      const filtered = allTxs.filter(t => {
        if (state.txClassFilter !== 'ALL' && String(t.assetClass).trim() !== state.txClassFilter) return false;
        if (query) {
          const hay = `${t.code} ${t.name} ${t.institution} ${t.type} ${t.notes}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });

      document.getElementById('txCountLabel').innerText = `${filtered.length} kayıt gösteriliyor (toplam ${allTxs.length})`;

      const renderDeleteBtn = (rowNum, isDesktop) => {
        const isArmed = state.pendingDeleteRow === rowNum;
        if (isArmed) {
          return `<button data-action="delete-tx" data-row="${rowNum}" class="text-xs font-bold bg-rose-600 text-white px-3 ${isDesktop ? 'py-1' : 'py-1.5'} rounded-lg shrink-0 transition animate-pulse">Onayla?</button>`;
        }
        return `<button data-action="delete-tx" data-row="${rowNum}" class="text-xs text-rose-500 ${isDesktop ? 'hover:bg-rose-500/15 py-1' : 'py-1.5'} border border-rose-500/30 px-3 rounded-lg shrink-0 transition">Sil</button>`;
      };

      document.getElementById('txListMobile').innerHTML = filtered.length === 0
        ? '<p class="t-muted text-sm py-4 text-center">Eşleşen işlem kaydı bulunamadı.</p>'
        : filtered.map(t => `
          <div class="py-3.5 flex justify-between items-center gap-3">
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="t-primary font-bold text-sm">${esc(t.code)}</span>
                <span class="sub-box t-secondary text-[11px] px-2 py-0.5 rounded">${esc(t.type)}</span>
                <span class="t-muted text-[11px]">${esc(t.date)}</span>
              </div>
              <div class="t-secondary text-xs truncate mt-1">${esc(t.name)} • ${esc(t.institution)}</div>
              <div class="t-muted text-xs mt-0.5">
                Miktar: ${state.isPrivate ? '•••' : esc(t.qty)}
                ${t.unitPrice && t.unitPrice !== '-' ? ' • Birim: ' + (state.isPrivate ? '•••' : esc(t.unitPrice)) : ''}
                ${t.totalCost && t.totalCost !== '-' ? ' • Toplam: ' + (state.isPrivate ? '•••' : esc(t.totalCost)) : ''}
                ${t.notes ? ' • ' + esc(t.notes) : ''}
              </div>
            </div>
            ${renderDeleteBtn(t.rowNum, false)}
          </div>
        `).join('');

      document.getElementById('txTableDesktop').innerHTML = filtered.length === 0
        ? '<tr><td colspan="11" class="t-muted py-6 text-center text-xs">Eşleşen işlem kaydı bulunamadı.</td></tr>'
        : filtered.map(t => `
          <tr class="hover:bg-blue-500/5 transition">
            <td class="t-muted py-3 px-3 whitespace-nowrap">${esc(t.date)}</td>
            <td class="t-secondary py-3 px-3 whitespace-nowrap">${esc(t.assetClass)}</td>
            <td class="t-primary py-3 px-3 font-bold whitespace-nowrap">${esc(t.code)}</td>
            <td class="t-primary py-3 px-3">${esc(t.name)}</td>
            <td class="py-3 px-3 whitespace-nowrap"><span class="sub-box t-secondary text-xs px-2 py-0.5 rounded">${esc(t.type)}</span></td>
            <td class="t-primary py-3 px-3 text-right font-semibold tabular-nums whitespace-nowrap">${state.isPrivate ? '•••' : esc(t.qty)}</td>
            <td class="t-secondary py-3 px-3 text-right tabular-nums whitespace-nowrap">${state.isPrivate ? '•••' : esc(t.unitPrice || '-')}</td>
            <td class="t-secondary py-3 px-3 text-right tabular-nums whitespace-nowrap">${state.isPrivate ? '•••' : esc(t.totalCost || '-')}</td>
            <td class="t-secondary py-3 px-3 whitespace-nowrap">${esc(t.institution)}</td>
            <td class="t-muted py-3 px-3 text-xs">${esc(t.notes || '-')}</td>
            <td class="py-3 px-3 text-right whitespace-nowrap">
              ${renderDeleteBtn(t.rowNum, true)}
            </td>
          </tr>
        `).join('');
    }

    function render(data) {
      data.custody = computeCustodyFromAssets(data);
      state.appData = data;

      document.getElementById('skeletonView').classList.add('hidden');
      document.getElementById('mainView').classList.remove('hidden');

      document.getElementById('eyeOpenIcon').classList.toggle('hidden', state.isPrivate);
      document.getElementById('eyeClosedIcon').classList.toggle('hidden', !state.isPrivate);
      document.getElementById('currencyBadge').innerText = state.displayCurrency;
      document.getElementById('updatedAt').innerText = data.updatedAt;
      updateFreshnessLabel();

      const usdTxt = '₺' + Number(data.ticker.usd).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
      const eurTxt = '₺' + Number(data.ticker.eur).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
      const goldTxt = '₺' + Number(data.ticker.gram24).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

      document.getElementById('tk-usd').innerText = usdTxt;
      document.getElementById('tk-eur').innerText = eurTxt;
      document.getElementById('tk-gold').innerText = goldTxt;
      document.getElementById('tk-usd-desk').innerText = usdTxt;
      document.getElementById('tk-eur-desk').innerText = eurTxt;
      document.getElementById('tk-gold-desk').innerText = goldTxt;

      const primaryFormatted = state.displayCurrency === 'TRY'
        ? formatMoney(data.totalValue, 'TRY')
        : formatMoney(data.totalValue, 'USD');

      document.getElementById('totalPrimary').innerText = primaryFormatted;
      document.getElementById('totalSecondary').innerText = state.displayCurrency === 'TRY'
        ? (formatMoney(data.totalValue, 'USD') + ' USD')
        : (formatMoney(data.totalValue, 'TRY') + ' TRY');

      const miniTotalEl = document.getElementById('miniTotalVal');
      if (miniTotalEl) miniTotalEl.innerText = primaryFormatted;

      const curClasses = getCurrentClassTotals(data);

      // Esnek tarihçe filtresi: Sadece p.total > 0 ve en az bir varlık sınıfının > 0 olması yeterli
      cleanHistorySeries = (data.history || [])
        .map(h => {
          const dt = parseHistDate(h.date);
          const shortLabel = dt
            ? String(dt.getDate()).padStart(2, '0') + '.' + String(dt.getMonth() + 1).padStart(2, '0') + ' ' +
              String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0')
            : h.date;
          return {
            dt: dt,
            label: shortLabel,
            total: Number(h.total) || 0,
            gold: Number(h.gold) || 0,
            funds: Number(h.funds) || 0,
            fx: Number(h.fx) || 0,
            cash: Number(h.cash) || 0,
            netCashFlow: Number(h.netCashFlow) || 0,
            organicReturn: Number(h.organicReturn) || 0,
            fundMap: h.fundMap || null
          };
        })
        .filter(p =>
          p.dt &&
          p.total > 0 &&
          (p.gold > 0 || p.funds > 0 || p.fx > 0 || p.cash > 0)
        );

      if (cleanHistorySeries.length === 0) {
        const nowPt = new Date();
        const lbl = String(nowPt.getDate()).padStart(2, '0') + '.' + String(nowPt.getMonth() + 1).padStart(2, '0') + ' Baz';
        cleanHistorySeries.push({
          dt: nowPt,
          label: lbl,
          total: data.totalValue,
          gold: curClasses.gold,
          funds: curClasses.funds,
          fx: curClasses.fx,
          cash: curClasses.cash,
          netCashFlow: 0,
          organicReturn: 0,
          fundMap: null
        });
      } else {
        const last = cleanHistorySeries[cleanHistorySeries.length - 1];
        if (Math.abs(last.total - data.totalValue) > 1) {
          cleanHistorySeries.push({
            dt: new Date(),
            label: 'Şimdi',
            total: data.totalValue,
            gold: curClasses.gold,
            funds: curClasses.funds,
            fx: curClasses.fx,
            cash: curClasses.cash,
            netCashFlow: 0,
            organicReturn: (data.totalValue - last.total),
            fundMap: null
          });
        }
      }

      computePeriodChanges(data, cleanHistorySeries);
      renderAttributionStrip();
      setChartMode(state.chartMode);

      const doughnutBorder = getCssVar('--doughnut-border');

      document.getElementById('allocList').innerHTML = data.allocation.map((a, idx) => {
        const curPctNum = a.currentPct * 100;
        const hasTarget = typeof a.targetPct === 'number' && a.targetPct > 0;
        const targetPctNum = hasTarget ? a.targetPct * 100 : null;
        const diffPct = hasTarget ? (curPctNum - targetPctNum) : 0;
        const targetSub = hasTarget
          ? `<span class="opacity-75"> / Hedef %${targetPctNum.toFixed(0)}</span>`
          : '';

        return `
          <div class="sub-box flex items-center justify-between rounded-xl px-3.5 py-3">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="w-3 h-3 rounded-full shrink-0" style="background:${ALLOC_COLORS[idx % ALLOC_COLORS.length]}"></span>
              <div class="truncate">
                <div class="t-primary font-semibold text-sm truncate">${esc(a.name)}</div>
                <div class="t-muted text-xs">%${curPctNum.toFixed(2)}${targetSub}</div>
              </div>
            </div>
            <div class="text-right ml-2 shrink-0">
              <div class="t-primary font-bold text-sm whitespace-nowrap tabular-nums">${formatMoney(a.value)}</div>
              ${hasTarget && Math.abs(diffPct) >= 1 ? `<div class="text-[10px] font-semibold ${diffPct > 0 ? 'text-amber-500' : 'text-blue-400'} tabular-nums">${diffPct > 0 ? '+' : ''}%${diffPct.toFixed(1)} sapma</div>` : ''}
            </div>
          </div>
        `;
      }).join('');

      const allocLabels = data.allocation.map(a => a.name);
      const allocValues = data.allocation.map(a => a.value);
      const allocTooltipLabel = ctx => {
        const total = state.appData ? state.appData.totalValue : 0;
        const pct = total > 0 ? ((ctx.parsed / total) * 100).toFixed(1) : '0.0';
        return state.isPrivate ? ` ${ctx.label}: %${pct}` : ` ${ctx.label}: ${formatMoney(ctx.parsed)} (%${pct})`;
      };

      if (!allocChartObj) {
        allocChartObj = new Chart(document.getElementById('allocChart'), {
          type: 'doughnut',
          data: {
            labels: allocLabels,
            datasets: [{
              data: allocValues,
              backgroundColor: ALLOC_COLORS,
              borderColor: doughnutBorder,
              borderWidth: 2
            }]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '64%',
            plugins: {
              legend: { display: false },
              tooltip: { callbacks: { label: allocTooltipLabel } }
            }
          }
        });
      } else {
        allocChartObj.data.labels = allocLabels;
        allocChartObj.data.datasets[0].data = allocValues;
        allocChartObj.data.datasets[0].borderColor = doughnutBorder;
        allocChartObj.options.plugins.tooltip.callbacks.label = allocTooltipLabel;
        allocChartObj.update('none');
      }

      const activeCustody = data.custody.filter(c => Number(c.value) > 0.01);
      document.getElementById('overviewCustodyPreview').innerHTML = activeCustody.slice(0, 4).map(c => {
        const pct = (c.share * 100).toFixed(1);
        return `
          <div data-action="custody-detail" data-institution="${esc(c.institution)}" class="cursor-pointer rounded-xl p-2 -mx-2 hover:bg-blue-500/10 transition space-y-1.5">
            <div class="flex justify-between text-xs">
              <span class="t-primary font-semibold">${esc(c.institution)} <span class="t-muted">(%${pct})</span></span>
              <span class="t-primary font-bold tabular-nums">${formatMoney(c.value)}</span>
            </div>
            <div class="w-full bg-slate-500/20 rounded-full h-2 overflow-hidden">
              <div class="bg-blue-600 h-2 rounded-full" style="width: ${Math.min(100, pct)}%"></div>
            </div>
          </div>
        `;
      }).join('');

      const totalFundsTry = data.funds.reduce((s, f) => s + f.marketValue, 0);
      const totalFundsPnl = data.funds.reduce((s, f) => s + f.pnl, 0);
      document.getElementById('overviewFundsSub').innerText =
        `${data.funds.length} aktif fon • Toplam ${formatMoney(totalFundsTry)} (${formatSignedMoney(totalFundsPnl)})`;

      document.getElementById('overviewFundsPreview').innerHTML = data.funds.map(f => {
        const pos = f.pnl >= 0;
        const badgeCls = pos ? 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20' : 'text-rose-500 bg-rose-500/10 border-rose-500/20';
        const pnlCls = pos ? 'text-emerald-500' : 'text-rose-500';
        return `
          <div data-action="tab" data-tab="funds" class="sub-box rounded-xl p-4 flex flex-col justify-between gap-3 cursor-pointer hover:border-blue-500/50 transition">
            <div>
              <div class="flex items-center justify-between gap-2">
                <span class="t-primary font-extrabold text-sm">${esc(f.code)}</span>
                <span class="text-[11px] ${badgeCls} border px-2 py-0.5 rounded-md font-bold tabular-nums">${formatSignedPct(f.pnlPct)}</span>
              </div>
              <div class="t-muted text-[11px] line-clamp-1 mt-1">${esc(f.name)}</div>
            </div>
            <div class="flex items-end justify-between gap-2 pt-2.5 border-t b-soft">
              <div>
                <div class="t-muted text-[10px] tabular-nums">${formatQty(f.lots, 0)} lot</div>
                <div class="t-muted text-[10px] tabular-nums">₺${f.price.toFixed(4)}</div>
              </div>
              <div class="text-right">
                <div class="t-primary font-bold text-sm tabular-nums">${formatMoney(f.marketValue)}</div>
                <div class="text-[10px] ${pnlCls} font-semibold tabular-nums">${formatSignedMoney(f.pnl)}</div>
              </div>
            </div>
          </div>
        `;
      }).join('');

      updateHeroVisibility();
      renderFundsTab();
      renderAssetsTab();
      renderCustodyCards();
      renderTransactions();
    }

    async function submitTx() {
      const code = document.getElementById('f-code').value.trim().toUpperCase();
      const qty = Number(document.getElementById('f-qty').value) || 0;
      if (!code || qty <= 0) {
        showToast('Lütfen geçerli bir kod ve miktar girin', 'error');
        return;
      }

      const btn = document.getElementById('saveBtn');
      btn.disabled = true;
      btn.innerText = 'Kaydediliyor...';

      const payload = {
        date: document.getElementById('f-date').value,
        assetClass: document.getElementById('f-class').value,
        code: code,
        type: document.getElementById('f-type').value,
        name: document.getElementById('f-name').value,
        qty: qty,
        unitPrice: document.getElementById('f-price').value,
        institution: document.getElementById('f-inst').value,
        notes: document.getElementById('f-notes').value
      };
      const payloadKey = JSON.stringify(payload);
      if (!state.pendingTx || state.pendingTx.key !== payloadKey) {
        state.pendingTx = { key: payloadKey, clientId: newClientId() };
      }
      const clientId = state.pendingTx.clientId;

      // Optimistic UI: Modalı hemen kapatıp işlem listesine önizleme satırı ekle
      closeModal();
      const unitP = Number(payload.unitPrice) || 0;
      const optimisticItem = {
        rowNum: Date.now(),
        date: payload.date,
        assetClass: payload.assetClass,
        code: payload.code,
        name: payload.name || payload.code,
        type: payload.type,
        qty: String(payload.qty),
        unitPrice: unitP > 0 ? String(unitP) : '-',
        totalCost: unitP > 0 ? String((payload.qty * unitP).toFixed(2)) : '-',
        institution: payload.institution,
        notes: payload.notes || 'Kaydediliyor...'
      };
      if (state.appData && state.appData.transactions) {
        state.appData.transactions.unshift(optimisticItem);
        renderTransactions();
      }
      showToast('İşlem tabloya kaydediliyor...', 'info');

      try {
        const res = await callApi({ action: 'add', payload: payload, clientId: clientId });
        state.pendingTx = null;
        persistCache(res);
        render(res);
        showToast('İşlem başarıyla kaydedildi', 'success');
      } catch (e) {
        if (state.appData && state.appData.transactions) {
          state.appData.transactions = state.appData.transactions.filter(t => t.rowNum !== optimisticItem.rowNum);
          renderTransactions();
        }
        showToast(apiErrorMessage(e), 'error');
        if (e.code !== 'UNAUTHORIZED' && document.getElementById('txModal').classList.contains('hidden')) {
          restoreTxForm(payload);
        }
      } finally {
        btn.disabled = false;
        btn.innerText = 'Tabloya Kaydet';
      }
    }

    function bindEvents() {
      document.addEventListener('click', e => {
        const el = e.target.closest('[data-action]');
        if (!el) return;
        const action = el.dataset.action;

        if (action === 'save-credentials') { e.preventDefault(); saveCredentials(); }
        else if (action === 'toggle-currency') toggleCurrency();
        else if (action === 'toggle-theme') toggleTheme();
        else if (action === 'toggle-privacy') togglePrivacy();
        else if (action === 'refresh') refreshData();
        else if (action === 'open-tx') { e.preventDefault(); openModal(); }
        else if (action === 'close-tx') closeModal();
        else if (action === 'close-custody') closeCustodyModal();
        else if (action === 'submit-tx') { e.preventDefault(); submitTx(); }
        else if (action === 'tab') switchTab(el.dataset.tab);
        else if (action === 'attr-period') selectAttributionPeriod(el.dataset.period);
        else if (action === 'chart-mode') setChartMode(el.dataset.mode);
        else if (action === 'history-range') setHistoryRange(el.dataset.range);
        else if (action === 'asset-sort') setAssetSort(el.dataset.sort);
        else if (action === 'fund-period') setFundPeriod(el.dataset.period);
        else if (action === 'fund-sort') setFundSort(el.dataset.sort);
        else if (action === 'toggle-zero-custody') toggleZeroCustody();
        else if (action === 'tx-filter') setTxFilter(el.dataset.filter);
        else if (action === 'custody-detail') openCustodyDetail(el.dataset.institution);
        else if (action === 'delete-tx') handleDeleteClick(Number(el.dataset.row));
        else if (action === 'settings') openSettings();
        else if (action === 'close-settings') closeSettings();
        else if (action === 'clear-cache') clearLocalCache();
        else if (action === 'disconnect') disconnectAccount();
      });

      ['custodyModal', 'txModal', 'settingsModal'].forEach(id => {
        const modal = document.getElementById(id);
        if (modal) modal.addEventListener('click', e => {
          if (e.target === modal) {
            if (id === 'custodyModal') closeCustodyModal();
            else if (id === 'txModal') closeModal();
            else closeSettings();
          }
        });
      });

      const on = (id, ev, fn) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener(ev, fn);
      };
      on('urlInput', 'keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveCredentials(); } });
      on('pinInput', 'keydown', e => { if (e.key === 'Enter') { e.preventDefault(); saveCredentials(); } });
      on('f-class', 'change', onAssetClassChange);
      on('f-preset', 'change', applyPreset);
      on('f-code', 'input', onTxCodeInput);
      on('f-type', 'change', () => { updateTxTypeUi(); updateTxModalPreview(); });
      on('f-qty', 'input', updateTxModalPreview);
      on('f-price', 'input', updateTxModalPreview);

      let searchTimer = null;
      on('txSearchInput', 'input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(renderTransactions, 120);
      });
    }

    bindEvents();
    loadInitial();
