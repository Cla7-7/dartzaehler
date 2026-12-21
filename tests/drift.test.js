import test from 'node:test';
import assert from 'node:assert/strict';
import { printRegion, edges, matchShift, hasMoved } from '../drift.js';
import { W, H, camera, renderBoard, drawDart, drawHand } from './synth.js';

/** Graubild -> RGBA und den Abdruck-Ausschnitt daraus (einfaches Verkleinern). */
function print(gray, region) {
  const out = new Uint8ClampedArray(region.sw * region.sh * 4);
  const kx = region.cw / region.sw, ky = region.ch / region.sh;
  for (let y = 0; y < region.sh; y++) {
    for (let x = 0; x < region.sw; x++) {
      let sum = 0, n = 0;
      for (let yy = Math.floor(region.y0 + y * ky); yy < Math.floor(region.y0 + (y + 1) * ky); yy++) {
        for (let xx = Math.floor(region.x0 + x * kx); xx < Math.floor(region.x0 + (x + 1) * kx); xx++) {
          if (xx >= 0 && yy >= 0 && xx < W && yy < H) { sum += gray[yy * W + xx]; n++; }
        }
      }
      const o = 4 * (y * region.sw + x);
      out[o] = out[o + 1] = out[o + 2] = n ? sum / n : 0;
      out[o + 3] = 255;
    }
  }
  return edges(out, region.sw, region.sh);
}

const cam = camera();
const region = printRegion(cam.toImage, W, H);
const board = renderBoard(cam);
const ref = print(board, region);

test('Lage: gleiches Bild ist nicht bewegt', () => {
  const m = matchShift(ref, print(board, region), region.sw, region.sh);
  assert.equal(m.dx, 0); assert.equal(m.dy, 0);
  assert.ok(!hasMoved(m));
});

test('Lage: Darts im Board lösen nichts aus', () => {
  const img = Float32Array.from(board);
  drawDart(img, { x: 250, y: 120 }, { x: 0.3, y: 0.95 }, 60);
  drawDart(img, { x: 270, y: 200 }, { x: 0.2, y: 0.98 }, 60);
  drawDart(img, { x: 200, y: 170 }, { x: -0.1, y: 0.99 }, 60);
  const m = matchShift(ref, print(img, region), region.sw, region.sh);
  assert.ok(!hasMoved(m), JSON.stringify(m));
});

test('Lage: verschobenes Handy wird erkannt', () => {
  for (const [sx, sy] of [[8, 0], [0, -6], [5, 5]]) {
    const shifted = renderBoard(camera([
      { x: 262 + sx, y: 48 + sy }, { x: 392 + sx, y: 182 + sy }, { x: 250 + sx, y: 318 + sy }, { x: 118 + sx, y: 176 + sy },
    ]));
    const m = matchShift(ref, print(shifted, region), region.sw, region.sh);
    assert.ok(hasMoved(m), `${sx},${sy}: ${JSON.stringify(m)}`);
  }
});

test('Lage: ganz anderes Bild (Handy in der Hand) wird erkannt', () => {
  const wall = new Float32Array(W * H).fill(120);
  const m = matchShift(ref, print(wall, region), region.sw, region.sh);
  assert.ok(hasMoved(m));
});

test('Lage: jemand vor dem Board (Teil verdeckt) ist kein Bewegen (Version 55)', () => {
  // Board liegt etwa bei x 118–392, y 48–318; Arm/Körper verdeckt bis zur Hälfte.
  // Die letzten beiden lösten bis Version 54 „Kamera wurde bewegt“ aus.
  for (const [cx, cy, r] of [[255, 183, 80], [330, 250, 100], [180, 100, 150], [150, 183, 150]]) {
    const img = Float32Array.from(board);
    drawHand(img, cx, cy, r);
    drawDart(img, { x: 250, y: 120 }, { x: 0.3, y: 0.95 }, 60);
    const m = matchShift(ref, print(img, region), region.sw, region.sh);
    assert.ok(!hasMoved(m), `${cx},${cy},${r}: ${JSON.stringify(m)}`);
  }
});

test('Lage: verdrehtes Handy wird trotz Kacheln erkannt (Version 55)', () => {
  const turned = renderBoard(camera([
    { x: 300, y: 60 }, { x: 380, y: 230 }, { x: 210, y: 310 }, { x: 125, y: 140 },
  ]));
  const m = matchShift(ref, print(turned, region), region.sw, region.sh);
  assert.ok(hasMoved(m), JSON.stringify(m));
});

test('Lage: leicht verdrehtes Handy (ca. 2 % des Boards) wird erkannt (Version 55)', () => {
  const turned = renderBoard(camera([
    { x: 270, y: 49 }, { x: 391, y: 190 }, { x: 242, y: 317 }, { x: 119, y: 168 },
  ]));
  const m = matchShift(ref, print(turned, region), region.sw, region.sh);
  assert.ok(hasMoved(m), JSON.stringify(m));
});
