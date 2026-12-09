/* Portföy PWA Service Worker
 * - Uygulama kabuğu: cache-first + arka planda güncelleme
 * - Sayfa gezinmesi: network-first, çevrimdışıyken önbellekten
 * - API (script.google.com): hiç önbelleğe alınmaz
 * Sürümü, dağıtım öncesinde ASSET_VERSION ile birlikte artırın.
 */
const ASSET_VERSION = '2.3.1';
const CACHE_NAME = `portfoy-${ASSET_VERSION}-static`;
const RUNTIME_CACHE = `portfoy-${ASSET_VERSION}-runtime`;

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  `./assets/app.js?v=${ASSET_VERSION}`,
  `./assets/init.js?v=${ASSET_VERSION}`,
  `./assets/tailwind.css?v=${ASSET_VERSION}`,
  `./assets/chart.umd.js?v=${ASSET_VERSION}`,
  './assets/favicon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key => key !== CACHE_NAME && key !== RUNTIME_CACHE)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

function isSameOrigin(url) {
  return url.origin === self.location.origin;
}

function isApiRequest(url) {
  return url.hostname === 'script.google.com' || url.hostname === 'script.googleusercontent.com';
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      const cache = await caches.open(RUNTIME_CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    const cached = await caches.match(request);
    if (cached) return cached;
    const shell = await caches.match('./index.html');
    if (shell) return shell;
    throw err;
  }
}

async function staleWhileRevalidate(request) {
  const cached = await caches.match(request);
  const network = fetch(request)
    .then(response => {
      if (response && response.ok) {
        return caches.open(RUNTIME_CACHE).then(cache => {
          cache.put(request, response.clone());
          return response;
        });
      }
      return response;
    })
    .catch(() => null);

  return cached || network || Response.error();
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (!isSameOrigin(url) || isApiRequest(url)) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
    return;
  }

  event.respondWith(staleWhileRevalidate(request));
});
