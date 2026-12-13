// Erken tema uygulaması (Flaş önleme, CSP script-src 'self' uyumlu)
try {
  if (localStorage.getItem('pf_theme') === 'light') {
    document.documentElement.classList.add('light');
  }
} catch (_) {}
