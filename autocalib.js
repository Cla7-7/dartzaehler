// Automatische Kalibrierung mit den Netzen von dartscribe
// (https://huggingface.co/geforcefan/dartscribe, AGPL-3.0, Dateien in models/).
//
// 1. crossings.onnx findet im Kamerabild das Bull und die 80 Kreuzungen der
//    radialen Drähte mit den vier Ringdrähten (Double außen/innen, Triple außen/innen).
// 2. Aus diesen Punkten wird die Homographie Bild -> Board berechnet. Welche
//    Kreuzung welche ist, ergibt sich aus der Reihenfolge rund um das Bull.
// 3. Das Board ist bis dahin nur bis auf eine Drehung um 18° bekannt.
//    orientation.onnx schaut auf das entzerrte Board und sagt, wo die 20 liegt.
// 4. Ergebnis sind die vier Bildpunkte der normalen Kalibrierung (CALIB_POINTS),
//    damit läuft alles Weitere wie bei der Kalibrierung von Hand.
//
// Dieser Teil ist reines JavaScript ohne DOM und ohne ONNX Runtime, damit er
// in Node-Tests läuft. Das Laden der Netze steht in autocalib-run.js.

import { RING, CALIB_POINTS, applyH, invertH } from './vision.js';
import { boardTurns } from './turn.js';

export const CROSS_SIZE = 960;
export const ORIENT_SIZE = 512;
const ORIENT_SPAN = 1.6 * RING.doubleOut; // mm von der Mitte bis zum Rand des Orientierungsbilds

/** Ringdrähte je Klasse von crossings.onnx (Klasse 0 = Bull). */
export const CLASS_RADIUS = [0, RING.doubleOut, RING.doubleIn, RING.tripleOut, RING.tripleIn];

/** Wie ein Bild der Größe w x h in das Quadrat size x size passt (YOLO-Letterbox, Rand grau). */
export function letterbox(w, h, size) {
  const scale = Math.min(size / w, size / h);
  const nw = Math.round(w * scale), nh = Math.round(h * scale);
  return { scale, nw, nh, dx: Math.floor((size - nw) / 2), dy: Math.floor((size - nh) / 2), size };
}

/**
 * RGBA-Pixel (ImageData.data) des Letterbox-Bilds -> Float32 NCHW, Werte 0..1.
 * Erwartet ein Bild der Größe size x size.
 */
export function toTensorData(rgba, size) {
  const n = size * size;
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    out[i] = rgba[4 * i] / 255;
    out[n + i] = rgba[4 * i + 1] / 255;
    out[2 * n + i] = rgba[4 * i + 2] / 255;
  }
  return out;
}

/**
 * Ausgabe von crossings.onnx (1 x 9 x N, ohne NMS) -> Punkte im Originalbild.
 * Ergebnis: [{ x, y, cls, score }], je Klasse mit NMS bereinigt.
 */
export function decodeCrossings(data, lb, minScore = 0.25) {
  const rows = 9;
  const n = data.length / rows;
  const cand = [];
  for (let i = 0; i < n; i++) {
    let cls = -1, score = minScore;
    for (let c = 0; c < 5; c++) {
      const s = data[(4 + c) * n + i];
      if (s > score) { score = s; cls = c; }
    }
    if (cls < 0) continue;
    const cx = data[i], cy = data[n + i], w = data[2 * n + i], h = data[3 * n + i];
    cand.push({
      x: (cx - lb.dx) / lb.scale,
      y: (cy - lb.dy) / lb.scale,
      r: Math.max(w, h) / 2 / lb.scale,
      cls,
      score,
    });
  }
  cand.sort((a, b) => b.score - a.score);
  const keep = [];
  for (const d of cand) {
    // Kästchen derselben Klasse, deren Mitten näher als ein halbes Kästchen liegen, sind doppelt.
    if (keep.some((k) => k.cls === d.cls && Math.hypot(k.x - d.x, k.y - d.y) < Math.max(k.r, d.r))) continue;
    keep.push(d);
  }
  return keep.map(({ x, y, cls, score }) => ({ x, y, cls, score }));
}

// ---------- Kleine Lineare Algebra ----------

function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/** Kleinste Quadrate: Zeilen von A mal x ≈ b (über die Normalgleichungen). */
function leastSquares(rows, b) {
  const m = rows[0].length;
  const AtA = Array.from({ length: m }, () => new Array(m).fill(0));
  const Atb = new Array(m).fill(0);
  rows.forEach((r, i) => {
    for (let p = 0; p < m; p++) {
      Atb[p] += r[p] * b[i];
      for (let q = 0; q < m; q++) AtA[p][q] += r[p] * r[q];
    }
  });
  return solveLinear(AtA, Atb);
}

