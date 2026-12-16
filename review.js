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
        <div class="review-wrap"><canvas class="review-canvas"></canvas></div>
        <div class="row">
          <button class="btn" data-rv="nodart">Kein Dart</button>
          <button class="btn ghost" data-rv="later">Später</button>
          <button class="btn" data-rv="board">Ganzes Board</button>
          <span class="spacer"></span>
          <button class="btn primary" data-rv="ok">Passt</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    this.el = el;
    this.canvas = el.querySelector('canvas');
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rv]');
      if (!b) return;
      const a = b.dataset.rv;
      if (a === 'later') { this.queue.unshift(this.base || this.current); this.current = null; this.close(); return; }
      if (a === 'board') { this.toggleBoard(); return; }
      this.finish(a === 'ok');
    });
    const point = (e) => {
      const r = this.canvas.getBoundingClientRect();
      return { x: ((e.clientX - r.left) / r.width) * this.canvas.width, y: ((e.clientY - r.top) / r.height) * this.canvas.height };
    };
    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.drag = true;
      this.canvas.setPointerCapture(e.pointerId);
      this.tip = point(e);
      this.draw();
    });
    this.canvas.addEventListener('pointermove', (e) => { if (this.drag) { this.tip = point(e); this.draw(); } });
    this.canvas.addEventListener('pointerup', () => { this.drag = false; });
  }

  /** Zwischen Ausschnitt und ganzem Board umschalten. */
  toggleBoard() {
    const base = this.base;
    if (!base?.boardView) return;
    this.current = this.current === base ? base.boardView : base;
    this.tip = { ...this.current.guess };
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
      `Spitze markieren${n > 1 ? ` · noch ${n}` : ''} · ${m && this.base.camName ? `${this.base.camName}, ` : ''}${what}`;
    const b = this.el.querySelector('[data-rv="board"]');
    b.hidden = !this.base.boardView;
    b.textContent = onBoard ? 'Ausschnitt' : 'Ganzes Board';
    this.el.querySelector('.rv-hint').textContent = m
      ? `Tippe auf die Spitze des Darts mit ${this.base.guessLabel}. Steckt er nicht mehr im Board: „Kein Dart“.`
      : onBoard
      ? 'Ganzes Board: Tippe auf die Spitze des Darts, der gerade geworfen wurde.'
      : 'Tippe genau auf die Stelle, an der die Spitze im Board steckt. Gestrichelt: Vorschlag der Kamera. Dart nicht zu sehen? „Ganzes Board“.';
  }

  next() {
    this.current = this.queue.shift() || null;
    this.base = this.current;
    if (!this.current) { this.close(); return; }
    this.tip = { ...this.current.guess };
    this.updateHead();
    const go = () => this.draw();
    if (this.current.img.complete) go(); else this.current.img.onload = go;
  }

  draw() {
    const c = this.canvas, s = this.current;
    if (!s) return;
    c.width = s.size; c.height = s.size;
    const ctx = c.getContext('2d');
    ctx.drawImage(s.img, 0, 0, s.size, s.size);
    const u = s.size / (s.view === 'board' ? 640 : 320);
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
