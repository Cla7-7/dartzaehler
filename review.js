// Spitzen markieren (Trainingsmodus) auf dem iPad.
// Die Kamera schickt nach jedem Dart einen vergrößerten Bildausschnitt (plus
// ganzes Board), bei von Hand eingetragenen oder korrigierten Darts ein Bild
// vom ganzen Board. Markiert wird eine ganze Aufnahme auf einmal: ein Bild
// vom Board, die Darts darauf mit 1, 2, 3 nummeriert, daneben die Liste mit
// der geworfenen Zahl. Das Fenster ist unabhängig vom Rest der Oberfläche,
// die bei jedem Tipp neu gezeichnet wird.

import { calibrate, applyH, scoreAt } from './vision.js';
import { dartLabel } from './logic.js';
import { boardTurns, unturnPoint, applyTurn, uprightText } from './turn.js';

/** Unverortete Darts (z. B. Nachfrage noch offen) warten so lange auf ihre Aufnahme. */
export const LOCATE_WAIT_MS = 15000;

export class Reviewer {
  /**
   * onDone(sample, tip | null): tip in Pixeln des Bilds von sample, null = kein Dart.
   * locate(item): { key, player, visitNo, nr, closed, label } | { pending: true } | null
   *   (null: Dart gehört zu keiner Aufnahme, wird allein markiert).
   * relabel(item, dart): Zahl des Darts im Spiel ändern, liefert die neue Anzeige oder null.
   */
  constructor(onDone, locate = () => null, relabel = null) {
    this.onDone = onDone;
    this.locate = locate;
    this.relabel = relabel;
    this.picking = false; // Zahlenauswahl „Zahl ändern“ offen
    this.pickMult = 1;
    this.queue = [];
    this.group = null;
    this.el = null;
    this.drag = false;
  }

  get count() {
    return this.queue.length + (this.group ? this.group.rows.filter((r) => r.state === 'open').length : 0);
  }

  get isOpen() { return !!this.group; }

  add(sample) {
    const img = new Image();
    img.src = sample.image;
    const item = { ...sample, img, addedAt: Date.now() };
    if (sample.board?.image) {
      // Ganzes Board als zweite Ansicht.
      const b = sample.board;
      const bimg = new Image();
      bimg.src = b.image;
      item.boardView = { ...sample, image: b.image, size: b.size, box: b.box, img: bimg, guess: mapPoint(sample, b, sample.guess), board: undefined, view: 'board' };
    }
    // Gehört der Dart zur gerade offenen Aufnahme: gleich in die Liste.
    if (this.group && !this.group.alone) {
      const loc = this.locate(item);
      if (loc?.key === this.group.key) { this.addRow(item, loc); this.refresh(); return; }
    }
    this.queue.push(item);
  }

  /**
   * Fenster öffnen, sobald eine Aufnahme fertig geworfen ist.
   * force (Taste „Spitzen markieren“, Spielende): auch laufende Aufnahmen und „Später“.
   */
  open(force = false) {
    if (this.group || !this.queue.length) return;
    if (force) for (const it of this.queue) it.later = false;
    const g = this.takeGroup(force);
    if (!g) return;
    this.group = g;
    this.build();
    this.mode = this.group.pic ? 'board' : 'crop';
    this.activate(this.group.rows.findIndex((r) => r.state === 'open'));
  }

  /** Erste markierbare Aufnahme aus der Warteschlange nehmen. */
  takeGroup(force) {
    const now = Date.now();
    const locs = this.queue.map((it) => (it.alone ? null : this.locate(it)));
    const ready = (i) => {
      const it = this.queue[i], loc = locs[i];
      if (it.later) return false;
      if (force) return true;
      if (loc?.pending) return now - it.addedAt > LOCATE_WAIT_MS;
      return !loc || loc.closed;
    };
    const i = this.queue.findIndex((_, k) => ready(k));
    if (i < 0) return null;
    const loc = locs[i]?.key ? locs[i] : null;
    const take = loc ? this.queue.map((_, k) => k).filter((k) => locs[k]?.key === loc.key) : [i];
    const g = { key: loc ? loc.key : `allein-${now}-${i}`, alone: !loc, loc, rows: [], pic: null };
    this.group = g;
    for (const k of take) this.addRow(this.queue[k], locs[k]?.key ? locs[k] : null);
    this.queue = this.queue.filter((_, k) => !take.includes(k));
    this.group = null;
    return g;
  }

