// Lagekontrolle: Hat sich das Handy bewegt, seit kalibriert wurde?
//
// Beim Kalibrieren wird ein kleiner "Abdruck" vom Board gespeichert
// (Kantenbild eines verkleinerten Graubilds rund ums Board). Später wird
// dasselbe Stück neu aufgenommen und gesucht, um wie viele Pixel es sich
// verschoben hat. Stecken nur Darts im Board, bleibt der Abdruck an seiner
// Stelle; wurde das Handy weggenommen und wieder hingestellt, verschiebt
// oder verdreht sich alles, dann muss neu kalibriert werden.
//
// Reines JavaScript ohne DOM (Tests in tests/drift.test.js).

import { applyH } from './vision.js';

export const PRINT_SIZE = 128; // Breite des Abdrucks in Pixeln
export const PRINT_MARGIN = 10; // so weit (Abdruck-Pixel) wird in jede Richtung gesucht

/**
 * Bildausschnitt rund ums Board (Radius in mm) in Videopixeln, plus Rand für
 * die Suche. Ergebnis: { x0, y0, cw, ch, sw, sh } mit sw x sh = Größe des
 * verkleinerten Ausschnitts inklusive Rand.
 */
export function printRegion(toImage, vw, vh, radius = 200) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let a = 0; a < 36; a++) {
    const t = (a / 36) * 2 * Math.PI;
    const p = applyH(toImage, radius * Math.sin(t), radius * Math.cos(t));
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  const k = PRINT_SIZE / (x1 - x0); // Abdruck-Pixel je Videopixel
  const m = PRINT_MARGIN / k;
  const rx0 = Math.max(0, x0 - m), ry0 = Math.max(0, y0 - m);
  const rx1 = Math.min(vw, x1 + m), ry1 = Math.min(vh, y1 + m);
  const cw = rx1 - rx0, ch = ry1 - ry0;
  return { x0: rx0, y0: ry0, cw, ch, sw: Math.max(8, Math.round(cw * k)), sh: Math.max(8, Math.round(ch * k)) };
}

/** RGBA -> Kantenstärke (Betrag des Gradienten) eines Graubilds. */
export function edges(rgba, w, h) {
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * rgba[4 * i] + 0.587 * rgba[4 * i + 1] + 0.114 * rgba[4 * i + 2];
  const e = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = g[i + 1] - g[i - 1], gy = g[i + w] - g[i - w];
      e[i] = Math.sqrt(gx * gx + gy * gy);
    }
  }
  return e;
}

/** Normierte Korrelation zweier Kantenbilder, b um (dx, dy) verschoben, im inneren Bereich. */
function ncc(a, b, w, h, dx, dy, m) {
  let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
  for (let y = m; y < h - m; y++) {
    for (let x = m; x < w - m; x++) {
      const va = a[y * w + x], vb = b[(y + dy) * w + x + dx];
      sa += va; sb += vb; saa += va * va; sbb += vb * vb; sab += va * vb; n++;
    }
  }
  const cov = sab - (sa * sb) / n;
  const den = Math.sqrt((saa - (sa * sa) / n) * (sbb - (sb * sb) / n));
  return den > 0 ? cov / den : 0;
}

/**
 * Wo liegt der Abdruck ref im neuen Kantenbild cur (beide w x h)?
 * Ergebnis: { dx, dy, best, still } – Verschiebung in Abdruck-Pixeln, beste
 * Korrelation und Korrelation ohne Verschiebung.
 */
export function matchShift(ref, cur, w, h, m = PRINT_MARGIN) {
  const mm = Math.min(m, Math.floor((Math.min(w, h) - 4) / 2));
  const still = ncc(ref, cur, w, h, 0, 0, mm);
  let best = still, bx = 0, by = 0;
  // Grob in Zweierschritten, dann fein um den besten Punkt.
  for (let dy = -mm; dy <= mm; dy += 2) {
    for (let dx = -mm; dx <= mm; dx += 2) {
      const c = ncc(ref, cur, w, h, dx, dy, mm);
      if (c > best) { best = c; bx = dx; by = dy; }
    }
  }
  const cx = bx, cy = by;
  for (let dy = cy - 1; dy <= cy + 1; dy++) {
    for (let dx = cx - 1; dx <= cx + 1; dx++) {
      if (Math.abs(dx) > mm || Math.abs(dy) > mm) continue;
      const c = ncc(ref, cur, w, h, dx, dy, mm);
      if (c > best) { best = c; bx = dx; by = dy; }
    }
  }
  return { dx: bx, dy: by, best, still };
}

/**
 * Hat sich die Kamera bewegt? Verschoben = Abdruck sitzt woanders;
 * unbekannt = passt nirgends gut (verdreht, verdeckt, ganz woanders).
 */
export function hasMoved(m) {
  if (m.still < 0.55) return true;
  return Math.hypot(m.dx, m.dy) >= 2 && m.best - m.still > 0.05;
}
