// Bilderkennung für die Kamera-Seite. Reines JavaScript ohne DOM,
// damit alles auch in Node-Tests läuft.
//
// Ablauf:
// 1. Kalibrierung: Vier angetippte Punkte auf dem äußeren Double-Ring
//    (Mitte von D20, D6, D3, D11) ergeben eine Homographie Bild -> Board.
// 2. Erkennung: Ein Referenzbild des Boards wird mit dem aktuellen Kamerabild
//    verglichen. Sobald sich etwas geändert hat und das Bild wieder ruhig ist,
//    wird die Änderung ausgewertet: kleiner länglicher Fleck = neuer Dart,
//    große Änderung = Darts gezogen bzw. jemand steht vor dem Board.
// 3. Die Dartspitze ist das schmale Ende des Flecks (am anderen Ende sitzt
//    das breite Flight). Ihr Bildpunkt wird aufs Board umgerechnet und daraus
//    das Feld bestimmt.

// ---------- Board-Geometrie (Millimeter, Mittelpunkt = 0, y nach oben) ----------

export const SEGMENTS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

export const RING = {
  bull: 6.35, // Bull (50)
  outerBull: 15.9, // 25
  tripleIn: 99,
  tripleOut: 107,
  doubleIn: 162,
  doubleOut: 170,
};

/**
 * Board-Punkte der Kalibrierung: Kreuzungen der Drähte mit dem äußeren
 * Double-Rand. Die lassen sich auf dem Bild viel genauer antippen als
 * Feldmitten. Winkel im Uhrzeigersinn ab oben.
 */
const calibPoint = (label, deg) => ({
  label,
  x: RING.doubleOut * Math.sin(deg * Math.PI / 180),
  y: RING.doubleOut * Math.cos(deg * Math.PI / 180),
});
export const CALIB_POINTS = [
  calibPoint('zwischen 5 und 20 (oben)', -9),
  calibPoint('zwischen 13 und 6 (rechts)', 81),
  calibPoint('zwischen 17 und 3 (unten)', 171),
  calibPoint('zwischen 8 und 11 (links)', 261),
];

/** Feld an einem Board-Punkt (mm). Ergebnis wie in logic.js: { seg, mult }. */
export function scoreAt(x, y) {
  const r = Math.hypot(x, y);
  if (r > RING.doubleOut) return { seg: 0, mult: 1 };
  if (r <= RING.bull) return { seg: 25, mult: 2 };
  if (r <= RING.outerBull) return { seg: 25, mult: 1 };
  // Winkel im Uhrzeigersinn ab oben (20 liegt mittig oben, jedes Feld 18°).
  const deg = (Math.atan2(x, y) * 180 / Math.PI + 360 + 9) % 360;
  const seg = SEGMENTS[Math.floor(deg / 18) % 20];
  if (r >= RING.tripleIn && r <= RING.tripleOut) return { seg, mult: 3 };
  if (r >= RING.doubleIn) return { seg, mult: 2 };
  return { seg, mult: 1 };
}

/**
 * Wie weit liegt ein Punkt (mm) von der nächsten Feldgrenze (Draht) entfernt?
 * Kleine Werte heißen: knapp, das Ergebnis ist unsicher.
 */
export function wireDistance(x, y) {
  const r = Math.hypot(x, y);
  const radii = [RING.bull, RING.outerBull, RING.tripleIn, RING.tripleOut, RING.doubleIn, RING.doubleOut];
  let d = Math.min(...radii.map((q) => Math.abs(r - q)));
  if (r > RING.outerBull && r < RING.doubleOut + 5) {
    const deg = (Math.atan2(x, y) * 180 / Math.PI + 360 + 9) % 360;
    const off = Math.min(deg % 18, 18 - (deg % 18));
    d = Math.min(d, r * Math.sin(off * Math.PI / 180));
  }
  return d;
}

/**
 * Welche Felder kommen für eine Spitze im Bild in Frage, wenn sie um bis zu
 * radius Bildpixel daneben liegen kann? H rechnet Bild -> Board (mm).
 * Prüft Punkte auf Kreisen um die Spitze; so steckt die Perspektive mit drin
 * (von der Seite ist ein Bildpixel oben/unten viel mehr Board als links/rechts).
 * Ergebnis: Felder { seg, mult, share } nach Anteil sortiert, das Feld an der
 * Spitze selbst immer zuerst.
 */