  addRow(item, loc) {
    const g = this.group;
    const own = ownViews(item);
    const row = { item, loc, own, state: 'open', tip: toVideo(own.main, item.guess), guess: toVideo(own.main, item.guess) };
    g.rows.push(row);
    g.rows.sort((a, b) => (a.loc?.nr ?? 9) - (b.loc?.nr ?? 9));
    // Bild der Aufnahme: das neueste Board-Bild, darauf stecken alle Darts.
    const boards = g.rows.filter((r) => r.own.board);
    if (boards.length) g.pic = boards.reduce((a, b) => (b.item.addedAt >= a.item.addedAt ? b : a)).own.board;
  }

  get row() { return this.group?.rows[this.active] || null; }

  /** Ansicht, die gerade gezeigt wird: Board der Aufnahme oder Ausschnitt des aktiven Darts. */
  get viewImg() {
    const r = this.row;
    if (this.mode === 'board' && this.group.pic) return this.group.pic;
    return r?.own.crop || r?.own.board || this.group.pic;
  }

  activate(i) {
    if (i < 0) { this.nextGroup(); return; }
    this.active = i;
    const r = this.row;
    if (this.mode === 'crop' && !r.own.crop) this.mode = 'board';
    if (!this.group.pic) this.mode = 'crop';
    this.picking = false;
    const note = this.el?.querySelector('.rv-note');
    if (note) { note.value = ''; this.el.querySelector('.rv-problem').hidden = true; }
    this.resetView();
    this.refresh();
  }

  nextGroup() {
    this.group = null;
    const g = this.takeGroup(false);
    if (!g) { this.close(); return; }
    this.group = g;
    this.mode = g.pic ? 'board' : 'crop';
    this.activate(g.rows.findIndex((r) => r.state === 'open'));
  }

