// Versioned app shell. Never cache API responses or delete IndexedDB data.
const CACHE = 'wcc-pos-shell-v2';
const SHELL = [
  "./",
  "assets/icons/icon-192.png",
  "assets/icons/icon-512.png",
  "assets/icons/icon-maskable-512.png",
  "assets/logo.svg",
  "config/supabase.js",
  "css/base.css",
  "css/responsive.css",
  "css/style.css",
  "display.html",
  "index.html",
  "js/app.js",
  "js/connection.js",
  "js/auth.js",
  "js/calc.js",
  "js/customer-view.js",
  "js/dashboard.js",
  "js/database.js",
  "js/display.js",
  "js/expenses.js",
  "js/export.js",
  "js/login.js",
  "js/offline.js",
  "js/orders.js",
  "js/products.js",
  "js/receipts.js",
  "js/reports.js",
  "js/sales.js",
  "js/settings.js",
  "js/sound.js",
  "js/util.js",
  "js/vendor/jspdf.plugin.autotable.min.js",
  "js/vendor/jspdf.umd.min.js",
  "js/vendor/supabase.js",
  "login.html",
  "manifest.json"
];

const base = new URL('./', self.location.href);
const html = new Set(['index.html','login.html','display.html']);
function key(path) { return new URL(path === './' ? 'index.html' : path, base).href; }
async function fetchRetry(request, attempts = 2) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      const c = new AbortController();
      const timer = setTimeout(() => c.abort(), 6500);
      try {
        const response = await fetch(request, {signal:c.signal, cache:'no-cache'});
        if (response.ok) return response;
        last = new Error('HTTP ' + response.status);
        if (response.status < 500 && response.status !== 429) break;
      } finally { clearTimeout(timer); }
    } catch (e) { last = e; }
    if (i + 1 < attempts) await new Promise(r => setTimeout(r, 500));
  }
  throw last || new Error('Connection unavailable');
}
async function clean(response) {
  // Cloudflare Pages may redirect .html to extensionless paths. A redirected
  // response cannot safely be reused for all navigation requests.
  if (!response.redirected) return response;
  return new Response(await response.arrayBuffer(), {status:response.status, headers:response.headers});
}
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Install atomically from the perspective of activation: keep the old
    // worker active if any required file cannot be downloaded.
    await Promise.all([...new Set(SHELL.map(key))].map(async url => {
      const res = await fetchRetry(url);
      await cache.put(url, await clean(res));
    }));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('wcc-pos-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
  const rel = url.pathname.slice(base.pathname.length);
  // Only handle known shell files; never cache arbitrary URLs or user data.
  const page = rel === '' || rel === 'index' ? 'index.html' :
    rel === 'login' ? 'login.html' : rel === 'display' ? 'display.html' : rel;
  const known = SHELL.includes(page) || page === 'index.html';
  if (!known) return;
  const cacheKey = key(page);
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(cacheKey);
    if (req.mode === 'navigate') {
      try {
        const res = await fetchRetry(req);
        await cache.put(cacheKey, await clean(res.clone()));
        return res;
      } catch {
        if (hit) return hit;
        return new Response('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connection error</title><h1>Connection unavailable</h1><p>Connect to the internet and try again.</p><button onclick="location.reload()">Retry</button>', {status:503,headers:{'Content-Type':'text/html'}});
      }
    }
    if (hit) {
      e.waitUntil(fetchRetry(req, 1).then(res => cache.put(cacheKey, res)).catch(() => {}));
      return hit;
    }
    try { const res = await fetchRetry(req); await cache.put(cacheKey, res.clone()); return res; }
    catch { return Response.error(); }
  })());
});
