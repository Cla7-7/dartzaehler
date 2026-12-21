import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreOptions } from '../vision.js';
import { AskQueue, longLabel } from '../ask.js';

const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1]; // Bild = Board in mm (Testfall ohne Perspektive)

test('scoreOptions: Feldmitte eindeutig, am Draht zwei Felder', () => {
  assert.deepEqual(scoreOptions(ID, 0, 130, 3).map((o) => [o.seg, o.mult]), [[20, 1]]);
  // Draht zwischen 20 und 1 bei 9°: knapp rechts davon liegt die 1
  const a = 9.4 * Math.PI / 180;
  const opts = scoreOptions(ID, 130 * Math.sin(a), 130 * Math.cos(a), 3);
  assert.deepEqual(opts.slice(0, 2).map((o) => o.seg), [1, 20]);
  assert.ok(opts[1].share > 0.2);
  // Triple-Ring innen (99 mm): Single oder Triple
  const t = scoreOptions(ID, 0, 99.5, 2);
  assert.deepEqual(t.slice(0, 2).map((o) => [o.seg, o.mult]), [[20, 3], [20, 1]]);
});

test('scoreOptions: Perspektive zählt mit (gestauchte Achse)', () => {
  // Board in y auf ein Drittel gestaucht: 2 Bildpixel in y = 6 mm auf dem Board
  const H = [1, 0, 0, 0, 3, 0, 0, 0, 1];
  assert.equal(scoreOptions(H, 0, 103 / 3, 1).length, 1);
  assert.ok(scoreOptions(H, 0, 103 / 3, 2).length > 1);
});

test('AskQueue: hält Reihenfolge und wartet auf die Antwort', () => {
  const done = [];
  const shown = [];
  const q = new AskQueue({ apply: (it, d) => done.push(`${it.n}:${(d || it.dart).seg}`), show: (it) => shown.push(it.n) });
  q.push({ n: 1, dart: { seg: 20 }, alt: null });
  q.push({ n: 2, dart: { seg: 1 }, alt: [{ seg: 1 }, { seg: 20 }] });
  q.push({ n: 3, dart: { seg: 5 }, alt: null });
  assert.deepEqual(done, ['1:20']);
  assert.deepEqual(shown, [2]);
  assert.ok(q.waiting);
  q.answer({ seg: 20 });
  assert.deepEqual(done, ['1:20', '2:20', '3:5']);
  assert.ok(!q.waiting);
  q.clear();
});

test('longLabel', () => {
  assert.equal(longLabel({ seg: 20, mult: 3 }), 'Triple 20');
  assert.equal(longLabel({ seg: 25, mult: 2 }), 'Bull (50)');
  assert.equal(longLabel({ seg: 0, mult: 1 }), 'Kein Treffer');
});

test('Markier-Zoom: Punkt unter den Fingern bleibt, Bild füllt das Feld', async () => {
  const { pinchView, toImage } = await import('../review.js');
  const v = pinchView({ z: 1, ox: 0, oy: 0 }, { x: 300, y: 300 }, { x: 300, y: 300 }, 3, 900);
  assert.equal(v.z, 3);
  const p = toImage(v, { x: 300, y: 300 });
  assert.ok(Math.abs(p.x - 300) < 1e-9 && Math.abs(p.y - 300) < 1e-9);
  // Herauszoomen unter 1 geht nicht, Verschieben über den Rand auch nicht
  const w = pinchView(v, { x: 300, y: 300 }, { x: 2000, y: -500 }, 0.1, 900);
  assert.deepEqual(w, { z: 1, ox: 0, oy: 0 });
  const e = pinchView({ z: 2, ox: 0, oy: 0 }, { x: 0, y: 0 }, { x: 500, y: 500 }, 1, 900);
  assert.deepEqual(e, { z: 2, ox: 0, oy: 0 });
});

test('Nachfrage: drittes Feld nur, wenn es genug Anteil hat oder unsicher', async () => {
  const { pickChoices } = await import('../ask.js');
  const opts = [{ seg: 20, mult: 1, share: 0.6 }, { seg: 1, mult: 1, share: 0.3 }, { seg: 5, mult: 1, share: 0.08 }, { seg: 18, mult: 1, share: 0.02 }];
  assert.deepEqual(pickChoices(opts, 'draht').map((d) => d.seg), [20, 1, 5]);
  const weak = opts.map((o, i) => (i === 2 ? { ...o, share: 0.02 } : o));
  assert.deepEqual(pickChoices(weak, 'draht').map((d) => d.seg), [20, 1]);
  assert.deepEqual(pickChoices(weak, 'unsicher').map((d) => d.seg), [20, 1, 5]);
  assert.deepEqual(pickChoices([], 'draht'), []);
});

test('Großes Netz: ab 0,45 und Nachbarfeld unter 30 % keine Nachfrage (Version 53)', async () => {
  const { sureEnough } = await import('../ask.js');
  assert.equal(sureEnough(0.45, 0.29), true);
  assert.equal(sureEnough(0.44, 0.1), false); // Netz zu unsicher
  assert.equal(sureEnough(0.6, 0.3), false); // Nachbarfeld zu groß
  assert.equal(sureEnough(0.69, 0.1, 1), false); // Version 55: nur ein Bild mit Fund
  assert.equal(sureEnough(0.69, 0.1, 2), true);
});

test('Ein-Bild-Schnellweg strenger (Version 55)', async () => {
  const { oneFrameOk } = await import('../ask.js');
  // Die beiden still falschen Darts vom 21.12. 20:33 (Netz 0,6 und 0,69 nach einem Bild).
  assert.equal(oneFrameOk(0.6, 0.0, 15), false);
  assert.equal(oneFrameOk(0.69, 0.0, 5), false);
  assert.equal(oneFrameOk(0.9, 0.0, 5), false); // 5/12 immer mindestens 2 Bilder
  assert.equal(oneFrameOk(0.9, 0.0, 20), false); // 20/1 ebenso
  assert.equal(oneFrameOk(0.9, 0.06, 19), false); // zu nah am Draht
  assert.equal(oneFrameOk(0.8, 0.02, 19), true);
});
