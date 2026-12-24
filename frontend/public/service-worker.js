const CACHE_NAME = 'giselle-cockpit-v2';
const APP_BASE = '/cockpit/';
const SHELL = [APP_BASE, `${APP_BASE}manifest.webmanifest`, `${APP_BASE}giselle-icon.svg`];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith('giselle-cockpit-') && key !== CACHE_NAME).map((key) => caches.delete(key)),
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (/^\/(?:api|vnc|docs|openapi\.json|healthz|readyz)(?:\/|$)/.test(url.pathname)) return;

  if (request.mode === 'navigate') {
    const network = fetch(request);
    event.waitUntil(network.then((response) => {
      if (response.ok) return caches.open(CACHE_NAME).then((cache) => cache.put(APP_BASE, response.clone()));
      return undefined;
    }).catch(() => undefined));
    event.respondWith(network.catch(async () => (await caches.match(APP_BASE)) || (await caches.match(`${APP_BASE}index.html`))));
    return;
  }

  if (url.pathname.startsWith(`${APP_BASE}assets/`) || url.pathname === `${APP_BASE}manifest.webmanifest` || url.pathname === `${APP_BASE}giselle-icon.svg`) {
    const refresh = fetch(request);
    event.waitUntil(refresh.then((response) => {
      if (response.ok) return caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone()));
      return undefined;
    }).catch(() => undefined));
    event.respondWith(caches.match(request).then((cached) => cached || refresh));
  }
});
