import test from 'node:test';
import assert from 'node:assert/strict';
import {
  scoreAt, wireDistance, computeHomography, applyH, invertH, calibrate, CALIB_POINTS,
  boardMask, blur3, DartDetector, dartDirectionModel, diffMask,
} from '../vision.js';
import {
  W, H, IMAGE_CALIB, camera, rng, renderBoard, drawDart, withNoise, drawHand, toImagePoint,
} from './synth.js';

test('scoreAt: Felder und Ringe', () => {
  assert.deepEqual(scoreAt(0, 0), { seg: 25, mult: 2 });
  assert.deepEqual(scoreAt(0, 10), { seg: 25, mult: 1 });
  assert.deepEqual(scoreAt(0, 103), { seg: 20, mult: 3 });
  assert.deepEqual(scoreAt(0, 166), { seg: 20, mult: 2 });
  assert.deepEqual(scoreAt(0, 130), { seg: 20, mult: 1 });
  assert.deepEqual(scoreAt(103, 0), { seg: 6, mult: 3 });
  assert.deepEqual(scoreAt(0, -60), { seg: 3, mult: 1 });
  assert.deepEqual(scoreAt(-60, 0), { seg: 11, mult: 1 });
  assert.deepEqual(scoreAt(0, 180), { seg: 0, mult: 1 });
  // 1 liegt rechts neben der 20, 5 links daneben
  assert.equal(scoreAt(30, 100).seg, 1);
  assert.equal(scoreAt(-30, 100).seg, 5);
});

test('wireDistance ist auf Drähten klein und in Feldmitte groß', () => {
  assert.ok(wireDistance(0, 103) > 3);
  assert.ok(wireDistance(0, 99.2) < 0.5);
  const a = 9 * Math.PI / 180;
  assert.ok(wireDistance(130 * Math.sin(a), 130 * Math.cos(a)) < 0.01);
});

test('Homographie: Hin- und Rückweg', () => {
  const H1 = computeHomography(CALIB_POINTS, IMAGE_CALIB);
  for (let i = 0; i < 4; i++) {
    const p = applyH(H1, CALIB_POINTS[i].x, CALIB_POINTS[i].y);
    assert.ok(Math.abs(p.x - IMAGE_CALIB[i].x) < 1e-6 && Math.abs(p.y - IMAGE_CALIB[i].y) < 1e-6);
  }
  const back = invertH(H1);
  const q = applyH(back, ...Object.values(applyH(H1, 42, -77)));
  assert.ok(Math.abs(q.x - 42) < 1e-6 && Math.abs(q.y + 77) < 1e-6);
  const cal = calibrate(IMAGE_CALIB);
  const c = applyH(cal.toBoard, ...Object.values(applyH(H1, 0, 0)));
  assert.ok(Math.hypot(c.x, c.y) < 1e-6);
});

/**
 * Simuliert eine Runde: Bilder ohne Dart, dann Dart drin, ruhig.
 * Liefert das Ereignis des Detektors.
 */
function throwInto(det, scene, rand, t0, addDart) {
  let t = t0;
  let ev = null;
  const frame = (img) => { const g = blur3(withNoise(img, rand), W, H); const e = det.process(g, t); t += 100; if (e) ev = e; };
  for (let i = 0; i < 3; i++) frame(scene);
  // Flug: ein Bild mit Bewegung (Dart unscharf/halb drin)
  const blurry = Float32Array.from(scene);
  addDart(blurry, 0.5);
  frame(blurry);
  addDart(scene, 1);
  for (let i = 0; i < 8; i++) frame(scene);
  return { ev, t };
}

test('Synthetisches Board: Darts werden richtig erkannt', () => {
  const cam = camera();
  const cal = calibrate(IMAGE_CALIB);
  const roi = boardMask(cal.toBoard, W, H);
  const rand = rng(7);
  const empty = renderBoard(cam);
  let scene = Float32Array.from(empty);
  const det = new DartDetector(W, H, roi);
  let t = 0;
  let ok = 0, unsure = 0, wrong = [], total = 0, missedEvent = 0;
  for (let n = 0; n < 150; n++) {
    if (n % 3 === 0) {
      // Darts ziehen: Hand vor dem Board, dann leeres Board
      const handScene = Float32Array.from(scene);
      drawHand(handScene, 250, 180, 70);
      for (let i = 0; i < 3; i++) { det.process(blur3(withNoise(handScene, rand), W, H), t); t += 100; }
      scene = Float32Array.from(empty);
      let reset = false;
      // Zurück zur Abwurflinie: ein paar Sekunden ruhiges Bild
      for (let i = 0; i < 25; i++) { const e = det.process(blur3(withNoise(scene, rand), W, H), t); t += 100; if (e?.type === "reset") reset = true; }
      if (n > 0) assert.ok(reset, 'Ziehen der Darts wird als Reset erkannt');
    }
    // Zufälliger Punkt auf dem Board (bis knapp außerhalb)
    const r = 175 * Math.sqrt(rand());
    const a = rand() * 2 * Math.PI;
    const bx = r * Math.sin(a), by = r * Math.cos(a);
    const tip = toImagePoint(cam, bx, by);
    const ang = (200 + (rand() - 0.5) * 50) * Math.PI / 180; // Dart zeigt nach links oben zur Kamera
    const dir = { x: Math.cos(ang), y: Math.sin(ang) };
    const len = 28 + rand() * 10;
    const shades = process.env.DARK ? { barrel: 55, flight: 235 } : undefined;
    const res = throwInto(det, scene, rand, t, (img, f) => drawDart(img, tip, dir, len * f, shades));
    t = res.t;
    total++;
    const want = scoreAt(bx, by);
    if (!res.ev || res.ev.type !== 'dart') { missedEvent++; continue; }
    const p = applyH(cal.toBoard, res.ev.tip.x, res.ev.tip.y);
    const got = scoreAt(p.x, p.y);
    const err = Math.hypot(p.x - bx, p.y - by);
    if (got.seg === want.seg && got.mult === want.mult) ok++;
    else if (wireDistance(bx, by) < 4) unsure++;
    else wrong.push({ want, got, err: err.toFixed(1), r: r.toFixed(0) });
  }
  console.log(`richtig ${ok}/${total}, knapp am Draht ${unsure}, falsch ${wrong.length}, nicht erkannt ${missedEvent}`);
  if (wrong.length) console.log(wrong.slice(0, 10));
  assert.ok(ok / total >= 0.85, 'mindestens 85 % exakt richtig');
  assert.ok(missedEvent <= 3);
});

