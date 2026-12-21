import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Reviewer, locateDart, sampleForTip, toVideo, fromVideo, mapPoint, rowLabel, rowSource } from '../review.js';
import { replay } from '../logic.js';

const game = (darts) => ({ startScore: 501, doubleOut: true, players: [{ name: 'Fabian' }, { name: 'Gast' }], darts });
const d = (seg, mult = 1) => ({ seg, mult });

test('locateDart: Aufnahme, Spieler und Dart-Nummer', () => {
  const g = game([d(20), d(20, 3), d(5), d(1), d(1)]);
  const st = replay(g);
  assert.deepEqual(locateDart(st, 1), { key: '0-0', player: 'Fabian', visitNo: 1, nr: 2, closed: true });
  // Zweiter Spieler, Aufnahme läuft noch
  assert.deepEqual(locateDart(st, 4), { key: '1-0', player: 'Gast', visitNo: 1, nr: 2, closed: false });
  assert.equal(locateDart(st, 9), null);
  const st2 = replay(game([d(20), d(20), d(20), d(1), d(1), d(1), d(19)]));
  assert.deepEqual(locateDart(st2, 6), { key: '0-1', player: 'Fabian', visitNo: 2, nr: 1, closed: false });
});

test('Umrechnung Bild <-> Kamerapixel', () => {
  const crop = { size: 640, box: { x: 1000, y: 500, side: 320 } };
  const board = { size: 900, box: { x: 600, y: 100, side: 1800 } };
  const p = { x: 320, y: 160 };
  const v = toVideo(crop, p);
  assert.deepEqual(v, { x: 1160, y: 580 });
  assert.deepEqual(fromVideo(crop, v), p);
  const b = mapPoint(crop, board, p);
  assert.deepEqual(b, { x: 280, y: 240 });
});

test('sampleForTip: Ausschnitt, wenn die Spitze drin liegt, sonst Board-Bild', () => {
  const boardView = { size: 900, box: { x: 600, y: 100, side: 1800 }, view: 'board', id: 'b' };
  const item = { id: 'c', size: 640, box: { x: 1000, y: 500, side: 320 }, boardView };
  const a = sampleForTip(item, { x: 1160, y: 580 });
  assert.equal(a.sample, item);
  assert.deepEqual(a.tip, { x: 320, y: 160 });
  const b = sampleForTip(item, { x: 700, y: 300 });
  assert.equal(b.sample, boardView);
  assert.deepEqual(b.tip, { x: 50, y: 100 });
  const manual = { id: 'm', view: 'board', size: 900, box: boardView.box };
  assert.equal(sampleForTip(manual, { x: 700, y: 300 }).sample, manual);
});

test('Liste zeigt die gezählte Zahl', () => {
  const r = { item: { guessLabel: '5', camName: '' }, loc: { label: 'T20' } };
  assert.equal(rowLabel(r), 'T20');
  assert.match(rowSource(r), /sah 5, gezählt T20/);
  assert.match(rowSource({ item: { manual: 'übersehen', guessLabel: '1' }, loc: null }), /von Hand/);
});

test('Zahl ändern: Feld unter der Markierung und Zahlenauswahl', async () => {
  const { fieldAtTip, pickerHTML } = await import('../review.js');
  const { CALIB_POINTS } = await import('../vision.js');
  // Kamerabild = Board in mm, um 500 px verschoben, y nach unten.
  const calib = CALIB_POINTS.map((p) => ({ x: 500 + p.x, y: 500 - p.y }));
  const t = (-36 * Math.PI) / 180; // 12 liegt links oben bei -36°
  const tip = { x: 500 + 130 * Math.sin(t), y: 500 - 130 * Math.cos(t) };
  assert.deepEqual(fieldAtTip(calib, tip), { seg: 12, mult: 1 });
  assert.deepEqual(fieldAtTip(calib, { x: 500, y: 500 }), { seg: 25, mult: 2 });
  assert.equal(fieldAtTip(null, tip), null);
  const html = pickerHTML(3);
  assert.ok(html.includes('data-rv-set="12,3"'));
  assert.ok(html.includes('data-rv-set="25,2"') && html.includes('data-rv-set="0,1"'));
});

test('startView: Ausschnitt startet vergrößert an der vermuteten Spitze, ohne schwarzen Rand', async () => {
  const { startView, START_ZOOM } = await import('../review.js');
  const view = { size: 400, box: { x: 1000, y: 500, side: 800 }, sample: {} };
  // Spitze in der Bildmitte -> zentriert
  const m = startView(view, { x: 1400, y: 900 });
  assert.equal(m.z, START_ZOOM);
  assert.equal(200 * m.z + m.ox, 200);
  assert.equal(200 * m.z + m.oy, 200);
  // Spitze am Rand -> Ansicht bleibt im Bild
  const e = startView(view, { x: 1000, y: 500 });
  assert.deepEqual([e.ox, e.oy], [0, 0]);
  const f = startView(view, { x: 1800, y: 1300 });
  assert.deepEqual([f.ox, f.oy], [400 - 400 * START_ZOOM, 400 - 400 * START_ZOOM]);
  // Ohne Vorschlag ungezoomt
  assert.deepEqual(startView(view, null), { z: 1, ox: 0, oy: 0 });
});

test('Zahl ändern geht bei jedem Dart, auch ohne Aufnahme im Spiel', () => {
  const rv = new Reviewer(() => {});
  const row = { item: { guessLabel: 'T9', camName: 'Kamera C' }, loc: null };
  rv.group = { rows: [row] };
  rv.setValue(0, { seg: 12, mult: 1 });
  assert.equal(rowLabel(row), '12');
  assert.deepEqual(row.relabel, { from: 'T9', to: '12' });
  assert.match(rowSource(row), /zählt nicht im Spiel/);
});
