import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardTurns, turnPoint, unturnPoint, turnSize } from '../turn.js';
import { CALIB_POINTS } from '../vision.js';
import { viewTurn } from '../review.js';
import { placementHints } from '../autocalib.js';
import { calibrate } from '../vision.js';

// Kalibrierpunkte eines Boards, das im Kamerabild um deg Grad (Uhrzeigersinn) gedreht ist.
function pts(deg, cx = 540, cy = 960, k = 2) {
  const a = (deg * Math.PI) / 180;
  return CALIB_POINTS.map((p) => {
    const x = p.x * k, y = -p.y * k; // Bild: y nach unten
    return { x: cx + x * Math.cos(a) - y * Math.sin(a), y: cy + x * Math.sin(a) + y * Math.cos(a) };
  });
}

test('boardTurns: 20 oben, seitlich, kopfüber, leicht schief', () => {
  assert.equal(boardTurns(pts(0)), 0);
  assert.equal(boardTurns(pts(20)), 0);
  assert.equal(boardTurns(pts(-30)), 0);
  assert.equal(boardTurns(pts(180)), 2); // Handy kopfüber
  assert.equal(boardTurns(pts(170)), 2);
  assert.equal(boardTurns(pts(90)), 3); // 20 zeigt nach rechts -> 3x im Uhrzeigersinn
  assert.equal(boardTurns(pts(-90)), 1);
  assert.equal(boardTurns(null), null);
  assert.equal(boardTurns([{ x: 1, y: 1 }]), null);
});

test('Drehung: Anzeige und Rückweg passen zusammen, 20 landet oben', () => {
  const w = 800, h = 600;
  for (let k = 0; k < 4; k++) {
    const p = { x: 123, y: 456 };
    const d = turnPoint(p, w, h, k);
    const s = turnSize(w, h, k);
    assert.ok(d.x >= 0 && d.y >= 0 && d.x <= s.w && d.y <= s.h);
    assert.deepEqual(unturnPoint(d, w, h, k), p);
  }
  // Board kopfüber: Punkt 5/20 nach der Drehung oberhalb von 17/3
  for (const deg of [90, 180, -90, 0]) {
    const P = pts(deg, 400, 300, 1);
    const k = boardTurns(P);
    const top = turnPoint(P[0], 800, 600, k), bottom = turnPoint(P[2], 800, 600, k);
    assert.ok(top.y < bottom.y, `deg ${deg}`);
  }
});

test('Markieren: Ansicht dreht nach den Kalibrierpunkten der Kamera', () => {
  assert.equal(viewTurn({ sample: { calib: pts(180) } }), 2);
  assert.equal(viewTurn({ sample: {} }), 0);
});

test('Tipps zur Lage nur, wenn das Handy nicht gedreht ist', () => {
  // Board klein und oben im Bild: gerade -> Lage-Tipp, kopfüber -> nur Größen-Tipp
  const up = calibrate(pts(0, 540, 300, 0.8)).toImage;
  const down = calibrate(pts(180, 540, 300, 0.8)).toImage;
  assert.ok(placementHints(up, 1080, 1920).some((t) => t.includes('oben im Bild')));
  const h = placementHints(down, 1080, 1920);
  assert.ok(h.length >= 1 && !h.some((t) => /oben|unten|links|rechts/.test(t)));
});