export function scoreOptions(H, x, y, radius, steps = 24) {
  const key = (s) => `${s.seg}x${s.mult}`;
  const counts = new Map();
  const add = (px, py, w) => {
    const b = applyH(H, px, py);
    const s = scoreAt(b.x, b.y);
    const k = key(s);
    const c = counts.get(k) || { seg: s.seg, mult: s.mult, w: 0 };
    c.w += w;
    counts.set(k, c);
  };
  add(x, y, 4);
  for (const f of [0.5, 1]) {
    for (let i = 0; i < steps; i++) {
      const a = (2 * Math.PI * i) / steps;
      add(x + f * radius * Math.cos(a), y + f * radius * Math.sin(a), 1);
    }
  }
  const total = 4 + 2 * steps;
  const center = key(scoreAt(...Object.values(applyH(H, x, y))));
  return [...counts.entries()]
    .sort((a, b) => (a[0] === center ? -1 : b[0] === center ? 1 : b[1].w - a[1].w))
    .map(([, c]) => ({ seg: c.seg, mult: c.mult, share: c.w / total }));
}

// ---------- Homographie ----------

/** 3x3-Homographie (Array mit 9 Werten), die src[i] auf dst[i] abbildet (je 4 Punkte {x,y}). */
export function computeHomography(src, dst) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = solve(A, b);
  if (!h) return null;
  return [...h, 1];
}

