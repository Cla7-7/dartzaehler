// Offline-Cache: App-Dateien werden beim ersten Besuch gespeichert.
// Bei jeder neuen Version VERSION hochzählen, damit das iPad die Änderungen lädt.
const VERSION = 'dz-v60';
const FILES = [
  './', './index.html', './start.html', './version.js', './styles.css', './app.js', './logic.js', './checkout.js', './storage.js', './h2h.js', './cricket.js',
  './link.js', './vision.js', './review.js', './calib.js', './boardview.js', './training.js', './autocalib.js', './autocalib-run.js', './drift.js', './tipnet.js', './ask.js', './turn.js', './pair.js', './visit.js', './speech.js', './sounds.js', './recorder.js', './camera.html', './camera.css', './camera.js', './vendor/peerjs.min.js',
  './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];
// Nicht vorab geladen: models/*.onnx und vendor/ort/ (zusammen ca. 32 MB). Die braucht nur
// die Kamera-Seite fürs automatische Kalibrieren. Sie liegen in einem eigenen Cache, der
// bei neuen App-Versionen bleibt (bei neuen Netzen BIG_VERSION hochzählen).
const BIG_VERSION = 'dz-big-4';
const isBig = (url) => /\/(models|vendor\/ort)\//.test(new URL(url).pathname);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== BIG_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Version 53: Die Kamera-Seite bekommt Cross-Origin-Isolation (GitHub Pages kann keine
// eigenen Header setzen). Nur dann darf das KI-Netz mehrere Kerne nutzen (SharedArrayBuffer).
// Andere Seiten bleiben wie bisher; Unterdateien bekommen die Header immer (schadet nicht,
// Worker des Netzes brauchen sie).
const ISOLATE = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
function isolate(req, res) {
  if (!res || res.type === 'opaque' || !res.status) return res;
  if (req.mode === 'navigate' && !/\/camera\.html$/.test(new URL(req.url).pathname)) return res;
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(ISOLATE)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

// Erst Netz (damit Updates ankommen), ohne Netz aus dem Cache.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  // Geschützte Pakete nicht zwischenspeichern: entschlüsselt liegen sie ohnehin in IndexedDB.
  if (e.request.url.includes('/packs/')) return;
  if (isBig(e.request.url)) {
    // Große Dateien: erst Cache, sonst einmal laden und merken.
    e.respondWith(caches.open(BIG_VERSION).then((c) => c.match(e.request, { ignoreSearch: true }).then((hit) => hit
      || fetch(e.request).then((res) => { if (res.ok) c.put(e.request, res.clone()); return res; })))
      .then((res) => isolate(e.request, res)));
    return;
  }
  e.respondWith(
    // cache: 'no-cache' fragt immer beim Server nach, damit Updates sofort ankommen.
    fetch(e.request.url, { cache: 'no-cache' })
      .then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
      .then((res) => isolate(e.request, res)),
  );
});
