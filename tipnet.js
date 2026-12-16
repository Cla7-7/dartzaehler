// Spitzen-Erkennung mit einem kleinen KI-Netz (dartscribe, YOLO11n).
// Der Bildvergleich findet, WO ein neuer Dart steckt; das Netz sucht in einem
// Ausschnitt um diese Stelle die genaue Spitze. Das Netz wurde auf ganzen
// Bildern in 1280er Auflösung trainiert, deshalb wird der Ausschnitt im
// selben Maßstab geschnitten (ein 640er Fenster statt des ganzen Bilds).

export const NET_SIZE = 640; // Eingang des Netzes
const TRAIN_SIZE = 1280; // Bildgröße, mit der das Netz trainiert wurde

const base = new URL('./', import.meta.url).href;
let loading = null;

/** ONNX Runtime und das Netz laden (nur einmal, danach aus dem Offline-Cache). */
export function loadTipNet() {
  if (loading) return loading;
  loading = (async () => {
    const ort = await import('./vendor/ort/ort.wasm.min.mjs');
    ort.env.wasm.wasmPaths = `${base}vendor/ort/`;
    ort.env.wasm.numThreads = 1; // GitHub Pages: keine Cross-Origin-Isolation
    const session = await ort.InferenceSession.create(`${base}models/tip640.onnx`, {
      executionProviders: ['wasm'], graphOptimizationLevel: 'all',
    });
    return { ort, session };
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

/** Fenster im Video (Videopixel), das dem 640er Netz-Eingang entspricht. */
export function tipWindow(vw, vh, cx, cy) {
  const side = (NET_SIZE * Math.max(vw, vh)) / TRAIN_SIZE;
  return { x: cx - side / 2, y: cy - side / 2, side };
}

/**
 * Ausgabe (1 x 5 x N: cx, cy, w, h, score) auswerten: beste Spitze nahe (px, py)
 * in Netz-Pixeln. Ergebnis { x, y, score } oder null.
 */
export function pickTip(data, n, px, py, radius, minScore = 0.2, exclude = [], excludeRadius = 0, cone = null) {
  let best = null;
  for (let i = 0; i < n; i++) {
    const score = data[4 * n + i];
    if (score < minScore || (best && score <= best.score)) continue;
    const x = data[i], y = data[n + i];
    const dist = Math.hypot(x - px, y - py);
    if (dist > radius) continue;
    // cone { x, y, minCos, near }: Spitze muss in dieser Richtung liegen (außer ganz nah).
    if (cone && dist > cone.near && ((x - px) * cone.x + (y - py) * cone.y) / dist < cone.minCos) continue;
    // Spitzen von Darts, die schon stecken, nicht noch einmal nehmen.
    if (exclude.some((e) => Math.hypot(x - e.x, y - e.y) < excludeRadius)) continue;
    best = { x, y, score };
  }
  return best;
}

/**
 * Spitze im aktuellen Videobild suchen, nahe der Stelle (cx, cy) in Videopixeln,
 * die der Bildvergleich geliefert hat. radius in Videopixeln, minScore = Mindest-Sicherheit,
 * exclude = Spitzen schon steckender Darts (Videopixel), excludeRadius = Abstand dazu,
 * cone = { x, y, minCos, near (Videopixel) }: Richtung, in der die Spitze liegen muss.
 * Ergebnis { x, y, score } in Videopixeln oder null.
 */
export async function findTipNet(video, cx, cy, radius, minScore = 0.2, exclude = [], excludeRadius = 0, cone = null) {
  const { ort, session } = await loadTipNet();
  const vw = video.videoWidth, vh = video.videoHeight;
  const win = tipWindow(vw, vh, cx, cy);
  const k = NET_SIZE / win.side; // Videopixel -> Netzpixel
  const c = document.createElement('canvas');
  c.width = NET_SIZE; c.height = NET_SIZE;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = 'rgb(114,114,114)';
  ctx.fillRect(0, 0, NET_SIZE, NET_SIZE);
  // Nur den Teil des Fensters zeichnen, der im Video liegt (Safari mag keine Quellrechtecke außerhalb).
  const sx = Math.max(0, win.x), sy = Math.max(0, win.y);
  const ex = Math.min(vw, win.x + win.side), ey = Math.min(vh, win.y + win.side);
  if (ex <= sx || ey <= sy) return null;
  ctx.drawImage(video, sx, sy, ex - sx, ey - sy, (sx - win.x) * k, (sy - win.y) * k, (ex - sx) * k, (ey - sy) * k);
  const rgba = ctx.getImageData(0, 0, NET_SIZE, NET_SIZE).data;
  const n2 = NET_SIZE * NET_SIZE;
  const input = new Float32Array(3 * n2);
  for (let i = 0; i < n2; i++) {
    input[i] = rgba[4 * i] / 255;
    input[n2 + i] = rgba[4 * i + 1] / 255;
    input[2 * n2 + i] = rgba[4 * i + 2] / 255;
  }
  const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, NET_SIZE, NET_SIZE]) });
  const t = out[session.outputNames[0]];
  const n = t.dims[2];
  const skip = exclude.map((e) => ({ x: (e.x - win.x) * k, y: (e.y - win.y) * k }));
  const best = pickTip(t.data, n, NET_SIZE / 2, NET_SIZE / 2, radius * k, minScore, skip, excludeRadius * k, cone && { ...cone, near: cone.near * k });
  if (!best) return null;
  return { x: win.x + best.x / k, y: win.y + best.y / k, score: best.score };
}
