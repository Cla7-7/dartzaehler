// Offline-Cache: App-Dateien werden beim ersten Besuch gespeichert.
// Bei jeder neuen Version VERSION hochzählen, damit das iPad die Änderungen lädt.
const VERSION = 'dz-v13';
const FILES = [
  './', './index.html', './styles.css', './app.js', './logic.js', './checkout.js', './storage.js', './cricket.js',
  './link.js', './vision.js', './review.js', './calib.js', './boardview.js', './training.js', './camera.html', './camera.css', './camera.js', './vendor/peerjs.min.js',
  './manifest.webmanifest', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Erst Netz (damit Updates ankommen), ohne Netz aus dem Cache.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  e.respondWith(
    // cache: 'no-cache' fragt immer beim Server nach, damit Updates sofort ankommen.
    fetch(e.request.url, { cache: 'no-cache' })
      .then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
