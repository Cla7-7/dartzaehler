// Jede Datei der App muss sich als Modul übersetzen lassen (z. B. kein doppelt
// deklarierter Name nach einem Import; das hätte in Version 41 die App lahmgelegt).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

export function checkModule(source) {
  try {
    execFileSync(process.execPath, ['--check', '--input-type=module'], { input: source, stdio: ['pipe', 'pipe', 'pipe'] });
    return null;
  } catch (e) {
    return e.stderr?.toString().split('\n').filter(Boolean).slice(0, 4).join(' ') || 'Fehler';
  }
}

test('Prüfung erkennt doppelte Namen', () => {
  assert.ok(checkModule("import { a } from './x.js';\nfunction a() {}"));
});

test('alle App-Module sind gültiges JavaScript', () => {
  for (const f of readdirSync(root).filter((n) => n.endsWith('.js'))) {
    const err = checkModule(readFileSync(root + f));
    assert.equal(err, null, `${f}: ${err}`);
  }
});