  build() {
    if (this.el) return;
    const el = document.createElement('div');
    el.className = 'overlay review-overlay';
    el.innerHTML = `
      <div class="dialog review-dialog" role="dialog" aria-modal="true" aria-labelledby="rv-title">
        <div class="review-head">
          <h2 id="rv-title"></h2>
          <p class="muted rv-hint" style="margin:0"></p>
        </div>
        <div class="rv-problem" hidden>
          <div class="row">
            <button class="btn small" data-rv-note="Kamera hing">Kamera hing</button>
            <button class="btn small" data-rv-note="Falsches oder altes Bild">Falsches oder altes Bild</button>
            <button class="btn small" data-rv-note="Dart nicht zu sehen">Dart nicht zu sehen</button>
          </div>
          <input type="text" class="rv-note" maxlength="200" placeholder="Was war los? (freiwillig, kommt mit in den Export)">
        </div>
        <div class="review-body">
          <div class="review-wrap"><canvas class="review-canvas"></canvas></div>
          <div class="rv-side">
            <div class="rv-now"></div>
            <div class="rv-list"></div>
          </div>
        </div>
        <div class="row">
          <button class="btn" data-rv="nodart">Kein Dart</button>
          <button class="btn ghost" data-rv="later">Später</button>
          <button class="btn" data-rv="board">Ganzes Board</button>
          <button class="btn" data-rv="unzoom" hidden>Ganz zeigen</button>
          <button class="btn ghost" data-rv="problem">Problem melden</button>
          <span class="spacer"></span>
          <button class="btn primary" data-rv="ok">Passt</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    this.el = el;
    this.canvas = el.querySelector('canvas');
    const note = el.querySelector('.rv-note');
    el.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-rv-note]');
      if (chip) {
        const t = chip.dataset.rvNote;
        note.value = note.value.includes(t) ? note.value : [t, note.value].filter(Boolean).join(', ');
        return;
      }
      const set = e.target.closest('[data-rv-set]');
      if (set) { const [seg, mult] = set.dataset.rvSet.split(',').map(Number); this.setValue({ seg, mult }); return; }
      const mult = e.target.closest('[data-rv-mult]');
      if (mult) { this.pickMult = Number(mult.dataset.rvMult); this.refresh(); return; }
      const pick = e.target.closest('[data-rv-row]');
      if (pick) {
        const i = Number(pick.dataset.rvRow);
        if (this.group.rows[i]?.state === 'open') this.activate(i);
        return;
      }
      const b = e.target.closest('[data-rv]');
      if (!b) return;
      const a = b.dataset.rv;
      if (a === 'later') { this.later(); return; }
      if (a === 'pick') { this.picking = !this.picking; this.pickMult = 1; this.refresh(); return; }
      if (a === 'board') { this.mode = this.mode === 'board' ? 'crop' : 'board'; this.resetView(); this.refresh(); return; }
      if (a === 'unzoom') { this.resetView(); this.draw(); return; }
      if (a === 'problem') { const p = el.querySelector('.rv-problem'); p.hidden = !p.hidden; if (!p.hidden) note.focus(); return; }
      this.finish(a === 'ok');
    });
    const point = (e) => {
      const r = this.canvas.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * this.canvas.width, y: ((e.clientY - r.top) / r.height) * this.canvas.height };
    };
    const setTip = (e) => {
      const row = this.row, v = this.viewImg;
      if (row && v) row.tip = toVideo(v, unturnPoint(toImage(this.view, point(e)), v.size, v.size, viewTurn(v)));
    };
    // Ein Finger setzt die Spitze, zwei Finger zoomen und verschieben.
    const pointers = new Map();
    let pinch = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, point(e));
      if (pointers.size === 1) {
        this.tipBefore = this.row ? { ...this.row.tip } : null;
        this.drag = true;
        setTip(e);
      } else if (pointers.size === 2) {
        // Zweiter Finger: doch kein Antippen, sondern Zoomen.
        this.drag = false;
        if (this.tipBefore && this.row) this.row.tip = this.tipBefore;
        const [a, b] = [...pointers.values()];
        pinch = { view: { ...this.view }, dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      }
      this.draw();
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, point(e));
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        this.view = pinchView(pinch.view, pinch.mid, mid, Math.hypot(a.x - b.x, a.y - b.y) / pinch.dist, this.canvas.width);
        this.draw();
      } else if (this.drag) {
        setTip(e);
        this.draw();
      }
    });
    const up = (e) => {
      pointers.delete(e.pointerId);
      this.drag = false;
      if (pointers.size < 2) pinch = null;
      this.updateZoomButton();
      this.refresh(); // Feld unter der Markierung neu anzeigen
    };
    this.canvas.addEventListener('pointerup', up);
    this.canvas.addEventListener('pointercancel', up);
  }

  updateZoomButton() {
    const b = this.el?.querySelector('[data-rv="unzoom"]');
    if (b) b.hidden = !(this.view && this.view.z > 1.01);
  }

  resetView() {
    this.view = { z: 1, ox: 0, oy: 0 };
    this.updateZoomButton();
  }

  /** Kopf, Liste und Bild neu zeichnen. */
  refresh() {
    if (!this.el || !this.group) return;
    const g = this.group, r = this.row;
    const rest = this.queue.length;
    const head = g.loc ? `Aufnahme ${g.loc.visitNo} · ${g.loc.player}` : 'Spitze markieren';
    this.el.querySelector('#rv-title').textContent = head + (rest ? ` · danach noch ${rest}` : '');
    const total = g.rows.length;
    const now = this.el.querySelector('.rv-now');
    const canSet = !!(r?.loc && this.relabel);
    const mark = r ? fieldAtTip(r.item.calib, r.tip) : null;
    const offer = canSet && mark && dartLabel(mark) !== rowLabel(r);
    now.innerHTML = r ? `
      <div class="rv-now-nr">${r.loc ? `Dart ${r.loc.nr}` : 'Dart'}${total > 1 ? ` von ${total}` : ''}</div>
      <div class="rv-now-val">${esc(rowLabel(r))}</div>
      <div class="rv-now-sub">${esc(rowSource(r))}</div>
      ${offer ? `<button class="btn small primary rv-set-mark" data-rv-set="${mark.seg},${mark.mult}">Markierung liegt in ${esc(dartLabel(mark))}: auf ${esc(dartLabel(mark))} ändern</button>` : ''}
      ${canSet ? `<button class="btn small rv-pick-btn" data-rv="pick">${this.picking ? 'Zahl lassen' : 'Zahl ändern'}</button>` : ''}` : '';
    this.el.querySelector('.rv-list').innerHTML = canSet && this.picking ? pickerHTML(this.pickMult) : g.rows.map((x, i) => `
      <button class="rv-row${i === this.active ? ' active' : ''} ${x.state}" data-rv-row="${i}" ${x.state !== 'open' ? 'disabled' : ''}>
        <span class="rv-badge">${x.loc?.nr ?? i + 1}</span>
        <span class="rv-val">${esc(rowLabel(x))}</span>
        <span class="rv-state">${x.state === 'done' ? '✓' : x.state === 'skip' ? 'kein Dart' : i === this.active ? 'jetzt' : 'offen'}</span>
      </button>`).join('');
    const b = this.el.querySelector('[data-rv="board"]');
    b.hidden = !(g.pic && r?.own.crop);
    b.textContent = this.mode === 'board' ? 'Ausschnitt' : 'Ganzes Board';
    const nr = r?.loc ? ` ${r.loc.nr}` : '';
    let hint = this.mode === 'board'
      ? `Tippe auf die Spitze von Dart${nr} (${rowLabel(r)}), rot markiert. Die Zahlen am Bild zeigen, welcher Dart welcher ist.`
      : `Ausschnitt von Dart${nr} (${rowLabel(r)}): Tippe genau auf die Spitze. Gestrichelt: Vorschlag der Kamera.`;
    hint += ' Steckt er nicht mehr: „Kein Dart“. Mit zwei Fingern zoomen.';
    if (r?.item.partner) hint += ' Die Kameras sind sich nicht einig. Einmal markieren reicht, die andere Ansicht rechnet die App aus.';
    this.el.querySelector('.rv-hint').textContent = hint;
    const v = this.viewImg;
    if (!v) return;
    if (v.img.complete) this.draw(); else v.img.onload = () => this.draw();
  }

  draw() {
    const c = this.canvas, v = this.viewImg;
    if (!v || !this.group) return;
    c.width = v.size; c.height = v.size;
    const ctx = c.getContext('2d');
    const z = this.view || { z: 1, ox: 0, oy: 0 };
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, v.size, v.size);
    ctx.setTransform(z.z, 0, 0, z.z, z.ox, z.oy);
    const turn = viewTurn(v);
    applyTurn(ctx, v.size, v.size, turn); // Handy gedreht: Board richtig herum, gezeichnet wird in Bildpixeln
    ctx.drawImage(v.img, 0, 0, v.size, v.size);
    // Markierungen bleiben beim Zoomen gleich groß auf dem Bildschirm.
    const u = v.size / (this.mode === 'board' ? 640 : 320) / z.z;
    const badge = (p, text, fill) => {
      const bx = p.x + 12 * u, by = p.y - 12 * u, rr = 10 * u;
      ctx.fillStyle = fill;
      ctx.beginPath(); ctx.arc(bx, by, rr, 0, 2 * Math.PI); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `bold ${13 * u}px -apple-system, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      uprightText(ctx, turn, text, bx, by + 0.5 * u);
      ctx.textAlign = 'left';
    };
    this.group.rows.forEach((r, i) => {
      if (i === this.active || r.state === 'skip') return;
      const nr = String(r.loc?.nr ?? i + 1);
      if (r.state === 'done') {
        const p = fromVideo(v, r.tip);
        ctx.fillStyle = '#1e9e4a';
        ctx.beginPath(); ctx.arc(p.x, p.y, 4 * u, 0, 2 * Math.PI); ctx.fill();
        badge(p, nr, '#1e9e4a');
      } else {
        const p = fromVideo(v, r.guess);
        ctx.lineWidth = 1.5 * u;
        ctx.strokeStyle = 'rgba(255,255,255,0.7)';
        ctx.setLineDash([3 * u, 3 * u]);
        ctx.beginPath(); ctx.arc(p.x, p.y, 7 * u, 0, 2 * Math.PI); ctx.stroke();
        ctx.setLineDash([]);
        badge(p, nr, 'rgba(90,90,90,0.9)');
      }
    });
    const r = this.row;
    if (!r) return;
    const g = fromVideo(v, r.guess);
    ctx.lineWidth = 1.5 * u;
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.setLineDash([4 * u, 4 * u]);
    ctx.beginPath(); ctx.arc(g.x, g.y, 8 * u, 0, 2 * Math.PI); ctx.stroke();
    ctx.setLineDash([]);
    const t = fromVideo(v, r.tip), rr = 5 * u;
    ctx.strokeStyle = '#ff2a2a';
    ctx.lineWidth = 2 * u;
    ctx.beginPath();
    ctx.moveTo(t.x - 3 * rr, t.y); ctx.lineTo(t.x - rr, t.y);
    ctx.moveTo(t.x + rr, t.y); ctx.lineTo(t.x + 3 * rr, t.y);
    ctx.moveTo(t.x, t.y - 3 * rr); ctx.lineTo(t.x, t.y - rr);
    ctx.moveTo(t.x, t.y + rr); ctx.lineTo(t.x, t.y + 3 * rr);
    ctx.stroke();
    badge(t, String(r.loc?.nr ?? this.active + 1), '#ff2a2a');
  }

  /** Zahl des aktiven Darts im Spiel ändern (falsch vorgeschlagenes Feld). */
  setValue(dart) {
    const r = this.row;
    if (!r?.loc || !this.relabel) return;
    const from = rowLabel(r);
    const label = this.relabel(r.item, dart);
    if (!label) return;
    r.loc = { ...r.loc, label };
    if (from !== label) r.relabel = { from: r.relabel?.from || from, to: label };
    this.picking = false;
    this.refresh();
  }

  /** Aktiven Dart speichern (Spitze oder „Kein Dart“) und zum nächsten. */
  finish(isDart) {
    const r = this.row;
    if (!r) return;
    const note = this.el?.querySelector('.rv-note')?.value.trim();
    const { sample, tip } = isDart ? sampleForTip(r.item, r.tip) : { sample: r.item, tip: null };
    if (note) sample.note = note.slice(0, 200);
    if (r.relabel) sample.relabel = r.relabel;
    r.state = isDart ? 'done' : 'skip';
    this.onDone(sample, tip);
    const next = this.group.rows.findIndex((x, i) => x.state === 'open' && i > this.active);
    this.activate(next >= 0 ? next : this.group.rows.findIndex((x) => x.state === 'open'));
  }

  /** „Später“: offene Darts dieser Aufnahme zurück, öffnet erst wieder per Taste. */
  later() {
    const open = this.group.rows.filter((r) => r.state === 'open').map((r) => ({ ...r.item, later: true }));
    this.queue.unshift(...open);
    for (const it of this.queue) it.later = true;
    this.close();
  }

  close() {
    this.group = null;
    this.el?.remove();
    this.el = null;
    this.onDone(null, null); // nur zum Neuzeichnen
  }
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Geworfene Zahl, wie sie im Spiel zählt (sonst der Vorschlag). */
export function rowLabel(r) {
  return r?.loc?.label || r?.item.guessLabel || '?';
}

