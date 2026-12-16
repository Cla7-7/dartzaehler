import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addCamLog, camLogSince } from '../training.js';

test('Kamera-Protokoll hängt an und kappt die ältesten', () => {
  let l = [];
  for (let i = 1; i <= 5; i++) l = addCamLog(l, { time: i, label: String(i) }, 3);
  assert.deepEqual(l.map((e) => e.time), [3, 4, 5]);
  assert.deepEqual(addCamLog(null, { time: 1 }), [{ time: 1 }]);
});

test('Kamera-Protokoll nur neuer als der letzte Export', () => {
  const l = [{ time: 10 }, { time: 20 }, { time: 30 }];
  assert.deepEqual(camLogSince(l, 20).map((e) => e.time), [30]);
  assert.equal(camLogSince(undefined, 0).length, 0);
});
