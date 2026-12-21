import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// sw.js ist kein Modul: isolate() herauslösen und mit Fetch-Objekten von Node prüfen.
const src = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const body = src.slice(src.indexOf('const ISOLATE'), src.indexOf('// Erst Netz'));
const isolate = new Function(`${body}; return isolate;`)();
const base = 'https://cla7-7.github.io/dartzaehler/';

test('Kamera-Seite bekommt Cross-Origin-Isolation, die Zähler-Seite nicht (Version 53)', () => {
  const cam = isolate({ mode: 'navigate', url: `${base}camera.html` }, new Response('x'));
  assert.equal(cam.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp');
  assert.equal(cam.headers.get('Cross-Origin-Opener-Policy'), 'same-origin');
  const app = isolate({ mode: 'navigate', url: `${base}index.html` }, new Response('x'));
  assert.equal(app.headers.get('Cross-Origin-Embedder-Policy'), null);
  const worker = isolate({ mode: 'same-origin', url: `${base}vendor/ort/ort-wasm-simd-threaded.mjs` }, new Response('x'));
  assert.equal(worker.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp');
  assert.equal(isolate({ mode: 'navigate', url: `${base}camera.html` }, undefined), undefined);
});
