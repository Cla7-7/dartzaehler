// Kamera-Seite: erkennt geworfene Darts und schickt sie an den Zähler.
//
// 1. Kamera starten (oder zum Testen eine Video-Datei öffnen).
// 2. Kalibrieren: automatisch (Netze von dartscribe, autocalib.js) oder von
//    Hand vier Drahtkreuzungen am äußeren Double-Rand antippen.
// 3. Erkennung läuft: Jeder neue Dart wird ausgewertet und an das iPad
//    geschickt. Darts ziehen wird automatisch erkannt.

import {
  CALIB_POINTS, calibrate, applyH, boardMask, toPlanar, blurPlanes,
  DartDetector, dartDirectionModel, scoreAt, scoreOptions,
} from './vision.js';
import { dartLabel } from './logic.js';
import { showVersion, versionOf } from './version.js';
// Name des Spitzen-Netzes für Trainingsexporte (neues Netz: hier umbenennen).
const TIP_MODEL = 'tip640-n4s';
import { CameraLink } from './link.js';
import { drawBoard, miniBoardSVG } from './boardview.js';
import { autoCalibrate } from './autocalib-run.js';
import { zoomFactorFor, boardCrop, placementHints } from './autocalib.js';
import { printRegion, edges, matchShift, hasMoved } from './drift.js';
import { loadTipNet, findTipNet, allTipsNet, setBoardSize, ortThreads } from './tipnet.js';
import { pickChoices, sureEnough, oneFrameOk } from './ask.js';
import { VisitGuard, looksEmpty, OLD_SPOT_PX } from './visit.js';

const $ = (id) => document.getElementById(id);
const video = $('video');
const proc = $('proc');
const overlay = $('overlay');
const loupe = $('loupe');
const stage = $('stage');

const STORE_KEY = 'dz-kamera';
const PROC_SIZE = 560; // längste Seite des ausgewerteten Bildausschnitts in Pixeln
const FPS = 10;
const guard = new VisitGuard(); // Darts ziehen: nach der Aufnahme warten, alte Stellen auslassen (visit.js)

const saved = (() => {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
})();
function save() {
  localStorage.setItem(STORE_KEY, JSON.stringify({
    calib: s.calib, threshold: s.threshold, code: s.code, training: s.training,
  }));
}

const s = {
  mode: 'start', // start | calibrate | run
  source: null, // 'camera' | 'file'
  track: null,
  calib: saved.calib || null, // { points: [{x,y}] in Videopixeln, vw, vh }
  draft: [], // Punkte während der Kalibrierung
  dragIndex: null,
  threshold: saved.threshold || 26,
  code: saved.code || '',
  debug: false,
  training: !!saved.training, // Trainingsmodus: Spitzen nach jeder Aufnahme von Hand markieren
  sentSamples: 0, // im Trainingsmodus ans iPad geschickte Ausschnitte
  run: null, // { crop, scale, pw, ph, cal, detector, ctx, timer }
  hits: [], // { seg, mult, label, tip, id, acked }
  linkState: { state: 'getrennt' },
  auto: null, // Text, solange die automatische Kalibrierung läuft
};

// ---------- Verbindung zum Zähler ----------

// Eigene Kennung dieses Geräts: Am iPad können mehrere Kameras hängen
// (zum Training zwei Handys aus verschiedenen Winkeln).
const CAM_ID = (() => {
  let id = localStorage.getItem('dz-kamera-id');
  if (!id) { id = Math.random().toString(36).slice(2, 8); localStorage.setItem('dz-kamera-id', id); }
  return id;
})();

const link = new CameraLink(
  (msg) => {
    if (msg.to && msg.to !== CAM_ID) return; // Nachricht für eine andere Kamera
    if (msg.type === 'hello') { sendStatus(); return; }
    if (msg.type === 'snap') { sendFrame(!!msg.full); return; }
    if (msg.type === 'calib') { applyRemoteCalib(msg); return; }
    if (msg.type === 'autocalib') { if (video.videoWidth && !s.auto) { stopRun(); startCalibration(true); } return; }
    if (msg.type === 'training') { setTraining(!!msg.on); return; }
    if (msg.type === 'capture') { captureManual(msg); return; }
    if (msg.type === 'visit') { setVisitWait(!!msg.wait); return; }
    if (msg.type === 'ack') {
      if (s.linkState.state !== 'verbunden' && !s.localLink) { s.localLink = true; renderLink(); }
      const h = s.hits.find((x) => x.id === msg.id);
      if (h) { h.acked = true; h.note = msg.note || ''; renderHits(); }
    }
  },
  (st) => {
    const was = s.linkState.state;
    s.linkState = st;
    renderLink();
    if (st.state === 'verbunden' && was !== 'verbunden') sendStatus();
  },
);

function renderLink() {
  const el = $('link-status');
  const st = s.linkState;
  if (st.state === 'verbunden') { el.textContent = `verbunden (${st.code})`; el.className = 'chip ok'; }
  else if (s.localLink) { el.textContent = 'verbunden (dieses Gerät)'; el.className = 'chip ok'; }
  else if (st.state === 'verbinde') { el.textContent = 'verbinde …'; el.className = 'chip'; }
  else if (st.error) { el.textContent = 'nicht verbunden'; el.className = 'chip warn'; el.title = st.error; }
  else { el.textContent = s.code ? `nicht verbunden (Code ${s.code})` : 'nicht verbunden'; el.className = 'chip warn'; }
  if (st.error && !s.localLink) showMessage(st.error);
}

$('code').value = s.code;
$('link-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = $('code').value.trim();
  if (!/^\d{4}$/.test(code)) { showMessage('Bitte den 4-stelligen Code vom iPad eingeben.'); return; }
  s.code = code;
  save();
  link.connect(code);
  $('code').blur();
  setTimeout(sendStatus, 300);
});
if (s.code) { link.connect(s.code); setTimeout(sendStatus, 300); }

/** Nachricht ans iPad, mit der Kennung dieser Kamera. */
function send(msg) {
  return link.send({ ...msg, cam: CAM_ID });
}

// Lebenszeichen, damit das iPad weiß, welche Kameras noch da sind.
setInterval(() => { if (link.code) sendStatus(); }, 10000);

// ---------- Fernsteuerung vom iPad ----------
// Das iPhone lehnt irgendwo an und soll nicht angefasst werden. Darum kann
// das iPad ein Standbild anfordern, darauf kalibrieren und das Training
// ein- und ausschalten.

const FRAME_MAX = 1280;
const RETRY_WAITS = [5, 5, 10, 15, 30]; // Sekunden bis zum nächsten automatischen Versuch // längste Seite des Standbilds fürs iPad

function sendStatus(extra = {}) {
  if (!link.code) return;
  send({
    ...extra,
    type: 'status',
    mode: s.mode,
    video: !!video.videoWidth,
    calibrated: !!s.calib,
    auto: !!s.auto,
    training: s.training,
    wait: guard.wait,
    version: versionOf(import.meta.url),
  });
}

/** full: ganzes Kamerabild statt nur den Ausschnitt ums Board (z. B. wenn die Kalibrierung daneben liegt). */
function sendFrame(full = false) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw) { sendStatus(); return; }
  const pts = s.mode === 'calibrate' && s.draft.length === 4 ? s.draft
    : s.calib && s.calib.vw === vw && s.calib.vh === vh ? s.calib.points : null;
  // Mit Kalibrierung: nur der Ausschnitt ums Board, den auch die Erkennung sieht.
  // So ist das Board am iPad groß, statt klein irgendwo im ganzen Bild.
  const fullCal = pts && calibrate(pts);
  const cal = !full && fullCal;
  const crop = cal ? boardCrop(cal.toImage, vw, vh) : { x0: 0, y0: 0, cw: vw, ch: vh };
  const k = Math.min(FRAME_MAX / Math.max(crop.cw, crop.ch), cal ? 2 : 1);
  const c = document.createElement('canvas');
  c.width = Math.round(crop.cw * k); c.height = Math.round(crop.ch * k);
  c.getContext('2d').drawImage(video, crop.x0, crop.y0, crop.cw, crop.ch, 0, 0, c.width, c.height);
  s.frameCrop = { ...crop, k, w: c.width, vw, vh };
  send({
    type: 'frame',
    image: c.toDataURL('image/jpeg', 0.85),
    w: c.width, h: c.height, vw, vh,
    crop: { x0: crop.x0, y0: crop.y0, k },
    hints: fullCal ? placementHints(fullCal.toImage, vw, vh) : [],
    points: pts ? pts.map((p) => ({ x: (p.x - crop.x0) * k, y: (p.y - crop.y0) * k })) : null,
    time: Date.now(),
  });
}

