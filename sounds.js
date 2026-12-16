// Eigenes Soundpaket für die Ansage (z. B. ein Caller wie bei „Tools for
// Autodarts“). Der Nutzer wählt die Sounddateien oder ein ZIP am iPad selbst
// aus; sie bleiben nur lokal im Browser (IndexedDB). Nichts davon liegt im
// Repo, und die App lädt nichts von fremden Servern.
//
// Dateinamen wie bei Tools for Autodarts: 0–180 (Punkte der Aufnahme),
// s20/d16/t20, bull, outside, busted, gameshot, gameon, double, triple.
// Fehlt eine Datei, spricht die Computerstimme.

import { BULL } from './logic.js';

const AUDIO_EXT = /\.(mp3|wav|m4a|aac|mp4|ogg|oga|opus|webm|caf|aif|aiff)$/i;
const MIME = {
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', mp4: 'audio/mp4',
  ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', webm: 'audio/webm', caf: 'audio/x-caf',
  aif: 'audio/aiff', aiff: 'audio/aiff',
};
const ALIAS = { game_shot: 'gameshot', game_on: 'gameon', bust: 'busted', miss: 'outside', bullseye: 'bull', d25: 'bull', s25: '25', treble: 'triple' };

export function isAudioFile(name) {
  const base = String(name).split('/').pop();
  return AUDIO_EXT.test(base) && !base.startsWith('._') && !/(^|\/)__MACOSX\//.test(name);
}

export function mimeOf(name) {
  return MIME[String(name).split('.').pop().toLowerCase()] || 'audio/mpeg';
}

/** Dateiname -> Schlüssel, z. B. "Russ Bray/T20.mp3" -> "t20", "Game-Shot+1.mp3" -> "gameshot". */
export function soundKey(name) {
  let k = String(name).split('/').pop().replace(/\.[^.]+$/, '').trim().toLowerCase();
  k = k.replace(/[\s-]+/g, '_').replace(/\+\d+$/, '');
  return ALIAS[k] || k;
}

/** Schlüssel, die die App abspielen kann (alles andere wird nicht gespeichert). */
export function isCallerKey(k) {
  if (/^\d{1,3}$/.test(k)) return Number(k) <= 180 && String(Number(k)) === k;
  const m = /^([sdt])(\d{1,2})$/.exec(k);
  if (m) return Number(m[2]) >= 1 && Number(m[2]) <= 20;
  return ['bull', 'outside', 'busted', 'gameshot', 'gameon', 'double', 'triple', 'gesamt'].includes(k)
    || /^gameshot_.+/.test(k);
}

/** Möglichkeiten (Liste von Clip-Folgen), einen Dart mit Sounds anzusagen. */
export function dartClips(d) {
  // Letzte Möglichkeit: die Punkte des Darts ("60" für Triple 20), so wie ein
  // Caller-Paket, das nur Summen enthält, sie ansagen würde.
  if (!d || d.seg === 0) return [['outside'], ['0']];
  if (d.seg === BULL) return d.mult === 2 ? [['bull'], ['50']] : [['25']];
  const n = String(d.seg);
  const pts = String(d.seg * d.mult);
  if (d.mult === 3) return [[`t${n}`], ['triple', n], [pts]];
  if (d.mult === 2) return [[`d${n}`], ['double', n], [pts]];
  return [[`s${n}`], [n]];
}

/** Möglichkeiten für das Ende einer Aufnahme bzw. des Spiels (Cut Throat: keine). */
export function visitClips(info, { ct = false, finished = false, winnerName = '' } = {}) {
  if (finished) return [[soundKey(`gameshot_${winnerName}`)], ['gameshot']];
  if (!info) return [];
  if (info.bust) return [['busted'], ['0']]; // Caller sagen bei Bust "No score"
  if (ct) return [];
  return totalClips(info.total);
}

/**
 * Summe einer Aufnahme: ganze Datei ("140"), sonst aus "100" + Rest
 * zusammengesetzt ("100" + "40" = "one hundred … forty" bzw. "hundert vierzig").
 * "gesamt" davor, wenn das Paket es hat (eigene deutsche Aufnahmen).
 */
