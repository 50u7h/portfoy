// Erken tema uygulaması (sayfa boyanmadan önce)
if (localStorage.getItem('pf_theme') === 'light') {
  document.documentElement.classList.add('light');
}

// Service worker kaydı ve sessiz güncelleme
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  let refreshing = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
  });
}