function solve(A, b) {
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

export function applyH(H, x, y) {
  const w = H[6] * x + H[7] * y + H[8];
  return { x: (H[0] * x + H[1] * y + H[2]) / w, y: (H[3] * x + H[4] * y + H[5]) / w };
}

export function invertH(H) {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  const inv = [
    A, -(b * i - c * h), b * f - c * e,
    B, a * i - c * g, -(a * f - c * d),
    C, -(a * h - b * g), a * e - b * d,
  ].map((v) => v / det);
  return inv;
}

/** Kalibrierung aus vier Bildpunkten (Reihenfolge wie CALIB_POINTS). */
export function calibrate(imagePoints) {
  const toBoard = computeHomography(imagePoints, CALIB_POINTS);
  if (!toBoard) return null;
  const toImage = invertH(toBoard);
  return { toBoard, toImage };
}

/**
 * Richtung, in die ein steckender Dart im Bild zeigt (von der Spitze zum
 * Flight). Darts stecken ungefähr senkrecht im Board. Aus der Kalibrierung
 * lässt sich die Kamera grob rekonstruieren (Brennweite bei bekannter
 * Bildmitte) und damit die Board-Senkrechte ins Bild projizieren.
 * toImage: Board (mm) -> Bild (px), cx/cy: optische Bildmitte in px.
 * Liefert eine Funktion (bx, by) -> {x, y} (Einheitsvektor) oder null.
 */
export function dartDirectionModel(toImage, cx, cy) {
  // Homographie auf Bildmitte als Ursprung verschieben.
  const h = [
    toImage[0] - cx * toImage[6], toImage[1] - cx * toImage[7], toImage[2] - cx * toImage[8],
    toImage[3] - cy * toImage[6], toImage[4] - cy * toImage[7], toImage[5] - cy * toImage[8],
    toImage[6], toImage[7], toImage[8],
  ];
  const [h11, h12, h13, h21, h22, h23, h31, h32, h33] = h;
  // a = 1/f² aus den beiden Bedingungen r1·r2 = 0 und |r1| = |r2|.
  const cands = [];
  const d1 = h11 * h12 + h21 * h22;
  if (Math.abs(d1) > 1e-12) cands.push(-(h31 * h32) / d1);
  const d2 = h11 * h11 + h21 * h21 - h12 * h12 - h22 * h22;
  if (Math.abs(d2) > 1e-12) cands.push(-(h31 * h31 - h32 * h32) / d2);
  const good = cands.filter((a) => a > 0 && Number.isFinite(a));
  if (!good.length) return null;
  const a = good.reduce((s, v) => s + v, 0) / good.length;
  const f = 1 / Math.sqrt(a);
  // K^-1 * H = lambda * [r1 r2 t]
  const col = (j) => [h[j] / f, h[3 + j] / f, h[6 + j]];
  let r1 = col(0), r2 = col(1), t = col(2);
  const norm = (v) => Math.hypot(...v);
  let lambda = 2 / (norm(r1) + norm(r2));
  if (t[2] * lambda < 0) lambda = -lambda; // Board liegt vor der Kamera
  r1 = r1.map((v) => v * lambda); r2 = r2.map((v) => v * lambda); t = t.map((v) => v * lambda);
  const r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
  // Kameraposition in Board-Koordinaten: C = -R^T t; z-Vorzeichen = Seite der Kamera.
  const cz = -(r3[0] * t[0] + r3[1] * t[1] + r3[2] * t[2]);
  const side = cz >= 0 ? 1 : -1;
  const project = (x, y, z) => {
    const X = r1[0] * x + r2[0] * y + r3[0] * z + t[0];
    const Y = r1[1] * x + r2[1] * y + r3[1] * z + t[1];
    const Z = r1[2] * x + r2[2] * y + r3[2] * z + t[2];
    return { x: f * X / Z, y: f * Y / Z };
  };
  const fn = (bx, by) => {
    const p = project(bx, by, 0), q = project(bx, by, side * 30);
    const dx = q.x - p.x, dy = q.y - p.y, n = Math.hypot(dx, dy);
    return n > 1e-9 ? { x: dx / n, y: dy / n, pxPer30mm: n } : null;
  };
  fn.focal = f;
  fn.cameraDistance = Math.abs(cz);
  return fn;
}

// ---------- Bildverarbeitung ----------

/** RGBA-Pixel (ImageData.data) in Graustufen umrechnen. */
export function toGray(rgba, w, h, out = new Float32Array(w * h)) {
  for (let i = 0, j = 0; i < w * h; i++, j += 4) {
    out[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  }
  return out;
}

/** 3x3-Weichzeichner gegen Bildrauschen. */
export function blur3(src, w, h, out = new Float32Array(w * h)) {
  for (let y = 0; y < h; y++) {
    const y0 = y > 0 ? y - 1 : y, y1 = y < h - 1 ? y + 1 : y;
    for (let x = 0; x < w; x++) {
      const x0 = x > 0 ? x - 1 : x, x1 = x < w - 1 ? x + 1 : x;
      out[y * w + x] = (
        src[y0 * w + x0] + 2 * src[y0 * w + x] + src[y0 * w + x1] +
        2 * src[y * w + x0] + 4 * src[y * w + x] + 2 * src[y * w + x1] +
        src[y1 * w + x0] + 2 * src[y1 * w + x] + src[y1 * w + x1]
      ) / 16;
    }
  }
  return out;
}

/** RGBA-Pixel in drei Farbebenen (R, G, B hintereinander) umwandeln. */
export function toPlanar(rgba, w, h, out = new Float32Array(3 * w * h)) {
  const n = w * h;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    out[i] = rgba[j]; out[n + i] = rgba[j + 1]; out[2 * n + i] = rgba[j + 2];
  }
  return out;
}

/** blur3 auf jede Ebene eines Bildes mit `c` Ebenen anwenden. */
export function blurPlanes(src, w, h, c, out = new Float32Array(src.length)) {
  const n = w * h;
  for (let k = 0; k < c; k++) blur3(src.subarray(k * n, (k + 1) * n), w, h, out.subarray(k * n, (k + 1) * n));
  return out;
}

/**
 * Maske der Bildpunkte, die überwacht werden: alles innerhalb von
 * `radiusMm` um die Boardmitte (etwas mehr als das Board, damit auch
 * Würfe knapp daneben erkannt werden).
 */
export function boardMask(toBoard, w, h, radiusMm = 200) {
  const m = new Uint8Array(w * h);
  let count = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = applyH(toBoard, x + 0.5, y + 0.5);
      if (Number.isFinite(p.x) && Math.hypot(p.x, p.y) <= radiusMm) { m[y * w + x] = 1; count++; }
    }
  }
  return { mask: m, count };
}