export function totalClips(total) {
  const n = String(total);
  const alts = [[n]];
  if (total > 100 && total <= 180) alts.push(['100', String(total - 100)]);
  return [...alts.map((a) => ['gesamt', ...a]), ...alts];
}

/** Erste Clip-Folge, deren Sounds alle vorhanden sind (oder null). */
export function pickClips(alts, has) {
  for (const seq of alts || []) if (seq.length && seq.every((k) => has(k))) return seq;
  return null;
}

// ---------- ZIP lesen (gespeichert oder deflate) ----------

/** ZIP (ArrayBuffer) -> [{ name, data: Uint8Array }]. Nutzt DecompressionStream. */
export async function unzip(buf, keep = () => true) {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Keine gültige ZIP-Datei.');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = [];
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP-Datei ist beschädigt.');
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/') || !keep(name)) continue;
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const raw = u8.subarray(start, start + csize);
    let data;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = await inflateRaw(raw);
    else continue; // andere Verfahren überspringen
    out.push({ name, data });
  }
  return out;
}

async function inflateRaw(raw) {
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Ausgewählte Dateien (Audio und/oder ZIP) -> { name, sounds: Map(key -> Blob), skipped }.
 * Nur bekannte Ansagen werden behalten; bei mehreren Dateien gleichen Namens die erste.
 */
export async function readSoundFiles(files) {
  const sounds = new Map();
  let skipped = 0;
  let name = '';
  const add = (fname, blob) => {
    const k = soundKey(fname);
    if (!isCallerKey(k)) { skipped++; return; }
    if (!sounds.has(k)) sounds.set(k, blob);
  };
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      name ||= f.name.replace(/\.zip$/i, '');
      const entries = await unzip(await f.arrayBuffer(), isAudioFile);
      for (const e of entries) add(e.name, new Blob([e.data], { type: mimeOf(e.name) }));
    } else if (isAudioFile(f.name)) {
      add(f.name, f);
    } else skipped++;
  }
  if (!name) {
    const dir = files.map((f) => (f.webkitRelativePath || '').split('/')[0]).find(Boolean);
    name = dir || 'Eigenes Soundpaket';
  }
  return { name: name.replace(/[_-]+/g, ' ').trim(), sounds, skipped };
}

// ---------- Speicher (IndexedDB) ----------

const DB_NAME = 'dz-sounds';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('clips');
      req.result.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Speichern abgebrochen'));
  });
}

export async function savePack(pack) {
  // Erst alles lesen: eine IndexedDB-Transaktion endet, sobald auf etwas anderes gewartet wird.
  // Safari speichert Blobs in IndexedDB zuverlässig erst als ArrayBuffer.
  const items = await Promise.all([...pack.sounds].map(async ([k, b]) => [k, { type: b.type, data: await b.arrayBuffer() }]));
  const db = await openDb();
  const tx = db.transaction(['clips', 'meta'], 'readwrite');
  tx.objectStore('clips').clear();
  for (const [k, v] of items) tx.objectStore('clips').put(v, k);
  tx.objectStore('meta').put({ name: pack.name, count: items.length, savedAt: Date.now() }, 'pack');
  await done(tx);
  db.close();
}

export async function loadPack() {
  const db = await openDb();
  const tx = db.transaction(['clips', 'meta'], 'readonly');
  const meta = await req(tx.objectStore('meta').get('pack'));
  const sounds = new Map();
  if (meta) {
    const keys = await req(tx.objectStore('clips').getAllKeys());
    const vals = await req(tx.objectStore('clips').getAll());
    keys.forEach((k, i) => sounds.set(k, new Blob([vals[i].data], { type: vals[i].type })));
  }
  db.close();
  return meta ? { name: meta.name, sounds } : null;
}

export async function clearPack() {
  const db = await openDb();
  const tx = db.transaction(['clips', 'meta'], 'readwrite');
  tx.objectStore('clips').clear();
  tx.objectStore('meta').clear();
  await done(tx);
  db.close();
}