const mul3 = (A, B) => {
  const C = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) C[3 * i + j] += A[3 * i + k] * B[3 * k + j];
  return C;
};

/** Verschiebung + Streckung, die Punkte um 0 mit mittlerem Abstand √2 legt (für stabile Rechnung). */
function normalizer(pts) {
  const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const d = pts.reduce((s, p) => s + Math.hypot(p.x - mx, p.y - my), 0) / pts.length || 1;
  const k = Math.SQRT2 / d;
  return [k, 0, -k * mx, 0, k, -k * my, 0, 0, 1];
}

/** Homographie src -> dst aus beliebig vielen (>= 4) Punktpaaren, kleinste Quadrate. */
export function fitHomography(src, dst) {
  if (src.length < 4) return null;
  const Ts = normalizer(src), Td = normalizer(dst);
  const s = src.map((p) => applyH(Ts, p.x, p.y));
  const d = dst.map((p) => applyH(Td, p.x, p.y));
  const rows = [], b = [];
  for (let i = 0; i < s.length; i++) {
    const { x, y } = s[i], { x: u, y: v } = d[i];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = leastSquares(rows, b);
  if (!h || h.some((v) => !Number.isFinite(v))) return null;
  const Hn = [...h, 1];
  const TdInv = invertH(Td);
  if (!TdInv) return null;
  const H = mul3(TdInv, mul3(Hn, Ts));
  return H.map((v) => v / H[8]);
}

// ---------- Board-Geometrie der Kreuzungen ----------

/** Winkel im Uhrzeigersinn ab oben (Grad, 0..360) eines Board-Punkts (mm, y nach oben). */
const boardAngle = (x, y) => ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;

/** Board-Punkt (mm) der Kreuzung von Draht j (0 = zwischen 5 und 20, im Uhrzeigersinn) mit Ring radius. */
export function crossingPoint(j, radius) {
  const a = ((-9 + 18 * j) * Math.PI) / 180;
  return { x: radius * Math.sin(a), y: radius * Math.cos(a) };
}

/**
 * Passt eine Ellipse an Punkte an (Kegelschnitt mit Mitte nicht im Ursprung der
 * normierten Punkte). Ergebnis: affine Abbildung (3x3), die die Ellipse auf den
 * Einheitskreis legt, oder null.
 */
function ellipseToCircle(pts) {
  const T = normalizer(pts);
  const q = pts.map((p) => applyH(T, p.x, p.y));
  // a x² + b xy + c y² + d x + e y = 1 (der Ursprung liegt im Innern, also ist der Rest ≠ 0)
  const sol = leastSquares(q.map(({ x, y }) => [x * x, x * y, y * y, x, y]), q.map(() => 1));
  if (!sol) return null;
  const [a, b, c, d, e] = sol;
  const det = a * c - (b * b) / 4;
  if (!(det > 0)) return null; // keine Ellipse
  // Mittelpunkt: Gradient = 0
  const x0 = (-(d / 2) * c + (e / 2) * (b / 2)) / det;
  const y0 = (-(e / 2) * a + (d / 2) * (b / 2)) / det;
  const val = a * x0 * x0 + b * x0 * y0 + c * y0 * y0 + d * x0 + e * y0 - 1; // < 0 im Innern
  if (!(val < 0)) return null;
  // Ellipse: [u v] N [u v]^T = 1 mit N = M / -val; Cholesky N = L^T L
  const n11 = a / -val, n12 = b / 2 / -val, n22 = c / -val;
  if (!(n11 > 0)) return null;
  const l11 = Math.sqrt(n11), l12 = n12 / l11, l22sq = n22 - l12 * l12;
  if (!(l22sq > 0)) return null;
  const l22 = Math.sqrt(l22sq);
  const L = [l11, l12, -(l11 * x0 + l12 * y0), 0, l22, -l22 * y0, 0, 0, 1];
  return mul3(L, T);
}

/** Halbachsen (px) der Ellipse, die A auf den Einheitskreis legt. */
function semiAxes(A) {
  const [a, b, , c, d] = A;
  // Singulärwerte der 2x2-Matrix [[a, b], [c, d]]
  const s1 = a * a + b * b + c * c + d * d, det = Math.abs(a * d - b * c);
  const root = Math.sqrt(Math.max(0, s1 * s1 / 4 - det * det));
  const big = Math.sqrt(s1 / 2 + root), small = Math.sqrt(Math.max(1e-30, s1 / 2 - root));
  return { major: 1 / small, minor: 1 / big };
}

/** Abstand (px, ungefähr) eines Punkts von der Ellipse. */
const ringError = (A, p, minor) => { const q = applyH(A, p.x, p.y); return Math.abs(Math.hypot(q.x, q.y) - 1) * minor; };

/**
 * Ellipse durch die Punkte am Double-Rand, unempfindlich gegen Fehlalarme:
 * aus vielen Fünfergruppen die Ellipse nehmen, auf der die meisten Punkte
 * liegen (RANSAC), dann mit allen passenden Punkten neu rechnen.
 */
function robustEllipse(pts) {
  // Größe der Punktwolke: Ellipsen, die viel größer oder sehr schmal sind, sind Unsinn.
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const spread = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const judge = (A) => {
    if (!A) return null;
    const ax = semiAxes(A);
    if (ax.major > spread || ax.minor < 0.2 * ax.major) return null;
    const tol = 0.02 * ax.major; // etwa 3,5 mm auf dem Board
    return { A, inliers: pts.filter((p) => ringError(A, p, ax.minor) < tol) };
  };
  let best = judge(ellipseToCircle(pts));
  if (!best || best.inliers.length < pts.length) {
    let seed = 12345;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let it = 0; it < 300; it++) {
      const pick = new Set();
      while (pick.size < 5) pick.add(Math.floor(rnd() * pts.length));
      const cand = judge(ellipseToCircle([...pick].map((i) => pts[i])));
      if (cand && (!best || cand.inliers.length > best.inliers.length)) best = cand;
    }
  }
  if (!best || best.inliers.length < 8) return null;
  for (let i = 0; i < 2; i++) {
    const cand = judge(ellipseToCircle(best.inliers));
    if (!cand || cand.inliers.length < best.inliers.length) break;
    best = cand;
  }
  return best;
}