test('Rauschen allein löst keinen Dart aus', () => {
  const cam = camera();
  const cal = calibrate(IMAGE_CALIB);
  const roi = boardMask(cal.toBoard, W, H);
  const rand = rng(3);
  const scene = renderBoard(cam);
  const det = new DartDetector(W, H, roi);
  for (let i = 0; i < 60; i++) {
    const e = det.process(blur3(withNoise(scene, rand, 5), W, H), i * 100);
    assert.ok(!e || e.type !== 'dart');
  }
});

test('Dart-Richtung aus der Kalibrierung entspricht der echten Kamera', () => {
  // Kamera im Board-System (mm), schaut auf die Boardmitte.
  function makeCam(C, f, cx, cy) {
    const n = Math.hypot(...C);
    const z = C.map((v) => -v / n);
    let y = [0, -1, 0];
    const d = y[0] * z[0] + y[1] * z[1] + y[2] * z[2];
    y = y.map((v, i) => v - d * z[i]);
    const ny = Math.hypot(...y);
    y = y.map((v) => v / ny);
    const x = [y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]];
    return (P) => {
      const D = [P[0] - C[0], P[1] - C[1], P[2] - C[2]];
      const dot = (a) => a[0] * D[0] + a[1] * D[1] + a[2] * D[2];
      return { x: cx + f * dot(x) / dot(z), y: cy + f * dot(y) / dot(z) };
    };
  }
  for (const C of [[800, -300, 1200], [-900, -500, 1000], [0, -1200, 900], [300, 200, 2000]]) {
    const cam = makeCam(C, 900, 320, 240);
    const img = CALIB_POINTS.map((p) => cam([p.x, p.y, 0]));
    const model = dartDirectionModel(computeHomography(CALIB_POINTS, img), 320, 240);
    assert.ok(model);
    const a = cam([40, -60, 0]), b = cam([40, -60, 30]);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const got = model(40, -60);
    assert.ok(Math.abs(got.x - (b.x - a.x) / len) < 0.01);
    assert.ok(Math.abs(got.y - (b.y - a.y) / len) < 0.01);
    assert.ok(Math.abs(got.pxPer30mm - len) < 0.1);
  }
});

test('Schatten werden nicht als Änderung gezählt (Farbbild)', () => {
  // 200 Pixel cremefarbenes Board; Pixel 0 bekommt Schatten, Pixel 1 einen silbernen Dart.
  const n = 200;
  const ref = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) { ref[i] = 210; ref[n + i] = 180; ref[2 * n + i] = 140; }
  const cur = Float32Array.from(ref);
  for (let k = 0; k < 3; k++) cur[k * n] *= 0.6;
  cur[1] = 120; cur[n + 1] = 120; cur[2 * n + 1] = 125;
  const roi = new Uint8Array(n).fill(1);
  const plain = diffMask(cur, ref, roi, 20, 3, undefined, false);
  const filtered = diffMask(cur, ref, roi, 20, 3, undefined, true);
  assert.equal(plain.mask[0], 1);
  assert.equal(filtered.mask[0], 0);
  assert.equal(filtered.mask[1], 1);
  assert.equal(filtered.count, 1);
});

test('Kurzer Fleck: ohne Option verworfen, mit acceptCompact als kurzer Dart gemeldet', () => {
  const w = 80, h = 80;
  const roi = { mask: new Uint8Array(w * h).fill(1), count: w * h };
  const run = (opts) => {
    const det = new DartDetector(w, h, roi, { stableMs: 100, ...opts });
    const empty = new Float32Array(w * h).fill(100);
    const blob = Float32Array.from(empty);
    for (let y = 30; y < 38; y++) for (let x = 30; x < 38; x++) blob[y * w + x] = 20; // rund, 8x8
    let t = 0, ev = null;
    for (let i = 0; i < 3; i++) { det.process(empty, t); t += 50; }
    for (let i = 0; i < 8 && !ev; i++) { ev = det.process(blob, t); t += 50; }
    return ev;
  };
  assert.equal(run({}).reason, 'kein länglicher Fleck');
  const ev = run({ acceptCompact: true });
  assert.equal(ev.type, 'dart');
  assert.ok(ev.info.compact);
  assert.equal(ev.info.dir, null); // ohne Richtungsmodell keine Richtung
  assert.ok(Math.abs(ev.tip.x - 34) < 1 && Math.abs(ev.tip.y - 34) < 1);
});
