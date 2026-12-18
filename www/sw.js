const CACHE_NAME = 'mizan-freelance-v1.0.0';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/fonts.css',
  './css/styles.css',
  './js/data.js',
  './js/user-seed.js',
  './js/icons.js',
  './js/gemini.js',
  './js/installments.js',
  './js/reports.js',
  './js/parser.js',
  './js/receipt.js',
  './js/storage.js',
  './js/sheets.js',
  './js/analytics.js',
  './js/planner.js',
  './js/assistant.js',
  './js/charts.js',
  './js/app.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './fonts/ibm-plex-sans-arabic-arabic-400.woff2',
  './fonts/ibm-plex-sans-arabic-arabic-500.woff2',
  './fonts/ibm-plex-sans-arabic-arabic-600.woff2',
  './fonts/ibm-plex-sans-arabic-arabic-700.woff2',
  './fonts/ibm-plex-sans-arabic-latin-400.woff2',
  './fonts/ibm-plex-sans-arabic-latin-500.woff2',
  './fonts/ibm-plex-sans-arabic-latin-600.woff2',
  './fonts/ibm-plex-sans-arabic-latin-700.woff2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (!response || response.status !== 200 || response.type !== 'basic') {
          return response;
        }
        const clone = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        return response;
      }).catch(() => (
        request.mode === 'navigate'
          ? caches.match('./index.html')
          : new Response('', { status: 503, statusText: 'Offline' })
      ));
    })
  );
});
