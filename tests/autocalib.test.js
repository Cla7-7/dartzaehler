import test from 'node:test';
import assert from 'node:assert/strict';
import { applyH, CALIB_POINTS, RING } from '../vision.js';
import {
  letterbox, decodeCrossings, fitBoard, fitHomography, crossingPoint, CLASS_RADIUS,
  applyOrientation, calibPointsFrom, orientPixelToBoard, warpForOrientation, argmax, ORIENT_SIZE,
} from '../autocalib.js';
import { camera, rng, IMAGE_CALIB } from './synth.js';

/** Was crossings.onnx an diesem (künstlichen) Bild finden würde: Bull + 80 Kreuzungen. */
function crossingsFor(cam, { noise = 0, drop = 0, extra = 0, seed = 1 } = {}) {
  const r = rng(seed);
  const dets = [];
  const add = (b, cls) => {
    const p = applyH(cam.toImage, b.x, b.y);
    dets.push({ x: p.x + (r() - 0.5) * 2 * noise, y: p.y + (r() - 0.5) * 2 * noise, cls, score: 0.9 });
  };
  add({ x: 0, y: 0 }, 0);
  for (let cls = 1; cls <= 4; cls++) {
    for (let j = 0; j < 20; j++) if (r() >= drop) add(crossingPoint(j, CLASS_RADIUS[cls]), cls);
  }
  // Fehlalarme irgendwo im Bild
  for (let i = 0; i < extra; i++) dets.push({ x: r() * 480, y: r() * 360, cls: 1 + Math.floor(r() * 4), score: 0.4 });
  return dets;
}

/** Die passende Drehung suchen und den größten Fehler der Kalibrierpunkte (px) liefern. */
function bestError(fit, truth) {
  let best = { err: Infinity, k: -1 };
  for (let k = 0; k < 20; k++) {
    const pts = calibPointsFrom(applyOrientation(fit.toBoard, k));
    const err = Math.max(...pts.map((p, i) => Math.hypot(p.x - truth[i].x, p.y - truth[i].y)));
    if (err < best.err) best = { err, k };
  }
  return best;
}

test('letterbox: Bild mittig im Quadrat', () => {
  const lb = letterbox(1280, 720, 960);
  assert.equal(lb.nw, 960);
  assert.equal(lb.nh, 540);
  assert.equal(lb.dx, 0);
  assert.equal(lb.dy, 210);
  const p = letterbox(720, 1280, 960);
  assert.equal(p.dx, 210);
});

test('decodeCrossings: Letterbox zurückrechnen, doppelte Kästchen weg', () => {
  const lb = letterbox(1280, 720, 960);
  const n = 4;
  const data = new Float32Array(9 * n);
  const set = (i, cx, cy, cls, score) => {
    data[i] = cx; data[n + i] = cy; data[2 * n + i] = 12; data[3 * n + i] = 12;
    data[(4 + cls) * n + i] = score;
  };
  set(0, 480, 480, 0, 0.9); // Bull in der Bildmitte
  set(1, 482, 481, 0, 0.6); // dasselbe nochmal, schwächer
  set(2, 100, 300, 1, 0.8);
  set(3, 700, 300, 2, 0.1); // zu unsicher
  const dets = decodeCrossings(data, lb);
  assert.equal(dets.length, 2);
  assert.equal(dets[0].cls, 0);
  assert.ok(Math.abs(dets[0].x - 640) < 1e-9 && Math.abs(dets[0].y - 360) < 1e-9);
  assert.ok(Math.abs(dets[1].x - 100 / 0.75) < 1e-9 && Math.abs(dets[1].y - 90 / 0.75) < 1e-9);
});

test('fitHomography mit vielen Punkten trifft die echte Abbildung', () => {
  const cam = camera();
  const board = [];
  for (let j = 0; j < 20; j++) board.push(crossingPoint(j, RING.doubleOut), crossingPoint(j, RING.tripleIn));
  const img = board.map((b) => applyH(cam.toImage, b.x, b.y));
  const H = fitHomography(img, board);
  for (let i = 0; i < img.length; i++) {
    const p = applyH(H, img[i].x, img[i].y);
    assert.ok(Math.hypot(p.x - board[i].x, p.y - board[i].y) < 1e-6);
  }
});

test('fitBoard: alle 81 Punkte, Kalibrierung bis auf die Drehung exakt', () => {
  const fit = fitBoard(crossingsFor(camera()));
  assert.equal(fit.used, 81);
  assert.ok(fit.rms < 1e-6, `rms ${fit.rms}`);
  assert.ok(bestError(fit, IMAGE_CALIB).err < 1e-6);
});

