// Service worker: makes AirDraw work offline after the first visit.
//  - On install it precaches the page, its built JS/CSS, the MediaPipe WASM and the model.
//  - MediaPipe files and hashed build assets: cache-first (they never change).
//  - The HTML page: network-first, falling back to the cache when offline.

const CACHE = 'airdraw-v1';
const SCOPE = new URL(self.registration.scope).pathname; // e.g. "/"
const PRECACHE = [
  SCOPE,
  `${SCOPE}favicon.svg`,
  `${SCOPE}mediapipe/wasm/vision_wasm_internal.js`,
  `${SCOPE}mediapipe/wasm/vision_wasm_internal.wasm`,
  `${SCOPE}mediapipe/models/hand_landmarker.task`,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Find the hashed /assets/*.js|css files referenced by the page.
      const html = await (await fetch(SCOPE, { cache: 'no-cache' })).text();
      const built = [...html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)].map((m) => m[1]);
      await cache.addAll([...PRECACHE, ...built]);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.method !== 'GET' && request.method !== 'HEAD') return;

  const immutable = url.pathname.includes('/mediapipe/') || url.pathname.includes('/assets/');
  event.respondWith(immutable ? cacheFirst(request) : networkFirst(request));
});

async function cacheFirst(request) {
  // ignoreMethod lets the app's HEAD "does this file exist?" checks hit the cache.
  const cached = await caches.match(request, { ignoreMethod: true });
  if (cached) return request.method === 'HEAD' ? new Response(null, cached) : cached;
  const res = await fetch(request);
  if (res.ok && request.method === 'GET') (await caches.open(CACHE)).put(request, res.clone());
  return res;
}

async function networkFirst(request) {
  try {
    const res = await fetch(request);
    if (res.ok && request.method === 'GET') (await caches.open(CACHE)).put(request, res.clone());
    return res;
  } catch (err) {
    const cached = await caches.match(request, { ignoreMethod: true });
    if (cached) return cached;
    throw err;
  }
}
