// Wärme: Kamera-Handy soll nicht mehr arbeiten als nötig (Version 44).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cam = readFileSync(new URL('../camera.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../camera.html', import.meta.url), 'utf8');

test('Kamera fordert höchstens 15 Bilder/s an (Erkennung nutzt 10)', () => {
  const m = cam.match(/frameRate:\s*\{\s*ideal:\s*(\d+)/);
  assert.ok(m, 'frameRate fehlt');
  assert.ok(Number(m[1]) <= 15);
  const fps = Number(cam.match(/const FPS = (\d+)/)[1]);
  assert.ok(Number(m[1]) >= fps, 'Kamera muss mindestens so schnell liefern wie die Erkennung liest');
});

test('Dunkler Bildschirm ist da und stoppt das Zeichnen', () => {
  assert.match(html, /id="dark"[^>]*hidden/);
  assert.match(cam, /function drawRun\(\) \{\n\s*if \(dimmed\(\)\) return;/);
});
