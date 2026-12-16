import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dartSpeech, visitSpeech, shouldSpeak, speechMode, nextSpeechMode, Announcer,
  germanVoices, voiceLabel, speechRate,
} from '../speech.js';

test('Dart als Ansage', () => {
  assert.equal(dartSpeech({ seg: 20, mult: 3 }), 'Tripel 20');
  assert.equal(dartSpeech({ seg: 16, mult: 2 }), 'Doppel 16');
  assert.equal(dartSpeech({ seg: 5, mult: 1 }), '5');
  assert.equal(dartSpeech({ seg: 25, mult: 1 }), '25');
  assert.equal(dartSpeech({ seg: 25, mult: 2 }), 'Bull');
  assert.equal(dartSpeech({ seg: 0, mult: 1 }), 'Daneben');
});

test('Aufnahme-Ende als Ansage', () => {
  assert.equal(visitSpeech(null), '');
  assert.equal(visitSpeech({ total: 140, bust: false }), 'Gesamt 140');
  assert.equal(visitSpeech({ total: 0, bust: true }), 'Überworfen');
  assert.equal(visitSpeech({ total: 3, bust: false }, { ct: true }), 'Gesamt 3 Treffer');
  assert.equal(visitSpeech({ total: 2, given: 40, bust: false }, { ct: true }), 'Gesamt 2 Treffer, 40 verteilt');
  assert.equal(visitSpeech(null, { finished: true, winnerName: 'Fabian' }), 'Spiel gewonnen, Fabian!');
});

test('Modus und Quelle', () => {
  assert.equal(speechMode({}), 'alle');
  assert.equal(speechMode({ speech: 'aus' }), 'aus');
  assert.equal(speechMode({ speech: 'quatsch' }), 'alle');
  assert.equal(nextSpeechMode('alle'), 'kamera');
  assert.equal(nextSpeechMode('kamera'), 'aus');
  assert.equal(nextSpeechMode('aus'), 'alle');
  assert.ok(shouldSpeak('alle', 'tipp'));
  assert.ok(shouldSpeak('kamera', 'kamera'));
  assert.ok(!shouldSpeak('kamera', 'tipp'));
  assert.ok(!shouldSpeak('aus', 'kamera'));
});

test('Announcer nimmt deutsche Stimme und spricht in Reihenfolge', () => {
  const spoken = [];
  const synth = {
    getVoices: () => [{ lang: 'en-US', localService: true }, { lang: 'de-DE', name: 'Anna', localService: true }],
    speak: (u) => spoken.push(u),
    cancel: () => { spoken.length = 0; },
  };
  class U { constructor(t) { this.text = t; } }
  const a = new Announcer(synth, U);
  a.unlock();
  a.unlock();
  a.say('Tripel 20');
  a.say('');
  assert.equal(spoken.length, 2);
  assert.equal(spoken[0].volume, 0);
  assert.equal(spoken[1].text, 'Tripel 20');
  assert.equal(spoken[1].lang, 'de-DE');
  assert.equal(spoken[1].voice.name, 'Anna');
});

test('Announcer ohne Sprachausgabe bleibt still', () => {
  const a = new Announcer(undefined, undefined);
  assert.equal(a.available, false);
  a.unlock(); a.say('x'); a.stop();
});

test('Deutsche Stimmen: Premium vor Erweitert vor einfach, Spaßstimmen zuletzt', () => {
  const vs = [
    { name: 'Samantha', lang: 'en-US', voiceURI: 'com.apple.voice.compact.en-US.Samantha' },
    { name: 'Grandma', lang: 'de-DE', voiceURI: 'com.apple.eloquence.de-DE.Grandma' },
    { name: 'Anna', lang: 'de-DE', voiceURI: 'com.apple.voice.compact.de-DE.Anna' },
    { name: 'Anna (Erweitert)', lang: 'de-DE', voiceURI: 'com.apple.voice.enhanced.de-DE.Anna' },
    { name: 'Markus', lang: 'de-DE', voiceURI: 'com.apple.voice.premium.de-DE.Markus' },
  ];
  assert.deepEqual(germanVoices(vs).map((v) => v.name), ['Markus', 'Anna (Erweitert)', 'Anna', 'Grandma']);
  assert.equal(voiceLabel(vs[4]), 'Markus (Premium)');
  assert.equal(voiceLabel(vs[3]), 'Anna (Erweitert)');
  assert.equal(voiceLabel({ name: 'Anna', lang: 'de-AT' }), 'Anna, Österreich');
});

test('Gewählte Stimme und Tempo', () => {
  const said = [];
  const voices = [
    { name: 'Anna', lang: 'de-DE', voiceURI: 'a' },
    { name: 'Markus', lang: 'de-DE', voiceURI: 'com.apple.voice.premium.de-DE.Markus' },
  ];
  const a = new Announcer({ getVoices: () => voices, speak: (u) => said.push(u), cancel() {} }, class { constructor(t) { this.text = t; } });
  assert.equal(a.voice.name, 'Markus');
  a.setVoice('a');
  a.rate = 0.85;
  a.say('Gesamt 60');
  assert.equal(said[0].voice.name, 'Anna');
  assert.equal(said[0].rate, 0.85);
  a.setVoice('gibtsnicht');
  assert.equal(a.voice.name, 'Markus');
  assert.equal(speechRate({ speechRate: 'schnell' }), 'schnell');
  assert.equal(speechRate({}), 'normal');
});

test('Fehler der Sprachausgabe stoppt nichts', () => {
  const a = new Announcer({ getVoices: () => [], speak: () => { throw new Error('kaputt'); }, cancel() {} }, class {});
  assert.doesNotThrow(() => a.say('Tripel 20'));
});