/**
 * Projektive Abbildung, die den Einheitskreis auf sich abbildet und den Punkt p
 * (im Innern) in die Mitte schiebt (Lorentz-Boost im Klein-Modell).
 */
function centerOnPoint(px, py) {
  const r2 = px * px + py * py;
  if (r2 >= 1) return null;
  if (r2 < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const g = 1 / Math.sqrt(1 - r2);
  const r = Math.sqrt(r2), nx = px / r, ny = py / r;
  return [
    1 + (g - 1) * nx * nx, (g - 1) * nx * ny, -g * px,
    (g - 1) * nx * ny, 1 + (g - 1) * ny * ny, -g * py,
    -g * px, -g * py, g,
  ];
}

/**
 * Homographie Bild -> Board (mm) aus den erkannten Kreuzungen. Die Drehung
 * ist nur bis auf Vielfache von 18° bestimmt (welcher Draht oben ist, sagt
 * erst das Orientierungsnetz).
 * Ergebnis: { toBoard, used, rms } oder { error }.
 */
export function fitBoard(dets) {
  const bull = dets.filter((d) => d.cls === 0).sort((a, b) => b.score - a.score)[0];
  let outer = dets.filter((d) => d.cls === 1);
  if (!bull) return { error: 'Bull nicht gefunden' };
  if (outer.length < 8) return { error: `nur ${outer.length} Punkte am Double-Rand gefunden` };

  // Schritt 1: Double-Rand auf den Einheitskreis, Bull in die Mitte. Dann
  // liegen die Kreuzungen in gleichen 18°-Abständen und lassen sich abzählen,
  // auch wenn einzelne fehlen.
  const ell = robustEllipse(outer);
  if (!ell) return { error: 'Double-Rand nicht als Ellipse erkannt' };
  const A = ell.A;
  outer = ell.inliers;
  const pb = applyH(A, bull.x, bull.y);
  const B = centerOnPoint(pb.x, pb.y);
  if (!B) return { error: 'Bull außerhalb des Double-Rands' };
  const N = mul3(B, A);
  // Bild hat y nach unten, Board y nach oben: Winkel im Uhrzeigersinn ab oben = atan2(x, -y)
  const ang = outer.map((d) => { const p = applyH(N, d.x, d.y); return boardAngle(p.x, -p.y); });
  let sx = 0, sy = 0;
  for (const a of ang) { const t = ((a + 9) * 20 * Math.PI) / 180; sx += Math.cos(t); sy += Math.sin(t); }
  const theta = (((Math.atan2(sy, sx) * 180) / Math.PI / 20) + 18) % 18; // Versatz 0..18°

  // Jeder Draht bekommt höchstens einen Punkt, und nur, wenn der Punkt nah an
  // einem 18°-Schritt liegt (Fehlalarme auf dem Rand fallen so meist raus).
  const byWire = new Map();
  outer.forEach((d, i) => {
    const f = (ang[i] + 9 - theta) / 18;
    const off = Math.abs(f - Math.round(f));
    if (off > 0.2) return;
    const j = ((Math.round(f) % 20) + 20) % 20;
    const prev = byWire.get(j);
    if (!prev || off < prev.off) byWire.set(j, { d, off });
  });
  if (byWire.size < 8) return { error: 'Drähte am Double-Rand nicht eindeutig' };
  const src = [{ x: bull.x, y: bull.y }], dst = [{ x: 0, y: 0 }];
  byWire.forEach(({ d }, j) => {
    src.push({ x: d.x, y: d.y });
    dst.push(crossingPoint(j, RING.doubleOut));
  });
  let H = fitHomography(src, dst);
  if (!H) return { error: 'Rechnung fehlgeschlagen' };

  // Schritt 2: alle Ringe dazunehmen, jeden Punkt der nächsten Kreuzung
  // seines Rings zuordnen, Ausreißer weglassen und neu rechnen.
  let used = [], rms = Infinity;
  for (const tol of [10, 6, 4]) {
    const s = [], t = [];
    for (const d of dets) {
      const p = applyH(H, d.x, d.y);
      let target;
      if (d.cls === 0) target = { x: 0, y: 0 };
      else {
        const j = Math.round((boardAngle(p.x, p.y) + 9) / 18) % 20;
        target = crossingPoint(j, CLASS_RADIUS[d.cls]);
      }
      if (Math.hypot(p.x - target.x, p.y - target.y) > tol) continue;
      s.push({ x: d.x, y: d.y }); t.push(target);
    }
    if (s.length < 8) return { error: 'zu wenige passende Punkte' };
    const H2 = fitHomography(s, t);
    if (!H2) return { error: 'Rechnung fehlgeschlagen' };
    H = H2;
    used = s;
    rms = Math.sqrt(s.reduce((acc, q, i) => { const p = applyH(H, q.x, q.y); return acc + (p.x - t[i].x) ** 2 + (p.y - t[i].y) ** 2; }, 0) / s.length);
  }
  return { toBoard: H, used: used.length, rms };
}

/** Board (mm) -> Pixel im Orientierungsbild und zurück. */
export function orientPixelToBoard(u, v) {
  const k = ORIENT_SPAN / (ORIENT_SIZE / 2);
  return { x: (u + 0.5 - ORIENT_SIZE / 2) * k, y: -(v + 0.5 - ORIENT_SIZE / 2) * k };
}

/**
 * Entzerrtes Board (512 x 512) als Float32 NCHW für orientation.onnx.
 * rgba/w/h: Kamerabild, toImage: Board (mm) -> Bild (px).
 */
export function warpForOrientation(rgba, w, h, toImage) {
  const S = ORIENT_SIZE, n = S * S;
  const out = new Float32Array(3 * n).fill(114 / 255);
  for (let v = 0; v < S; v++) {
    for (let u = 0; u < S; u++) {
      const b = orientPixelToBoard(u, v);
      const p = applyH(toImage, b.x, b.y);
      const x = p.x - 0.5, y = p.y - 0.5;
      if (!(x >= 0 && y >= 0 && x < w - 1 && y < h - 1)) continue;
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      const i00 = 4 * (y0 * w + x0), i10 = i00 + 4, i01 = i00 + 4 * w, i11 = i01 + 4;
      const o = v * S + u;
      for (let c = 0; c < 3; c++) {
        const val = (rgba[i00 + c] * (1 - fx) + rgba[i10 + c] * fx) * (1 - fy) + (rgba[i01 + c] * (1 - fx) + rgba[i11 + c] * fx) * fy;
        out[c * n + o] = val / 255;
      }
    }
  }
  return out;
}

/** Index des größten Werts. */
export function argmax(arr) {
  let best = 0;
  for (let i = 1; i < arr.length; i++) if (arr[i] > arr[best]) best = i;
  return best;
}

/**
 * Drehung einbauen: Laut Orientierungsnetz liegt die 20 k Felder im
 * Uhrzeigersinn von oben. Ergebnis: Homographie Bild -> echtes Board.
 */
export function applyOrientation(toBoard, k) {
  const a = (-18 * k * Math.PI) / 180; // Drehung im Uhrzeigersinn um -18k°
  // Punkt mit Winkel φ (atan2(x, y)) soll auf φ - 18k: x' = x cos a + y sin a, y' = -x sin a + y cos a
  const R = [Math.cos(a), Math.sin(a), 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 1];
  return mul3(R, toBoard);
}

/** Die vier Bildpunkte der normalen Kalibrierung (Reihenfolge wie CALIB_POINTS). */
export function calibPointsFrom(toBoard) {
  const toImage = invertH(toBoard);
  if (!toImage) return null;
  return CALIB_POINTS.map((p) => applyH(toImage, p.x, p.y));
}

/**
 * Wie weit lässt sich optisch zoomen, damit das Board (mit Surround und Rand
 * für herausstehende Darts) gerade noch ganz im Bild bleibt? Kamera-Zoom
 * schneidet um die Bildmitte zu. Ergebnis: Faktor >= 1 (1 = nicht zoomen).
 * toImage: Board (mm) -> Bild (px), w/h: Bildgröße.
 */
export function zoomFactorFor(toImage, w, h, { radius = 220, margin = 0.05, raw = false } = {}) {
  const cx = w / 2, cy = h / 2;
  let need = 0;
  for (let a = 0; a < 72; a++) {
    const t = (a / 72) * 2 * Math.PI;
    const p = applyH(toImage, radius * Math.sin(t), radius * Math.cos(t));
    need = Math.max(need, Math.abs(p.x - cx) / (cx * (1 - margin)), Math.abs(p.y - cy) / (cy * (1 - margin)));
  }
  if (!(need > 0)) return 1;
  // raw: auch Werte < 1 (Board ragt schon über den Rand, herauszoomen nötig)
  return raw ? 1 / need : Math.max(1, 1 / need);
}

/**
 * Bildausschnitt rund ums Board, den die Erkennung auswertet (digitaler Zoom):
 * Kreis mit 225 mm (Zahlenring + herausstehende Flights) plus 25 % Rand,
 * an den Bildrand geklemmt. Dasselbe Bild bekommt das iPad zum Kalibrieren.
 */
export function boardCrop(toImage, vw, vh) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let a = 0; a < 36; a++) {
    const t = (a / 36) * 2 * Math.PI;
    const p = applyH(toImage, 225 * Math.sin(t), 225 * Math.cos(t));
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  const mx = (x1 - x0) * 0.25, my = (y1 - y0) * 0.25;
  x0 = Math.max(0, Math.floor(x0 - mx)); y0 = Math.max(0, Math.floor(y0 - my));
  x1 = Math.min(vw, Math.ceil(x1 + mx)); y1 = Math.min(vh, Math.ceil(y1 + my));
  if (!(x1 > x0 && y1 > y0)) return { x0: 0, y0: 0, cw: vw, ch: vh };
  return { x0, y0, cw: x1 - x0, ch: y1 - y0 };
}

