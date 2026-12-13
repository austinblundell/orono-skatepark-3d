// Service worker for Make or Bail skatepark 3D models.
// Stale-while-revalidate for heavy binary/media assets; network-first for HTML/JS/CSS.
const ASSETS_CACHE = 'mob-park-assets-v2';
const SHELL_CACHE = 'mob-park-shell-v1';
const KEEP = new Set([ASSETS_CACHE, SHELL_CACHE]);

const HEAVY_EXT = /\.(?:glb(?:\.gz)?|uv\.gz|webp|jpe?g|png|hdr|wasm|woff2)$/i;
const HEAVY_JS = /\/(?:st-cloud\/scene\/(?:runtime|basis_transcoder)\.js|crowns\/meshes\.js)$/;

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mob-park-') && !KEEP.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isHeavyAsset(url) {
  if (url.origin === self.location.origin) {
    return HEAVY_EXT.test(url.pathname) || HEAVY_JS.test(url.pathname);
  }
  if (url.origin === 'https://cdn.jsdelivr.net' && /\/npm\/(?:three@|three-mesh-bvh@|meshoptimizer@)/.test(url.pathname)) {
    return true;
  }
  return false;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Never intercept service worker itself, large world pin data (avoid Safari res.clone buffering), or live API / Google Maps calls.
  if (url.origin === self.location.origin && /\/(?:sw\.js|crowns\/world-pins\.json|crowns-3d\/data\/list-parks\.js)$/.test(url.pathname)) return;
  if (url.origin !== self.location.origin && !isHeavyAsset(url)) return;

  if (isHeavyAsset(url)) {
    // On a cache hit, give the entire refresh body to cache.put. Cloning an
    // extra unread stream can buffer a full model during rendering.
    const lookup = caches.open(ASSETS_CACHE)
      .then(async cache => ({ cache, hit: await cache.match(req) }))
      .catch(() => ({}));
    const refresh = lookup.then(async ({ cache, hit }) => {
      const res = await fetch(req, hit ? { cache: 'no-cache' } : {});
      // Take the copy before the browser can consume a cache miss.
      const write = cache && res.ok && res.status !== 206
        ? cache.put(req, hit ? res : res.clone()).catch(() => {})
        : null;
      return { res, write };
    });
    event.waitUntil(refresh.then(({ write }) => write).catch(() => {}));
    event.respondWith(lookup.then(({ hit }) => hit || refresh.then(({ res }) => res)));
    return;
  }

  // Same-origin HTML/JS/CSS/JSON: network-first so updates go live immediately, cached fallback offline.
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req)),
  );
});