function applyRemoteCalib(msg) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !Array.isArray(msg.points) || msg.points.length !== 4) return;
  // Standbild -> Videopixel (das Standbild ist evtl. nur der Ausschnitt ums Board)
  const mc = msg.crop, fc = s.frameCrop;
  const crop = mc && [mc.x0, mc.y0, mc.k].every(Number.isFinite) && mc.k > 0 ? { x0: mc.x0, y0: mc.y0, k: mc.k }
    : fc && fc.w === msg.w && fc.vw === vw && fc.vh === vh ? fc : { x0: 0, y0: 0, k: msg.w / vw };
  const points = msg.points.map((p) => ({ x: crop.x0 + Number(p.x) / crop.k, y: crop.y0 + Number(p.y) / crop.k }));
  if (points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y)) || !calibrate(points)) return;
  stopRun();
  s.calib = { points, vw, vh, zoom: currentZoom() };
  s.draft = points.map((p) => ({ ...p }));
  save();
  startRun();
  showMessage('Kalibrierung vom iPad übernommen.');
  sendStatus();
}

let msgTimer = null;
function showMessage(text) {
  const el = $('big-hit');
  el.textContent = text;
  el.style.fontSize = '18px';
  el.style.background = 'rgba(40,44,52,0.95)';
  el.hidden = false;
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => { el.hidden = true; }, 4000);
}

// ---------- Kamera / Video ----------

$('btn-camera').addEventListener('click', startCamera);
$('file').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (!f) return;
  video.srcObject = null;
  video.src = URL.createObjectURL(f);
  video.loop = true;
  s.source = 'file';
  video.play().catch(() => {});
  video.addEventListener('loadedmetadata', afterVideoReady, { once: true });
});

async function startCamera() {
  const err = $('start-error');
  err.hidden = true;
  if (!navigator.mediaDevices?.getUserMedia) {
    err.textContent = 'Dieser Browser erlaubt keinen Kamerazugriff. Bitte die Seite in Safari über https öffnen.';
    err.hidden = false;
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 15, max: 30 } }, // 15 statt 30 Bilder/s: Erkennung liest nur 10, spart Arbeit und Wärme
    });
    video.srcObject = stream;
    s.track = stream.getVideoTracks()[0];
    s.source = 'camera';
    await video.play().catch(() => {});
    if (video.readyState >= 1) afterVideoReady();
    else video.addEventListener('loadedmetadata', afterVideoReady, { once: true });
    keepAwake();
  } catch (e) {
    err.textContent = `Kamera nicht verfügbar: ${e.message}. In den Einstellungen Kamerazugriff für Safari erlauben.`;
    err.hidden = false;
  }
}

// ---------- Lagekontrolle: Handy bewegt? ----------
// Nach jeder großen Änderung (Darts gezogen, Handy in die Hand genommen),
// alle 15 s und nach der Rückkehr in die App wird der Abdruck vom Board mit
// dem aktuellen Bild verglichen. Hat sich das Bild verschoben, pausiert das
// Zählen und die Kamera kalibriert sich neu, sobald sie wieder ruhig steht.

let driftTimer = null;
const DRIFT_CONFIRM = 3; // so oft hintereinander „bewegt“, bevor neu kalibriert wird
const DRIFT_RECHECK_MS = 3000;
const printCanvas = document.createElement('canvas');

/** Kantenbild des Board-Ausschnitts aus dem aktuellen Videobild. */
function grabPrint(region) {
  printCanvas.width = region.sw; printCanvas.height = region.sh;
  const ctx = printCanvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, region.x0, region.y0, region.cw, region.ch, 0, 0, region.sw, region.sh);
  return edges(ctx.getImageData(0, 0, region.sw, region.sh).data, region.sw, region.sh);
}

function scheduleDrift(ms) {
  const r = s.run;
  if (!r) return;
  clearTimeout(r.driftCheck);
  r.driftCheck = setTimeout(checkDrift, ms);
}

function checkDrift() {
  const r = s.run;
  if (!r?.print || r.paused || video.readyState < 2) return;
  const p = r.print;
  const m = matchShift(p.ref, grabPrint(p.region), p.region.sw, p.region.sh);
  console.debug('[Kamera] Lage', m.dx, m.dy, m.best.toFixed(2), m.still.toFixed(2), m.changed.toFixed(2));
  if (!hasMoved(m)) { p.moved = 0; return; }
  // Mehrmals hintereinander bestätigen (z. B. steht gerade jemand vor dem Board und zieht).
  // Version 55: 3 statt 2 Prüfungen über ca. 6 s statt 2 s, Fehlalarme bis 21x pro Spiel.
  p.moved++;
  if (p.moved < DRIFT_CONFIRM) { scheduleDrift(DRIFT_RECHECK_MS); return; }
  recalibrateInRun();
}

/** Während des Spiels neu kalibrieren: Zählen pausiert, bis es geklappt hat. */
async function recalibrateInRun() {
  const r = s.run;
  if (!r || r.recalibrating) return;
  r.paused = true;
  r.recalibrating = true;
  renderHits();
  showMessage('Kamera wurde bewegt. Zählen pausiert, kalibriere neu …');
  send({ type: 'moved', text: 'Kamera wurde bewegt' });
  const vw = video.videoWidth, vh = video.videoHeight;
  let res;
  try { res = await autoCalibrate(video, vw, vh); } catch (e) { res = { error: e.message }; }
  if (s.run !== r) return; // inzwischen von Hand kalibriert
  r.recalibrating = false;
  const old = s.calib;
  if (res.points && video.videoWidth === vw && old?.vw === vw && old?.vh === vh
    && calibShift(res.points, old.points) <= SAME_CALIB * boardDiameter(calibrate(old.points).toImage)) {
    // Fehlalarm (z. B. jemand stand beim Ziehen vor dem Board): alte Kalibrierung
    // und laufende Erkennung behalten, nur den Abdruck erneuern.
    r.paused = false;
    if (r.print) { r.print.ref = grabPrint(r.print.region); r.print.moved = 0; }
    s.recalTries = 0;
    renderHits();
    showMessage('Lage unverändert, es geht weiter.');
    send({ type: 'autocalib', ok: true, again: true, same: true, text: 'Lage unverändert' });
    return;
  }
  if (res.points && video.videoWidth === vw) {
    s.calib = { points: res.points.map((p) => ({ ...p })), vw, vh, zoom: currentZoom(), auto: true };
    s.draft = res.points;
    save();
    stopRun();
    startRun();
    showMessage('Neu kalibriert, es geht weiter.');
    send({ type: 'autocalib', ok: true, again: true, text: `${res.used} Punkte, ${res.rms.toFixed(1)} mm` });
    return;
  }
  s.recalTries = (s.recalTries || 0) + 1;
  if (s.recalTries < 6) {
    // Board noch verdeckt oder Handy noch in der Hand: gleich nochmal.
    showMessage(`Board noch nicht wiedergefunden (${res.error}). Neuer Versuch …`);
    r.driftCheck = setTimeout(() => { if (s.run === r) recalibrateInRun(); }, 4000);
    return;
  }
  // Klappt nicht: wie beim Start von Hand kalibrieren (am iPad).
  stopRun();
  startCalibration();
  s.autoError = res.error || 'Board verdeckt';
  updateCalibText();
  send({ type: 'autocalib', ok: false, text: res.error });
  scheduleAutoRetry();
}

async function keepAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* egal */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  // Zurück im Vordergrund: Verbindung ist nach dem Sperren oft tot, gleich neu verbinden.
  if (link.code && link.state === 'getrennt' && !s.localLink) link.connect(link.code);
  if (s.source !== 'camera') return;
  keepAwake();
  // Zurück in der App (z. B. nach einer Nachricht): Kamera läuft evtl. nicht mehr,
  // und das Handy stand vielleicht kurz woanders.
  if (s.track?.readyState === 'ended') { stopRun(); startCamera(); return; }
  scheduleDrift(1500);
});

// ---------- Bildschirm dunkel (Wärme, Akku) ----------
// Das Handy lehnt beim Zählen und wird nicht angeschaut. Nach DARK_MS ohne
// Berühren wird der Bildschirm schwarz (OLED: schwarze Pixel brauchen keinen
// Strom) und das Vorschau-Gitter nicht mehr gezeichnet. Kamera, Erkennung und
// Verbindung laufen unverändert weiter. Antippen zeigt alles wieder.
const DARK_MS = 60000;
let lastTouch = Date.now();
const darkEl = $('dark');
const dimmed = () => !darkEl.hidden;
function wakeScreen() { lastTouch = Date.now(); darkEl.hidden = true; }
document.addEventListener('pointerdown', wakeScreen, true);
darkEl.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); });
setInterval(() => {
  const linked = s.localLink || s.linkState.state === 'verbunden'; // nicht verbunden: hell bleiben, damit man es am Handy sieht
  const ok = linked && s.mode === 'run' && s.source === 'camera' && !s.auto && !s.run?.recalibrating && !s.run?.paused;
  if (!ok) { if (dimmed()) darkEl.hidden = true; lastTouch = Math.max(lastTouch, Date.now() - DARK_MS / 2); return; }
  if (!dimmed() && Date.now() - lastTouch > DARK_MS) darkEl.hidden = false;
}, 2000);

