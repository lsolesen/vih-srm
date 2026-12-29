const APP_VERSION = '9.27.0';
const CACHE_NAME = 'srm-ergometer-lab-v' + APP_VERSION;
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './src/styles/tokens.css',
  './css/styles.css',
  /* __VITE_BUNDLE_ASSETS__ */
  './js/utils.js',
  './js/audio.js',
  './js/ble_hr.js',
  './js/storage.js',
  './js/metrics.js',
  './js/workout.js',
  './js/charts.js',
  './js/export.js',
  './js/protocol.js',
  './js/pwa.js',
  './js/app.js',
  './icons/favicon-64.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      // Bypass HTTP browser cache when precaching a new SW version from GitHub Pages
      return Promise.all(
        ASSETS.map((url) =>
          fetch(new Request(url, { cache: 'reload' })).then((resp) => {
            if (resp && resp.status === 200) {
              return cache.put(url, resp);
            }
            return cache.add(url);
          })
        )
      );
    })
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (event.data.type === 'GET_VERSION' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ version: APP_VERSION });
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
          return null;
        })
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse;
      }

      return fetch(event.request).then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
          const copy = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return networkResponse;
      }).catch(() => {
        if (event.request.mode === 'navigate') {
          return caches.match('./index.html');
        }
        return new Response('Offline', { status: 503, statusText: 'Offline' });
      });
    })
  );
});
