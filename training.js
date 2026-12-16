// Trainingsdaten sammeln: Bilder mit von Hand markierten Dartspitzen.
// Gespeichert wird lokal im Browser (IndexedDB), exportiert als ZIP-Datei
// (images/*.jpg + labels.json), ohne zusätzliche Bibliothek.

const DB_NAME = 'dz-training';
const STORE = 'samples';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    const result = fn(store);
    t.oncomplete = () => resolve(result?.result ?? result);
    t.onerror = () => reject(t.error);
  });
}

// Protokoll der Kamera-Darts im Spiel (auch der richtig erkannten), damit sich
// Accuracy und Recall im echten Spiel berechnen lassen. Klein, daher localStorage.
const CAMLOG_KEY = 'dz-camlog';
const CAMLOG_MAX = 5000;

/** Eintrag anhängen, älteste fallen nach max Einträgen heraus (reine Funktion). */
export function addCamLog(list, entry, max = CAMLOG_MAX) {
  const next = [...(Array.isArray(list) ? list : []), entry];
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Einträge neuer als since (ms). */
export function camLogSince(list, since = 0) {
  return (Array.isArray(list) ? list : []).filter((e) => (e?.time || 0) > since);
}

function loadCamLog() {
  try { return JSON.parse(localStorage.getItem(CAMLOG_KEY) || '[]'); } catch { return []; }
}

/** Kamera-Dart im Spiel merken: { time, id, label, asked }. */
export function logCameraDart(entry) {
  try { localStorage.setItem(CAMLOG_KEY, JSON.stringify(addCamLog(loadCamLog(), entry))); } catch { /* voll oder gesperrt */ }
}

/** Ein Beispiel speichern: { id, image (Blob), extra ({ name: Blob } | null), meta }. */
export function saveSample(sample) {
  return tx('readwrite', (s) => s.put(sample));
}

export function deleteSample(id) {
  return tx('readwrite', (s) => s.delete(id));
}

export async function allSamples() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function countSamples() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE).objectStore(STORE).count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Wie viele Beispiele sind neuer als time (ms)? manual = davon von Hand eingetragen. */
export async function countSince(time) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    let total = 0, manual = 0;
    const req = db.transaction(STORE).objectStore(STORE).openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) { resolve({ total, manual }); return; }
      const m = c.value.meta || {};
      if ((m.time || 0) > time) { total++; if (m.manual) manual++; }
      c.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

export function clearSamples() {
  return tx('readwrite', (s) => s.clear());
}

// ---------- ZIP (ohne Kompression) ----------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** files: [{ name, data: Uint8Array }] -> Blob (application/zip) */
export function makeZip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8-Namen
    local.setUint16(8, 0, true); // keine Kompression
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(local, name, f.data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, f.data.length, true);
    cen.setUint32(24, f.data.length, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(cen, name);
    offset += 30 + name.length + f.data.length;
  }
  const cenSize = central.reduce((s, p) => s + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}

/** Beispiele (neuer als since, ms) als ZIP: images/<id>.jpg und labels.json. */
export async function exportZip(since = 0) {
  const samples = (await allSamples()).filter((x) => (x.meta?.time || 0) > since);
  samples.sort((a, b) => a.meta.time - b.meta.time);
  const camDarts = camLogSince(loadCamLog(), since);
  const files = [];
  const labels = [];
  for (const s of samples) {
    const name = `images/${s.id}.jpg`;
    files.push({ name, data: new Uint8Array(await s.image.arrayBuffer()) });
    const entry = { file: name, ...s.meta };
    // Bilder vor/nach dem Wurf zum Nachrechnen der Erkennung.
    for (const [key, blob] of Object.entries(s.extra || {})) {
      const extraName = `frames/${s.id}-${key}.jpg`;
      files.push({ name: extraName, data: new Uint8Array(await blob.arrayBuffer()) });
      entry[key] = extraName;
    }
    labels.push(entry);
  }
  files.push({
    name: 'labels.json',
    data: new TextEncoder().encode(JSON.stringify({ format: 1, app: 'dartzaehler', samples: labels, cameraDarts: camDarts }, null, 1)),
  });
  return { blob: makeZip(files), count: samples.length + camDarts.length };
}
