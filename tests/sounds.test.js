import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, crc32 } from 'node:zlib';
import {
  soundKey, isCallerKey, isAudioFile, dartClips, visitClips, pickClips, unzip, readSoundFiles, Caller,
  RECORD_ITEMS, trimSilence, encodeWav, extOf,
} from '../sounds.js';

/** Kleines ZIP bauen: files [{ name, data, deflate }] */
function zip(files) {
  const enc = new TextEncoder();
  const parts = []; const central = []; let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const raw = Buffer.from(f.data);
    const body = f.deflate ? deflateRawSync(raw) : raw;
    const crc = crc32 ? crc32(raw) : 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(f.deflate ? 8 : 0, 8);
    lh.writeUInt32LE(crc >>> 0, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(f.deflate ? 8 : 0, 10);
    ch.writeUInt32LE(crc >>> 0, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, name, body); central.push(ch, name);
    off += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

test('Dateinamen werden zu Schlüsseln', () => {
  assert.equal(soundKey('russ_bray/T20.mp3'), 't20');
  assert.equal(soundKey('Game-Shot+1.mp3'), 'gameshot');
  assert.equal(soundKey('gameshot_Fabian.wav'), 'gameshot_fabian');
  assert.equal(soundKey('bust.mp3'), 'busted');
  assert.equal(soundKey('Bullseye.mp3'), 'bull');
  assert.equal(soundKey('s25.mp3'), '25');
  assert.ok(isCallerKey('180') && isCallerKey('0') && isCallerKey('t20') && isCallerKey('gameshot_fabian'));
  assert.ok(!isCallerKey('181') && !isCallerKey('007') && !isCallerKey('t21') && !isCallerKey('ambient_180'));
  assert.ok(isAudioFile('a/b/180.MP3') && !isAudioFile('__MACOSX/a/._180.mp3') && !isAudioFile('liesmich.txt'));
});

test('Darts und Aufnahmen auf Sounds abbilden', () => {
  const has = (k) => ['triple', '20', 'd16', '180', 'busted', 'gameshot'].includes(k);
  assert.deepEqual(pickClips(dartClips({ seg: 20, mult: 3 }), has), ['triple', '20']);
  assert.deepEqual(pickClips(dartClips({ seg: 16, mult: 2 }), has), ['d16']);
  assert.deepEqual(pickClips(dartClips({ seg: 20, mult: 1 }), has), ['20']);
  assert.equal(pickClips(dartClips({ seg: 0, mult: 1 }), has), null);
  // Paket nur mit Summen (wie ein Caller): Triple 20 -> "60", Daneben/Bust -> "0"
  const sums = (k) => /^\d+$/.test(k);
  assert.deepEqual(pickClips(dartClips({ seg: 20, mult: 3 }), sums), ['60']);
  assert.deepEqual(pickClips(dartClips({ seg: 16, mult: 2 }), sums), ['32']);
  assert.deepEqual(pickClips(dartClips({ seg: 0, mult: 1 }), sums), ['0']);
  assert.deepEqual(pickClips(visitClips({ total: 0, bust: true }), sums), ['0']);
  assert.equal(soundKey('treble.mp3'), 'triple');
  assert.deepEqual(pickClips(visitClips({ total: 180 }), has), ['180']);
  assert.deepEqual(pickClips(visitClips({ total: 0, bust: true }), has), ['busted']);
  assert.deepEqual(pickClips(visitClips(null, { finished: true, winnerName: 'Fabian' }), has), ['gameshot']);
  assert.deepEqual(visitClips({ total: 3 }, { ct: true }), []);
});

test('ZIP lesen (gespeichert und komprimiert)', async () => {
  const buf = zip([
    { name: 'russ_bray/180.mp3', data: 'A'.repeat(500), deflate: true },
    { name: 'russ_bray/t20.mp3', data: 'xyz' },
    { name: 'russ_bray/readme.txt', data: 'hallo' },
  ]);
  const files = await unzip(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), isAudioFile);
  assert.deepEqual(files.map((f) => f.name), ['russ_bray/180.mp3', 'russ_bray/t20.mp3']);
  assert.equal(new TextDecoder().decode(files[0].data), 'A'.repeat(500));
  assert.equal(new TextDecoder().decode(files[1].data), 'xyz');
  await assert.rejects(unzip(new ArrayBuffer(10)), /ZIP/);
});

test('Ausgewählte Dateien: ZIP und Einzeldateien, Unbekanntes wird übersprungen', async () => {
  const z = zip([{ name: 'x/180.mp3', data: '1', deflate: true }, { name: 'x/ambient_180.mp3', data: '2' }]);
  const pack = await readSoundFiles([
    new File([z], 'russ_bray.zip'),
    new File(['3'], 'T20.mp3'),
    new File(['4'], 'cover.jpg'),
  ]);
  assert.equal(pack.name, 'russ bray');
  assert.deepEqual([...pack.sounds.keys()].sort(), ['180', 't20']);
  assert.equal(pack.skipped, 2);
  assert.equal(await pack.sounds.get('180').text(), '1');
});

test('Caller: Sounds nacheinander, sonst Computerstimme', async () => {
  const log = [];
  const announcer = {
    unlock() {}, stop() {}, say: (t) => log.push(`tts-direkt:${t}`),
    sayAndWait: async (t) => { log.push(`tts:${t}`); },
  };
  class Ctx {
    constructor() { this.state = 'running'; this.destination = {}; }
    decodeAudioData(data, ok) { ok({ duration: 0.01, name: new TextDecoder().decode(data) }); }
    createBufferSource() {
      const src = { connect() {}, start() { log.push(`clip:${src.buffer.name}`); setTimeout(() => src.onended?.(), 1); }, stop() {} };
      return src;
    }
    resume() {}
  }
  const c = new Caller(announcer, Ctx);
  c.say({ alts: [['t20']], text: 'Tripel 20' });
  assert.deepEqual(log, ['tts-direkt:Tripel 20']); // ohne Paket
  log.length = 0;
  c.setPack({ name: 'p', sounds: new Map([['triple', new Blob(['triple'])], ['20', new Blob(['20'])]]) });
  c.unlock();
  c.say({ alts: dartClips({ seg: 20, mult: 3 }), text: 'Tripel 20' });
  c.say({ alts: visitClips({ total: 60 }), text: 'Gesamt 60' });
  while (c.running) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(log, ['clip:triple', 'clip:20', 'tts:Gesamt 60']);
});

test('Eigene Aufnahmen: Liste, Gesamt + Zahl, Stille schneiden, WAV', () => {
  const grund = RECORD_ITEMS.filter((x) => x.group === 'grund');
  assert.equal(grund.length, 29);
  assert.ok(RECORD_ITEMS.every((x) => isCallerKey(x.key)));
  assert.ok(!RECORD_ITEMS.some((x) => x.key === '101'));
  assert.deepEqual(pickClips(visitClips({ total: 140 }), (k) => ['100', '40'].includes(k)), ['100', '40']);
  assert.deepEqual(pickClips(visitClips({ total: 140 }), (k) => ['100', '40', '140'].includes(k)), ['140']);
  assert.deepEqual(pickClips(visitClips({ total: 140 }), (k) => ['gesamt', '100', '40'].includes(k)), ['gesamt', '100', '40']);
  assert.equal(new Set(RECORD_ITEMS.map((x) => x.key)).size, RECORD_ITEMS.length);
  const has = (k) => ['gesamt', '15', '60'].includes(k);
  assert.deepEqual(pickClips(visitClips({ total: 15 }), has), ['gesamt', '15']);
  assert.deepEqual(pickClips(visitClips({ total: 60 }), (k) => k === '60'), ['60']);

  const sr = 1000;
  const x = new Float32Array(1000);
  for (let i = 400; i < 600; i++) x[i] = Math.sin(i) * 0.5;
  const cut = trimSilence(x, sr, 0.02, 10);
  assert.ok(cut.length >= 190 && cut.length <= 225, String(cut.length));
  assert.equal(trimSilence(new Float32Array(100), sr).length, 0);

  const wav = encodeWav(new Float32Array([0, 1, -1]), 22050);
  assert.equal(wav.length, 44 + 6);
  assert.equal(new TextDecoder().decode(wav.subarray(0, 4)), 'RIFF');
  const dv = new DataView(wav.buffer);
  assert.equal(dv.getUint32(24, true), 22050);
  assert.equal(dv.getInt16(46, true), 32767);
  assert.equal(dv.getInt16(48, true), -32768);
  assert.equal(extOf('audio/wav'), 'wav');
  assert.equal(extOf('audio/mp4'), 'm4a');
});

test('Geschütztes Paket: verschlüsseln, entschlüsseln, falsches Passwort', async () => {
  const { encryptBytes, decryptBytes } = await import('../sounds.js');
  const data = new TextEncoder().encode('ZIP-Inhalt');
  const enc = await encryptBytes(data, 'geheim', 1000);
  assert.ok(!Buffer.from(enc).includes(Buffer.from('ZIP-Inhalt')));
  assert.equal(new TextDecoder().decode(await decryptBytes(enc, 'geheim')), 'ZIP-Inhalt');
  await assert.rejects(decryptBytes(enc, 'falsch'), /Falsches Passwort/);
  await assert.rejects(decryptBytes(new Uint8Array(40), 'x'), /Dateiformat/);
});
