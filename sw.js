const CACHE_NAME = 'slate-shell-v7';
const USER_STATE_CACHE = 'slate-user-state-v1';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './styles/tokens.css',
  './styles/base.css',
  './styles/components.css',
  './styles/sheet.css',
  './js/app.js',
  './js/storage.js',
  './js/catalogLoader.js',
  './js/engine.js',
  './js/platforms.js',
  './js/liveLookup.js',
  './js/ui/card.js',
  './js/ui/quizView.js',
  './js/ui/recsView.js',
  './js/ui/myListView.js',
  './js/ui/detailSheet.js',
  './data/catalog.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== USER_STATE_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Let live JSONP / external API requests bypass shell cache
  if (url.hostname === 'itunes.apple.com' || url.hostname === 'api.themoviedb.org') {
    return;
  }

  // Network-first for same-origin app shell & catalog so iOS PWA gets updates on first load
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const fresh = await fetch(request);
          if (fresh && fresh.status === 200) {
            cache.put(request, fresh.clone()).catch(() => {});
          }
          return fresh;
        } catch {
          return cache.match(request);
        }
      })
    );
    return;
  }

  // Stale-while-revalidate for external HD posters
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request);
      const networkPromise = fetch(request)
        .then((res) => {
          if (res && (res.status === 200 || res.type === 'opaque')) {
            cache.put(request, res.clone()).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkPromise;
    })
  );
});