// ---------- Wächter: Kamerabild steht still ----------
// Safari hält das Kamerabild manchmal an (Hintergrund, Speicher, Hitze). Dann
// kommt kein neues Bild mehr, und Kalibrieren klappt nicht. Seit Version 42
// vorsichtiger (Version 40 hat sich 5–7 Mal pro Spiel neu kalibriert):
// Lebenszeichen sind neue Videobilder (requestVideoFrameCallback), eine
// laufende Videozeit ODER sich ändernde Pixel in der Erkennung. Erst wenn alle
// STALL_MS lang schweigen, wird play() versucht, dann die Kamera neu gestartet.
// Danach geht es mit der alten Kalibrierung weiter, wenn das Board noch an
// derselben Stelle ist (kein neues Kalibrieren, kein Zoomen).
const STALL_MS = 15000;
const STALL_PLAY_MS = 5000; // nach play() so lange warten, bevor neu gestartet wird
let lastVideoTime = -1, lastAlive = Date.now(), lastTick = Date.now(), restarting = false, playTried = false;
const alive = () => { lastAlive = Date.now(); playTried = false; };
function watchFrames() {
  video.requestVideoFrameCallback?.(() => { alive(); watchFrames(); });
}
watchFrames();
setInterval(() => {
  const now = Date.now();
  const late = now - lastTick > 6000; // Seite war blockiert (Netz rechnet): kein Standbild
  lastTick = now;
  if (late || s.source !== 'camera' || document.hidden || restarting || s.auto || s.run?.recalibrating) { alive(); return; }
  const t = video.currentTime;
  if (t !== lastVideoTime) { lastVideoTime = t; alive(); return; }
  const ended = s.track?.readyState === 'ended';
  if (!ended && now - lastAlive < STALL_MS) return;
  if (!ended && !playTried) {
    playTried = true;
    video.play().catch(() => {});
    lastAlive = now - STALL_MS + STALL_PLAY_MS;
    return;
  }
  restartCamera(ended ? 'Kamera beendet' : 'Kamerabild stand still');
}, 2000);

async function restartCamera(why) {
  restarting = true;
  console.debug('[Kamera] Neustart:', why);
  showMessage(`${why}, starte die Kamera neu …`);
  send({ type: 'moved', text: why });
  // Lief die Erkennung, danach mit derselben Kalibrierung weitermachen, falls das Board noch passt.
  s.resume = s.mode === 'run' && s.run?.print ? { ref: s.run.print.ref } : null;
  stopRun();
  try { s.track?.stop(); } catch { /* egal */ }
  await startCamera();
  alive();
  restarting = false;
}

function afterVideoReady() {
  $('start').hidden = true;
  setupZoom();
  // Immer neu kalibrieren: das Handy steht nach dem Start selten genau wie beim letzten Mal.
  // Klappt es nicht, ist die alte Kalibrierung zum Nachschieben schon eingetragen.
  // Testvideos behalten die gespeicherte Kalibrierung.
  const c = s.calib;
  const fits = c && c.vw === video.videoWidth && c.vh === video.videoHeight && c.points?.length === 4;
  const resume = s.resume;
  s.resume = null;
  if (fits && resume && s.source === 'camera') {
    // Nach einem Neustart durch den Wächter: alte Kalibrierung weiterverwenden.
    // Die Lagekontrolle vergleicht gleich mit dem Abdruck von vorher und
    // kalibriert nur neu, wenn sich das Bild wirklich verschoben hat.
    startRun();
    if (s.run?.print) { s.run.print.ref = resume.ref; s.run.print.moved = 0; }
    scheduleDrift(3000);
    showMessage('Kamera läuft wieder, alte Kalibrierung.');
    send({ type: 'autocalib', ok: true, again: true, same: true, text: 'Neustart, alte Kalibrierung' });
    return;
  }
  if (fits && s.source === 'file') startRun();
  else startCalibration(true);
}

function setupZoom() {
  const caps = s.track?.getCapabilities?.();
  if (!caps || !caps.zoom) return;
  const z = $('zoom');
  z.min = caps.zoom.min; z.max = Math.min(caps.zoom.max, 10); z.step = caps.zoom.step || 0.1;
  const cur = s.track.getSettings().zoom;
  if (cur) z.value = cur;
  if (s.calib?.zoom) applyZoom(s.calib.zoom);
  z.oninput = () => applyZoom(Number(z.value));
}
/** Passt das Board (mit Zahlenring) ins Bild? Wert > 1: noch Platz, < 1: angeschnitten. */
// Gemessen wird am Zahlenring (200 mm) mit wenig Rand: Surround und Flights oben
// dürfen angeschnitten sein, das Board steht bei angelehntem Handy selten mittig.
const room = (res, vw, vh) => zoomFactorFor(calibrate(res.points).toImage, vw, vh, { radius: 200, margin: 0.02, raw: true });

/**
 * Optisch heranzoomen, bis das Board das Bild füllt, ohne angeschnitten zu
 * sein. Was ein Zoomwert wirklich vergrößert, ist je nach iPhone verschieden
 * (mehrere Objektive), darum wird nach jedem Schritt nachgemessen und bei
 * Bedarf halbiert (Intervallhalbierung zwischen passend und zu nah).
 */
async function autoZoom(res, zoom, vw, vh, run, step) {
  const zmin = zoom.min || 1, zmax = Math.min(zoom.max || 1, 10);
  const cur = s.zoomValue || currentZoom() || zmin;
  let good = res.points && room(res, vw, vh) >= 0.98 ? { z: cur, res } : null;
  if (!res.points || !good) {
    // Nicht gefunden oder angeschnitten: erst ganz heraus und nochmal.
    if (cur <= zmin * 1.05) return res;
    step('Zoome heraus …');
    await setZoom(zmin);
    const again = await run();
    if (!again.points) { await setZoom(cur); return res; }
    good = { z: zmin, res: again };
  }
  const f = room(good.res, vw, vh);
  if (f < 1.15) return good.res; // füllt das Bild schon
  let lo = good.z, hi = Math.min(zmax, good.z * f);
  if (hi < lo * 1.1) return good.res;
  let last = good.z;
  for (let i = 0; i < 4 && hi > lo * 1.08; i++) {
    const z = i === 0 ? hi : Math.sqrt(lo * hi);
    step(`Zoome auf das Board (${z.toFixed(1)}x) …`);
    await setZoom(z);
    last = z;
    const r = await run();
    const fits = r.points && room(r, vw, vh) >= 0.98;
    console.debug('[Kamera] Zoom', z.toFixed(2), r.points ? room(r, vw, vh).toFixed(2) : r.error);
    if (fits) {
      good = { z, res: r };
      lo = z;
      if (room(r, vw, vh) < 1.15) break; // nah genug
    } else hi = z;
  }
  if (last !== good.z) {
    // Letzter Versuch war zu nah: zurück auf den besten Zoom und dort neu messen.
    step(`Zoome zurück (${good.z.toFixed(1)}x) …`);
    await setZoom(good.z);
    const r = await run();
    if (r.points) return r;
  }
  return good.res;
}

/** Zoom setzen und warten, bis das Bild nachgezogen hat. */
async function setZoom(v) {
  try { await s.track?.applyConstraints({ advanced: [{ zoom: v }] }); s.zoomValue = v; } catch { /* egal */ }
  $('zoom').value = v;
  await new Promise((r) => setTimeout(r, 1200));
}
function applyZoom(v) {
  s.track?.applyConstraints({ advanced: [{ zoom: v }] }).then(() => { s.zoomValue = v; }, () => {});
  $('zoom').value = v;
}
function currentZoom() {
  return s.track?.getSettings?.().zoom || null;
}

// ---------- Darstellung: Koordinaten zwischen Bild und Bildschirm ----------

/** Wo liegt ein Bild der Größe mw x mh bei object-fit: contain im Element? */
function fit(mw, mh) {
  const r = stage.getBoundingClientRect();
  const k = Math.min(r.width / mw, r.height / mh);
  return { k, ox: (r.width - mw * k) / 2, oy: (r.height - mh * k) / 2, rect: r };
}