/** Woher der Wert kommt, in Worten. */
export function rowSource(r) {
  const it = r.item;
  if (it.manual === 'übersehen') return 'von Hand eingetragen (Kamera hat ihn verpasst)';
  if (it.manual === 'korrigiert') return `von Hand korrigiert${it.cameraLabel ? ` (Kamera: ${it.cameraLabel})` : ''}`;
  const cam = it.camName || 'Kamera';
  return r.loc?.label && r.loc.label !== it.guessLabel ? `${cam} sah ${it.guessLabel}, gezählt ${r.loc.label}` : `${cam} hat ihn erkannt`;
}

/** Ansichten eines Darts: Ausschnitt (falls vorhanden) und ganzes Board. */
export function ownViews(item) {
  if (item.view === 'board') {
    const b = { img: item.img, size: item.size, box: item.box, sample: item };
    return { crop: null, board: b, main: b };
  }
  const crop = { img: item.img, size: item.size, box: item.box, sample: item };
  const bv = item.boardView;
  const board = bv ? { img: bv.img, size: bv.size, box: bv.box, sample: bv } : null;
  return { crop, board, main: crop };
}

/** Bildpunkt (Pixel von view.size) in Kamerapixel umrechnen. */
export function toVideo(view, p) {
  const k = view.box.side / view.size;
  return { x: view.box.x + p.x * k, y: view.box.y + p.y * k };
}

