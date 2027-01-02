// Funzionamento senza rete: file dell'app e riquadri di mappa già visti.
importScripts('version.js');
const APP = 'poipocket-app-' + APP_VERSION, TILES = 'poipocket-tiles-2', MAX_TILES = 1500;
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'core.js', 'store.js', 'drive.js', 'version.js', 'config.js', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'vendor/leaflet.js', 'vendor/leaflet.css', 'vendor/leaflet.markercluster.js', 'vendor/MarkerCluster.css'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('poipocket-') && k !== APP && k !== TILES).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Prima la rete, ma con campo debole dopo 3 secondi parte la copia locale.
async function appFile(req) {
  const c = await caches.open(APP);
  const net = fetch(req, { cache: 'no-cache' }).then(r => { if (r.ok) c.put(req, r.clone()); return r; });
  net.catch(() => {});
  const saved = await c.match(req, { ignoreSearch: true });
  if (!saved) return net;
  return Promise.race([net.catch(() => saved), new Promise(ok => setTimeout(ok, 3000, saved))]);
}

let puts = 0;
async function tile(req) {
  const c = await caches.open(TILES), hit = await c.match(req);
  const old = hit && Date.now() - Date.parse(hit.headers.get('date') ?? 0) > 7 * 864e5;
  if (hit && !old) return hit;
  try {
    // In modalità CORS si può controllare la risposta prima di conservarla; se il server non la consente, si passa oltre.
    const r = await fetch(new Request(req.url, { mode: 'cors', credentials: 'omit', referrer: req.referrer, referrerPolicy: 'strict-origin-when-cross-origin' }))
      .catch(() => fetch(req));
    if (r.ok && r.type === 'cors' && !r.headers.has('x-blocked')) {
      await c.put(req, r.clone()).catch(() => {});
      if (++puts % 50 === 0) {
        const ks = await c.keys();
        await Promise.all(ks.slice(0, Math.max(0, ks.length - MAX_TILES)).map(k => c.delete(k)));
      }
    }
    return r.ok || !hit ? r : hit;
  } catch (err) { if (hit) return hit; throw err; }
}

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (u.origin === location.origin) e.respondWith(appFile(e.request));
  else if (u.hostname === 'tile.openstreetmap.org' || u.hostname.endsWith('.tile.openstreetmap.fr')) e.respondWith(tile(e.request));
});
