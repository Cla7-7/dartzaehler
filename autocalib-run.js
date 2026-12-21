// Automatische Kalibrierung im Browser: lädt ONNX Runtime Web und die beiden
// Netze von dartscribe erst, wenn sie gebraucht werden (zusammen ca. 32 MB,
// danach liegen sie im Offline-Cache). Die Rechnung steht in autocalib.js.

import {
  CROSS_SIZE, ORIENT_SIZE, letterbox, toTensorData, decodeCrossings, fitBoard,
  warpForOrientation, argmax, applyOrientation, calibPointsFrom, refineRegion, searchTiles,
} from './autocalib.js';
import { invertH } from './vision.js';
import { ortThreads } from './tipnet.js';

const base = new URL('./', import.meta.url).href;
let loading = null;

/** ONNX Runtime und beide Netze laden (nur einmal). */
function load() {
  if (loading) return loading;
  loading = (async () => {
    const ort = await import('./vendor/ort/ort.wasm.min.mjs');
    ort.env.wasm.wasmPaths = `${base}vendor/ort/`;
    // Mehrere Kerne nur mit Cross-Origin-Isolation (Service Worker, Version 53), sonst 1.
    ort.env.wasm.numThreads = ortThreads();
    const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    const crossings = await ort.InferenceSession.create(`${base}models/crossings.onnx`, opts);
    const orientation = await ort.InferenceSession.create(`${base}models/orientation.onnx`, opts);
    return { ort, crossings, orientation };
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

async function run(session, ort, data, size) {
  const input = new ort.Tensor('float32', data, [1, 3, size, size]);
  const out = await session.run({ [session.inputNames[0]]: input });
  return out[session.outputNames[0]].data;
}

/**
 * Board in einem Bild (Video, Bild oder Canvas der Größe w x h) finden.
 * Ergebnis: { points (4 Bildpunkte wie CALIB_POINTS), rms (mm), used, k }
 * oder { error } mit einem Text für den Nutzer.
 */
export async function autoCalibrate(source, w, h, onStep = () => {}) {
  onStep('Lade Erkennung …');
  let m;
  try { m = await load(); } catch (e) { return { error: `Erkennung konnte nicht geladen werden (${e.message})` }; }

  // Ganzes Bild einmal abgreifen: für die Letterbox und fürs Entzerren.
  const full = document.createElement('canvas');
  full.width = w; full.height = h;
  const fctx = full.getContext('2d', { willReadFrequently: true });
  fctx.drawImage(source, 0, 0, w, h);
  const rgba = fctx.getImageData(0, 0, w, h).data;

  // Ausschnitt (Quadrat x, y, s in Videopixeln) auf 960 px bringen und Kreuzungen suchen.
  const sq = document.createElement('canvas');
  sq.width = CROSS_SIZE; sq.height = CROSS_SIZE;
  const sctx = sq.getContext('2d', { willReadFrequently: true });
  sctx.imageSmoothingQuality = 'high';
  const detect = async (r) => {
    // Kurz Luft lassen, damit die Seite zwischen den Netz-Läufen Nachrichten (z. B. „Neues Bild“) annimmt.
    await new Promise((res) => setTimeout(res, 0));
    const rw = r ? r.s : w, rh = r ? r.s : h;
    const lb = letterbox(rw, rh, CROSS_SIZE);
    sctx.fillStyle = 'rgb(114,114,114)';
    sctx.fillRect(0, 0, CROSS_SIZE, CROSS_SIZE);
    sctx.drawImage(full, r ? r.x : 0, r ? r.y : 0, rw, rh, lb.dx, lb.dy, lb.nw, lb.nh);
    const sqData = sctx.getImageData(0, 0, CROSS_SIZE, CROSS_SIZE).data;
    const out = await run(m.crossings, m.ort, toTensorData(sqData, CROSS_SIZE), CROSS_SIZE);
    const d = decodeCrossings(out, lb);
    return r ? d.map((p) => ({ ...p, x: p.x + r.x, y: p.y + r.y })) : d;
  };
  const good = (f) => !f.error && f.used >= 30 && f.rms <= 4;

  onStep('Suche Drähte …');
  let dets = await detect(null);
  let fit = fitBoard(dets);
  // Board klein im Bild (Handy weit weg): im Ausschnitt ums Board in voller Auflösung nachsuchen.
  // Nichts gefunden: erst grob in Quadraten entlang der langen Bildseite suchen.
  let region = refineRegion(dets, w, h);
  if (!region && !good(fit)) {
    for (const t of searchTiles(w, h)) {
      onStep('Suche das Board im ganzen Bild …');
      const d = await detect(t);
      const f = fitBoard(d);
      if (good(f) && f.used > (fit.used || 0)) { dets = d; fit = f; }
      region = refineRegion(d, w, h);
      if (region) break;
    }
  }
  if (region && (!good(fit) || region.s < Math.min(w, h) * 0.7)) {
    onStep('Sehe genauer hin …');
    const d = await detect(region);
    const f = fitBoard(d);
    if (good(f) && (!good(fit) || f.used >= fit.used * 0.9)) { dets = d; fit = f; }
  }
  if (fit.error) return { error: fit.error, dets };
  if (fit.used < 30 || fit.rms > 4) return { error: `Board unsicher erkannt (${fit.used} Punkte, ${fit.rms.toFixed(1)} mm)`, dets };

  onStep('Suche die 20 …');
  const warped = warpForOrientation(rgba, w, h, invertH(fit.toBoard));
  const scores = await run(m.orientation, m.ort, warped, ORIENT_SIZE);
  const k = argmax(scores);
  if (!(scores[k] > 0.5)) return { error: 'Lage der 20 unsicher', dets };
  const points = calibPointsFrom(applyOrientation(fit.toBoard, k));
  if (!points) return { error: 'Rechnung fehlgeschlagen', dets };
  return { points, rms: fit.rms, used: fit.used, k, dets };
}