/** Eine Aufnahme ins gespeicherte Paket schreiben (blob = null löscht sie). */
export async function saveClip(key, blob, name) {
  const v = blob ? { type: blob.type, data: await blob.arrayBuffer() } : null;
  const db = await openDb();
  const tx = db.transaction(['clips', 'meta'], 'readwrite');
  if (v) tx.objectStore('clips').put(v, key); else tx.objectStore('clips').delete(key);
  const count = await req(tx.objectStore('clips').count());
  tx.objectStore('meta').put({ name, count, savedAt: Date.now() }, 'pack');
  await done(tx);
  db.close();
}

/** Paketnamen ändern (leeres Paket wird dabei angelegt). */
export async function renamePack(name) {
  const db = await openDb();
  const tx = db.transaction(['clips', 'meta'], 'readwrite');
  const count = await req(tx.objectStore('clips').count());
  tx.objectStore('meta').put({ name, count, savedAt: Date.now() }, 'pack');
  await done(tx);
  db.close();
}

/** Dateiendung zu einem MIME-Typ (für den ZIP-Export). */
export function extOf(type) {
  const t = String(type || '').toLowerCase();
  if (t.includes('wav')) return 'wav';
  if (t.includes('mpeg') || t.includes('mp3')) return 'mp3';
  if (t.includes('mp4') || t.includes('m4a') || t.includes('aac')) return 'm4a';
  if (t.includes('ogg')) return 'ogg';
  if (t.includes('webm')) return 'webm';
  return 'mp3';
}

function req(r) {
  return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}

// ---------- Abspielen ----------

/**
 * Spielt Ansagen nacheinander ab: Sounds aus dem Paket, sonst Computerstimme.
 * job = { alts: [[key, ...], ...], text }
 */
export class Caller {
  constructor(announcer, AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext) {
    this.announcer = announcer;
    this.AudioCtx = AudioCtx;
    this.ctx = null;
    this.pack = null; // { name, sounds: Map }
    this.buffers = new Map();
    this.queue = [];
    this.running = false;
    this.current = null;
    this.gen = 0;
  }

  setPack(pack) {
    this.stop();
    this.pack = pack && pack.sounds.size ? pack : null;
    this.buffers.clear();
  }

  has(k) {
    return !!this.pack?.sounds.has(k);
  }

  /** Beim ersten Tipp aufrufen: iOS gibt Ton erst nach einer Berührung frei. */
  unlock() {
    this.announcer.unlock();
    if (!this.AudioCtx) return;
    try {
      if (!this.ctx) this.ctx = new this.AudioCtx();
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch { /* ohne Web Audio bleibt die Computerstimme */ }
  }

  say(job) {
    if (!this.pack) { if (job.text) this.announcer.say(job.text); return; }
    this.queue.push(job);
    if (!this.running) this.run();
  }

  stop() {
    this.gen++;
    this.queue = [];
    try { this.current?.stop(); } catch { /* schon zu Ende */ }
    this.current = null;
    this.running = false;
    this.announcer.stop();
  }

  async run() {
    this.running = true;
    const gen = this.gen;
    while (this.queue.length && gen === this.gen) {
      const job = this.queue.shift();
      try {
        const seq = this.ctx ? pickClips(job.alts, (k) => this.has(k)) : null;
        if (seq) for (const k of seq) { if (gen !== this.gen) break; await this.play(k); }
        else if (job.text) await this.announcer.sayAndWait(job.text);
      } catch { /* nächste Ansage */ }
    }
    if (gen === this.gen) this.running = false;
  }

  async buffer(k) {
    if (!this.buffers.has(k)) {
      const data = await this.pack.sounds.get(k).arrayBuffer();
      this.buffers.set(k, await new Promise((res, rej) => this.ctx.decodeAudioData(data, res, rej)));
    }
    return this.buffers.get(k);
  }

  async play(k) {
    const buf = await this.buffer(k);
    await new Promise((resolve) => {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.ctx.destination);
      src.onended = () => resolve();
      this.current = src;
      src.start();
      setTimeout(resolve, buf.duration * 1000 + 500); // falls onended ausbleibt
    });
    this.current = null;
  }
}

