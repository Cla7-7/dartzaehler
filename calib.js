// Kalibrierung am iPad: Das iPhone schickt ein Standbild, hier werden die
// vier Drahtkreuzungen angetippt. Das iPhone muss dafür nicht berührt werden.

import { CALIB_POINTS, calibrate } from './vision.js';
import { drawBoard, miniBoardSVG } from './boardview.js';
import { boardTurns, turnSize, unturnPoint, applyTurn } from './turn.js';

// Zuletzt bekannte Drehung je Kamera (für Bilder ohne Kalibrierpunkte).
const lastTurn = new Map();

export class Calibrator {
  /** onSend(points, w, h, cam) schickt die Punkte (Standbild-Pixel), onSnap(cam) fordert ein neues Bild an. */
  constructor({ onSend, onSnap, onClose, onAuto, camName }) {
    this.camName = camName;
    this.onAuto = onAuto;
    this.onSend = onSend;
    this.onSnap = onSnap;
    this.onClose = onClose;
    this.el = null;
    this.frame = null;
    this.points = [];
    this.drag = null; // { index, pointer: {x,y} }
    this.auto = null; // Text, wenn die Kamera sich selbst kalibriert hat
    this.dirty = false; // Punkte von Hand verändert
    this.full = false; // ganzes Kamerabild statt nur Board-Ausschnitt
    this.crop = null; // Ausschnitt des aktuellen Standbilds im Video
    this.turn = 0; // Vierteldrehungen der Anzeige (Handy seitlich oder kopfüber)
    this.turnManual = false; // per Taste „Drehen“ festgelegt
  }

  get isOpen() { return !!this.el; }

  /**
   * Fenster öffnen und auf das Standbild warten. cam: Kennung der Kamera.
   * auto: Text, wenn die Kamera sich gerade selbst kalibriert hat (dann nur nachsehen).
   */
  open(cam = null, { auto = null } = {}) {
    if (this.el && cam && this.cam && cam !== this.cam) return;
    if (cam) this.cam = cam;
    if (auto !== null) { this.auto = auto; this.dirty = false; }
    this.build();
    this.render();
  }

  /** Neues Standbild von der Kamera. */
  setFrame(frame) {
    if (this.cam && frame.cam && frame.cam !== this.cam) return; // Bild einer anderen Kamera
    const img = new Image();
    img.onload = () => {
      // Ausschnitt geändert (ganzes Bild <-> nur Board): gesetzte Punkte mitnehmen.
      const crop = cropOf(frame);
      if (this.points.length && this.crop) this.points = moveToCrop(this.points, this.crop, crop);
      this.crop = crop;
      this.frame = { ...frame, img };
      if (!this.points.length && frame.points?.length === 4) this.points = frame.points.map((p) => ({ ...p }));
      if (!this.turnManual) {
        const t = boardTurns(frame.points);
        if (t !== null) lastTurn.set(this.cam || frame.cam, t);
        this.turn = t ?? lastTurn.get(this.cam || frame.cam) ?? 0;
      }
      this.open();
    };
    img.src = frame.image;
  }

