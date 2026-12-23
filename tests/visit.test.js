import test from 'node:test';
import assert from 'node:assert/strict';
import { VisitGuard, looksEmpty, OLD_SPOT_PX, BOARD_HITS_MAX, PULL_QUIET_MS, EMPTY_RECHECK_MS } from '../visit.js';
import { calibrate, boardMask, blur3, DartDetector } from '../vision.js';
import { W, H, IMAGE_CALIB, camera, rng, renderBoard, drawDart, withNoise, toImagePoint } from './synth.js';

test('Nach der Aufnahme: jeder Dart wird ignoriert, bis das Board leer ist', () => {
  const g = new VisitGuard();
  const tip = { x: 100, y: 100 };
  assert.equal(g.verdict({ tip, cv: tip, method: 'ki' }, OLD_SPOT_PX), null);
  g.setWait(true);
  assert.equal(g.check, true);
  assert.equal(g.verdict({ tip, cv: tip, method: 'ki' }, OLD_SPOT_PX), 'wartet');
  g.add({ x: 300, y: 300 });
  assert.equal(g.empty(), true, 'meldet, dass gewartet wurde');
  assert.equal(g.wait, false);
  assert.deepEqual(g.hits, []);
  assert.equal(g.empty(), false);
});

test('Alte Stelle: nur ohne neue Netz-Spitze, und nur nahe genug', () => {
  const g = new VisitGuard();
  g.add({ x: 200, y: 200 }, { x: 230, y: 210 });
  const near = { x: 210, y: 195 };
  assert.equal(g.verdict({ tip: near, cv: near, method: 'bild' }, OLD_SPOT_PX), 'alte Stelle');
  // Bildvergleich-Spitze an der Stelle, an der der Bildvergleich den alten Dart sah
  assert.equal(g.verdict({ tip: { x: 400, y: 400 }, cv: { x: 232, y: 212 }, method: 'bild' }, OLD_SPOT_PX), 'alte Stelle');
  // Netz hat eine neue Spitze gefunden: zählt (eng gruppierte Darts im T20)
  assert.equal(g.verdict({ tip: near, cv: near, method: 'ki' }, OLD_SPOT_PX), null);
  // Weit genug weg
  assert.equal(g.verdict({ tip: { x: 260, y: 260 }, cv: { x: 260, y: 260 }, method: 'bild' }, OLD_SPOT_PX), null);
});

test('Gemerkte Darts sind begrenzt, Ziehen löst eine Leer-Prüfung aus', () => {
  const g = new VisitGuard();
  for (let i = 0; i < BOARD_HITS_MAX + 3; i++) g.add({ x: i * 100, y: 0 });
  assert.equal(g.hits.length, BOARD_HITS_MAX);
  assert.equal(g.tips[0].x, 300);
  g.noteEvent('dart');
  assert.equal(g.check, false, 'beim normalen Werfen keine Prüfung');
  g.noteEvent('reset');
  assert.equal(g.check, true);
});