/** Kamerapixel in Bildpunkt von view umrechnen. */
export function fromVideo(view, p) {
  const k = view.size / view.box.side;
  return { x: (p.x - view.box.x) * k, y: (p.y - view.box.y) * k };
}

/** Punkt aus einem Bild ins andere (beide mit box/size in Kamerapixeln). */
export function mapPoint(from, to, p) {
  return fromVideo(to, toVideo(from, p));
}

/**
 * Welches Beispiel wird gespeichert? Liegt die Spitze im Ausschnitt, der
 * Ausschnitt (wie bisher), sonst das Board-Bild dieses Darts.
 */
export function sampleForTip(item, tipVideo) {
  const v = ownViews(item);
  if (v.crop) {
    const p = fromVideo(v.crop, tipVideo);
    if (p.x >= 0 && p.y >= 0 && p.x <= v.crop.size && p.y <= v.crop.size) return { sample: item, tip: round(p) };
  }
  if (v.board) return { sample: v.board.sample, tip: round(fromVideo(v.board, tipVideo)) };
  return { sample: item, tip: round(fromVideo(v.crop, tipVideo)) };
}

/** Vierteldrehungen für die Anzeige eines Bilds (aus den Kalibrierpunkten seiner Kamera). */
export function viewTurn(view) {
  return boardTurns(view?.sample?.calib) || 0;
}

