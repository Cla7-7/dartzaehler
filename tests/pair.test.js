import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CALIB_POINTS, calibrate, applyH, scoreAt } from '../vision.js';
import { dartLabel } from '../logic.js';
import { sampleToBoard, boardToSample, agreement, PairBuffer } from '../pair.js';

// Zwei gedachte Kameras: je eine perspektivische Abbildung Board (mm) -> Bild (px).
const H1 = [2.2, 0.3, 540, 0.1, 1.6, 900, 0.0002, 0.0009, 1];
const H2 = [2.0, -0.4, 520, -0.2, 1.4, 980, -0.0004, 0.0007, 1];
const camSample = (H, boardTip, guessOffsetMm = { x: 0, y: 0 }) => {
  const calib = CALIB_POINTS.map((p) => applyH(H, p.x, p.y));
  const t = applyH(H, boardTip.x + guessOffsetMm.x, boardTip.y + guessOffsetMm.y);
  const box = { x: t.x - 200, y: t.y - 200, side: 400 };
  const size = 500, k = size / box.side;
  const guess = { x: (t.x - box.x) * k, y: (t.y - box.y) * k };
  const b = { x: boardTip.x + guessOffsetMm.x, y: boardTip.y + guessOffsetMm.y };
  return { calib, box, size, guess, guessLabel: dartLabel(scoreAt(b.x, b.y)) };
};

test('Board-Punkt lässt sich von einer Ansicht in die andere übertragen', () => {
  const tip = { x: 10, y: 120 }; // Single 20
  const a = camSample(H1, tip), b = camSample(H2, tip);
  const pa = sampleToBoard(a, a.guess);
  assert.ok(Math.hypot(pa.x - tip.x, pa.y - tip.y) < 0.01);
  const pb = boardToSample(b, pa);
  assert.ok(Math.hypot(pb.x - b.guess.x, pb.y - b.guess.y) < 0.05);
  assert.ok(calibrate(a.calib));
});

test('Einig: gleiches Feld, dicht beieinander', () => {
  const tip = { x: 10, y: 120 };
  const r = agreement(camSample(H1, tip), camSample(H2, tip, { x: 2, y: 1 }));
  assert.ok(r);
  assert.equal(r.label, '20');
});

test('Nicht einig: anderes Feld, zu weit weg, Nachfrage oder von Hand', () => {
  const tip = { x: 10, y: 120 };
  const a = camSample(H1, tip);
  assert.equal(agreement(a, camSample(H2, { x: 60, y: 110 })), null); // anderes Feld
  assert.equal(agreement(a, camSample(H2, tip, { x: 0, y: 9 })), null); // gleiches Feld, aber 9 mm daneben
  assert.equal(agreement({ ...a, guessLabel: '20?' }, { ...camSample(H2, tip), guessLabel: '20?' }), null);
  assert.equal(agreement({ ...a, manual: 'übersehen' }, camSample(H2, tip)), null);
});

test('Paare: andere Kamera im Zeitfenster, Rest nach Ablauf einzeln', () => {
  const buf = new PairBuffer(1500);
  const tip1 = { x: 10, y: 120 }, tip2 = { x: -70, y: 40 };
  assert.equal(buf.add(camSample(H1, tip1), 'A', 1000), null);
  assert.equal(buf.add(camSample(H1, tip2), 'A', 1200), null);
  const pair = buf.add(camSample(H2, tip2), 'B', 1600);
  assert.ok(pair);
  assert.equal(pair[0].guessLabel, pair[1].guessLabel); // gehört zum Dart mit gleicher Board-Lage
  assert.deepEqual(buf.flush(2000), []);
  assert.equal(buf.flush(2600).length, 1);
});

import { trainingState, trainingToggleTarget, syncTraining } from '../pair.js';

test('Trainingsmodus: zweite Kamera ohne Training gilt nicht als „an“', () => {
  const a = ['a', { training: true }], b = ['b', { training: false }];
  assert.equal(trainingState([a]), 'an');
  assert.equal(trainingState([a, b]), 'teils');
  assert.equal(trainingState([b]), 'aus');
  // Taste schaltet dann alle ein statt alle aus.
  assert.equal(trainingToggleTarget([a, b]), true);
  assert.equal(trainingToggleTarget([a, ['c', { training: true }]]), false);
});

test('Trainingsmodus gilt für alle Kameras gemeinsam', () => {
  // iPad will Training: Kamera B meldet aus -> einschalten.
  assert.deepEqual(syncTraining(true, false), { wanted: true, send: true, all: false });
  assert.deepEqual(syncTraining(true, true), { wanted: true, send: null, all: false });
  // Ausgeschaltet: verspätete Meldung „an“ wird wieder ausgeschaltet.
  assert.deepEqual(syncTraining(false, true), { wanted: false, send: false, all: false });
  // Noch kein Wunsch: erste Kamera mit Training gibt ihn vor, für alle.
  assert.deepEqual(syncTraining(null, true), { wanted: true, send: null, all: true });
  assert.deepEqual(syncTraining(null, false), { wanted: null, send: null, all: false });
  // Am Handy umgeschaltet: gilt dann für alle.
  assert.deepEqual(syncTraining(true, false, true), { wanted: false, send: null, all: true });
});

import { camProblem } from '../pair.js';

test('Kamera-Zustand: was fehlt zum Sammeln?', () => {
  const o = { now: 100000, staleMs: 30000, trainWanted: true };
  const ok = { seen: 99000, video: true, mode: 'run', training: true };
  assert.equal(camProblem(ok, o), null);
  assert.equal(camProblem(undefined, o), 'nicht verbunden');
  assert.equal(camProblem({ ...ok, seen: 60000 }, o), 'nicht verbunden'); // 40 s ohne Lebenszeichen
  assert.equal(camProblem({ ...ok, video: false }, o), 'Kamera aus');
  assert.equal(camProblem({ ...ok, mode: 'calibrate' }, o), 'nicht kalibriert');
  assert.equal(camProblem({ ...ok, mode: 'calibrate', auto: true }, o), 'sucht das Board');
  assert.equal(camProblem({ ...ok, training: false }, o), 'sammelt keine Bilder');
  assert.equal(camProblem({ ...ok, training: false }, { ...o, trainWanted: false }), null);
});

import { missingPhones } from '../pair.js';

test('Training mit 2 Handys: fehlendes Handy wird erkannt', () => {
  assert.equal(missingPhones(2, 1, true), 1);
  assert.equal(missingPhones(2, 2, true), 0);
  assert.equal(missingPhones(1, 1, true), 0);
  assert.equal(missingPhones(2, 1, false), 0); // Training aus: keine Warnung
  assert.equal(missingPhones(3, 0, true), 3);
});
