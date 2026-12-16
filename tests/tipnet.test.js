import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickTip, tipWindow, NET_SIZE } from '../tipnet.js';

test('Fenster entspricht dem 1280er Maßstab', () => {
  const w = tipWindow(1080, 1920, 500, 900);
  assert.equal(w.side, 960); // 640 Netzpixel = 960 Videopixel bei 1920er Video
  assert.equal(w.x, 20);
  assert.equal(w.y, 420);
  assert.equal(NET_SIZE, 640);
});

test('pickTip nimmt die sicherste Spitze im Umkreis', () => {
  const n = 4;
  // Spalten: cx, cy, w, h, score (Layout 5 x n)
  const cols = [
    [320, 320, 16, 16, 0.5],
    [330, 325, 16, 16, 0.7],
    [600, 600, 16, 16, 0.9], // zu weit weg
    [300, 300, 16, 16, 0.1], // zu unsicher
  ];
  const data = new Float32Array(5 * n);
  cols.forEach((c, i) => c.forEach((v, r) => { data[r * n + i] = v; }));
  const t = pickTip(data, n, 320, 320, 60);
  assert.equal(t.x, 330);
  assert.equal(t.y, 325);
  assert.ok(Math.abs(t.score - 0.7) < 1e-6);
  assert.equal(pickTip(data, n, 0, 0, 10), null);
});
