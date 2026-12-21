// Spitzen markieren (Trainingsmodus) auf dem iPad.
// Die Kamera schickt nach jedem Dart einen vergrößerten Bildausschnitt (plus
// ganzes Board), bei von Hand eingetragenen oder korrigierten Darts ein Bild
// vom ganzen Board. Markiert wird eine ganze Aufnahme auf einmal, dreigeteilt:
// oben Dart 1, in der Mitte Dart 2, unten Dart 3, jeweils Bild mit Spitze,
// geworfene Zahl und (im Trainingsmodus) die Felder der Nachfrage. Eine Taste
// „Alle passen“ speichert alles. Das Fenster ist unabhängig vom Rest der
// Oberfläche, die bei jedem Tipp neu gezeichnet wird.

import { calibrate, applyH, scoreAt } from './vision.js';
import { dartLabel } from './logic.js';
import { boardTurns, turnPoint, unturnPoint, applyTurn, uprightText } from './turn.js';

/** Vergrößerung, mit der ein Dart-Ausschnitt beim Markieren startet (zentriert auf den Vorschlag). */
export const START_ZOOM = 2;

/** Unverortete Darts (z. B. Nachfrage noch offen) warten so lange auf ihre Aufnahme. */
export const LOCATE_WAIT_MS = 15000;

