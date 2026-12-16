// Automatische Kalibrierung im Browser: lädt ONNX Runtime Web und die beiden
// Netze von dartscribe erst, wenn sie gebraucht werden (zusammen ca. 32 MB,
// danach liegen sie im Offline-Cache). Die Rechnung steht in autocalib.js.

import {
  CROSS_SIZE, ORIENT_SIZE, letterbox, toTensorData, decodeCrossings, fitBoard,
  warpForOrientation, argmax, applyOrientation, calibPointsFrom,
} from './autocalib.js';
import { invertH } from './vision.js';

const base = new URL('./', import.meta.url).href;
let loading = null;

/** ONNX Runtime und beide Netze laden (nur einmal). */
function load() {
  if (loading) return loading;
  loading = (async () => {
    const ort = await import('./vendor/ort/ort.wasm.min.mjs');
    ort.env.wasm.wasmPaths = `${base}vendor/ort/`;
    // Mehrere Threads gehen auf GitHub Pages nicht (fehlende Cross-Origin-Isolation).
    ort.env.wasm.numThreads = 1;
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

  onStep('Suche Drähte …');
  const lb = letterbox(w, h, CROSS_SIZE);
  const sq = document.createElement('canvas');
  sq.width = CROSS_SIZE; sq.height = CROSS_SIZE;
  const sctx = sq.getContext('2d', { willReadFrequently: true });
  sctx.fillStyle = 'rgb(114,114,114)';
  sctx.fillRect(0, 0, CROSS_SIZE, CROSS_SIZE);
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(full, lb.dx, lb.dy, lb.nw, lb.nh);
  const sqData = sctx.getImageData(0, 0, CROSS_SIZE, CROSS_SIZE).data;
  const out = await run(m.crossings, m.ort, toTensorData(sqData, CROSS_SIZE), CROSS_SIZE);
  const dets = decodeCrossings(out, lb);
  const fit = fitBoard(dets);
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
