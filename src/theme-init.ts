try {
  const isLight = localStorage.getItem('pf_theme') === 'light';
  if (isLight) {
    document.documentElement.classList.add('light');
  }
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', isLight ? '#f1f5f9' : '#0b1120');
} catch (_) {}
