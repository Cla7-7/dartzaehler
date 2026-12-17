// Spitzen markieren (Trainingsmodus) auf dem iPad.
// Die Kamera schickt nach jedem Dart einen vergrößerten Bildausschnitt, bei
// von Hand eingetragenen oder korrigierten Darts ein Bild vom ganzen Board.
// Hier tippt man die Stelle an, wo die Spitze im Board steckt. Das Fenster
// ist unabhängig vom Rest der Oberfläche, die bei jedem Tipp neu gezeichnet wird.

export class Reviewer {
  /** onDone(sample, tip | null): tip in Pixeln des Ausschnitts, null = kein Dart. */
  constructor(onDone) {
    this.onDone = onDone;
    this.queue = [];
    this.current = null;
    this.tip = null;
    this.el = null;
    this.drag = false;
  }

  get count() { return this.queue.length + (this.current ? 1 : 0); }

  add(sample) {
    const img = new Image();
    img.src = sample.image;
    const item = { ...sample, img };
    if (sample.board?.image) {
      // Ganzes Board als zweite Ansicht, falls der Ausschnitt den Dart verfehlt.
      const b = sample.board;
      const bimg = new Image();
      bimg.src = b.image;
      const toBoard = (p) => {
        const k = sample.box.side / sample.size, kb = b.size / b.box.side;
        return { x: (sample.box.x + p.x * k - b.box.x) * kb, y: (sample.box.y + p.y * k - b.box.y) * kb };
      };
      item.boardView = { ...sample, image: b.image, size: b.size, box: b.box, img: bimg, guess: toBoard(sample.guess), board: undefined, view: 'board' };
    }
    this.queue.push(item);
  }

  get isOpen() { return !!this.current; }