/**
 * Freiwillige Tipps, wie das Handy besser stehen könnte. Die Erkennung muss
 * auch ohne sie klappen; sie helfen nur, wenn man das Handy ohnehin hinstellt.
 * Gemessen wird am Double-Ring (170 mm): Größe im Bild, Lage zur Bildmitte
 * (optischer Zoom geht nur um die Mitte) und wie schräg die Kamera aufs Board sieht.
 */
export function placementHints(toImage, vw, vh) {
  const c = applyH(toImage, 0, 0);
  let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity, dmin = Infinity, dmax = 0;
  for (let a = 0; a < 72; a++) {
    const t = (a / 72) * 2 * Math.PI;
    const p = applyH(toImage, 170 * Math.sin(t), 170 * Math.cos(t));
    xmin = Math.min(xmin, p.x); xmax = Math.max(xmax, p.x); ymin = Math.min(ymin, p.y); ymax = Math.max(ymax, p.y);
    const d = Math.hypot(p.x - c.x, p.y - c.y);
    dmin = Math.min(dmin, d); dmax = Math.max(dmax, d);
  }
  const hints = [];
  // Größe in 1080p-Pixeln: ab ca. 600 px Durchmesser sieht das Netz die Spitzen gut.
  const size = (Math.max(xmax - xmin, ymax - ymin) * 1920) / Math.max(vw, vh);
  if (size < 450) hints.push('Das Board ist im Bild klein. Steht das Handy näher am Board, erkennt die Kamera die Spitzen sicherer.');
  // Handy seitlich oder kopfüber: „oben/unten/links“ im Kamerabild passt nicht
  // zur gedrehten Anzeige am iPad, dann nur der Größen-Tipp.
  if (boardTurns(CALIB_POINTS.map((p) => applyH(toImage, p.x, p.y)))) return hints;
  // Board weit weg von der Bildmitte: Zoom würde es abschneiden.
  const ox = ((xmin + xmax) / 2 - vw / 2) / (vw / 2), oy = ((ymin + ymax) / 2 - vh / 2) / (vh / 2);
  if (Math.abs(oy) > 0.3 && Math.abs(oy) >= Math.abs(ox)) {
    hints.push(oy < 0
      ? 'Das Board liegt oben im Bild. Lehnt das Handy etwas weiter nach hinten, rückt es in die Mitte und die Kamera kann näher heranzoomen.'
      : 'Das Board liegt unten im Bild. Steht das Handy etwas aufrechter, rückt es in die Mitte und die Kamera kann näher heranzoomen.');
  } else if (Math.abs(ox) > 0.3) {
    hints.push(`Das Board liegt ${ox < 0 ? 'links' : 'rechts'} im Bild. Das Handy etwas nach ${ox < 0 ? 'links' : 'rechts'} drehen, dann kann die Kamera näher heranzoomen.`);
  }
  // Sehr schräger Blick: Darts verdecken sich eher, Felder werden schmal.
  if (dmin / dmax < 0.5) {
    hints.push((xmax - xmin) < (ymax - ymin)
      ? 'Die Kamera sieht sehr schräg von der Seite aufs Board. Weiter vorn vor dem Board wird es genauer.'
      : 'Die Kamera sieht sehr flach von unten aufs Board. Etwas höher oder weiter weg vom Board wird es genauer.');
  }
  return hints;
}