function sizeOverlay() {
  const r = stage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  overlay.width = Math.round(r.width * dpr);
  overlay.height = Math.round(r.height * dpr);
  const ctx = overlay.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, r.width, r.height);
  return ctx;
}
window.addEventListener('resize', () => { if (s.mode === 'calibrate') drawCalibration(); });

// ---------- Kalibrierung ----------

$('btn-calib').addEventListener('click', () => { stopRun(); startCalibration(); });
$('btn-auto').addEventListener('click', () => { if (!s.auto) startAuto(); });

/**
 * Board nicht gefunden (z. B. jemand steht davor, zieht Darts): in wachsenden
 * Abständen von selbst neu suchen, bis es klappt oder jemand von Hand kalibriert.
 */
let retryTimer = null, retryTick = null;
function scheduleAutoRetry() {
  clearTimeout(retryTimer);
  clearInterval(retryTick);
  if (s.mode !== 'calibrate' || s.manualTouch || s.source !== 'camera') return;
  const wait = RETRY_WAITS[Math.min(s.retries || 0, RETRY_WAITS.length - 1)];
  s.retries = (s.retries || 0) + 1;
  s.retryIn = wait;
  updateCalibText();
  retryTick = setInterval(() => {
    s.retryIn = Math.max(0, s.retryIn - 1);
    if (s.mode === 'calibrate' && !s.auto) updateCalibText();
  }, 1000);
  retryTimer = setTimeout(() => {
    clearInterval(retryTick);
    s.retryIn = 0;
    if (s.mode === 'calibrate' && !s.auto && !s.manualTouch) startAuto();
  }, wait * 1000);
}

/**
 * Automatische Kalibrierung: Board im aktuellen Bild suchen. Klappt es, läuft
 * die Erkennung sofort los. Sonst bleibt die Kalibrierung von Hand (iPad oder hier).
 */
async function startAuto() {
  if (s.mode !== 'calibrate' || !video.videoWidth) return;
  const vw = video.videoWidth, vh = video.videoHeight;
  const step = (t) => { s.auto = t; updateCalibText(); };
  step('Suche das Board …');
  sendStatus();
  const run = async () => { try { return await autoCalibrate(video, vw, vh, step); } catch (e) { return { error: e.message }; } };
  let res = await run();
  const zoom = s.track?.getCapabilities?.().zoom;
  if (zoom && s.source === 'camera') res = await autoZoom(res, zoom, vw, vh, run, step);
  s.auto = null;
  s.autoError = res.error || null;
  if (s.mode !== 'calibrate' || video.videoWidth !== vw || video.videoHeight !== vh) { sendStatus(); return; }
  if (res.points) {
    s.draft = res.points;
    s.calib = { points: res.points.map((p) => ({ ...p })), vw, vh, zoom: currentZoom(), auto: true };
    save();
    startRun();
    showMessage('Board automatisch kalibriert.');
    const z = currentZoom();
    send({ type: 'autocalib', ok: true, text: `${res.used} Punkte, ${res.rms.toFixed(1)} mm${z && z > 1.05 ? `, Zoom ${z.toFixed(1)}x` : ''}` });
  } else {
    updateCalibText();
    drawCalibration();
    showMessage(`Board nicht automatisch erkannt: ${res.error}.`);
    send({ type: 'autocalib', ok: false, text: res.error });
    sendStatus();
    scheduleAutoRetry();
  }
}
$('btn-done').addEventListener('click', () => {
  if (s.draft.length !== 4) return;
  s.calib = { points: s.draft.map((p) => ({ ...p })), vw: video.videoWidth, vh: video.videoHeight, zoom: currentZoom() };
  save();
  startRun();
});

/** auto: gleich automatisch kalibrieren (das iPad wartet dann, statt das Antippen anzubieten). */
function startCalibration(auto = false) {
  s.mode = 'calibrate';
  s.manualTouch = false;
  s.retries = 0;
  clearTimeout(retryTimer);
  if (auto) s.auto = 'Suche das Board …';
  const c = s.calib;
  s.draft = c && c.vw === video.videoWidth && c.vh === video.videoHeight ? c.points.map((p) => ({ ...p })) : [];
  video.style.opacity = '1';
  proc.hidden = true;
  $('calib-help').hidden = false;
  $('run-info').hidden = true;
  $('btn-done').hidden = false;
  $('btn-auto').hidden = false;
  $('btn-calib').hidden = true;
  $('btn-reset').hidden = true;
  $('btn-debug').hidden = true;
  $('btn-train').hidden = true;
  $('train-info').hidden = true;
  $('sens-wrap').hidden = true;
  $('zoom-wrap').hidden = !s.track?.getCapabilities?.().zoom;
  drawMiniBoard();
  updateCalibText();
  drawCalibration();
  if (auto) startAuto();
  else sendStatus();
}

function updateCalibText() {
  const n = s.draft.length;
  $('btn-done').disabled = n !== 4 || !!s.auto;
  $('btn-auto').disabled = !!s.auto;
  $('calib-text').innerHTML = s.auto ? `<b>Automatische Kalibrierung:</b> ${s.auto}`
    : n < 4
    ? `${s.autoError ? `<b>Board nicht automatisch erkannt.</b> Die Kamera sucht von selbst weiter${s.retryIn ? ` (in ${s.retryIn} s)` : ''}. Sonst` : 'Mit „Automatisch“ kalibrieren oder'} am iPad im Kamera-Fenster „Von Hand“. Oder hier Punkt ${n + 1} von 4 antippen: Drahtkreuzung <b>${CALIB_POINTS[n].label}</b> am äußeren Double-Rand.`
    : s.autoError && !s.manualTouch
    ? `<b>Board gerade nicht zu sehen</b> (${s.autoError}). Das Gitter ist die alte Kalibrierung. Die Kamera sucht von selbst weiter, sobald das Board frei ist${s.retryIn ? ` (nächster Versuch in ${s.retryIn} s)` : ''}. Oder Punkte verschieben und <b>Fertig</b>.`
    : 'Passt das gelbe Gitter auf die Drähte? Punkte lassen sich verschieben. Dann <b>Fertig</b>.';
  drawMiniBoard();
}

/** Kleines Schema-Board mit dem gesuchten Punkt. */
function drawMiniBoard() {
  $('mini-board').innerHTML = miniBoardSVG(s.draft.length);
}

function drawCalibration() {
  if (s.mode !== 'calibrate' || !video.videoWidth) return;
  const ctx = sizeOverlay();
  const f = fit(video.videoWidth, video.videoHeight);
  if (s.draft.length === 4) {
    const cal = calibrate(s.draft);
    if (cal) drawBoard(ctx, cal.toImage, f);
  }
  s.draft.forEach((p, i) => {
    const x = f.ox + p.x * f.k, y = f.oy + p.y * f.k;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 9, 0, 2 * Math.PI); ctx.stroke();
    ctx.fillStyle = i === s.dragIndex ? '#c4262e' : '#1f9d63';
    ctx.beginPath(); ctx.arc(x, y, 4, 0, 2 * Math.PI); ctx.fill();
  });
}

function toVideoPoint(e) {
  const f = fit(video.videoWidth, video.videoHeight);
  const x = (e.clientX - f.rect.left - f.ox) / f.k;
  const y = (e.clientY - f.rect.top - f.oy) / f.k;
  return { x: Math.max(0, Math.min(video.videoWidth, x)), y: Math.max(0, Math.min(video.videoHeight, y)), f };
}

/** Lupe über dem Finger: zeigt den Bereich unter dem Finger vergrößert. */
function showLoupe(e, p) {
  const zoom = 4;
  const size = loupe.width;
  const ctx = loupe.getContext('2d');
  const srcSize = size / zoom / Math.max(1, p.f.k);
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(video, p.x - srcSize / 2, p.y - srcSize / 2, srcSize, srcSize, 0, 0, size, size);
  ctx.strokeStyle = '#ff2a2a';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(size / 2, 0); ctx.lineTo(size / 2, size);
  ctx.moveTo(0, size / 2); ctx.lineTo(size, size / 2);
  ctx.stroke();
  const r = stage.getBoundingClientRect();
  let lx = e.clientX - r.left - 80, ly = e.clientY - r.top - 200;
  if (ly < 0) ly = e.clientY - r.top + 40;
  loupe.style.left = `${Math.max(0, Math.min(r.width - 160, lx))}px`;
  loupe.style.top = `${ly}px`;
  loupe.hidden = false;
}

