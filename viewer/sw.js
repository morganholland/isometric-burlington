// Lightweight Service Worker for Isometric Burlington: stale-while-revalidate for static assets
// and cache-first for immutable WebP map tiles on HTTPS production origins.
const CACHE = 'iso-btv-v1';
const STATIC = ['./', './style.css', './leaflet.css', './favicon.svg', './manifest.webmanifest'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(STATIC)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Never cache live API feeds (flights, weather, nominatim, analytics)
  if (url.pathname.startsWith('/api/') || /weather\.gov|open-meteo|nominatim|posthog/.test(url.hostname)) return;

  // Immutable WebP map tiles: cache-first
  if (url.pathname.endsWith('.webp')) {
    e.respondWith(
      caches.open(CACHE).then(async cache => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') cache.put(req, res.clone()).catch(() => {});
        return res;
      })
    );
    return;
  }

  // Same-origin static assets & JSON bundles: stale-while-revalidate
  if (url.origin === self.location.origin) {
    e.respondWith(
      caches.open(CACHE).then(async cache => {
        const hit = await cache.match(req);
        const net = fetch(req).then(res => {
          if (res.ok) cache.put(req, res.clone()).catch(() => {});
          return res;
        }).catch(() => hit);
        return hit || net;
      })
    );
  }
});