test('fitBoard: Rauschen, fehlende Punkte und Fehlalarme', () => {
  for (let seed = 1; seed <= 5; seed++) {
    const fit = fitBoard(crossingsFor(camera(), { noise: 1.5, drop: 0.4, extra: 8, seed }));
    assert.ok(!fit.error, fit.error);
    assert.ok(fit.used >= 40, `used ${fit.used}`);
    assert.ok(bestError(fit, IMAGE_CALIB).err < 3, `seed ${seed}`);
  }
});

test('fitBoard: stark schräge und gedrehte Ansicht', () => {
  // Board um 50° gedreht, von schräg unten links: Punkte im Bild weit ungleich verteilt.
  const pts = [{ x: 330, y: 70 }, { x: 420, y: 260 }, { x: 160, y: 300 }, { x: 90, y: 120 }];
  const fit = fitBoard(crossingsFor(camera(pts), { noise: 0.5, seed: 3 }));
  assert.ok(!fit.error, fit.error);
  assert.ok(bestError(fit, pts).err < 1.5);
});

test('fitBoard: ohne Bull oder mit zu wenig Punkten kommt ein Fehler', () => {
  const dets = crossingsFor(camera());
  assert.ok(fitBoard(dets.filter((d) => d.cls !== 0)).error);
  assert.ok(fitBoard(dets.filter((d) => d.cls === 0 || (d.cls === 1 && d.x < 200))).error);
});

test('applyOrientation: k = Felder im Uhrzeigersinn, an denen die 20 liegt', () => {
  const id = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  // Liegt die 20 drei Felder im Uhrzeigersinn von oben (bei 54°), muss dieser Punkt nach oben.
  const a = (54 * Math.PI) / 180;
  const p = applyH(applyOrientation(id, 3), 100 * Math.sin(a), 100 * Math.cos(a));
  assert.ok(Math.abs(p.x) < 1e-9 && Math.abs(p.y - 100) < 1e-9);
  // k = 0 ändert nichts, Kalibrierpunkte = CALIB_POINTS bei Einheitsabbildung
  const pts = calibPointsFrom(applyOrientation(id, 0));
  pts.forEach((q, i) => assert.ok(Math.hypot(q.x - CALIB_POINTS[i].x, q.y - CALIB_POINTS[i].y) < 1e-9));
});

test('warpForOrientation: Mitte des Bilds zeigt das Bull, oben ist oben', () => {
  const w = 200, h = 200;
  const rgba = new Uint8ClampedArray(w * h * 4);
  // Obere Bildhälfte rot, untere blau
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = 4 * (y * w + x);
    rgba[i] = y < 100 ? 255 : 0; rgba[i + 2] = y < 100 ? 0 : 255; rgba[i + 3] = 255;
  }
  // Board 1 mm = 0.5 px, Mitte bei (100, 100), y nach unten
  const toImage = [0.5, 0, 100, 0, -0.5, 100, 0, 0, 1];
  const out = warpForOrientation(rgba, w, h, toImage);
  const n = ORIENT_SIZE * ORIENT_SIZE;
  const top = 100 * ORIENT_SIZE + 256, bottom = 400 * ORIENT_SIZE + 256;
  assert.ok(out[top] > 0.99 && out[2 * n + top] < 0.01);
  assert.ok(out[bottom] < 0.01 && out[2 * n + bottom] > 0.99);
  const c = orientPixelToBoard(255.5, 255.5);
  assert.ok(Math.abs(c.x) < 1e-9 && Math.abs(c.y) < 1e-9);
  assert.equal(argmax([0.1, 0.7, 0.2]), 1);
});

test('zoomFactorFor: kleines Board in der Mitte -> zoomen, Board am Rand -> nicht', async () => {
  const { zoomFactorFor } = await import('../autocalib.js');
  // 1 mm = 0,5 px, Board mitten im 1000 x 1000-Bild: Zahlenring + Rand (220 mm) = 110 px, Platz bis 475 px
  const mid = [0.5, 0, 500, 0, -0.5, 500, 0, 0, 1];
  const z = zoomFactorFor(mid, 1000, 1000);
  assert.ok(Math.abs(z - 475 / 110) < 0.05, `z ${z}`);
  // Board am rechten Rand: kein Zoom möglich
  const edge = [0.5, 0, 880, 0, -0.5, 500, 0, 0, 1];
  assert.equal(zoomFactorFor(edge, 1000, 1000), 1);
});