  build() {
    if (this.el) return;
    const el = document.createElement('div');
    el.className = 'overlay review-overlay';
    el.innerHTML = `
      <div class="dialog review-dialog calib-dialog" role="dialog" aria-modal="true" aria-labelledby="cb-title">
        <div class="calib-head">
          <svg class="calib-mini" viewBox="-200 -200 400 400" aria-hidden="true"></svg>
          <div>
            <h2 id="cb-title">Kamera kalibrieren</h2>
            <p class="muted calib-text" style="margin:0"></p>
          </div>
        </div>
        <div class="calib-hints" hidden></div>
        <div class="review-wrap"><canvas class="review-canvas calib-canvas"></canvas><p class="muted calib-wait">Warte auf das Bild vom iPhone …</p></div>
        <div class="row">
          <button class="btn ghost" data-cb="close">Abbrechen</button>
          <button class="btn" data-cb="snap">Neues Bild</button>
          <button class="btn" data-cb="full">Ganzes Bild</button>
          <button class="btn" data-cb="turn" title="Bild drehen, wenn das Handy seitlich oder kopfüber steht">Drehen ↻</button>
          <button class="btn" data-cb="auto">Automatisch</button>
          <button class="btn" data-cb="undo">Letzten Punkt löschen</button>
          <span class="spacer"></span>
          <button class="btn primary" data-cb="send">Übernehmen</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    this.el = el;
    this.canvas = el.querySelector('canvas');
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cb]');
      if (!b || b.disabled) return;
      const a = b.dataset.cb;
      if (a === 'close') this.close();
      else if (a === 'auto') { const cam = this.cam; this.close(); this.onAuto?.(cam); }
      else if (a === 'snap') { this.frame = null; this.render(); this.onSnap(this.cam, this.full); }
      else if (a === 'full') { this.full = !this.full; this.frame = null; this.render(); this.onSnap(this.cam, this.full); }
      else if (a === 'turn') { this.turn = (this.turn + 1) % 4; this.turnManual = true; lastTurn.set(this.cam, this.turn); this.render(); }
      else if (a === 'undo') { this.points.pop(); this.dirty = true; this.render(); }
      else if (a === 'send' && this.auto !== null && !this.dirty) this.close(); // automatische Kalibrierung passt
      else if (a === 'send' && this.points.length === 4 && this.frame) {
        this.onSend(this.points, this.frame.w, this.frame.h, this.cam, this.frame.crop);
        this.close();
      }
    });
    const toImage = (e) => {
      const r = this.canvas.getBoundingClientRect();
      const p = { x: ((e.clientX - r.left) / r.width) * this.canvas.width, y: ((e.clientY - r.top) / r.height) * this.canvas.height };
      return this.frame ? unturnPoint(p, this.frame.w, this.frame.h, this.turn) : p;
    };
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.frame) return;
      e.preventDefault();
      this.canvas.setPointerCapture(e.pointerId);
      const p = toImage(e);
      const r = this.canvas.getBoundingClientRect();
      const grab = (40 * this.canvas.width) / r.width; // 40 Bildschirmpixel
      let index = -1, best = grab;
      this.points.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < best) { best = d; index = i; } });
      if (index < 0) {
        if (this.points.length >= 4) return;
        this.points.push(p);
        index = this.points.length - 1;
      }
      this.dirty = true;
      this.drag = { index, start: p, origin: { ...this.points[index] } };
      this.render();
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const p = toImage(e);
      const d = this.drag;
      this.points[d.index] = { x: d.origin.x + (p.x - d.start.x), y: d.origin.y + (p.y - d.start.y) };
      this.render();
    });
    const up = () => { if (this.drag) { this.drag = null; this.render(); } };
    this.canvas.addEventListener('pointerup', up);
    this.canvas.addEventListener('pointercancel', up);
  }

  render() {
    if (!this.el) return;
    const n = this.points.length;
    const name = this.camName?.(this.cam) || '';
    this.el.querySelector('#cb-title').textContent = `Kamera kalibrieren${name ? ` · ${name}` : ''}`;
    this.el.querySelector('.calib-mini').innerHTML = miniBoardSVG(n, '#8b93a1', '#333');
    this.el.querySelector('.calib-text').innerHTML = !this.frame ? 'Das iPhone schickt gleich ein Bild vom Board.'
      : this.auto !== null && !this.dirty && n === 4
        ? `<b>Automatisch kalibriert</b>${this.auto ? ` (${this.auto})` : ''}. Liegt das gelbe Gitter auf den Drähten? Dann <b>Passt</b>. Sonst Punkte mit dem Finger verschieben und <b>Übernehmen</b>.`
        : n < 4
        ? `<b>Punkt ${n + 1} von 4:</b> Tippe auf die Stelle, wo der Draht <b>${CALIB_POINTS[n].label}</b> auf den äußeren Draht des Double-Rings trifft (roter Punkt im Schema).`
        : 'Liegt das gelbe Gitter auf den Drähten des Boards? Punkte kannst du mit dem Finger verschieben. Dann <b>Übernehmen</b>.';
    this.el.querySelector('[data-cb="send"]').disabled = !(this.frame && n === 4);
    this.el.querySelector('[data-cb="full"]').textContent = this.full ? 'Nur Board' : 'Ganzes Bild';
    this.el.querySelector('[data-cb="send"]').textContent = this.auto !== null && !this.dirty ? 'Passt' : 'Übernehmen';
    this.el.querySelector('[data-cb="undo"]').disabled = !n;
    // Freiwillige Tipps zur Handy-Position (die Erkennung klappt auch ohne).
    const hints = this.frame && Array.isArray(this.frame.hints) ? this.frame.hints.filter((t) => typeof t === 'string').slice(0, 3) : [];
    const hb = this.el.querySelector('.calib-hints');
    hb.hidden = !hints.length;
    hb.innerHTML = hints.length ? `<b>Tipp fürs nächste Aufstellen</b> (freiwillig):<ul>${hints.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '';
    this.el.querySelector('.calib-wait').hidden = !!this.frame;
    this.canvas.hidden = !this.frame;
    if (!this.frame) return;
    const f = this.frame, c = this.canvas;
    const ds = turnSize(f.w, f.h, this.turn);
    c.width = ds.w; c.height = ds.h;
    c.style.aspectRatio = `${ds.w} / ${ds.h}`;
    const ctx = c.getContext('2d');
    applyTurn(ctx, f.w, f.h, this.turn); // ab hier in Pixeln des Kamerabilds
    ctx.drawImage(f.img, 0, 0, f.w, f.h);
    const u = Math.max(f.w, f.h) / 900; // Strichstärke passend zur Bildgröße
    if (n === 4) {
      const cal = calibrate(this.points);
      if (cal) drawBoard(ctx, cal.toImage, { ox: 0, oy: 0, k: 1 }, 'rgba(255,230,0,0.9)', 1.5 * u, 16 * u, this.turn);
    }
    this.points.forEach((p, i) => {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2 * u;
      ctx.beginPath(); ctx.arc(p.x, p.y, 10 * u, 0, 2 * Math.PI); ctx.stroke();
      ctx.fillStyle = this.drag?.index === i ? '#c4262e' : '#1f9d63';
      ctx.beginPath(); ctx.arc(p.x, p.y, 3 * u, 0, 2 * Math.PI); ctx.fill();
    });
    if (this.drag) this.drawLoupe(ctx, this.points[this.drag.index], u);
  }

  /** Lupe in der Ecke gegenüber dem Finger. */
  drawLoupe(ctx, p, u) {
    const f = this.frame;
    const size = 260 * u, zoom = 4, src = size / zoom;
    const left = p.x > f.w / 2;
    const x = left ? 12 * u : f.w - size - 12 * u, y = 12 * u;
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, size, size); ctx.clip();
    ctx.drawImage(f.img, p.x - src / 2, p.y - src / 2, src, src, x, y, size, size);
    ctx.strokeStyle = '#ff2a2a';
    ctx.lineWidth = 2 * u;
    const cx = x + size / 2, cy = y + size / 2, r = 8 * u;
    ctx.beginPath();
    ctx.moveTo(cx - 4 * r, cy); ctx.lineTo(cx - r, cy); ctx.moveTo(cx + r, cy); ctx.lineTo(cx + 4 * r, cy);
    ctx.moveTo(cx, cy - 4 * r); ctx.lineTo(cx, cy - r); ctx.moveTo(cx, cy + r); ctx.lineTo(cx, cy + 4 * r);
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3 * u;
    ctx.strokeRect(x, y, size, size);
  }

  close() {
    this.cam = null;
    this.auto = null;
    this.dirty = false;
    this.el?.remove();
    this.el = null;
    this.frame = null;
    this.points = [];
    this.crop = null;
    this.full = false;
    this.drag = null;
    this.turnManual = false;
    this.onClose?.();
  }
}

/** Wo liegt das Standbild im Video? x_video = x0 + x_bild / k. */
export function cropOf(frame) {
  const c = frame.crop;
  if (c && [c.x0, c.y0, c.k].every(Number.isFinite) && c.k > 0) return { x0: c.x0, y0: c.y0, k: c.k };
  return { x0: 0, y0: 0, k: frame.vw ? frame.w / frame.vw : 1 };
}

/** Punkte von einem Standbild-Ausschnitt in einen anderen umrechnen. */
export function moveToCrop(points, from, to) {
  return points.map((p) => ({ x: (from.x0 + p.x / from.k - to.x0) * to.k, y: (from.y0 + p.y / from.k - to.y0) * to.k }));
}

const esc = (t) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