function meanIn(a, mask, offset) {
  let sum = 0, n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) { sum += a[offset + i]; n++; }
  return n ? sum / n : 0;
}

/**
 * Unterschiedsmaske zwischen zwei Bildern mit `c` Farbebenen (1 = grau,
 * 3 = RGB). Ein Pixel gilt als geändert, wenn sich eine Ebene um mehr als
 * `threshold` unterscheidet. Helligkeitsschwankungen der Kamera
 * (Belichtung) werden vorher je Ebene ausgeglichen.
 */
export function diffMask(cur, ref, roi, threshold, c = 1, out = new Uint8Array(roi.length), skipShadows = false, shadowSpread = 0.14) {
  const n = roi.length;
  const gains = [];
  for (let k = 0; k < c; k++) {
    const mc = meanIn(cur, roi, k * n), mr = meanIn(ref, roi, k * n);
    gains.push(mc > 1 ? mr / mc : 1);
  }
  let count = 0;
  for (let i = 0; i < n; i++) {
    let on = 0;
    if (roi[i]) {
      for (let k = 0; k < c; k++) {
        if (Math.abs(cur[k * n + i] * gains[k] - ref[k * n + i]) > threshold) { on = 1; break; }
      }
      if (on && skipShadows && c === 3 && isShadow(cur, ref, gains, n, i, shadowSpread)) on = 0;
    }
    out[i] = on;
    count += on;
  }
  return { mask: out, count };
}

/**
 * Schatten erkennen: Ein Schatten macht den Untergrund in allen Farben um
 * denselben Faktor dunkler (Farbton bleibt), ein Dart dagegen hat eine
 * eigene Farbe.
 */
function isShadow(cur, ref, gains, n, i, maxSpread = 0.14) {
  let lo = Infinity, hi = -Infinity, sum = 0;
  for (let k = 0; k < 3; k++) {
    const r = ref[k * n + i];
    if (r < 35) return false; // auf Schwarz lässt sich das nicht unterscheiden
    const q = (cur[k * n + i] * gains[k]) / r;
    if (q < lo) lo = q;
    if (q > hi) hi = q;
    sum += q;
  }
  const mean = sum / 3;
  return mean > 0.25 && mean < 0.92 && (hi - lo) / mean < maxSpread;
}

/**
 * Zusammenhängende Flecken der Maske. Kleine Lücken (z. B. dünner Schaft)
 * werden überbrückt, indem die Maske für die Suche um `bridge` Pixel
 * verbreitert wird. Gezählt werden nur die echten Pixel.
 */
export function components(mask, w, h, bridge = 2) {
  const grown = bridge > 0 ? dilate(mask, w, h, bridge) : mask;
  const label = new Int32Array(w * h).fill(-1);
  const comps = [];
  const stack = [];
  for (let start = 0; start < w * h; start++) {
    if (!grown[start] || label[start] >= 0) continue;
    const id = comps.length;
    const pixels = [];
    label[start] = id;
    stack.push(start);
    while (stack.length) {
      const p = stack.pop();
      if (mask[p]) pixels.push(p);
      const x = p % w, y = (p - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (grown[q] && label[q] < 0) { label[q] = id; stack.push(q); }
        }
      }
    }
    if (pixels.length) comps.push({ pixels, area: pixels.length });
  }
  comps.sort((a, b) => b.area - a.area);
  return comps;
}

function dilate(mask, w, h, r) {
  // Getrennt in x und y, damit es schnell bleibt.
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    for (let x = 0; x < w; x++) { if (mask[y * w + x]) last = x; if (x - last <= r) tmp[y * w + x] = 1; }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) { if (mask[y * w + x]) last = x; if (last - x <= r) tmp[y * w + x] = 1; }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) { if (tmp[y * w + x]) last = y; if (y - last <= r) out[y * w + x] = 1; }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) { if (tmp[y * w + x]) last = y; if (last - y <= r) out[y * w + x] = 1; }
  }
  return out;
}

