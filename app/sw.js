// Service worker: caches the app shell (never GitHub API responses).
const VERSION = '0.6.0';
const CACHE = `meal-tracker-${VERSION}`;
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  'js/main.js',
  'js/dom.js',
  'js/format.js',
  'js/store.js',
  'js/github.js',
  'js/data.js',
  'js/version.js',
  'js/views/common.js',
  'js/views/week.js',
  'js/views/today.js',
  'js/views/history.js',
  'js/views/settings.js',
  'js/views/detail.js',
  'js/views/log.js',
  'js/views/edit.js',
  'js/views/items.js',
  'js/outbox.js',
  '../core/weeks.mjs',
  '../core/commands.mjs',
  '../core/apply.mjs',
  '../core/favorites.mjs',
  '../core/validate.mjs',
  '../core/csv.mjs',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('meal-tracker-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return; // GitHub API: straight to network
  if (url.pathname.includes('/tests/fixtures/')) return; // demo data: always fresh
  event.respondWith((async () => {
    const cached = await caches.match(event.request, { ignoreSearch: true });
    if (cached) return cached;
    try {
      return await fetch(event.request);
    } catch {
      if (event.request.mode === 'navigate') return (await caches.match('index.html')) || Response.error();
      return Response.error();
    }
  })());
});
