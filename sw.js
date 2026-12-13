const CACHE_NAME = 'slate-shell-v11';
const USER_STATE_CACHE = 'slate-user-state-v1';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './styles/tokens.css?v=11',
  './styles/base.css?v=11',
  './styles/components.css?v=11',
  './styles/sheet.css?v=11',
  './js/app.js?v=11',
  './js/storage.js?v=11',
  './js/catalogLoader.js?v=11',
  './js/engine.js?v=11',
  './js/platforms.js?v=11',
  './js/liveLookup.js?v=11',
  './js/ui/card.js?v=11',
  './js/ui/quizView.js?v=11',
  './js/ui/recsView.js?v=11',
  './js/ui/myListView.js?v=11',
  './js/ui/detailSheet.js?v=11',
  './data/catalog.json?v=11'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          CORE_ASSETS.map(async (url) => {
            try {
              const res = await fetch(new Request(url, { cache: 'no-cache' }));
              if (res && res.ok) await cache.put(url, res);
            } catch {
              // ignore individual offline fetch failures during install
            }
          })
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME && k !== USER_STATE_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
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

  // Network-first with HTTP cache revalidation for same-origin app shell & catalog
  // so GitHub Pages' 10-minute max-age never serves stale code or catalogs on iOS PWAs.
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        try {
          const fresh = await fetch(new Request(request, { cache: 'no-cache' }));
          if (fresh && fresh.status === 200) {
            cache.put(request, fresh.clone()).catch(() => {});
          }
          return fresh;
        } catch {
          return (await cache.match(request)) || (await cache.match(request, { ignoreSearch: true }));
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
