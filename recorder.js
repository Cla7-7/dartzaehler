// Eigene Ansage aufnehmen: führt durch alle Ansagen, nimmt per Mikrofon auf,
// schneidet Stille ab und speichert jede Aufnahme sofort als WAV im lokalen
// Soundpaket. Export als ZIP zum Teilen (gleiches Format wie beim Laden).
// Das Fenster hängt am body, damit es app.js' render() übersteht.

import { RECORD_ITEMS, trimSilence, encodeWav, saveClip, renamePack, extOf } from './sounds.js';
import { makeZip } from './training.js';

const RATE = 22050; // reicht für Sprache und halbiert die Größe

export class Recorder {
  /**
   * opts.getPack() -> { name, sounds: Map } | null
   * opts.onChange(pack) nach jeder Änderung
   * opts.play(key) spielt eine Aufnahme ab
   * opts.audioCtx() liefert einen (freigegebenen) AudioContext
   */
  constructor(opts) {
    this.opts = opts;
    this.el = null;
    this.group = 'grund';
    this.idx = 0;
    this.rec = null; // laufende Aufnahme
    this.stream = null;
    this.busy = false;
    this.msg = '';
  }

  get isOpen() { return !!this.el; }

  pack() {
    return this.opts.getPack() || { name: 'Eigene Stimme', sounds: new Map() };
  }

  items() { return RECORD_ITEMS.filter((it) => it.group === this.group); }

  open() {
    if (this.el) return;
    this.el = document.createElement('div');
    this.el.className = 'overlay rec-overlay';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.addEventListener('click', (e) => this.onClick(e));
    this.el.addEventListener('change', (e) => this.onRename(e));
    document.body.appendChild(this.el);
    this.group = 'grund';
    this.idx = this.firstMissing();
    this.draw();
  }

  close() {
    this.stopStream();
    this.el?.remove();
    this.el = null;
  }

  firstMissing(from = 0) {
    const its = this.items();
    const s = this.pack().sounds;
    for (let k = 0; k < its.length; k++) {
      const i = (from + k) % its.length;
      if (!s.has(its[i].key)) return i;
    }
    return Math.min(from, its.length - 1);
  }

  draw() {
    if (!this.el) return;
    const pack = this.pack();
    const s = pack.sounds;
    const its = this.items();
    const it = its[this.idx];
    const count = (g) => RECORD_ITEMS.filter((x) => x.group === g && s.has(x.key)).length;
    const total = (g) => RECORD_ITEMS.filter((x) => x.group === g).length;
    const has = s.has(it.key);
    const chips = its.map((x, i) => `<button class="rec-chip ${s.has(x.key) ? 'done' : ''} ${i === this.idx ? 'cur' : ''}" data-rec="pick" data-i="${i}">${esc(x.key === 'outside' ? 'Daneben' : x.key === 'busted' ? 'Überw.' : x.key === 'gameshot' ? 'Sieg' : x.key === 'gameon' ? 'Game on' : x.key === 'gesamt' ? 'Gesamt' : x.key === 'double' ? 'Double' : x.key === 'triple' ? 'Triple' : x.key === 'bull' ? 'Bull' : x.key)}</button>`).join('');
    this.el.innerHTML = `<div class="dialog rec">
      <h2>Eigene Ansage aufnehmen</h2>
      <label class="rec-name">Name <input type="text" value="${esc(pack.name)}" data-rec-input="name" maxlength="40"></label>
      <div class="seg">
        <button data-rec="group" data-v="grund" aria-pressed="${this.group === 'grund'}">Grundpaket ${count('grund')}/${total('grund')}</button>
        <button data-rec="group" data-v="summe" aria-pressed="${this.group === 'summe'}">Summen 21–100 (freiwillig) ${count('summe')}/${total('summe')}</button>
      </div>
      <div class="rec-card">
        <div class="rec-say">Sag: <b>${esc(it.say)}</b></div>
        <div class="muted">${this.rec ? '<span class="rec-dot"></span> Aufnahme läuft … zum Beenden tippen' : this.busy ? 'Wird gespeichert …' : this.msg ? esc(this.msg) : has ? 'Aufgenommen ✓' : 'Noch nicht aufgenommen'}</div>
        <div class="row">
          <button class="btn" data-rec="prev">‹ Zurück</button>
          <button class="btn primary rec-big" data-rec="${this.rec ? 'stop' : 'start'}" ${this.busy ? 'disabled' : ''}>${this.rec ? '■ Stopp' : has ? '● Neu aufnehmen' : '● Aufnehmen'}</button>
          <button class="btn" data-rec="play" ${has && !this.rec ? '' : 'disabled'}>▶ Anhören</button>
          <button class="btn" data-rec="next">Weiter ›</button>
        </div>
      </div>
      <div class="rec-chips">${chips}</div>
      <p class="muted">Kurz und deutlich sprechen, Stille vorne und hinten wird abgeschnitten. Double und Triple setzt die App zusammen („Triple“ + „20“), Summen bis 20 auch („Gesamt“ + „15“), über 100 aus „100“ + Rest („hundert“ + „vierzig“). Fehlt eine Aufnahme, spricht die Computerstimme.</p>
      <div class="row">
        <button class="btn" data-rec="export" ${s.size ? '' : 'disabled'}>Als ZIP teilen</button>
        <span class="spacer"></span>
        <button class="btn primary" data-rec="close">Fertig</button>
      </div>
    </div>`;
  }

