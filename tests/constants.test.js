import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// Fehler vom 16.12.: Eine Konstante in camera.js war gelöscht, die Kamera
// meldete danach keinen einzigen Dart mehr (ReferenceError erst zur Laufzeit).
// Prüft: jede GROSS_GESCHRIEBENE Konstante (mit Unterstrich), die eine Datei benutzt, ist dort
// definiert oder importiert.
const root = new URL('../', import.meta.url);
for (const file of readdirSync(root).filter((f) => f.endsWith('.js'))) {
  test(`${file}: alle Konstanten definiert`, () => {
    const src = readFileSync(new URL(file, root), 'utf8').replace(/(^|[^:])\/\/.*$/gm, '$1').replace(/\/\*[\s\S]*?\*\//g, '');
    // Konstanten im Stil NAME_MIT_UNTERSTRICH, nicht nach einem Punkt (Math.SQRT1_2 o. ä.).
    const used = new Set([...src.matchAll(/(?<![.\w])([A-Z][A-Z0-9]*_[A-Z0-9_]+)\b/g)].map((m) => m[1]));
    const missing = [...used].filter((name) => !new RegExp(`(const|let|var|function|class)\\s+${name}\\b|import[^;]*\\b${name}\\b|[{,]\\s*${name}\\s*[,}=]`).test(src));
    assert.deepEqual(missing, []);
  });
}