let pointerActive = false;
stage.addEventListener('pointerdown', (e) => {
  if (s.mode !== 'calibrate' || !video.videoWidth) return;
  e.preventDefault();
  pointerActive = true;
  s.manualTouch = true; // von Hand am Werk: nicht mehr automatisch dazwischenfunken
  clearTimeout(retryTimer);
  const p = toVideoPoint(e);
  // Vorhandenen Punkt in der Nähe verschieben, sonst neuen setzen.
  let best = null, bestD = 40 / p.f.k;
  s.draft.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bestD) { best = i; bestD = d; } });
  if (best === null) {
    if (s.draft.length >= 4) { pointerActive = false; return; }
    s.draft.push({ x: p.x, y: p.y });
    best = s.draft.length - 1;
  }
  s.dragIndex = best;
  s.draft[best] = { x: p.x, y: p.y };
  stage.setPointerCapture(e.pointerId);
  showLoupe(e, p);
  drawCalibration();
  updateCalibText();
});
stage.addEventListener('pointermove', (e) => {
  if (!pointerActive || s.dragIndex === null) return;
  const p = toVideoPoint(e);
  s.draft[s.dragIndex] = { x: p.x, y: p.y };
  showLoupe(e, p);
  drawCalibration();
});
const endPointer = () => {
  if (!pointerActive) return;
  pointerActive = false;
  s.dragIndex = null;
  loupe.hidden = true;
  drawCalibration();
  updateCalibText();
};
stage.addEventListener('pointerup', endPointer);
stage.addEventListener('pointercancel', endPointer);

// Während der Kalibrierung das Gitter regelmäßig neu zeichnen (Video läuft weiter).
setInterval(() => { if (s.mode === 'calibrate' && !pointerActive) drawCalibration(); }, 500);

// ---------- Erkennung ----------

function startRun() {
  s.mode = 'run';
  const vw = video.videoWidth, vh = video.videoHeight;
  const pts = s.calib.points;
  const full = calibrate(pts);
  // Bildausschnitt rund ums Board (mit Rand für herausstehende Flights) = digitaler Zoom.
  const { x0, y0, cw, ch } = boardCrop(full.toImage, vw, vh);
  const scale = Math.min(1.5, PROC_SIZE / Math.max(cw, ch));
  const pw = Math.round(cw * scale), ph = Math.round(ch * scale);
  const toProc = (p) => ({ x: (p.x - x0) * scale, y: (p.y - y0) * scale });
  const cal = calibrate(pts.map(toProc));
  const model = dartDirectionModel(cal.toImage, (vw / 2 - x0) * scale, (vh / 2 - y0) * scale);
  const direction = model ? (x, y) => { const b = applyH(cal.toBoard, x, y); return model(b.x, b.y); } : null;
  const roi = boardMask(cal.toBoard, pw, ph, 205);
  setBoardSize(boardDiameter(full.toImage)); // Netz-Fenster passend zur Board-Größe im Bild
  proc.width = pw; proc.height = ph;
  const ctx = proc.getContext('2d', { willReadFrequently: true });
  const detector = new DartDetector(pw, ph, roi, { channels: 3, threshold: s.threshold, direction, acceptCompact: true });
  s.run = {
    crop: { x0, y0, cw, ch }, scale, pw, ph, cal, detector, ctx,
    planes: new Float32Array(3 * pw * ph), blurred: new Float32Array(3 * pw * ph), timer: null,
  };
  s.hits = [];

  video.style.opacity = '0.01'; // nicht ausblenden, sonst hält Safari das Video an
  proc.hidden = false;
  $('calib-help').hidden = true;
  $('run-info').hidden = false;
  $('btn-done').hidden = true;
  $('btn-auto').hidden = true;
  $('btn-calib').hidden = false;
  $('btn-reset').hidden = false;
  $('btn-debug').hidden = false;
  $('btn-train').hidden = false;
  $('sens-wrap').hidden = false;
  renderTraining();
  $('zoom-wrap').hidden = true;
  $('sens').value = 62 - s.threshold; // rechts = empfindlicher
  renderHits();
  startTipNet();
  loop();
  sendStatus();
  // Abdruck fürs Erkennen, ob das Handy bewegt wird.
  const region = printRegion(full.toImage, vw, vh);
  s.run.print = { region, ref: grabPrint(region), moved: 0 };
  s.recalTries = 0;
  clearInterval(driftTimer);
  driftTimer = setInterval(() => { if (s.run && !s.run.detector.changing) checkDrift(); }, 15000);
}

/** Durchmesser des Double-Rings (340 mm) in Videopixeln, Mittel zweier Achsen. */
function boardDiameter(toImage) {
  const at = (a) => applyH(toImage, 170 * Math.sin(a), 170 * Math.cos(a));
  const d = (a) => { const p = at(a), q = at(a + Math.PI); return Math.hypot(p.x - q.x, p.y - q.y); };
  return (d(0) + d(Math.PI / 2)) / 2;
}

/** Größte Verschiebung (Videopixel) zwischen zwei Sätzen der 4 Kalibrierpunkte. */
function calibShift(a, b) {
  if (!a || !b || a.length !== b.length) return Infinity;
  return Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y)));
}
// Neu kalibriert, aber höchstens so weit (Anteil am Board-Durchmesser, ca. 3 mm)
// verschoben: Handy stand still, einfach weiterzählen, ohne die Erkennung neu
// zu starten (sonst gehen die nächsten Darts verloren).
const SAME_CALIB = 0.01;

function stopRun() {
  if (s.run?.timer) clearTimeout(s.run.timer);
  clearTimeout(s.run?.driftCheck);
  s.run = null;
}

$('btn-reset').addEventListener('click', () => {
  if (!s.run) return;
  s.run.detector.resetReference(s.run.blurred);
  s.hits = [];
  renderHits();
});
$('btn-debug').addEventListener('click', () => {
  s.debug = !s.debug;
  $('btn-debug').classList.toggle('active', s.debug);
});
$('sens').addEventListener('input', () => {
  s.threshold = 62 - Number($('sens').value);
  s.run?.detector.setOptions({ threshold: s.threshold });
  save();
});

function loop() {
  const r = s.run;
  if (!r || s.mode !== 'run') return;
  const t0 = performance.now();
  if (video.readyState >= 2) {
    r.ctx.drawImage(video, r.crop.x0, r.crop.y0, r.crop.cw, r.crop.ch, 0, 0, r.pw, r.ph);
    const data = r.ctx.getImageData(0, 0, r.pw, r.ph).data;
    // Lebenszeichen für den Wächter: Kamerarauschen ändert immer ein paar Pixel.
    let sum = 0;
    for (let i = 0; i < data.length; i += 4 * 97) sum = (sum * 31 + data[i] + data[i + 1]) | 0;
    if (sum !== r.pixelSum) { r.pixelSum = sum; alive(); }
    toPlanar(data, r.pw, r.ph, r.planes);
    blurPlanes(r.planes, r.pw, r.ph, 3, r.blurred);
    const ev = r.detector.process(r.blurred, t0);
    if (ev?.type === 'dart' && s.training && r.lastQuiet) {
      // Bilder vor und nach dem Wurf, genau wie die Erkennung sie sieht:
      // damit lässt sich die Erkennung später an echten Würfen nachrechnen.
      ev.frames = { before: r.lastQuiet, after: Uint8ClampedArray.from(data) };
    }
    // Letztes ruhiges Bild merken (entspricht dem Referenzbild der Erkennung).
    if (ev || !r.detector.changing) {
      if (!r.lastQuiet) r.lastQuiet = new Uint8ClampedArray(data.length);
      if (ev?.frames) r.lastQuiet = new Uint8ClampedArray(data.length);
      r.lastQuiet.set(data);
    }
    // Bild vom Board nach dem Ziehen (bzw. beim Start) merken: Vorher-Bild für
    // Darts, die die Kamera übersehen hat und die am iPad von Hand kommen.
    if (ev?.type === 'reset') { r.needStart = true; r.visitHits = []; r.beforeTips = []; }
    if (!ev && !r.detector.changing && (r.needStart || !r.visitStart)) {
      r.visitStart = Uint8ClampedArray.from(data);
      r.needStart = false;
    }
    if (ev) guard.noteEvent(ev.type, t0);
    // Board vor der ersten Aufnahme merken (zum Prüfen, ob es wieder leer ist).
    if (!ev && !r.emptyRef && !r.detector.changing && !guard.wait && t0 > r.detector.settleUntil) r.emptyRef = Float32Array.from(r.blurred);
    if (ev) { r.beforeDirty = true; console.debug('[Kamera]', ev.type, ev.reason || '', ev.tip ? JSON.stringify(ev.tip) : ''); handleEvent(ev); }
    else if (!r.detector.changing) {
      // Version 60: nach dem Ziehen (Hand im Bild, danach Ruhe) gilt das Board als leer.
      if (!r.paused && guard.quiet(t0, r.detector.settleUntil) === 'ziehen') boardEmpty(r, 'ziehen');
      if (guard.check && !r.paused && t0 > r.detector.settleUntil + 300) checkEmpty(r, t0);
      precomputeBefore(r);
    }
    drawRun();
  }
  const spent = performance.now() - t0;
  r.timer = setTimeout(loop, Math.max(10, 1000 / FPS - spent));
}

