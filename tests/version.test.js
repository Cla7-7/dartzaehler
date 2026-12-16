import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { versionOf } from '../version.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('versionOf liest ?v= aus der Skript-Adresse', () => {
  assert.equal(versionOf('https://x.de/dartzaehler/app.js?v=24'), '24');
  assert.equal(versionOf('https://x.de/app.js'), '?');
});

test('alle Seiten laden dieselbe Version wie der Service Worker', () => {
  const sw = read('sw.js');
  const n = sw.match(/const VERSION = 'dz-v(\d+)'/)[1];
  for (const page of ['index.html', 'camera.html', 'start.html']) {
    const vs = [...read(page).matchAll(/\?v=(\d+)/g)].map((m) => m[1]);
    assert.ok(vs.length > 0, `${page} hat kein ?v=`);
    for (const v of vs) assert.equal(v, n, `${page}: ?v=${v}, sw.js: ${n}`);
  }
});

test('Startseite und version.js sind im Offline-Cache', () => {
  const sw = read('sw.js');
  assert.match(sw, /'\.\/start\.html'/);
  assert.match(sw, /'\.\/version\.js'/);
});

test('Startseite verlinkt Kamera und Zähler', () => {
  const s = read('start.html');
  assert.match(s, /href="camera\.html"/);
  assert.match(s, /href="\.\/"/);
});