/**
 * Spitze eines Dart-Flecks finden. Der Fleck wird entlang seiner Hauptachse
 * betrachtet: am einen Ende sitzt das breite Flight, am anderen die schmale
 * Spitze. Gibt Bildpunkt der Spitze, Länge, Schlankheit und Sicherheit zurück.
 */
export function findTip(pixels, w) {
  const n = pixels.length;
  let mx = 0, my = 0;
  for (const p of pixels) { mx += p % w; my += Math.floor(p / w); }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pixels) {
    const dx = (p % w) - mx, dy = Math.floor(p / w) - my;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  sxx /= n; syy /= n; sxy /= n;
  const tr = sxx + syy, det = sxx * syy - sxy * sxy;
  const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
  const l1 = tr / 2 + disc, l2 = Math.max(1e-6, tr / 2 - disc);
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ux = Math.cos(ang), uy = Math.sin(ang);

  const ts = new Float32Array(n), ss = new Float32Array(n);
  let tmin = Infinity, tmax = -Infinity;
  for (let i = 0; i < n; i++) {
    const dx = (pixels[i] % w) - mx, dy = Math.floor(pixels[i] / w) - my;
    ts[i] = dx * ux + dy * uy;
    ss[i] = -dx * uy + dy * ux;
    if (ts[i] < tmin) tmin = ts[i];
    if (ts[i] > tmax) tmax = ts[i];
  }
  const len = tmax - tmin;
  // Masse und Breite im vorderen und hinteren Drittel vergleichen.
  const cut = len / 3;
  const ends = [{ m: 0, s2: 0, s: 0 }, { m: 0, s2: 0, s: 0 }];
  for (let i = 0; i < n; i++) {
    const e = ts[i] <= tmin + cut ? ends[0] : ts[i] >= tmax - cut ? ends[1] : null;
    if (!e) continue;
    e.m++; e.s += ss[i]; e.s2 += ss[i] * ss[i];
  }
  const spread = (e) => (e.m ? Math.sqrt(Math.max(0, e.s2 / e.m - (e.s / e.m) ** 2)) : 0);
  const weight = (e) => e.m * (1 + spread(e));
  const w0 = weight(ends[0]), w1 = weight(ends[1]);
  const tipAtMin = w0 <= w1;
  const asym = Math.abs(w0 - w1) / Math.max(1, w0 + w1);

  // Spitze = Mittel der äußersten Pixel am schmalen Ende.
  const edge = Math.max(1, len * 0.04);
  let tx = 0, ty = 0, k = 0;
  for (let i = 0; i < n; i++) {
    const inEdge = tipAtMin ? ts[i] <= tmin + edge : ts[i] >= tmax - edge;
    if (!inEdge) continue;
    tx += pixels[i] % w; ty += Math.floor(pixels[i] / w); k++;
  }
  return {
    x: tx / k + 0.5,
    y: ty / k + 0.5,
    cx: mx + 0.5,
    cy: my + 0.5,
    axis: { x: ux, y: uy },
    tail: { x: mx + ux * (tipAtMin ? tmax : tmin) + 0.5, y: my + uy * (tipAtMin ? tmax : tmin) + 0.5 },
    length: len,
    elongation: Math.sqrt(l1 / l2),
    asymmetry: asym,
  };
}

/**
 * Fügt dem größten Fleck alle Flecken hinzu, die höchstens `gap` Pixel
 * entfernt liegen. Ein Dart zerfällt oft in Stücke, wenn Teile davon dem
 * Board-Hintergrund ähneln (z. B. Schaft vor schwarzem Feld).
 */
export function groupAroundLargest(comps, w, gap, minArea = 3) {
  if (!comps.length) return null;
  const box = (c) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of c.pixels) {
      const x = p % w, y = (p - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return { x0, y0, x1, y1 };
  };
  const g = { pixels: comps[0].pixels.slice(), b: box(comps[0]) };
  const rest = comps.slice(1).filter((c) => c.area >= minArea).map((c) => ({ c, b: box(c) }));
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = rest.length - 1; i >= 0; i--) {
      const { c, b } = rest[i];
      const dx = Math.max(0, b.x0 - g.b.x1, g.b.x0 - b.x1);
      const dy = Math.max(0, b.y0 - g.b.y1, g.b.y0 - b.y1);
      if (Math.hypot(dx, dy) > gap) continue;
      for (const p of c.pixels) g.pixels.push(p);
      g.b = { x0: Math.min(g.b.x0, b.x0), y0: Math.min(g.b.y0, b.y0), x1: Math.max(g.b.x1, b.x1), y1: Math.max(g.b.y1, b.y1) };
      rest.splice(i, 1);
      changed = true;
    }
  }
  return { pixels: g.pixels, area: g.pixels.length };
}

