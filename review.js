// Spitzen markieren (Trainingsmodus) auf dem iPad.
// Die Kamera schickt nach jedem Dart einen vergrößerten Bildausschnitt.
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
    this.queue.push({ ...sample, img });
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
          <p class="muted" style="margin:0">Tippe genau auf die Stelle, an der die Spitze im Board steckt. Gestrichelt: Vorschlag der Kamera.</p>
        </div>
        <div class="review-wrap"><canvas class="review-canvas"></canvas></div>
        <div class="row">
          <button class="btn" data-rv="nodart">Kein Dart</button>
          <button class="btn ghost" data-rv="later">Später</button>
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
      if (a === 'later') { this.queue.unshift(this.current); this.current = null; this.close(); return; }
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

  next() {
    this.current = this.queue.shift() || null;
    if (!this.current) { this.close(); return; }
    this.tip = { ...this.current.guess };
    const n = this.queue.length + 1;
    this.el.querySelector('#rv-title').textContent =
      `Spitze markieren${n > 1 ? ` · noch ${n}` : ''} · Kamera: ${this.current.guessLabel}`;
    const go = () => this.draw();
    if (this.current.img.complete) go(); else this.current.img.onload = go;
  }

  draw() {
    const c = this.canvas, s = this.current;
    if (!s) return;
    c.width = s.size; c.height = s.size;
    const ctx = c.getContext('2d');
    ctx.drawImage(s.img, 0, 0, s.size, s.size);
    const u = s.size / 320;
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
    this.onDone(s, tip);
    if (this.queue.length) this.next(); else this.close();
  }

  close() {
    this.current = null;
    this.el?.remove();
    this.el = null;
    this.onDone(null, null); // nur zum Neuzeichnen
  }
}
