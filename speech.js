// Sprachansage der Treffer (Web Speech API, in Safari eingebaut, offline).
// Die Texte entstehen in reinen Funktionen (testbar), das Sprechen selbst
// übernimmt der Announcer.

import { BULL } from './logic.js';

/** Modi für die Ansage, in der Reihenfolge, in der die Taste umschaltet. */
export const SPEECH_MODES = ['alle', 'kamera', 'aus'];
export const SPEECH_LABEL = { alle: 'Alle', kamera: 'Nur Kamera', aus: 'Aus' };

export function nextSpeechMode(mode) {
  const i = SPEECH_MODES.indexOf(mode);
  return SPEECH_MODES[(i + 1) % SPEECH_MODES.length];
}

/** Gültigen Modus aus den Einstellungen lesen (Standard: alle). */
export function speechMode(settings) {
  return SPEECH_MODES.includes(settings?.speech) ? settings.speech : 'alle';
}

/** Soll ein Dart aus dieser Quelle ("tipp" oder "kamera") angesagt werden? */
export function shouldSpeak(mode, source) {
  if (mode === 'alle') return true;
  if (mode === 'kamera') return source === 'kamera';
  return false;
}

/** Ein Dart als gesprochener Text, z. B. "Tripel 20", "Doppel 16", "Bull". */
export function dartSpeech(d) {
  if (!d || d.seg === 0) return 'Daneben';
  if (d.seg === BULL) return d.mult === 2 ? 'Bull' : '25';
  if (d.mult === 3) return `Tripel ${d.seg}`;
  if (d.mult === 2) return `Doppel ${d.seg}`;
  return String(d.seg);
}

/**
 * Text am Ende einer Aufnahme (info aus visitEndInfo) bzw. bei Spielende.
 * ct = Cut Throat (Summe sind dort Marks).
 */
export function visitSpeech(info, { ct = false, finished = false, winnerName = '' } = {}) {
  if (finished) return winnerName ? `Spiel gewonnen, ${winnerName}!` : 'Spiel gewonnen!';
  if (!info) return '';
  if (info.bust) return 'Überworfen';
  if (ct) {
    const m = info.total === 1 ? '1 Treffer' : `${info.total} Treffer`;
    return info.given ? `${m}, ${info.given} verteilt` : m;
  }
  return String(info.total);
}

/** Spricht Texte nacheinander mit einer deutschen Stimme. */
export class Announcer {
  constructor(synth = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance) {
    this.synth = synth;
    this.Utterance = Utterance;
    this.voice = null;
    this.unlocked = false;
    if (this.synth?.addEventListener) this.synth.addEventListener('voiceschanged', () => this.pickVoice());
    this.pickVoice();
  }

  get available() {
    return !!(this.synth && this.Utterance);
  }

  pickVoice() {
    const voices = this.synth?.getVoices?.() || [];
    const de = voices.filter((v) => /^de/i.test(v.lang));
    this.voice = de.find((v) => /de[-_]DE/i.test(v.lang) && v.localService) || de.find((v) => /de[-_]DE/i.test(v.lang)) || de[0] || null;
  }

  /**
   * iOS spricht erst, nachdem einmal innerhalb eines Tipps gesprochen wurde.
   * Deshalb beim ersten Tipp eine leere Ansage abschicken; danach gehen auch
   * Kamera-Darts ohne Tipp.
   */
  unlock() {
    if (this.unlocked || !this.available) return;
    this.unlocked = true;
    const u = new this.Utterance(' ');
    u.volume = 0;
    this.synth.speak(u);
  }

  say(text) {
    if (!text || !this.available) return;
    if (!this.voice) this.pickVoice();
    const u = new this.Utterance(text);
    u.lang = 'de-DE';
    if (this.voice) u.voice = this.voice;
    u.rate = 1.05;
    this.synth.speak(u);
  }

  stop() {
    if (this.available) this.synth.cancel();
  }
}