/**
 * Spitze finden, wenn bekannt ist, in welche Richtung Darts im Bild zeigen
 * (dir = Einheitsvektor von der Spitze zum Flight): die Spitze ist das
 * Ende des Flecks, das am weitesten entgegen dieser Richtung liegt.
 */
export function findTipAlong(pixels, w, dir, line = null) {
  let tmin = Infinity, tmax = -Infinity;
  const n = pixels.length;
  const ts = new Float32Array(n);
  // Mit `line` (Mittelpunkt cx/cy) zählen nur Pixel nahe der Achse: die Spitze
  // liegt auf der Mittellinie des Darts, abstehende Flights oder Schatten nicht.
  let band = Infinity;
  if (line) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = pixels[i] % w, y = (pixels[i] - x) / w;
      const t = x * dir.x + y * dir.y;
      if (t < lo) lo = t; if (t > hi) hi = t;
    }
    band = Math.max(2, (hi - lo) * 0.06);
  }
  for (let i = 0; i < n; i++) {
    const x = pixels[i] % w, y = (pixels[i] - x) / w;
    if (line && Math.abs(-(x + 0.5 - line.cx) * dir.y + (y + 0.5 - line.cy) * dir.x) > band) { ts[i] = Infinity; continue; }
    ts[i] = x * dir.x + y * dir.y;
    if (ts[i] < tmin) tmin = ts[i];
    if (ts[i] > tmax) tmax = ts[i];
  }
  const edge = Math.max(1.5, (tmax - tmin) * 0.03);
  let tx = 0, ty = 0, k = 0;
  for (let i = 0; i < n; i++) {
    if (ts[i] > tmin + edge) continue;
    const x = pixels[i] % w;
    tx += x; ty += (pixels[i] - x) / w; k++;
  }
  return { x: tx / k + 0.5, y: ty / k + 0.5, length: tmax - tmin };
}

/**
 * Spitze verfeinern: Vom gefundenen Ende weiter entlang der Dart-Achse
 * gehen, solange sich das Bild noch (schwächer) vom Referenzbild
 * unterscheidet. So wird die dünne Stahlspitze mitgenommen, die beim
 * normalen Schwellwert oft verloren geht.
 */
export function refineTip(cur, ref, w, h, c, tip, dir, threshold, maxWalk, darkLimit = 70, darkThreshold = 9) {
  const n = w * h;
  // Auf dunklem Untergrund (schwarze Felder) ist die Stahlspitze kaum zu
  // sehen: dort reicht ein kleiner Unterschied. Auf hellem Untergrund gilt
  // der normale Schwellwert, und Schatten (gleichmäßig dunkler) zählen nicht.
  const hit = (x, y) => {
    for (const o of [-1, 0, 1]) {
      const px = Math.round(x - dir.y * o - 0.5), py = Math.round(y + dir.x * o - 0.5);
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      const i = py * w + px;
      let lum = 0, d = 0, lo = Infinity, hi = -Infinity, sum = 0;
      for (let k = 0; k < c; k++) {
        const r = ref[k * n + i], v = cur[k * n + i];
        lum += r / c;
        d = Math.max(d, Math.abs(v - r));
        const q = v / Math.max(1, r);
        lo = Math.min(lo, q); hi = Math.max(hi, q); sum += q;
      }
      if (lum < darkLimit) { if (d > darkThreshold) return true; continue; }
      const mean = sum / c;
      const shadow = c === 3 && mean < 0.92 && (hi - lo) / mean < 0.2;
      if (d > threshold && !shadow) return true;
    }
    return false;
  };
  let good = 0, miss = 0;
  for (let s = 0.5; s <= maxWalk; s += 0.5) {
    if (hit(tip.x - dir.x * s, tip.y - dir.y * s)) { good = s; miss = 0; }
    else if (++miss > 4) break;
  }
  return { x: tip.x - dir.x * good, y: tip.y - dir.y * good };
}