let nextId = 1;
const NET_FRAMES = 3; // so viele Bilder nach dem Einschlag wertet das Netz aus
// Ab dieser Netz-Sicherheit gilt die kleine Unsicherheit. Das nachtrainierte Netz
// (tip640-n1) gibt vorsichtigere Werte aus als das Original: an den zurückgehaltenen
// Darts ist es ab 0,35 so oft richtig (40 von 46) wie das Original ab 0,5 (20 von 23).
const NET_SURE = 0.35;
const NET_WEAK = 0.3; // darunter fragt das iPad nach
const TIP_PX_NET = 6;
const TIP_PX_NET_UNSURE = 9;
const TIP_PX_CV = 20;
const ALT_MIN_SHARE = 0.1; // zweites Feld muss so viel der Umgebung ausmachen, sonst keine Nachfrage
const COMPACT_RADIUS = 220; // Suchradius um einen kurzen Fleck (etwa eine Dart-Länge)
const COMPACT_CONE = 0.95; // Spitze höchstens ca. 18° neben der erwarteten Dart-Richtung
const COMPACT_MIN_SCORE = 0.3; // kurzer Fleck: Netz muss sich sicherer sein
const KNOWN_PX = 14; // so nah an einer schon erkannten Spitze: derselbe Dart

// Darts, die schon stecken, in der Ruhezeit vorab suchen (Netz auf dem ganzen
// Board, einmal nach jeder Änderung). Beim nächsten Wurf darf die Spitze keine
// davon sein, das kostet beim Wurf selbst keine Zeit. Nur im Arbeitsspeicher.
const BEFORE_MIN_SCORE = 0.3;
const BEFORE_PX = 10; // so nah an einem schon steckenden Dart: das ist der alte
function precomputeBefore(r) {
  if (s.net !== 'bereit' || r.paused || r.beforePending || r.beforeDirty === false) return;
  const c = applyH(r.cal.toImage, 0, 0); // Bull in Erkennungspixeln
  const cx = c.x / r.scale + r.crop.x0, cy = c.y / r.scale + r.crop.y0;
  const vscale = Math.max(video.videoWidth, video.videoHeight) / 1920;
  r.beforeDirty = false;
  r.beforePending = allTipsNet(video, cx, cy, 600 * vscale, BEFORE_MIN_SCORE)
    .then((tips) => { if (!r.beforeDirty) r.beforeTips = tips; }, () => { r.beforeDirty = true; })
    .finally(() => { r.beforePending = null; });
}

