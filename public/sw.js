/* Offline shell + runtime asset cache for STREET TRASH III.
 * All shell paths are relative to the service worker location so the game
 * also works when hosted under a sub-path (e.g. GitHub Pages). */
const CACHE_PREFIX = 'street-trash-iii-';
const CACHE = `${CACHE_PREFIX}v4`;
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
];

async function addAllSafe(cache, urls) {
  await Promise.all(
    urls.map(async (url) => {
      try {
        await cache.add(url);
      } catch {
        // A single missing optional asset should not fail the whole install.
      }
    })
  );
}

async function precacheShell() {
  const cache = await caches.open(CACHE);
  await addAllSafe(cache, APP_SHELL);
  // Hashed Vite bundles are referenced by index.html rather than listed above;
  // read the built HTML so a single online visit is enough to play offline.
  try {
    const response = await fetch('./index.html', { cache: 'reload' });
    if (!response.ok) return;
    const html = await response.clone().text();
    await cache.put('./index.html', response);
    const assets = new Set();
    for (const match of html.matchAll(/(?:src|href)="([^"]*(?:\/|^|\.)assets\/[^"]+)"/g)) {
      assets.add(match[1]);
    }
    if (assets.size) await addAllSafe(cache, [...assets]);
  } catch {
    // Non-standard hosting or offline install: shell entries are still cached.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheShell().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function cacheResponse(request, response) {
  if (!response || response.status !== 200) return;
  const copy = response.clone();
  caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js') || request.headers.has('range')) return;

  // Navigations: fresh page when online, cached shell when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          cacheResponse(request, response);
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE);
          return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error();
        })
    );
    return;
  }

  // Vite-hashed bundles under /assets/ are immutable -> cache-first.
  // Unhashed assets (sprites, icons, manifest) -> stale-while-revalidate.
  const isHashedAsset = /(?:^|\/)assets\/.+-[A-Za-z0-9_-]{6,}\.[a-z0-9]+$/i.test(url.pathname);
  if (isHashedAsset) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request)
          .then((response) => {
            cacheResponse(request, response);
            return response;
          })
          .catch(() => cached || Response.error());
      })
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          cacheResponse(request, response);
          return response;
        })
        .catch(() => null);
      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }
      return networkFetch.then((res) => res || Response.error());
    })
  );
});