// ---------- Erkennung über mehrere Bilder ----------

export const DEFAULTS = {
  threshold: 24, // Unterschied (0–255) je Farbebene, ab dem ein Pixel als geändert gilt
  stableMs: 450, // so lange muss das Bild ruhig sein, bevor ausgewertet wird
  motionPixels: 0.002, // Anteil bewegter Pixel, unter dem das Bild als ruhig gilt
  minDartPixels: 12, // kleinere Änderungen sind Rauschen (Pixel) …
  minDartShare: 0.0008, // … bzw. Anteil der Boardfläche, je nachdem was größer ist
  settleMs: 1500, // nach dem Ziehen der Darts so lange warten, bis Belichtung wieder ruhig ist
  maxDartShare: 0.06, // größere Änderungen sind Hand/Person (Anteil der Boardfläche)
  minElongation: 1.8, // ein Dart ist länglich
  // Kurzer Fleck trotzdem melden (info.compact): von unten gefilmte Darts oben
  // am Board wirken verkürzt. Die Kamera prüft ihn dann mit dem KI-Netz.
  acceptCompact: false,
  groupGap: 10, // Pixelabstand, bis zu dem Teilstücke zum selben Dart gezählt werden
  channels: 1, // 1 = Graubild, 3 = Farbebenen
  shadowSpread: 0.14, // wie gleichmäßig ein Schatten die Farben abdunkelt
  ownAxis: true, // Spitze entlang der eigenen Achse des Flecks suchen
  refineTip: true, // Spitze entlang der Achse nachverfolgen, auf schwarzen Feldern mit kleinerem Schwellwert
  darkLimit: 70,
  darkThreshold: 13,
  direction: null, // (x, y) -> Richtung Spitze->Flight im Bild, sonst Schätzung über die Form
};

/**
 * Zustandsautomat über die Kamerabilder. process() bekommt ein Bild
 * (Graubild oder Farbebenen) und die Zeit in ms und liefert ggf. ein Ereignis:
 *   { type: 'dart', tip, info }    neuer Dart erkannt
 *   { type: 'reset', reason }      Board hat sich stark verändert (Darts gezogen)
 *   { type: 'ignored', reason }    Änderung war kein Dart
 */
export class DartDetector {
  constructor(w, h, roi, opts = {}) {
    this.w = w; this.h = h;
    this.roi = roi.mask; this.roiCount = roi.count;
    this.o = { ...DEFAULTS, ...opts };
    this.ref = null; // Referenzbild (Board ohne den nächsten Dart)
    this.prev = null;
    this.changing = false;
    this.peak = 0;
    this.quietSince = 0;
    this.settleUntil = 0;
    this.lastDiff = null; // für die Anzeige
    this.lastGroup = null;
    this.status = 'start';
  }

  setOptions(opts) { Object.assign(this.o, opts); }

  /** Referenz auf das aktuelle Bild setzen (z. B. nach Darts ziehen). */
  resetReference(img) {
    this.ref = Float32Array.from(img);
    this.changing = false;
    this.peak = 0;
  }

  diff(a, b, skipShadows = false) {
    return diffMask(a, b, this.roi, this.o.threshold, this.o.channels, undefined, skipShadows, this.o.shadowSpread);
  }

