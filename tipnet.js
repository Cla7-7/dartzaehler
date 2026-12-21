// Spitzen-Erkennung mit einem kleinen KI-Netz (dartscribe, YOLO11n).
// Der Bildvergleich findet, WO ein neuer Dart steckt; das Netz sucht in einem
// Ausschnitt um diese Stelle die genaue Spitze. Das Netz wurde auf ganzen
// Bildern in 1280er Auflösung trainiert, deshalb wird der Ausschnitt im
// selben Maßstab geschnitten (ein 640er Fenster statt des ganzen Bilds).

export const NET_SIZE = 640; // Eingang des Netzes
const TRAIN_SIZE = 1280; // Bildgröße, mit der das Netz trainiert wurde
// Nachtraining 1 (17.12.): dartscribe-Netz mit Fabians ~260 markierten Darts im
// Maßstab des Board-Fensters (WIN_PER_BOARD) weitertrainiert, siehe models/README.md.
// Nachtraining 3 (19.12.): YOLO11s, vortrainiert auf offenen Dart-Daten, dann mit Fabians Darts (Colab).
export const TIP_FILE = 'tip640-n3s.onnx';

const base = new URL('./', import.meta.url).href;
let loading = null;

/**
 * Wie viele Kerne ONNX Runtime nutzen darf (Version 53). Mehrere nur mit
 * Cross-Origin-Isolation (liefert der Service Worker für camera.html), sonst 1 wie bisher.
 */
export function ortThreads(isolated = globalThis.crossOriginIsolated === true, cores = globalThis.navigator?.hardwareConcurrency || 1) {
  return isolated ? Math.max(1, Math.min(4, cores)) : 1;
}

/** ONNX Runtime und das Netz laden (nur einmal, danach aus dem Offline-Cache). */
export function loadTipNet() {
  if (loading) return loading;
  loading = (async () => {
    const ort = await import('./vendor/ort/ort.wasm.min.mjs');
    ort.env.wasm.wasmPaths = `${base}vendor/ort/`;
    ort.env.wasm.numThreads = ortThreads();
    const session = await ort.InferenceSession.create(`${base}models/${TIP_FILE}`, {
      executionProviders: ['wasm'], graphOptimizationLevel: 'all',
    });
    return { ort, session };
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

// Fenster relativ zur Board-Größe: das Board (Double-Ring) soll im Netz immer
// gleich groß erscheinen, egal wie weit weg das Handy steht oder wie weit es
// zoomt. Nachgerechnet an Fabians Exporten vom 17.12.: Mit Version 40 war das
// Board ca. 30 % kleiner im Bild (646 statt 780–930 Videopixel), mit festem
// Fenster traf das Netz 20 von 101 Spitzen, mit 2,2 x Board-Durchmesser 29.
// Bei Version 37 (großes Board) ändert sich nichts (2,2 x D ≈ altes Fenster).
export const WIN_PER_BOARD = 2.2;
let boardPx = 0; // Durchmesser Double-Ring in Videopixeln (0 = unbekannt)

/** Board-Durchmesser (Double-Ring, Videopixel) für die Fenstergröße setzen; 0 = altes festes Fenster. */
export function setBoardSize(diameterPx) {
  boardPx = Number.isFinite(diameterPx) && diameterPx > 0 ? diameterPx : 0;
}

/** Fenster im Video (Videopixel), das dem 640er Netz-Eingang entspricht. */
export function tipWindow(vw, vh, cx, cy, board = boardPx) {
  const side = board > 0
    ? Math.min(Math.max(vw, vh), Math.max(NET_SIZE, WIN_PER_BOARD * board))
    : (NET_SIZE * Math.max(vw, vh)) / TRAIN_SIZE;
  return { x: cx - side / 2, y: cy - side / 2, side };
}

/**
 * Ausgabe (1 x 5 x N: cx, cy, w, h, score) auswerten: beste Spitze nahe (px, py)
 * in Netz-Pixeln. Ergebnis { x, y, score } oder null.
 */
export function pickTip(data, n, px, py, radius, minScore = 0.2, exclude = [], excludeRadius = 0, cone = null, before = [], beforeRadius = 0) {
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
    // Spitzen, die schon VOR dem Wurf im Bild waren (alte Darts), auch nicht.
    if (before.some((e) => Math.hypot(x - e.x, y - e.y) < beforeRadius)) continue;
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
export async function findTipNet(video, cx, cy, radius, minScore = 0.2, exclude = [], excludeRadius = 0, cone = null, before = [], beforeRadius = 0) {
  const res = await runNet(video, cx, cy);
  if (!res) return null;
  const { data, n, win, k } = res;
  const toNet = (e) => ({ x: (e.x - win.x) * k, y: (e.y - win.y) * k });
  const best = pickTip(data, n, NET_SIZE / 2, NET_SIZE / 2, radius * k, minScore, exclude.map(toNet), excludeRadius * k,
    cone && { ...cone, near: cone.near * k }, before.map(toNet), beforeRadius * k);
  if (!best) return null;
  return { x: win.x + best.x / k, y: win.y + best.y / k, score: best.score };
}

/**
 * Alle Spitzen (Videopixel) im Umkreis, z. B. im Bild VOR dem Wurf: das sind
 * Darts, die schon steckten. Die Spitze des neuen Darts darf keine davon sein.
 */
export async function allTipsNet(source, cx, cy, radius, minScore = 0.3) {
  const res = await runNet(source, cx, cy);
  if (!res) return [];
  const { data, n, win, k } = res;
  return listTips(data, n, NET_SIZE / 2, NET_SIZE / 2, radius * k, minScore)
    .map((t) => ({ x: win.x + t.x / k, y: win.y + t.y / k, score: t.score }));
}

/** Alle Kandidaten über minScore im Umkreis (Netz-Pixel), stärkste zuerst. */
export function listTips(data, n, px, py, radius, minScore = 0.3) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const score = data[4 * n + i];
    if (score < minScore) continue;
    const x = data[i], y = data[n + i];
    if (Math.hypot(x - px, y - py) <= radius) out.push({ x, y, score });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Netz auf dem 640er Fenster um (cx, cy) ausführen. source: Video oder Canvas. */
async function runNet(video, cx, cy) {
  const { ort, session } = await loadTipNet();
  const vw = video.videoWidth || video.width, vh = video.videoHeight || video.height;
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
  return { data: t.data, n: t.dims[2], win, k };
}