/** Mittel mehrerer Netz-Funde (Median je Achse, robust gegen einen Ausreißer). */
function averageTips(list) {
  if (!list.length) return null;
  const med = (a) => { const v = [...a].sort((p, q) => p - q); const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
  return { x: med(list.map((t) => t.x)), y: med(list.map((t) => t.y)), score: Math.max(...list.map((t) => t.score)) };
}
// KI-Netz für die Spitze: lädt im Hintergrund, bis dahin zählt der Bildvergleich allein.
s.net = 'aus'; // aus | lädt | bereit | fehler
function startTipNet() {
  if (s.net === 'bereit' || s.net === 'lädt') return;
  s.net = 'lädt';
  loadTipNet().then(() => { s.net = 'bereit'; }, (e) => { s.net = 'fehler'; console.warn('[Kamera] KI-Netz', e); });
}

let eventChain = Promise.resolve();
function handleEvent(ev) {
  // Nacheinander abarbeiten, damit die Reihenfolge der Darts erhalten bleibt.
  eventChain = eventChain.then(() => handleEventNow(ev)).catch((e) => console.warn('[Kamera]', e));
}

async function handleEventNow(ev) {
  const r = s.run;
  if (!r) return;
  if (ev.type === 'reset') {
    s.hits = [];
    renderHits();
    scheduleDrift(2500); // große Änderung: vielleicht wurde das Handy bewegt (erst prüfen, wenn der Werfer weg ist)
    return;
  }
  if (r.paused) return; // Handy wurde bewegt, Kalibrierung stimmt nicht mehr
  if (ev.type !== 'dart') return;
  // Aufnahme fertig: bis das Board leer ist, ist jede Änderung ein gezogener oder steckender
  // Dart. Ausnahme (Version 51): Netz findet sicher eine neue Spitze (siehe visit.js).
  const waiting = guard.wait;
  if (waiting && s.net !== 'bereit') { skipDart('wartet', ev); return; }
  const compact = !!ev.info?.compact;
  // Kurzer Fleck (verkürzt wirkender Dart oben am Board) zählt nur, wenn das Netz dort eine Spitze findet.
  if (compact && s.net !== 'bereit') return;
  ev.cvTip = ev.tip;
  let method = 'bild';
  let netScore = 0;
  const vscale = Math.max(video.videoWidth, video.videoHeight) / 1920; // Videopixel je 1080p-Pixel
  const netT0 = performance.now(); // Rechenzeit des Netzes für diesen Dart (steht im Export)
  const found = []; // Netz-Funde in den Bildern nach dem Einschlag
  if (s.net === 'bereit') {
    // Spitze vom Netz nahe der Stelle, die der Bildvergleich gefunden hat.
    // Mehrere Bilder nach dem Einschlag, Mittelwert: glättet Bildrauschen.
    const toVideo = (p) => ({ x: p.x / r.scale + r.crop.x0, y: p.y / r.scale + r.crop.y0 });
    const vt = toVideo(ev.tip);
    // Kurzer Fleck: Spitze kann außerhalb liegen (vom Flight verdeckt), weiter suchen.
    // Meist ist nur das Flight zu sehen: Spitze liegt bis zu einer Dart-Länge entfernt,
    // in der Richtung, die die Kalibrierung für diese Stelle erwartet (Flight -> Spitze).
    const radius = compact ? COMPACT_RADIUS * vscale : 80 * vscale;
    const d = compact ? ev.info.dir : null;
    const cone = d ? { x: -d.x, y: -d.y, minCos: COMPACT_CONE, near: 10 * vscale } : null;
    const known = [...(r.visitHits || []).map(toVideo), ...guard.tips];
    if (r.beforePending) await r.beforePending; // Netz rechnet gerade die alten Darts, kurz warten
    const before = r.beforeTips || [];
    for (let i = 0; i < NET_FRAMES && s.run === r; i++) {
      if (i) await new Promise((ok) => setTimeout(ok, 60));
      const t = await findTipNet(video, vt.x, vt.y, radius, compact ? COMPACT_MIN_SCORE : 0.2, known, KNOWN_PX * vscale, cone, before, BEFORE_PX * vscale).catch(() => null);
      if (t) found.push(t);
      // Schnell ansagen: Netz sehr sicher und weit weg vom Draht -> ein Bild reicht
      // (Version 55 strenger, siehe oneFrameOk in ask.js).
      if (i === 0 && t && !compact && !waiting) {
        const p = { x: (t.x - r.crop.x0) * r.scale, y: (t.y - r.crop.y0) * r.scale };
        const o = scoreOptions(r.cal.toBoard, p.x, p.y, TIP_PX_NET * vscale * r.scale);
        const bp = applyH(r.cal.toBoard, p.x, p.y);
        if (oneFrameOk(t.score, o[1]?.share || 0, scoreAt(bp.x, bp.y).seg)) break;
      }
    }
    if (compact && found.length < 2) { console.debug('[Kamera] kurzer Fleck ohne Spitze verworfen'); return; }
    const t = averageTips(found);
    if (t && s.run === r) {
      ev.tip = { x: (t.x - r.crop.x0) * r.scale, y: (t.y - r.crop.y0) * r.scale };
      method = 'ki';
      netScore = t.score;
    }
  }
  // Stelle eines gezählten, noch steckenden Darts und das Netz fand dort nichts Neues: alter Dart.
  const vid = (p) => (p ? { x: p.x / r.scale + r.crop.x0, y: p.y / r.scale + r.crop.y0 } : null);
  const vTip = vid(ev.tip), vCv = vid(ev.cvTip);
  const sure = method === 'ki' && netScore >= NET_SURE && found.length >= 2;
  const skip = guard.verdict({ tip: vTip, cv: vCv, method, sure }, OLD_SPOT_PX * vscale);
  if (skip) { skipDart(skip, ev); return; }
  // Beim Warten ein sicherer neuer Dart: Board wurde geleert, ohne dass die Kamera es sah.
  if (waiting && guard.wait) boardEmpty(r, 'wurf', false);
  const b = applyH(r.cal.toBoard, ev.tip.x, ev.tip.y);
  const sc = scoreAt(b.x, b.y);
  // Wie genau ist die Spitze? Netz sicher: wenige Pixel, sonst deutlich mehr.
  const uncertain = (method === 'ki' && netScore >= NET_WEAK ? (netScore >= NET_SURE ? TIP_PX_NET : TIP_PX_NET_UNSURE) : TIP_PX_CV) * vscale * r.scale;
  const opts = scoreOptions(r.cal.toBoard, ev.tip.x, ev.tip.y, uncertain);
  // Nachfragen: knapp am Draht, oder das Netz hat keine Spitze gefunden (dann
  // ist der Bildvergleich oft ein ganzes Feld daneben). Daneben (–) ohne Netz
  // wird nicht nachgefragt: das ist meist ein echter Fehlwurf.
  let alt = null;
  let why = '';
  // Netz nur knapp sicher: wie ohne Netz behandeln und nachfragen.
  const weak = method === 'bild' || netScore < NET_WEAK;
  if (weak && s.net === 'bereit') { if (sc.seg !== 0) { why = 'unsicher'; alt = pickChoices(opts, why); } }
  else if (opts.length > 1 && opts[1].share >= ALT_MIN_SHARE && !sureEnough(netScore, opts[1].share, found.length)) { why = 'draht'; alt = pickChoices(opts, why); }
  const hit = { ...sc, label: dartLabel(sc), tip: ev.tip, id: `${Date.now()}-${nextId++}`, acked: false, board: b, method };
  if (alt) hit.label += '?';
  console.debug('[Kamera] Spitze per', method, hit.label, JSON.stringify({
    score: +netScore.toFixed(3), b: [+b.x.toFixed(1), +b.y.toFixed(1)], n: ev.cvTip === ev.tip ? 0 : NET_FRAMES,
    opts: [3, 5, 8, 12, 16].map((px) => scoreOptions(r.cal.toBoard, ev.tip.x, ev.tip.y, px * vscale * r.scale)
      .map((o) => `${dartLabel(o)}:${o.share.toFixed(2)}`).join(' ')),
  }));
  s.hits.push(hit);
  if (s.hits.length > 6) s.hits.shift();
  (r.visitHits ||= []).push({ id: hit.id, x: +ev.tip.x.toFixed(1), y: +ev.tip.y.toFixed(1) });
  guard.add(vTip, vCv);
  const netMs = method === 'ki' ? Math.round(performance.now() - netT0) : 0;
  // Für die Auswertung (Version 51): Netz-Sicherheit, Bilder mit Fund und Anteil des
  // zweitbesten Felds. Daraus lassen sich die Nachfrage-Grenzen fürs große Netz einstellen.
  const q = { s: +netScore.toFixed(2), n: found.length, a: +(opts[1]?.share || 0).toFixed(2), t: ortThreads() }; // t: Kerne fürs Netz (Version 53)
  send({ type: 'dart', seg: sc.seg, mult: sc.mult, x: b.x, y: b.y, id: hit.id, q, ...(alt ? { alt, why } : {}), ...(netMs ? { netMs } : {}) });
  flashHit(hit.label === '–' ? 'Daneben' : hit.label);
  renderHits();
  if (s.training) captureSample(ev, hit);
}

/** Erkannten Dart nicht melden (Grund kommt als Ereignis in den Export). */
function skipDart(why, ev) {
  console.debug('[Kamera] Dart ignoriert:', why, ev.tip ? JSON.stringify(ev.tip) : '');
  send({ type: 'skip', why });
}

// ---------- Darts ziehen ----------
// Nach der Aufnahme wartet die Kamera, bis das Board wieder so aussieht wie
// vor der Aufnahme (Bildvergleich) oder das Netz keine Spitze mehr findet.

function setVisitWait(on) {
  if (guard.wait === on) return;
  guard.setWait(on);
  renderHits();
  sendStatus();
}

function checkEmpty(r, now = performance.now()) {
  guard.checked(now);
  if (!r.emptyRef || r.emptyRef.length !== r.blurred.length) { if (guard.wait) checkEmptyNet(r); return; }
  const det = r.detector;
  const minDart = Math.max(det.o.minDartPixels, det.o.minDartShare * det.roiCount);
  const d = det.diff(r.blurred, r.emptyRef, true).count;
  if (looksEmpty(d, minDart)) { boardEmpty(r, 'bild'); return; }
  r.emptyWhy = { bild: +(d / minDart).toFixed(1), netz: r.emptyWhy?.netz ?? null }; // für den Export: warum nicht leer
  if (guard.wait) checkEmptyNet(r);
}

/** Rückfall (z. B. Licht hat sich geändert): Netz sucht Spitzen auf dem ganzen Board. */
function checkEmptyNet(r) {
  if (s.net !== 'bereit' || r.emptyPending) return;
  const c = applyH(r.cal.toImage, 0, 0);
  const cx = c.x / r.scale + r.crop.x0, cy = c.y / r.scale + r.crop.y0;
  const vscale = Math.max(video.videoWidth, video.videoHeight) / 1920;
  r.emptyPending = allTipsNet(video, cx, cy, 600 * vscale, BEFORE_MIN_SCORE)
    .then((tips) => {
      if (s.run !== r || !guard.wait) return;
      if (!tips.length) boardEmpty(r, 'ki');
      else r.emptyWhy = { ...r.emptyWhy, netz: tips.length };
    }, () => {})
    .finally(() => { r.emptyPending = null; });
}

function boardEmpty(r, how, ref = true) {
  const was = guard.empty();
  if (ref) r.emptyRef = Float32Array.from(r.blurred); // nicht, wenn schon ein neuer Dart steckt
  if (!was) return;
  s.hits = [];
  renderHits();
  // Version 60: warum die Prüfung vorher scheiterte (Bild: Restunterschied in Dart-Flecken, Netz: gefundene Spitzen).
  const why = r.emptyWhy;
  r.emptyWhy = null;
  send({ type: 'leer', how, ...(why ? { why } : {}) });
  sendStatus();
}

function flashHit(text) {
  const el = $('big-hit');
  el.textContent = text;
  el.style.fontSize = '';
  el.style.background = '';
  el.hidden = false;
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
  clearTimeout(msgTimer);
  msgTimer = setTimeout(() => { el.hidden = true; }, 1800);
}

function renderHits() {
  if (guard.wait) { $('hits').innerHTML = '<span class="pending">Aufnahme fertig, warte bis die Darts gezogen sind …</span>'; return; }
  const shown = s.hits.slice(-3);
  $('hits').innerHTML = shown.length
    ? shown.map((h) => `<span class="${h.acked ? 'sent' : 'pending'}" title="${h.acked ? 'im Spiel eingetragen' : 'noch nicht bestätigt'}">${h.label}</span>`).join(' · ')
    : '<span class="pending">warte auf Dart …</span>';
}

function drawRun() {
  if (dimmed()) return; // Bildschirm dunkel: nichts zeichnen
  const r = s.run;
  const ctx = sizeOverlay();
  const f = fit(r.pw, r.ph);
  drawBoard(ctx, r.cal.toImage, f, 'rgba(255,230,0,0.45)');
  if (s.debug && r.detector.lastDiff) {
    // Geänderte Pixel der letzten Auswertung rot einfärben.
    ctx.fillStyle = 'rgba(255,40,40,0.55)';
    const m = r.detector.lastDiff;
    const step = f.k;
    for (let i = 0; i < m.length; i++) {
      if (!m[i]) continue;
      const x = i % r.pw, y = (i - x) / r.pw;
      ctx.fillRect(f.ox + x * step, f.oy + y * step, Math.max(1, step), Math.max(1, step));
    }
  }
  for (const h of s.hits.slice(-3)) {
    const x = f.ox + h.tip.x * f.k, y = f.oy + h.tip.y * f.k;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, 7, 0, 2 * Math.PI); ctx.stroke();
    ctx.fillStyle = '#c4262e';
    ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 2 * Math.PI); ctx.fill();
    ctx.font = '700 16px -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(0,0,0,0.8)';
    ctx.strokeText(h.label, x + 10, y - 10);
    ctx.fillStyle = '#fff';
    ctx.fillText(h.label, x + 10, y - 10);
  }
  const st = $('det-status');
  const map = { bereit: ['bereit', 'chip ok'], Bewegung: ['Bewegung …', 'chip'], 'wartet auf Ruhe': ['prüfe …', 'chip'] };
  const [txt, cls] = r.paused ? ['Kamera bewegt, pausiert …', 'chip warn'] : guard.wait ? ['Darts ziehen …', 'chip warn'] : map[r.detector.status] || [r.detector.status, 'chip'];
  const net = { lädt: ' · KI lädt …', bereit: ' · KI', fehler: ' · ohne KI' }[s.net] || '';
  st.textContent = txt + net;
  st.className = cls;
}