test('Gezogener Dart sieht für den Bildvergleich wie ein Dart aus, VisitGuard lässt ihn aus', () => {
  // Nachgestellt: drei Darts stecken, einer wird ohne große Hand gezogen.
  const cam = camera();
  const cal = calibrate(IMAGE_CALIB);
  const roi = boardMask(cal.toBoard, W, H);
  const rand = rng(11);
  const empty = renderBoard(cam);
  const det = new DartDetector(W, H, roi, { stableMs: 100 });
  const g = new VisitGuard();
  const ang = 200 * Math.PI / 180;
  const dir = { x: Math.cos(ang), y: Math.sin(ang) };
  const tips = [[0, 103], [40, 60], [-60, -40]].map(([bx, by]) => toImagePoint(cam, bx, by));
  let t = 0;
  const run = (img, n = 8) => { let ev = null; for (let i = 0; i < n; i++) { const e = det.process(blur3(withNoise(img, rand), W, H), t); t += 100; if (e && e.type !== 'ignored') ev = e; } return ev; };
  run(empty);
  let scene = Float32Array.from(empty);
  for (const tip of tips) {
    const next = Float32Array.from(scene);
    drawDart(next, tip, dir, 32);
    const ev = run(next);
    assert.equal(ev?.type, 'dart');
    g.add(ev.tip);
    scene = next;
  }
  const emptyRef = blur3(empty, W, H);
  const minDart = Math.max(det.o.minDartPixels, det.o.minDartShare * det.roiCount);
  assert.equal(looksEmpty(det.diff(blur3(scene, W, H), emptyRef, true).count, minDart), false, 'Darts stecken noch');
  // Zweiten Dart ziehen: Board ohne ihn
  const pulled = Float32Array.from(empty);
  drawDart(pulled, tips[0], dir, 32);
  drawDart(pulled, tips[2], dir, 32);
  const ev = run(pulled);
  assert.equal(ev?.type, 'dart', 'ohne Schutz würde das als neuer Dart zählen');
  assert.equal(g.verdict({ tip: ev.tip, cv: ev.tip, method: 'bild' }, 12), 'alte Stelle');
  // Alle gezogen: Board wieder wie vorher
  run(empty);
  assert.equal(looksEmpty(det.diff(blur3(withNoise(empty, rand), W, H), emptyRef, true).count, minDart), true);
});

test('Version 51: beim Warten zählt nur ein sicherer neuer Dart weit weg von den gezählten', () => {
  // Export 19.12. 16:09/16:17: leeres Board nicht erkannt, erster Dart der nächsten Aufnahme ging verloren.
  const g = new VisitGuard();
  g.add({ x: 200, y: 200 });
  g.setWait(true);
  const far = { x: 300, y: 300 };
  assert.equal(g.verdict({ tip: far, cv: far, method: 'ki', sure: true }, OLD_SPOT_PX), null);
  assert.equal(g.verdict({ tip: far, cv: far, method: 'ki' }, OLD_SPOT_PX), 'wartet', 'Netz nicht sicher');
  assert.equal(g.verdict({ tip: far, cv: far, method: 'bild', sure: true }, OLD_SPOT_PX), 'wartet', 'ohne Netz');
  const close = { x: 230, y: 220 }; // ca. 1,5 OLD_SPOT_PX weg: eher der gezogene Dart
  assert.equal(g.verdict({ tip: close, cv: close, method: 'ki', sure: true }, OLD_SPOT_PX), 'wartet');
  assert.equal(g.verdict({ tip: far, cv: { x: 205, y: 205 }, method: 'ki', sure: true }, OLD_SPOT_PX), 'wartet', 'Bildvergleich an alter Stelle');
});

test('Version 60: nach der Hand beim Ziehen und Ruhe gilt das Board als leer', () => {
  const g = new VisitGuard();
  assert.equal(g.quiet(10000), null, 'ohne Warten nichts');
  g.setWait(true);
  g.noteEvent('dart', 1000); // steckender Dart, keine Hand
  assert.equal(g.quiet(20000), null, 'ohne große Änderung kein Ziehen');
  g.noteEvent('reset', 21000); // Hand am Board
  const settle = 21800;
  assert.equal(g.quiet(settle + PULL_QUIET_MS - 1, settle), null, 'noch nicht lange genug ruhig');
  assert.equal(g.quiet(settle + PULL_QUIET_MS, settle), 'ziehen');
  g.empty();
  assert.equal(g.quiet(99999), null, 'nach dem Leeren nichts mehr');
  g.setWait(true);
  assert.equal(g.quiet(99999), null, 'neue Aufnahme: alte Hand zählt nicht');
});

test('Version 60: beim Warten wird regelmäßig neu geprüft, nicht nur nach Ereignissen', () => {
  const g = new VisitGuard();
  g.setWait(true);
  g.checked(5000);
  assert.equal(g.check, false);
  g.quiet(5000 + EMPTY_RECHECK_MS - 1);
  assert.equal(g.check, false);
  g.quiet(5000 + EMPTY_RECHECK_MS);
  assert.equal(g.check, true);
  g.empty();
  g.checked(0);
  g.quiet(50000);
  assert.equal(g.check, false, 'ohne Warten keine Wiederholung');
});
