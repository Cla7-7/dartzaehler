// Soundpaket-ZIP für das Repo verschlüsseln (nur die verschlüsselte Datei ins Repo!).
// Aufruf: PACK_PASSWORD=... node tools/encrypt-pack.mjs <paket.zip> packs/caller-1.bin
// Das Passwort kommt aus der Umgebung, damit es nicht in der Shell-Historie landet.
import { readFileSync, writeFileSync } from 'node:fs';
import { encryptBytes, decryptBytes } from '../sounds.js';

const [src, dst] = process.argv.slice(2);
const pw = process.env.PACK_PASSWORD;
if (!src || !dst || !pw) {
  console.error('Aufruf: PACK_PASSWORD=... node tools/encrypt-pack.mjs <paket.zip> <ziel.bin>');
  process.exit(1);
}
const zip = readFileSync(src);
const enc = await encryptBytes(zip, pw);
const back = await decryptBytes(enc, pw);
if (Buffer.compare(Buffer.from(back), zip) !== 0) throw new Error('Probe-Entschlüsselung fehlgeschlagen');
writeFileSync(dst, enc);
console.log(`${dst}: ${enc.length} Bytes, Probe-Entschlüsselung ok`);
