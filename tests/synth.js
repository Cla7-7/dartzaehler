// Künstliches Kamerabild für Tests: ein schräg fotografiertes Dartboard,
// in das Darts "gesteckt" werden können.
import { SEGMENTS, RING, applyH, computeHomography, CALIB_POINTS, invertH } from '../vision.js';

export const W = 480;
export const H = 360;

// Wo die Kalibrierpunkte im Bild liegen (schräge Ansicht von links unten).
export const IMAGE_CALIB = [
  { x: 262, y: 48 }, { x: 392, y: 182 }, { x: 250, y: 318 }, { x: 118, y: 176 },
];

export function camera(imagePoints = IMAGE_CALIB) {
  const toImage = computeHomography(CALIB_POINTS, imagePoints);
  return { toImage, toBoard: invertH(toImage) };
}

// Pseudozufall mit Startwert, damit Tests reproduzierbar sind.
export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function boardShade(x, y) {
  const r = Math.hypot(x, y);
  if (r > 225) return 120; // Wand
  if (r > RING.doubleOut) return 30; // schwarzer Rand mit Zahlen
  if (r <= RING.bull) return 80; // rot
  if (r <= RING.outerBull) return 100; // grün
  const deg = (Math.atan2(x, y) * 180 / Math.PI + 360 + 9) % 360;
  const idx = Math.floor(deg / 18) % 20;
  const dark = idx % 2 === 0; // 20 ist schwarz
  if ((r >= RING.tripleIn && r <= RING.tripleOut) || r >= RING.doubleIn) return dark ? 80 : 100;
  return dark ? 28 : 210;
}

/** Leeres Board als Graubild (2x2-Überabtastung). */
export function renderBoard(cam) {
  const img = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const p = applyH(cam.toBoard, x + ox, y + oy);
        s += boardShade(p.x, p.y);
      }
      img[y * W + x] = s / 4;
    }
  }
  return img;
}

/**
 * Dart einzeichnen. tip = Bildpunkt der Spitze, dir = Richtung zum Flight
 * (Einheitsvektor), len = Länge in Pixeln.
 */
export function drawDart(img, tip, dir, len, shades = { barrel: 160, flight: 235 }, w = W, h = H) {
  const halfWidth = (t) => {
    const f = t / len;
    if (f < 0.08) return 0.6; // Spitze
    if (f < 0.4) return 2.0; // Barrel
    if (f < 0.68) return 1.0; // Schaft
    return 4.5; // Flight
  };
  const shade = (t) => (t / len < 0.68 ? shades.barrel : shades.flight);
  const x0 = Math.floor(Math.min(tip.x, tip.x + dir.x * len) - 6);
  const x1 = Math.ceil(Math.max(tip.x, tip.x + dir.x * len) + 6);
  const y0 = Math.floor(Math.min(tip.y, tip.y + dir.y * len) - 6);
  const y1 = Math.ceil(Math.max(tip.y, tip.y + dir.y * len) + 6);
  for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(w - 1, x1); x++) {
      const px = x + 0.5 - tip.x, py = y + 0.5 - tip.y;
      const t = px * dir.x + py * dir.y;
      if (t < 0 || t > len) continue;
      const d = Math.abs(-px * dir.y + py * dir.x);
      const a = Math.max(0, Math.min(1, halfWidth(t) + 0.5 - d));
      if (a > 0) img[y * w + x] = img[y * w + x] * (1 - a) + shade(t) * a;
    }
  }
}

export function withNoise(img, rand, amp = 3) {
  const out = new Float32Array(img.length);
  for (let i = 0; i < img.length; i++) out[i] = img[i] + (rand() - 0.5) * 2 * amp;
  return out;
}

/** Hand/Arm vor dem Board (großer heller Fleck). */
export function drawHand(img, cx, cy, r) {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (Math.hypot(x - cx, y - cy) < r) img[y * W + x] = 180;
  }
}

export function toImagePoint(cam, bx, by) {
  return applyH(cam.toImage, bx, by);
}