renderLink();

// ---------- Trainingsmodus ----------
// Nach jedem erkannten Dart wird ein vergrößerter Bildausschnitt ans iPad
// geschickt. Dort tippt man die Spitze an; das iPad speichert die
// Trainingsbeispiele. Das iPhone muss dafür nicht angefasst werden.

const SAMPLE_MAX = 640; // Kantenlänge der Bildausschnitte

function setTraining(on) {
  s.training = on;
  save();
  renderTraining();
  sendStatus();
}

$('btn-train').addEventListener('click', () => {
  s.training = !s.training;
  save();
  sendStatus({ trainingByUser: true }); // am Handy umgeschaltet: iPad übernimmt es für alle Kameras
  renderTraining();
  if (s.training && s.linkState.state !== 'verbunden' && !s.localLink) {
    showMessage('Für das Training muss das iPad verbunden sein (Code oben eingeben).');
  }
});

function renderTraining() {
  $('btn-train').classList.toggle('active', s.training);
  $('btn-train').textContent = s.training ? 'Training an' : 'Training';
  $('train-info').hidden = !(s.training && s.mode === 'run');
  $('train-info').textContent = `${s.sentSamples || 0} ans iPad`;
}

const BOARD_MAX = 900; // Kantenlänge des Ganz-Board-Bilds

/** RGBA-Pixel als JPEG-dataURL (hohe Qualität, damit die Erkennung nachrechenbar bleibt). */
function frameImage(pixels, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').putImageData(new ImageData(pixels, w, h), 0, 0);
  return c.toDataURL('image/jpeg', 0.95);
}

/**
 * Quadratisches Bild vom ganzen Board samt Zahlenring als dataURL: der ganze
 * Erkennungsausschnitt, auf ein Quadrat mit grauem Rand aufgefüllt (früher war
 * das Quadrat höchstens so breit wie das Hochkant-Video und schnitt oben ab).
 * box: Quadrat in Videopixeln (darf über den Bildrand hinausgehen).
 */
function boardImage(r) {
  const { x0, y0, cw, ch } = r.crop;
  const side = Math.max(cw, ch);
  const size = Math.round(Math.min(BOARD_MAX, side));
  const k = size / side;
  const box = { x: x0 - (side - cw) / 2, y: y0 - (side - ch) / 2, side };
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgb(60,60,60)';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(video, x0, y0, cw, ch, (x0 - box.x) * k, (y0 - box.y) * k, cw * k, ch * k);
  return { image: c.toDataURL('image/jpeg', 0.85), size, box };
}

/**
 * Am iPad von Hand eingetragener oder korrigierter Dart: Bild vom ganzen Board
 * als Trainingsbeispiel schicken (Spitze wird am iPad markiert). Vorher-Bild ist
 * das Board nach dem letzten Ziehen, die schon erkannten Darts stehen in known.
 */
function captureManual(msg) {
  const r = s.run;
  if (!r || s.mode !== 'run' || !video.videoWidth || !r.lastQuiet) return;
  const board = boardImage(r);
  const kb = board.size / board.box.side;
  const hit = msg.ref ? s.hits.find((h) => h.id === msg.ref) : null;
  const vt = hit ? { x: hit.tip.x / r.scale + r.crop.x0, y: hit.tip.y / r.scale + r.crop.y0 } : null;
  const guess = vt
    ? { x: +((vt.x - board.box.x) * kb).toFixed(1), y: +((vt.y - board.box.y) * kb).toFixed(1) }
    : { x: board.size / 2, y: board.size / 2 };
  const sent = send({
    type: 'sample',
    id: msg.id,
    manual: msg.reason === 'korrigiert' ? 'korrigiert' : 'übersehen',
    image: board.image,
    size: board.size,
    guess,
    guessLabel: msg.label || '?',
    cameraLabel: hit ? hit.label : null,
    box: board.box,
    view: 'board',
    video: { w: video.videoWidth, h: video.videoHeight },
    calib: s.calib?.points || null,
    camVersion: versionOf(import.meta.url),
    model: TIP_MODEL,
    replay: {
      before: frameImage(r.visitStart || r.lastQuiet, r.pw, r.ph),
      after: frameImage(r.lastQuiet, r.pw, r.ph),
      w: r.pw, h: r.ph, crop: r.crop, scale: r.scale, threshold: s.threshold,
      tip: hit ? hit.tip : null,
      known: (r.visitHits || []).filter((k) => k.id !== msg.ref),
    },
    time: Date.now(),
  });
  if (sent) s.sentSamples = (s.sentSamples || 0) + 1;
  renderTraining();
}

/** Bildausschnitt rund um den erkannten Dart aus dem vollen Kamerabild schneiden und senden. */
function captureSample(ev, hit) {
  const r = s.run;
  const toVideo = (p) => ({ x: p.x / r.scale + r.crop.x0, y: p.y / r.scale + r.crop.y0 });
  const tip = toVideo(ev.tip);
  const center = toVideo({ x: ev.info.cx, y: ev.info.cy });
  const len = ev.info.length / r.scale;
  const vw = video.videoWidth, vh = video.videoHeight;
  let side = Math.max(2.4 * Math.hypot(center.x - tip.x, center.y - tip.y) + 0.3 * len, 240);
  side = Math.min(side, vw, vh);
  let sx = (tip.x + center.x) / 2 - side / 2, sy = (tip.y + center.y) / 2 - side / 2;
  sx = Math.max(0, Math.min(vw - side, sx));
  sy = Math.max(0, Math.min(vh - side, sy));
  const size = Math.round(Math.min(SAMPLE_MAX, side));
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  c.getContext('2d').drawImage(video, sx, sy, side, side, 0, 0, size, size);
  const k = size / side;
  // Zusätzlich das ganze Board, falls der Ausschnitt den Dart verfehlt.
  const board = boardImage(r);
  const replay = ev.frames ? {
    before: frameImage(ev.frames.before, r.pw, r.ph),
    after: frameImage(ev.frames.after, r.pw, r.ph),
    w: r.pw, h: r.ph, crop: r.crop, scale: r.scale, threshold: s.threshold,
    tip: ev.cvTip || ev.tip, // Vorschlag des Bildvergleichs in Pixeln dieser Bilder
    netTip: ev.cvTip && ev.cvTip !== ev.tip ? ev.tip : null, // Vorschlag des KI-Netzes
  } : null;
  const sent = send({
    type: 'sample',
    id: hit.id, // gleiche ID wie der Dart, damit das iPad ihn korrigieren kann
    image: c.toDataURL('image/jpeg', 0.88),
    size,
    guess: { x: +((tip.x - sx) * k).toFixed(1), y: +((tip.y - sy) * k).toFixed(1) },
    guessLabel: hit.label,
    box: { x: sx, y: sy, side },
    video: { w: vw, h: vh },
    calib: s.calib?.points || null,
    camVersion: versionOf(import.meta.url),
    model: TIP_MODEL,
    board,
    replay,
    time: Date.now(),
  });
  if (sent) s.sentSamples = (s.sentSamples || 0) + 1;
  renderTraining();
}

showVersion(versionOf(import.meta.url), { dark: true });

// Version 53: Der Service Worker liefert diese Seite mit Cross-Origin-Isolation aus, damit
// das Netz mehrere Kerne nutzt. Beim ersten Mal steuert er die Seite noch nicht: dann einmal
// neu laden (nur einmal pro Tab, falls Safari die Isolation trotzdem nicht gewährt).
if ('serviceWorker' in navigator && !self.crossOriginIsolated) {
  const reloadOnce = () => {
    if (self.crossOriginIsolated || sessionStorage.getItem('dz-isolate')) return;
    sessionStorage.setItem('dz-isolate', '1');
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', reloadOnce, { once: true });
  // Erst nachsehen, ob eine neuere Version wartet; sonst steuert schon der aktuelle Service Worker.
  navigator.serviceWorker.register('sw.js')
    .then((reg) => reg.update().then(() => reg))
    .then((reg) => { if (navigator.serviceWorker.controller && !reg.installing && !reg.waiting) reloadOnce(); })
    .catch(() => {});
}