export class Reviewer {
  /**
   * onDone(sample, tip | null): tip in Pixeln des Bilds von sample, null = kein Dart.
   * locate(item): { key, player, visitNo, nr, closed, label, alt?, why? } | { pending: true } | null
   *   (null: Dart gehört zu keiner Aufnahme, wird allein markiert; alt: Felder einer
   *   Nachfrage, die erst hier beantwortet wird).
   * relabel(item, dart): Zahl des Darts im Spiel ändern, liefert die neue Anzeige oder null.
   */
  constructor(onDone, locate = () => null, relabel = null) {
    this.onDone = onDone;
    this.locate = locate;
    this.relabel = relabel;
    this.picking = -1; // Zeile, in der die Zahlenauswahl „Zahl ändern“ offen ist
    this.pickMult = 1;
    this.queue = [];
    this.group = null;
    this.el = null;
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
    // Gehört der Dart zur gerade offenen Aufnahme: gleich als Zeile dazu.
    if (this.group && !this.group.alone) {
      const loc = this.locate(item);
      if (loc?.key === this.group.key) { this.addRow(item, loc); this.buildRows(); return; }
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
    this.show(g);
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
    const guess = toVideo(own.main, item.guess);
    const row = { item, loc, own, state: 'open', skip: false, tip: guess, guess, mode: own.crop ? 'crop' : 'board', view: { z: 1, ox: 0, oy: 0 } };
    if (own.crop) row.view = startView(own.crop, guess);
    g.rows.push(row);
    g.rows.sort((a, b) => (a.loc?.nr ?? 9) - (b.loc?.nr ?? 9));
    // Bild der Aufnahme: das neueste Board-Bild, darauf stecken alle Darts.
    const boards = g.rows.filter((r) => r.own.board);
    if (boards.length) g.pic = boards.reduce((a, b) => (b.item.addedAt >= a.item.addedAt ? b : a)).own.board;
  }

  /** Ansicht einer Zeile: eigener Ausschnitt oder Board der Aufnahme. */
  viewOf(r) {
    if (r.mode === 'board') return this.group.pic || r.own.board || r.own.crop;
    return r.own.crop || r.own.board || this.group.pic;
  }

  show(g) {
    this.group = g;
    this.picking = -1;
    this.build();
    const note = this.el.querySelector('.rv-note');
    note.value = '';
    this.el.querySelector('.rv-problem').hidden = true;
    this.buildRows();
  }

  nextGroup() {
    this.group = null;
    const g = this.takeGroup(false);
    if (!g) { this.close(); return; }
    this.show(g);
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
        <div class="rv-lines"></div>
        <div class="row">
          <button class="btn ghost" data-rv="later">Später</button>
          <button class="btn ghost" data-rv="problem">Problem melden</button>
          <span class="spacer"></span>
          <button class="btn primary rv-ok" data-rv="ok">Alle passen</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    this.el = el;
    const note = el.querySelector('.rv-note');
    el.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-rv-note]');
      if (chip) {
        const t = chip.dataset.rvNote;
        note.value = note.value.includes(t) ? note.value : [t, note.value].filter(Boolean).join(', ');
        return;
      }
      const line = e.target.closest('[data-rv-line]');
      const i = line ? Number(line.dataset.rvLine) : -1;
      const set = e.target.closest('[data-rv-set]');
      if (set && i >= 0) { const [seg, mult] = set.dataset.rvSet.split(',').map(Number); this.setValue(i, { seg, mult }); return; }
      const mult = e.target.closest('[data-rv-mult]');
      if (mult) { this.pickMult = Number(mult.dataset.rvMult); this.refresh(); return; }
      const b = e.target.closest('[data-rv]');
      if (!b) return;
      const a = b.dataset.rv;
      const r = i >= 0 ? this.group.rows[i] : null;
      if (a === 'later') { this.later(); return; }
      if (a === 'problem') { const p = el.querySelector('.rv-problem'); p.hidden = !p.hidden; if (!p.hidden) note.focus(); return; }
      if (a === 'ok') { this.finishAll(); return; }
      if (!r) return;
      if (a === 'pick') { this.picking = this.picking === i ? -1 : i; this.pickMult = 1; this.refresh(); return; }
      if (a === 'nodart') { r.skip = !r.skip; if (r.skip && this.picking === i) this.picking = -1; this.refresh(); return; }
      if (a === 'board') { r.mode = r.mode === 'board' ? 'crop' : 'board'; r.view = r.mode === 'crop' ? startView(this.viewOf(r), r.tip) : { z: 1, ox: 0, oy: 0 }; this.refresh(); return; }
      if (a === 'unzoom') { r.view = { z: 1, ox: 0, oy: 0 }; this.refresh(); }
    });
  }

  /** Zeilen neu aufbauen (neue Aufnahme oder neuer Dart dazugekommen). */
  buildRows() {
    if (!this.el || !this.group) return;
    const box = this.el.querySelector('.rv-lines');
    box.innerHTML = this.group.rows.map((_, i) => `
      <div class="rv-line" data-rv-line="${i}">
        <div class="rv-cwrap"><canvas class="review-canvas"></canvas></div>
        <div class="rv-info"></div>
      </div>`).join('');
    box.querySelectorAll('canvas').forEach((c, i) => this.attachCanvas(c, i));
    this.refresh();
  }

  /** Ein Finger setzt die Spitze, zwei Finger zoomen und verschieben (je Zeile). */
  attachCanvas(canvas, i) {
    const point = (e) => {
      const b = canvas.getBoundingClientRect();
      return { x: ((e.clientX - b.left) / b.width) * canvas.width, y: ((e.clientY - b.top) / b.height) * canvas.height };
    };
    const row = () => this.group?.rows[i];
    const setTip = (e) => {
      const r = row();
      if (!r) return;
      const v = this.viewOf(r);
      if (v) r.tip = toVideo(v, unturnPoint(toImage(r.view, point(e)), v.size, v.size, viewTurn(v)));
      r.skip = false;
    };
    const pointers = new Map();
    let pinch = null, drag = false, tipBefore = null;
    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, point(e));
      const r = row();
      if (!r) return;
      if (pointers.size === 1) {
        tipBefore = { tip: { ...r.tip }, skip: r.skip };
        drag = true;
        setTip(e);
      } else if (pointers.size === 2) {
        // Zweiter Finger: doch kein Antippen, sondern Zoomen.
        drag = false;
        if (tipBefore) { r.tip = tipBefore.tip; r.skip = tipBefore.skip; }
        const [a, b] = [...pointers.values()];
        pinch = { view: { ...r.view }, dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      }
      this.draw(i);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, point(e));
      const r = row();
      if (!r) return;
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        r.view = pinchView(pinch.view, pinch.mid, mid, Math.hypot(a.x - b.x, a.y - b.y) / pinch.dist, canvas.width);
        this.draw(i);
      } else if (drag) {
        setTip(e);
        this.draw(i);
      }
    });
    const up = (e) => {
      pointers.delete(e.pointerId);
      drag = false;
      if (pointers.size < 2) pinch = null;
      if (!pointers.size) this.refreshRow(i); // Feld unter der Markierung neu anzeigen
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
  }

  /** Kopf und alle Zeilen neu zeichnen. */
  refresh() {
    if (!this.el || !this.group) return;
    const g = this.group;
    const rest = this.queue.length;
    const head = g.loc ? `Aufnahme ${g.loc.visitNo} · ${g.loc.player}` : 'Spitze markieren';
    this.el.querySelector('#rv-title').textContent = head + (rest ? ` · danach noch ${rest}` : '');
    let hint = 'Liegt das rote Kreuz nicht auf der Spitze: im Bild auf die Spitze tippen (zwei Finger zoomen). Falsche Zahl: Feld antippen oder „Zahl ändern“. Dann „Alle passen“.';
    if (g.rows.some((r) => r.item.partner)) hint += ' Die Kameras sind sich nicht einig. Einmal markieren reicht, die andere Ansicht rechnet die App aus.';
    this.el.querySelector('.rv-hint').textContent = hint;
    g.rows.forEach((_, i) => this.refreshRow(i));
  }

  /** Eine Zeile: Text, Tasten und Bild. */
  refreshRow(i) {
    const r = this.group?.rows[i];
    const line = this.el?.querySelector(`[data-rv-line="${i}"]`);
    if (!r || !line) return;
    const canSet = !!(r.loc && this.relabel);
    const label = rowLabel(r);
    const mark = r.skip ? null : fieldAtTip(r.item.calib, r.tip);
    const offer = mark && dartLabel(mark) !== label; // jeder Dart, auch ohne Aufnahme im Spiel
    const alt = canSet && Array.isArray(r.loc.alt) ? r.loc.alt : null;
    const v = this.viewOf(r);
    line.className = `rv-line${alt ? ' asked' : ''}${r.skip ? ' skip' : ''}`;
    const info = line.querySelector('.rv-info');
    if (this.picking === i) {
      info.innerHTML = pickerHTML(this.pickMult, true);
    } else {
      info.innerHTML = `
        <div class="rv-top">
          <span class="rv-badge">${r.loc?.nr ?? i + 1}</span>
          <span class="rv-val">${r.skip ? 'kein Dart' : esc(label)}</span>
          <span class="rv-src">${esc(rowSource(r))}</span>
        </div>
        ${alt && !r.skip ? `<div class="rv-alts"><span class="rv-why">${r.loc.why === 'unsicher' ? 'Spitze unsicher:' : 'Knapp am Draht:'}</span>
          ${alt.map((d) => `<button class="btn rv-alt${dartLabel(d) === label ? ' primary' : ''}" data-rv-set="${d.seg},${d.mult}">${esc(dartLabel(d))}</button>`).join('')}</div>` : ''}
        <div class="rv-acts">
          ${offer ? `<button class="btn small primary" data-rv-set="${mark.seg},${mark.mult}">Markierung liegt in ${esc(dartLabel(mark))}: ändern</button>` : ''}
          ${!r.skip ? '<button class="btn small" data-rv="pick">Zahl ändern</button>' : ''}
          ${this.group.pic && r.own.crop ? `<button class="btn small" data-rv="board">${r.mode === 'board' ? 'Ausschnitt' : 'Ganzes Board'}</button>` : ''}
          ${r.view.z > 1.01 ? '<button class="btn small" data-rv="unzoom">Ganz zeigen</button>' : ''}
          <button class="btn small${r.skip ? ' primary' : ''}" data-rv="nodart">${r.skip ? 'Doch ein Dart' : 'Kein Dart'}</button>
        </div>`;
    }
    if (!v) return;
    if (v.img.complete) this.draw(i); else v.img.addEventListener('load', () => this.draw(i), { once: true });
  }

  draw(i) {
    const r = this.group?.rows[i];
    const c = this.el?.querySelectorAll('.rv-line canvas')[i];
    const v = r && this.viewOf(r);
    if (!c || !v) return;
    c.width = v.size; c.height = v.size;
    const ctx = c.getContext('2d');
    const z = r.view;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, v.size, v.size);
    ctx.setTransform(z.z, 0, 0, z.z, z.ox, z.oy);
    const turn = viewTurn(v);
    applyTurn(ctx, v.size, v.size, turn); // Handy gedreht: Board richtig herum, gezeichnet wird in Bildpixeln
    ctx.drawImage(v.img, 0, 0, v.size, v.size);
    // Markierungen bleiben beim Zoomen gleich groß auf dem Bildschirm.
    const u = v.size / (v === r.own.crop ? 320 : 640) / z.z;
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
    // Die anderen Darts der Aufnahme grau, damit klar ist, welcher welcher ist.
    this.group.rows.forEach((o, k) => {
      if (k === i || o.skip) return;
      const p = fromVideo(v, o.tip);
      if (p.x < 0 || p.y < 0 || p.x > v.size || p.y > v.size) return;
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.beginPath(); ctx.arc(p.x, p.y, 3 * u, 0, 2 * Math.PI); ctx.fill();
      badge(p, String(o.loc?.nr ?? k + 1), 'rgba(90,90,90,0.9)');
    });
    if (r.skip) return;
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
    badge(t, String(r.loc?.nr ?? i + 1), '#ff2a2a');
  }

  /** Zahl eines Darts im Spiel ändern (falsch vorgeschlagenes Feld oder Nachfrage). */
  setValue(i, dart) {
    const r = this.group?.rows[i];
    if (!r) return;
    const from = rowLabel(r);
    let label;
    if (r.loc && this.relabel) {
      label = this.relabel(r.item, dart);
      if (!label) return;
      r.loc = { ...r.loc, label };
    } else {
      // Dart gehört zu keiner Aufnahme (z. B. Kamera nur fürs Training): Zahl nur fürs Trainingsbild.
      label = dartLabel(dart);
      r.fix = label;
    }
    if (from !== label) r.relabel = { from: r.relabel?.from || from, to: label };
    if (this.picking === i) this.picking = -1;
    this.refreshRow(i);
  }

  /** „Alle passen“: jede Zeile speichern (Spitze oder „Kein Dart“), dann nächste Aufnahme. */
  finishAll() {
    if (!this.group) return;
    const note = this.el?.querySelector('.rv-note')?.value.trim();
    for (const r of this.group.rows) {
      if (r.state !== 'open') continue;
      const { sample, tip } = r.skip ? { sample: r.item, tip: null } : sampleForTip(r.item, r.tip);
      if (note) sample.note = note.slice(0, 200); // gilt für die ganze Aufnahme
      if (r.relabel) sample.relabel = r.relabel;
      r.state = r.skip ? 'skip' : 'done';
      this.onDone(sample, tip);
    }
    this.nextGroup();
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
  return r?.loc?.label || r?.fix || r?.item.guessLabel || '?';
}