  process(img, now) {
    const { w, h, o } = this;
    if (!this.ref || this.ref.length !== img.length) {
      this.ref = Float32Array.from(img);
      this.prev = Float32Array.from(img);
      this.status = 'bereit';
      return null;
    }
    const motion = this.diff(img, this.prev).count / this.roiCount;
    this.prev.set(img);
    const minDart = Math.max(o.minDartPixels, o.minDartShare * this.roiCount);

    // Nach dem Ziehen: Kamera regelt Belichtung nach, Referenz mitführen.
    if (now < this.settleUntil) {
      if (motion > o.motionPixels) this.settleUntil = now + o.settleMs;
      this.ref.set(img);
      this.changing = false;
      this.status = 'Bewegung';
      return null;
    }

    if (motion > o.motionPixels) {
      if (!this.changing) this.peak = 0;
      this.changing = true;
      this.quietSince = now;
      // Größte Abweichung während der Bewegung merken: eine Hand vor dem
      // Board (Darts ziehen) ist viel größer als ein fliegender Dart.
      const big = this.diff(img, this.ref).count;
      if (big > this.peak) this.peak = big;
      this.status = 'Bewegung';
      return null;
    }
    if (!this.changing) {
      const d = this.diff(img, this.ref);
      if (d.count < minDart) {
        // Ruhiges Bild ohne Ereignis: Referenz langsam an Lichtänderungen anpassen.
        for (let i = 0; i < img.length; i++) this.ref[i] = this.ref[i] * 0.9 + img[i] * 0.1;
      } else {
        // Änderung ohne sichtbare Bewegung (Dart zwischen zwei Bildern gelandet).
        this.changing = true;
        this.peak = d.count;
        this.quietSince = now;
      }
      this.status = 'bereit';
      return null;
    }
    if (now - this.quietSince < o.stableMs) { this.status = 'wartet auf Ruhe'; return null; }

    // Bild ist wieder ruhig: Änderung gegenüber der Referenz auswerten.
    this.status = 'bereit';
    const limit = o.maxDartShare * this.roiCount;
    const d = this.diff(img, this.ref, this.o.channels === 3);
    this.lastDiff = d.mask;
    this.lastGroup = null;
    if (d.count > limit || this.peak > limit) {
      this.resetReference(img);
      this.settleUntil = now + o.settleMs;
      return { type: 'reset', reason: 'große Änderung' };
    }
    this.changing = false;
    if (d.count < minDart) return { type: 'ignored', reason: 'keine Änderung' };
    const group = groupAroundLargest(components(d.mask, w, h, 2), w, o.groupGap);
    if (!group || group.area < minDart) return { type: 'ignored', reason: 'nur Rauschen' };
    this.lastGroup = group.pixels;
    const shape = findTip(group.pixels, w);
    if (shape.elongation < o.minElongation) {
      // Kein länglicher Fleck: neue Referenz, damit es nicht hängen bleibt.
      this.resetReference(img);
      if (o.acceptCompact) {
        // Ohne Achse keine Spitze: Mitte melden, das Netz sucht die Spitze.
        // dir: erwartete Richtung Spitze -> Flight aus der Kalibrierung (für jede Kamera-Position).
        const dir = o.direction ? o.direction(shape.cx, shape.cy) : null;
        return { type: 'dart', tip: { x: shape.cx, y: shape.cy }, info: { ...shape, area: group.area, method: 'kurz', compact: true, dir } };
      }
      return { type: 'ignored', reason: 'kein länglicher Fleck', info: shape };
    }
    let tip = { x: shape.x, y: shape.y };
    let method = 'form';
    const dir = o.direction ? o.direction(shape.x, shape.y) : null;
    if (dir) {
      // Eigene Achse des Flecks nehmen (genauer), aber so ausrichten, dass sie
      // zur erwarteten Dart-Richtung passt. Weicht sie stark ab, gilt die Erwartung.
      let ax = shape.axis;
      const cos = ax.x * dir.x + ax.y * dir.y;
      if (cos < 0) ax = { x: -ax.x, y: -ax.y };
      const useOwn = o.ownAxis && Math.abs(cos) > Math.cos(35 * Math.PI / 180);
      const axisDir = useOwn ? ax : dir;
      const along = findTipAlong(group.pixels, w, axisDir, useOwn ? shape : null);
      tip = { x: along.x, y: along.y };
      if (o.refineTip) tip = refineTip(img, this.ref, w, h, o.channels, tip, axisDir, o.threshold, along.length * 0.4, o.darkLimit, o.darkThreshold);
      method = useOwn ? 'achse' : 'richtung';
    }
    this.resetReference(img);
    return { type: 'dart', tip, info: { ...shape, area: group.area, method } };
  }
}