/** Feld unter einer Spitze (Kamerapixel) laut Kalibrierung, sonst null. */
export function fieldAtTip(calib, tip) {
  if (!Array.isArray(calib) || calib.length !== 4 || !tip) return null;
  const cal = calibrate(calib);
  if (!cal) return null;
  const b = applyH(cal.toBoard, tip.x, tip.y);
  return Number.isFinite(b.x) && Number.isFinite(b.y) ? scoreAt(b.x, b.y) : null;
}

/** Zahlenauswahl für „Zahl ändern“: Single/Double/Triple, 1–20, 25, Bull, daneben. */
export function pickerHTML(mult) {
  const m = [1, 2, 3].includes(mult) ? mult : 1;
  const tabs = [[1, 'Single'], [2, 'Double'], [3, 'Triple']]
    .map(([k, t]) => `<button class="btn small${k === m ? ' primary' : ''}" data-rv-mult="${k}">${t}</button>`).join('');
  const nums = Array.from({ length: 20 }, (_, i) => `<button class="btn rv-num" data-rv-set="${i + 1},${m}">${i + 1}</button>`).join('');
  return `<div class="rv-picker">
    <div class="rv-tabs">${tabs}</div>
    <div class="rv-nums">${nums}</div>
    <div class="rv-tabs">
      <button class="btn small" data-rv-set="25,1">25</button>
      <button class="btn small" data-rv-set="25,2">Bull</button>
      <button class="btn small" data-rv-set="0,1">Daneben</button>
    </div>
  </div>`;
}

const round = (p) => ({ x: +p.x.toFixed(1), y: +p.y.toFixed(1) });

/**
 * Wo steckt Dart Nummer idx (Index in game.darts) im Spielstand?
 * Liefert Spieler, Aufnahme-Nummer (je Spieler ab 1), Dart-Nummer in der
 * Aufnahme (1–3) und ob die Aufnahme fertig geworfen ist.
 */
export function locateDart(state, idx) {
  for (let p = 0; p < state.players.length; p++) {
    const pl = state.players[p];
    const visits = [...pl.visits];
    const open = state.currentVisit && state.current === p && !state.finished ? state.currentVisit : null;
    if (open) visits.push(open);
    for (let v = 0; v < visits.length; v++) {
      const k = visits[v].darts.indexOf(idx);
      if (k >= 0) {
        return { key: `${p}-${v}`, player: pl.name, visitNo: v + 1, nr: k + 1, closed: visits[v] !== open || !!state.finished };
      }
    }
  }
  return null;
}

/** Bildschirm- (Canvas-) Punkt in Bildpixel umrechnen. view: { z, ox, oy }. */
export function toImage(view, p) {
  const v = view || { z: 1, ox: 0, oy: 0 };
  return { x: (p.x - v.ox) / v.z, y: (p.y - v.oy) / v.z };
}

/**
 * Zoom mit zwei Fingern: Der Bildpunkt unter der Fingermitte beim Aufsetzen
 * bleibt unter der aktuellen Fingermitte. Zoom 1–8, Bild füllt immer das Feld.
 */
export function pinchView(start, mid0, mid, factor, size) {
  const z = Math.min(8, Math.max(1, start.z * factor));
  const ix = (mid0.x - start.ox) / start.z, iy = (mid0.y - start.oy) / start.z;
  const clamp = (o) => Math.min(0, Math.max(size - size * z, o));
  return { z, ox: clamp(mid.x - ix * z), oy: clamp(mid.y - iy * z) };
}