// ---------- Eigene Aufnahmen ----------


/**
 * Was man für ein eigenes Paket einspricht. Grundpaket: Zahlen 1–20 und ein
 * paar Wörter, Double/Triple werden zusammengesetzt ("Triple" + "20").
 * Summen bis 20 kommen aus den Zahlen ("Gesamt" + "15"), 101–180 aus
 * "100" + Rest ("hundert" + "vierzig"). Summen 21–100 sind freiwillig; fehlt
 * eine, spricht die Computerstimme.
 */
export const RECORD_ITEMS = [
  ...Array.from({ length: 20 }, (_, i) => ({ key: String(i + 1), say: String(i + 1), group: 'grund' })),
  { key: '25', say: '25 (Single Bull)', group: 'grund' },
  { key: 'bull', say: 'Bull', group: 'grund' },
  { key: 'double', say: 'Double', group: 'grund' },
  { key: 'triple', say: 'Triple', group: 'grund' },
  { key: 'outside', say: 'Daneben', group: 'grund' },
  { key: 'gesamt', say: 'Gesamt', group: 'grund' },
  { key: 'busted', say: 'Überworfen', group: 'grund' },
  { key: 'gameshot', say: 'Spiel gewonnen', group: 'grund' },
  { key: 'gameon', say: 'Game on', group: 'grund' },
  { key: '0', say: '0 (keine Punkte)', group: 'summe' },
  ...Array.from({ length: 80 }, (_, i) => i + 21).filter((n) => n !== 25)
    .map((n) => ({ key: String(n), say: n === 100 ? '100 (hundert)' : String(n), group: 'summe' })),
];

/** Stille am Anfang und Ende abschneiden (mit etwas Rand). */
export function trimSilence(samples, sampleRate, threshold = 0.02, padMs = 60) {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  const thr = Math.max(threshold * peak, 0.002);
  let a = 0, b = samples.length - 1;
  while (a < b && Math.abs(samples[a]) < thr) a++;
  while (b > a && Math.abs(samples[b]) < thr) b--;
  if (b <= a) return samples.subarray(0, 0);
  const pad = Math.round((padMs / 1000) * sampleRate);
  return samples.subarray(Math.max(0, a - pad), Math.min(samples.length, b + pad + 1));
}

/** Mono-Samples (-1..1) als 16-Bit-WAV. */
export function encodeWav(samples, sampleRate) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const dv = new DataView(buf);
  const str = (o, t) => { for (let i = 0; i < t.length; i++) dv.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  str(36, 'data'); dv.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    dv.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

// ---------- Geschütztes Paket (verschlüsselt im Repo) ----------
// Format: "DZP1" | Runden (uint32) | Salz (16) | IV (12) | AES-256-GCM(ZIP).
// Der Schlüssel entsteht per PBKDF2-SHA256 aus dem Passwort; das Passwort
// selbst steht nirgends im Repo.

export const PROTECTED_PACK = 'packs/caller-1.bin';
const MAGIC = [0x44, 0x5a, 0x50, 0x31]; // DZP1

async function deriveKey(password, salt, rounds) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Bytes (z. B. ein ZIP) mit Passwort verschlüsseln. */
export async function encryptBytes(data, password, rounds = 600000) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, rounds);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
  const out = new Uint8Array(4 + 4 + 16 + 12 + ct.length);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, rounds, true);
  out.set(salt, 8);
  out.set(iv, 24);
  out.set(ct, 36);
  return out;
}

/** Gegenstück zu encryptBytes; falsches Passwort -> Fehler "Falsches Passwort." */
export async function decryptBytes(bytes, password) {
  const u8 = new Uint8Array(bytes);
  if (u8.length < 36 || MAGIC.some((b, i) => u8[i] !== b)) throw new Error('Unbekanntes Dateiformat.');
  const rounds = new DataView(u8.buffer, u8.byteOffset).getUint32(4, true);
  const key = await deriveKey(password, u8.slice(8, 24), rounds);
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.slice(24, 36) }, key, u8.subarray(36)));
  } catch {
    throw new Error('Falsches Passwort.');
  }
}
