// Service worker: caches the whole app so it opens offline. Static files are served from the cache
// and refreshed in the background. Supabase API calls are never cached (orders use the IndexedDB outbox).
// IMPORTANT: change CACHE when you deploy a new version so phones pick up the update.
const CACHE = 'wcc-pos-v1.0.0';
const SHELL = [
  "./",
  "assets/icons/icon-192.png",
  "assets/icons/icon-512.png",
  "assets/icons/icon-maskable-512.png",
  "assets/logo.svg",
  "config/supabase.js",
  "css/responsive.css",
  "css/style.css",
  "display.html",
  "index.html",
  "js/app.js",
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

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    const net = fetch(req).then(res => { if (res && res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const res = await net;
    if (res) return res;
    if (req.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
    return Response.error();
  })());
});