test('zoomFactorFor raw: angeschnittenes Board meldet Werte unter 1', async () => {
  const { zoomFactorFor } = await import('../autocalib.js');
  // Board 1 mm = 2 px: Rand (220 mm) = 440 px, Platz nur 475 px um die Mitte, aber Board 200 px versetzt
  const big = [2, 0, 700, 0, -2, 500, 0, 0, 1];
  assert.ok(zoomFactorFor(big, 1000, 1000, { raw: true }) < 1);
  assert.equal(zoomFactorFor(big, 1000, 1000), 1);
});

test('boardCrop: Ausschnitt ums Board, am Bildrand geklemmt', async () => {
  const { boardCrop } = await import('../autocalib.js');
  // 1 mm = 0,5 px, Board mitten im 1000 x 1000-Bild: 225 mm = 112,5 px, plus 25 % Rand
  const mid = [0.5, 0, 500, 0, -0.5, 500, 0, 0, 1];
  const c = boardCrop(mid, 1000, 1000);
  assert.ok(Math.abs(c.cw - 338) <= 2 && Math.abs(c.x0 - 331) <= 2, JSON.stringify(c));
  // Board oben am Rand (Handy angelehnt, hochkant): oben bei 0 abgeschnitten
  const top = [0.5, 0, 500, 0, -0.5, 100, 0, 0, 1];
  const t = boardCrop(top, 1000, 2000);
  assert.equal(t.y0, 0);
  assert.ok(t.ch < 300);
});

test('Kalibrier-Standbild: Punkte zwischen ganzem Bild und Board-Ausschnitt umrechnen', async () => {
  const { cropOf, moveToCrop } = await import('../calib.js');
  const full = cropOf({ w: 720, vw: 1440 }); // ganzes Bild, halbe Größe
  const board = cropOf({ w: 1280, vw: 1440, crop: { x0: 200, y0: 100, k: 2 } });
  const p = [{ x: 300, y: 150 }]; // Video 600/300
  const q = moveToCrop(p, full, board);
  assert.deepEqual(q, [{ x: 800, y: 400 }]);
  assert.deepEqual(moveToCrop(q, board, full), p);
});

test('placementHints: Board klein und oben -> Tipps, groß und mittig -> keine', async () => {
  const { placementHints } = await import('../autocalib.js');
  // 1080 x 1920 hochkant, 1 mm = 0,6 px, Board oben (wie bei Fabian)
  const top = [0.6, 0, 540, 0, -0.6, 400, 0, 0, 1];
  const h = placementHints(top, 1080, 1920);
  assert.ok(h.some((t) => t.includes('näher am Board')), h.join(' | '));
  assert.ok(h.some((t) => t.includes('oben im Bild')), h.join(' | '));
  // 1 mm = 2,5 px mittig: passt
  const ok = [2.5, 0, 540, 0, -2.5, 960, 0, 0, 1];
  assert.deepEqual(placementHints(ok, 1080, 1920), []);
  // stark von unten gestaucht
  const flat = [2.5, 0, 540, 0, -1, 960, 0, 0, 1];
  assert.ok(placementHints(flat, 1080, 1920).some((t) => t.includes('von unten')));
});

test('refineRegion: kleines Board weit oben im Hochkant-Bild -> Quadrat ums Board', async () => {
  const { refineRegion, searchTiles } = await import('../autocalib.js');
  const dets = [{ cls: 0, x: 900, y: 1000, score: 0.9 }];
  for (let a = 0; a < 20; a++) dets.push({ cls: 1, x: 900 + 120 * Math.sin(a), y: 1000 + 100 * Math.cos(a), score: 0.5 });
  dets.push({ cls: 1, x: 100, y: 3500, score: 0.3 }); // Ausreißer
  const r = refineRegion(dets, 2160, 3840);
  assert.equal(r.s, 640); // mindestens 640 px
  assert.ok(r.x <= 900 - 120 && r.x + r.s >= 900 + 120 && r.y <= 900 && r.y + r.s >= 1100, JSON.stringify(r));
  assert.equal(refineRegion([], 2160, 3840), null);
  // Quadrate entlang der langen Seite, überlappend, bis zum Ende
  const t = searchTiles(2160, 3840);
  assert.equal(t[0].y, 0);
  assert.equal(t.at(-1).y + t.at(-1).s, 3840);
  assert.ok(t.every((q) => q.s === 2160 && q.x === 0));
});
