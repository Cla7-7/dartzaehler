import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickTip, tipWindow, setBoardSize, NET_SIZE, WIN_PER_BOARD } from '../tipnet.js';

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

test('pickTip lässt Spitzen schon steckender Darts aus', () => {
  const n = 2;
  const cols = [
    [320, 320, 16, 16, 0.9], // alter Dart
    [340, 330, 16, 16, 0.6], // neuer Dart daneben
  ];
  const data = new Float32Array(5 * n);
  cols.forEach((c, i) => c.forEach((v, r) => { data[r * n + i] = v; }));
  assert.equal(pickTip(data, n, 320, 320, 60).x, 320);
  const t = pickTip(data, n, 320, 320, 60, 0.2, [{ x: 322, y: 319 }], 10);
  assert.equal(t.x, 340);
  assert.equal(pickTip(data, n, 320, 320, 60, 0.7, [{ x: 322, y: 319 }], 10), null);
});

test('pickTip mit Richtung: nur Spitzen in Dart-Richtung', () => {
  const n = 2;
  const cols = [
    [320, 200, 16, 16, 0.9], // oberhalb, falsche Richtung
    [320, 450, 16, 16, 0.5], // unterhalb = erwartete Richtung
  ];
  const data = new Float32Array(5 * n);
  cols.forEach((c, i) => c.forEach((v, r) => { data[r * n + i] = v; }));
  assert.equal(pickTip(data, n, 320, 320, 200).y, 200);
  const t = pickTip(data, n, 320, 320, 200, 0.2, [], 0, { x: 0, y: 1, minCos: 0.95, near: 10 });
  assert.equal(t.y, 450);
});

test('pickTip überspringt Spitzen, die schon vor dem Wurf da waren', () => {
  const n = 2;
  // Spalten cx, cy, w, h, score: alter Dart (sicherer) und neuer Dart
  const cols = [[320, 320, 16, 16, 0.9], [340, 330, 16, 16, 0.6]];
  const data = new Float32Array(5 * n);
  cols.forEach((c, i) => c.forEach((v, j) => { data[j * n + i] = v; }));
  assert.equal(pickTip(data, n, 320, 320, 100).x, 320);
  const t = pickTip(data, n, 320, 320, 100, 0.2, [], 0, null, [{ x: 321, y: 319 }], 8);
  assert.equal(t.x, 340);
});

test('listTips liefert alle Kandidaten, stärkste zuerst', async () => {
  const { listTips } = await import('../tipnet.js');
  const n = 3;
  const cols = [[100, 100, 8, 8, 0.4], [300, 300, 8, 8, 0.8], [600, 600, 8, 8, 0.9]];
  const data = new Float32Array(5 * n);
  cols.forEach((c, i) => c.forEach((v, j) => { data[j * n + i] = v; }));
  assert.deepEqual(listTips(data, n, 320, 320, 320, 0.3).map((t) => t.x), [300, 100]);
});

test('Fenster wächst mit dem Board, nicht mit dem Video', () => {
  // Kleines Board im 4K-Bild (Fabians Aufbau 17.12.): kleineres Fenster, mehr Pixel je Dart.
  assert.equal(tipWindow(2160, 3840, 1000, 600, 646).side, WIN_PER_BOARD * 646);
  // Großes Board: Fenster etwa wie früher.
  assert.ok(Math.abs(tipWindow(2160, 3840, 1000, 600, 880).side - 1920) < 100);
  // Grenzen: nie kleiner als der Netz-Eingang, nie größer als das Video.
  assert.equal(tipWindow(1080, 1920, 0, 0, 100).side, NET_SIZE);
  assert.equal(tipWindow(1080, 1920, 0, 0, 2000).side, 1920);
  // Ohne Board-Größe: altes festes Fenster.
  setBoardSize(646);
  assert.equal(tipWindow(2160, 3840, 0, 0).side, WIN_PER_BOARD * 646);
  setBoardSize(0);
  assert.equal(tipWindow(2160, 3840, 0, 0).side, 1920);
});

test('Spitzen-Netz: die geladene Datei liegt im Repo und steht in models/README.md', async () => {
  const { TIP_FILE } = await import('../tipnet.js');
  const fs = await import('node:fs');
  const dir = new URL('../models/', import.meta.url);
  assert.ok(fs.existsSync(new URL(TIP_FILE, dir)), TIP_FILE);
  assert.ok(fs.readFileSync(new URL('README.md', dir), 'utf8').includes(TIP_FILE));
});

test('Mehrere Kerne nur mit Cross-Origin-Isolation (Version 53)', async () => {
  const { ortThreads } = await import('../tipnet.js');
  assert.equal(ortThreads(false, 6), 1);
  assert.equal(ortThreads(true, 6), 4);
  assert.equal(ortThreads(true, 2), 2);
  assert.equal(ortThreads(true, 0), 1);
});