/**
 * Wo im Bild noch einmal genauer suchen? Steht das Handy weit weg, ist das
 * Board im ganzen Bild (auf 960 px verkleinert) zu klein für alle Drähte.
 * Aus den groben Funden (Bull oder Kreuzungen) wird ein Quadrat ums Board
 * bestimmt, das dann in voller Auflösung abgesucht wird.
 * Ergebnis { x, y, s } (Videopixel) oder null, wenn nichts Brauchbares da ist
 * oder der Ausschnitt kaum kleiner als das ganze Bild wäre.
 */
export function refineRegion(dets, w, h, { minSide = 640 } = {}) {
  if (!dets?.length) return null;
  const bull = dets.filter((d) => d.cls === 0).sort((a, b) => b.score - a.score)[0];
  const pts = dets.filter((d) => d.cls !== 0);
  const med = (a) => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  const cx = bull ? bull.x : med(pts.map((d) => d.x));
  const cy = bull ? bull.y : med(pts.map((d) => d.y));
  // Radius: weiteste Kreuzung nahe am Board (Ausreißer weg), sonst ein Viertel der kurzen Seite.
  const dist = pts.map((d) => Math.hypot(d.x - cx, d.y - cy)).sort((a, b) => a - b);
  const near = dist.filter((d) => d < Math.min(w, h) * 0.6);
  const r = near.length >= 4 ? near[Math.floor(near.length * 0.9)] : Math.min(w, h) / 4;
  const side = Math.round(Math.min(Math.min(w, h), Math.max(minSide, r * 3)));
  if (side > Math.min(w, h) * 0.9 && Math.max(w, h) / Math.min(w, h) < 1.2) return null;
  const x = Math.round(Math.max(0, Math.min(w - side, cx - side / 2)));
  const y = Math.round(Math.max(0, Math.min(h - side, cy - side / 2)));
  return { x, y, s: side };
}

/** Grobe Suchfelder, wenn im ganzen Bild gar nichts gefunden wurde: Quadrate entlang der langen Seite. */
export function searchTiles(w, h) {
  const s = Math.min(w, h), long = Math.max(w, h);
  const n = Math.max(1, Math.ceil((long - s) / (s / 2)) + 1);
  const tiles = [];
  for (let i = 0; i < n; i++) {
    const o = n === 1 ? 0 : Math.round(((long - s) * i) / (n - 1));
    tiles.push(w >= h ? { x: o, y: 0, s } : { x: 0, y: o, s });
  }
  return tiles;
}