  async onClick(e) {
    const b = e.target.closest('[data-rec]');
    if (!b || b.disabled) return;
    const a = b.dataset.rec;
    const n = this.items().length;
    this.msg = '';
    if (a === 'close') { if (this.rec) await this.stop(); this.close(); return; }
    if (this.rec && a !== 'stop') return;
    switch (a) {
      case 'group': this.group = b.dataset.v; this.idx = this.firstMissing(); break;
      case 'pick': this.idx = Number(b.dataset.i); break;
      case 'prev': this.idx = (this.idx - 1 + n) % n; break;
      case 'next': this.idx = (this.idx + 1) % n; break;
      case 'play': this.opts.play(this.items()[this.idx].key); return;
      case 'start': await this.start(); break;
      case 'stop': await this.stop(); break;
      case 'export': this.exportZip(); return;
      default: return;
    }
    this.draw();
  }

  async onRename(e) {
    if (e.target.dataset.recInput !== 'name') return;
    const name = e.target.value.trim() || 'Eigene Stimme';
    await renamePack(name);
    const p = this.pack();
    this.opts.onChange({ name, sounds: p.sounds });
  }

  async start() {
    try {
      if (!this.stream) this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
    } catch {
      this.msg = 'Kein Zugriff aufs Mikrofon. In den Einstellungen für Safari das Mikrofon erlauben.';
      return;
    }
    const chunks = [];
    const mr = new MediaRecorder(this.stream);
    mr.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
    const stopped = new Promise((res) => { mr.onstop = () => res(new Blob(chunks, { type: mr.mimeType || chunks[0]?.type || 'audio/mp4' })); });
    mr.start();
    this.rec = { mr, stopped, key: this.items()[this.idx].key };
  }

  async stop() {
    const r = this.rec;
    if (!r) return;
    this.rec = null;
    this.busy = true;
    this.draw();
    try {
      r.mr.stop();
      const raw = await r.stopped;
      const wav = await this.toWav(raw);
      if (!wav) { this.msg = 'Nichts gehört, bitte nochmal.'; return; }
      const pack = this.pack();
      await saveClip(r.key, wav, pack.name);
      const sounds = new Map(pack.sounds);
      sounds.set(r.key, wav);
      this.opts.onChange({ name: pack.name, sounds });
      this.opts.play(r.key);
      this.idx = this.firstMissing(this.idx);
    } catch (err) {
      this.msg = `Aufnahme fehlgeschlagen: ${err.message || err}`;
    } finally {
      this.busy = false;
    }
  }

  /** Aufnahme -> getrimmtes Mono-WAV mit 22 kHz (oder null bei Stille). */
  async toWav(blob) {
    const ctx = this.opts.audioCtx();
    const data = await blob.arrayBuffer();
    const buf = await new Promise((res, rej) => ctx.decodeAudioData(data, res, rej));
    const mono = buf.getChannelData(0);
    const cut = trimSilence(mono, buf.sampleRate);
    if (cut.length < buf.sampleRate * 0.08) return null;
    const len = Math.ceil(cut.length * RATE / buf.sampleRate);
    const off = new OfflineAudioContext(1, len, RATE);
    const src = off.createBuffer(1, cut.length, buf.sampleRate);
    src.copyToChannel(cut, 0);
    const node = off.createBufferSource();
    node.buffer = src;
    node.connect(off.destination);
    node.start();
    const out = await off.startRendering();
    return new Blob([encodeWav(out.getChannelData(0), RATE)], { type: 'audio/wav' });
  }

  async exportZip() {
    const pack = this.pack();
    const files = [];
    for (const [k, b] of pack.sounds) files.push({ name: `${k}.${extOf(b.type)}`, data: new Uint8Array(await b.arrayBuffer()) });
    const blob = makeZip(files);
    const name = `${pack.name.replace(/[^\wäöüÄÖÜß -]+/g, '').trim().replace(/\s+/g, '_') || 'soundpaket'}.zip`;
    const file = new File([blob], name, { type: 'application/zip' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: pack.name }); } catch { /* abgebrochen */ }
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  stopStream() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
