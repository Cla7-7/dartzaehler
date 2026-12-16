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

/** Sprechtempo (Faktor für die Web Speech API). */
export const SPEECH_RATES = { langsam: 0.85, normal: 1, schnell: 1.15 };
export const RATE_LABEL = { langsam: 'Langsam', normal: 'Normal', schnell: 'Schnell' };

export function speechRate(settings) {
  return SPEECH_RATES[settings?.speechRate] ? settings.speechRate : 'normal';
}

/** Qualität einer Apple-Stimme aus Kennung/Name: premium, erweitert oder einfach. */
export function voiceQuality(v) {
  const s = `${v.voiceURI || ''} ${v.name || ''}`.toLowerCase();
  if (/premium/.test(s)) return 'premium';
  if (/enhanced|erweitert|verbessert/.test(s)) return 'erweitert';
  return 'einfach';
}

// Spaßstimmen von Apple (Eloquence/Novelty), die nicht als Standard taugen.
const FUN_VOICES = /eloquence|novelty|grandma|grandpa|oma|opa|rocko|sandy|shelley|eddy|flo|reed|bubbles|bahh|bells|boing|jester|organ|superstar|trinoids|whisper|wobble|zarvox|albert|bad news|good news|cellos/i;

/** Deutsche Stimmen, beste zuerst (Premium, Erweitert, dann normale, Spaßstimmen zuletzt). */
export function germanVoices(voices) {
  const rank = (v) => {
    const q = { premium: 0, erweitert: 1, einfach: 2 }[voiceQuality(v)];
    const fun = FUN_VOICES.test(`${v.voiceURI || ''} ${v.name || ''}`) ? 10 : 0;
    const de = /de[-_]DE/i.test(v.lang) ? 0 : 1;
    return fun + q * 2 + de;
  };
  return (voices || [])
    .filter((v) => /^de/i.test(v.lang || ''))
    .map((v, i) => ({ v, i, r: rank(v) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.v);
}

/** Anzeigename einer Stimme, z. B. "Anna (Premium)". */
export function voiceLabel(v) {
  const q = voiceQuality(v);
  const name = (v.name || 'Stimme').replace(/\s*\((premium|enhanced|erweitert|verbessert)\)/i, '');
  const region = /de[-_]AT/i.test(v.lang) ? ', Österreich' : /de[-_]CH/i.test(v.lang) ? ', Schweiz' : '';
  return `${name}${q === 'einfach' ? '' : q === 'premium' ? ' (Premium)' : ' (Erweitert)'}${region}`;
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
    const m = `Gesamt ${info.total} Treffer`;
    return info.given ? `${m}, ${info.given} verteilt` : m;
  }
  return `Gesamt ${info.total}`;
}

/** Spricht Texte nacheinander mit einer deutschen Stimme. */
export class Announcer {
  constructor(synth = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance) {
    this.synth = synth;
    this.Utterance = Utterance;
    this.voice = null;
    this.voiceURI = '';
    this.rate = 1;
    this.unlocked = false;
    if (this.synth?.addEventListener) this.synth.addEventListener('voiceschanged', () => this.pickVoice());
    this.pickVoice();
  }

  get available() {
    return !!(this.synth && this.Utterance);
  }

  /** Alle deutschen Stimmen des Geräts, beste zuerst. */
  voices() {
    return germanVoices(this.synth?.getVoices?.() || []);
  }

  /** Gewünschte Stimme (voiceURI, leer = automatisch die beste). */
  setVoice(uri) {
    this.voiceURI = uri || '';
    this.pickVoice();
  }

  pickVoice() {
    const de = this.voices();
    this.voice = (this.voiceURI && de.find((v) => v.voiceURI === this.voiceURI)) || de[0] || null;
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
    // Ein Fehler der Sprachausgabe darf nie das Eintragen eines Darts stoppen.
    try {
      const u = new this.Utterance(text);
      u.lang = 'de-DE';
      if (this.voice) u.voice = this.voice;
      u.rate = this.rate;
      this.synth.speak(u);
    } catch { /* still bleiben */ }
  }

  /** Wie say, aber mit Promise, das nach dem Sprechen erfüllt ist (für die Sound-Warteschlange). */
  sayAndWait(text) {
    return new Promise((resolve) => {
      if (!text || !this.available) { resolve(); return; }
      if (!this.voice) this.pickVoice();
      const timer = setTimeout(resolve, 1500 + text.length * 150); // falls onend ausbleibt
      const end = () => { clearTimeout(timer); resolve(); };
      try {
        const u = new this.Utterance(text);
        u.lang = 'de-DE';
        if (this.voice) u.voice = this.voice;
        u.rate = this.rate;
        u.onend = end;
        u.onerror = end;
        this.synth.speak(u);
      } catch { end(); }
    });
  }

  stop() {
    if (this.available) this.synth.cancel();
  }
}