  open() {
    if (this.current || !this.queue.length) return;
    this.build();
    this.next();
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
        <div class="review-wrap"><canvas class="review-canvas"></canvas></div>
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
      const b = e.target.closest('[data-rv]');
      if (!b) return;
      const a = b.dataset.rv;
      if (a === 'later') { this.queue.unshift(this.base || this.current); this.current = null; this.close(); return; }
      if (a === 'board') { this.toggleBoard(); return; }
      if (a === 'unzoom') { this.resetView(); this.draw(); return; }
      if (a === 'problem') { const p = el.querySelector('.rv-problem'); p.hidden = !p.hidden; if (!p.hidden) note.focus(); return; }
      this.finish(a === 'ok');
    });
    const point = (e) => {
      const r = this.canvas.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * this.canvas.width, y: ((e.clientY - r.top) / r.height) * this.canvas.height };
    };
    // Ein Finger setzt die Spitze, zwei Finger zoomen und verschieben.
    const pointers = new Map();
    let pinch = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, point(e));
      if (pointers.size === 1) {
        this.tipBefore = { ...this.tip };
        this.drag = true;
        this.tip = toImage(this.view, point(e));
      } else if (pointers.size === 2) {
        // Zweiter Finger: doch kein Antippen, sondern Zoomen.
        this.drag = false;
        if (this.tipBefore) this.tip = this.tipBefore;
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
        this.tip = toImage(this.view, point(e));
        this.draw();
      }
    });
    const up = (e) => {
      pointers.delete(e.pointerId);
      this.drag = false;
      if (pointers.size < 2) pinch = null;
      this.updateZoomButton();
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

  /** Zwischen Ausschnitt und ganzem Board umschalten. */
  toggleBoard() {
    const base = this.base;
    if (!base?.boardView) return;
    this.current = this.current === base ? base.boardView : base;
    this.tip = { ...this.current.guess };
    this.resetView();
    this.updateHead();
    const go = () => this.draw();
    if (this.current.img.complete) go(); else this.current.img.onload = go;
  }

  updateHead() {
    const n = this.queue.length + 1;
    const onBoard = this.current !== this.base || this.current.view === 'board';
    const m = this.base.manual;
    const what = m === 'übersehen' ? `übersehen, von Hand ${this.base.guessLabel}`
      : m === 'korrigiert' ? `korrigiert auf ${this.base.guessLabel}${this.base.cameraLabel ? ` (Kamera: ${this.base.cameraLabel})` : ''}`
        : `${this.base.camName || 'Kamera'}: ${this.base.guessLabel}`;
    this.el.querySelector('#rv-title').textContent =
      `Spitze markieren${n > 1 ? ` · noch ${n}` : ''} · ${m && this.base.camName ? `${this.base.camName}, ` : ''}${what}`
      + (this.base.partner ? ` · ${this.base.partner.camName || 'andere Kamera'}: ${this.base.partner.guessLabel}` : '');
    const b = this.el.querySelector('[data-rv="board"]');
    b.hidden = !this.base.boardView;
    b.textContent = onBoard ? 'Ausschnitt' : 'Ganzes Board';
    this.el.querySelector('.rv-hint').textContent = m
      ? `Tippe auf die Spitze des Darts mit ${this.base.guessLabel}. Steckt er nicht mehr im Board: „Kein Dart“.`
      : onBoard
      ? 'Ganzes Board: Tippe auf die Spitze des Darts, der gerade geworfen wurde.'
      : 'Tippe genau auf die Stelle, an der die Spitze im Board steckt. Gestrichelt: Vorschlag der Kamera. Dart nicht zu sehen? „Ganzes Board“.';
    this.el.querySelector('.rv-hint').textContent += ' Mit zwei Fingern heranzoomen.';
    if (this.base.partner) this.el.querySelector('.rv-hint').textContent += ' Die Kameras sind sich nicht einig. Einmal markieren reicht, die andere Ansicht rechnet die App aus.';
  }

  next() {
    this.current = this.queue.shift() || null;
    this.base = this.current;
    if (!this.current) { this.close(); return; }
    this.tip = { ...this.current.guess };
    const note = this.el?.querySelector('.rv-note');
    if (note) { note.value = ''; this.el.querySelector('.rv-problem').hidden = true; }
    this.resetView();
    this.updateHead();
    const go = () => this.draw();
    if (this.current.img.complete) go(); else this.current.img.onload = go;
  }

  draw() {
    const c = this.canvas, s = this.current;
    if (!s) return;
    c.width = s.size; c.height = s.size;
    const ctx = c.getContext('2d');
    const v = this.view || { z: 1, ox: 0, oy: 0 };
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s.size, s.size);
    ctx.setTransform(v.z, 0, 0, v.z, v.ox, v.oy);
    ctx.drawImage(s.img, 0, 0, s.size, s.size);
    // Markierungen bleiben beim Zoomen gleich groß auf dem Bildschirm.
    const u = s.size / (s.view === 'board' ? 640 : 320) / v.z;
    ctx.lineWidth = 1.5 * u;
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.setLineDash([4 * u, 4 * u]);
    ctx.beginPath(); ctx.arc(s.guess.x, s.guess.y, 8 * u, 0, 2 * Math.PI); ctx.stroke();
    ctx.setLineDash([]);
    const t = this.tip, r = 5 * u;
    ctx.strokeStyle = '#ff2a2a';
    ctx.lineWidth = 2 * u;
    ctx.beginPath();
    ctx.moveTo(t.x - 3 * r, t.y); ctx.lineTo(t.x - r, t.y);
    ctx.moveTo(t.x + r, t.y); ctx.lineTo(t.x + 3 * r, t.y);
    ctx.moveTo(t.x, t.y - 3 * r); ctx.lineTo(t.x, t.y - r);
    ctx.moveTo(t.x, t.y + r); ctx.lineTo(t.x, t.y + 3 * r);
    ctx.stroke();
  }

  finish(isDart) {
    const s = this.current;
    if (!s) return;
    const tip = isDart ? { x: this.tip.x, y: this.tip.y } : null;
    const note = this.el?.querySelector('.rv-note')?.value.trim();
    if (note) s.note = note.slice(0, 200);
    this.current = null;
    this.base = null;
    this.onDone(s, tip);
    if (this.queue.length) this.next(); else this.close();
  }

  close() {
    this.current = null;
    this.base = null;
    this.el?.remove();
    this.el = null;
    this.onDone(null, null); // nur zum Neuzeichnen
  }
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
