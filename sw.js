/* Service Worker: App offline verfügbar machen und angesehene Kartenkacheln merken. */
const VER = 'v1';
const SHELL = 'shell-' + VER;
const TILES = 'tiles-v1';
const MAX_TILES = 5000;
const FILES = ['./', './index.html', './app.js', './app.css', './config.js', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png'];
const TILE_HOSTS = ['tile.openstreetmap.org', 'tiles.openseamap.org'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('shell-') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length > MAX_TILES) for (let i = 0; i < keys.length - MAX_TILES; i++) await cache.delete(keys[i]);
}
async function tile(req) {
  const cache = await caches.open(TILES);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  try {
    const r = await fetch(req.url, { mode: 'cors', credentials: 'omit' });
    if (r.ok) { cache.put(req.url, r.clone()); if (Math.random() < 0.02) trim(cache); }
    return r;
  } catch (e) {
    try { return await fetch(req); } catch (e2) { return new Response('', { status: 504 }); }
  }
}
async function shell(req) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(req, { ignoreSearch: true });
  const net = fetch(req).then(r => { if (r && r.ok) cache.put(req, r.clone()); return r; }).catch(() => null);
  return hit || (await net) || (await cache.match('./index.html')) || new Response('Offline', { status: 503 });
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (TILE_HOSTS.includes(u.hostname)) { e.respondWith(tile(req)); return; }
  if (u.origin === self.location.origin) e.respondWith(shell(req));
});