/** Woher der Wert kommt, in Worten. */
export function rowSource(r) {
  const it = r.item;
  if (it.manual === 'übersehen') return 'von Hand eingetragen (Kamera hat ihn verpasst)';
  if (it.manual === 'korrigiert') return `von Hand korrigiert${it.cameraLabel ? ` (Kamera: ${it.cameraLabel})` : ''}`;
  const cam = it.camName || 'Kamera';
  if (!r.loc) return r.fix ? `${cam} sah ${it.guessLabel}, korrigiert (zählt nicht im Spiel)` : `${cam} hat ihn erkannt (zählt nicht im Spiel)`;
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
export function pickerHTML(mult, compact = false) {
  const m = [1, 2, 3].includes(mult) ? mult : 1;
  const tabs = [[1, 'Single'], [2, 'Double'], [3, 'Triple']]
    .map(([k, t]) => `<button class="btn small${k === m ? ' primary' : ''}" data-rv-mult="${k}">${t}</button>`).join('');
  const nums = Array.from({ length: 20 }, (_, i) => `<button class="btn rv-num" data-rv-set="${i + 1},${m}">${i + 1}</button>`).join('');
  const extra = `<button class="btn small" data-rv-set="25,1">25</button>
      <button class="btn small" data-rv-set="25,2">Bull</button>
      <button class="btn small" data-rv-set="0,1">Daneben</button>`;
  // Kompakt (eine Zeile der dreigeteilten Ansicht): alles in zwei, drei Reihen.
  if (compact) {
    return `<div class="rv-picker"><div class="rv-tabs">${tabs}${extra}<button class="btn small ghost" data-rv="pick">Zahl lassen</button></div><div class="rv-nums">${nums}</div></div>`;
  }
  return `<div class="rv-picker">
    <div class="rv-tabs">${tabs}</div>
    <div class="rv-nums">${nums}</div>
    <div class="rv-tabs">
      ${extra}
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
/**
 * Anfangsansicht: z-fach vergrößert, zentriert auf tipVideo (Kamerapixel), am Rand
 * so verschoben, dass kein schwarzer Rand entsteht. view: { size, box, sample }.
 */
export function startView(view, tipVideo, z = START_ZOOM) {
  if (!view || !tipVideo || !Number.isFinite(tipVideo.x) || !Number.isFinite(tipVideo.y)) return { z: 1, ox: 0, oy: 0 };
  const size = view.size;
  const p = turnPoint(fromVideo(view, tipVideo), size, size, viewTurn(view));
  const clamp = (o) => Math.min(0, Math.max(size - size * z, o));
  return { z, ox: clamp(size / 2 - p.x * z), oy: clamp(size / 2 - p.y * z) };
}

export function pinchView(start, mid0, mid, factor, size) {
  const z = Math.min(8, Math.max(1, start.z * factor));
  const ix = (mid0.x - start.ox) / start.z, iy = (mid0.y - start.oy) / start.z;
  const clamp = (o) => Math.min(0, Math.max(size - size * z, o));
  return { z, ox: clamp(mid.x - ix * z), oy: clamp(mid.y - iy * z) };
}
