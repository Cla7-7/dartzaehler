// Zeichenhilfen fürs Board, genutzt von der Kamera-Seite und vom iPad.

import { CALIB_POINTS, RING, SEGMENTS, applyH } from './vision.js';
import { uprightText } from './turn.js';

/**
 * Board-Drahtgitter zeichnen. toImage: Board -> Quellbild, f: Quellbild -> Bildschirm ({ox, oy, k}).
 * turn: Vierteldrehungen der Anzeige (Zahlen bleiben aufrecht).
 */
export function drawBoard(ctx, toImage, f, color = 'rgba(255,230,0,0.9)', lineWidth = 1.2, fontSize = 13, turn = 0) {
  const P = (x, y) => { const p = applyH(toImage, x, y); return [f.ox + p.x * f.k, f.oy + p.y * f.k]; };
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  for (const r of [RING.bull, RING.outerBull, RING.tripleIn, RING.tripleOut, RING.doubleIn, RING.doubleOut]) {
    ctx.beginPath();
    for (let a = 0; a <= 72; a++) {
      const t = (a / 72) * 2 * Math.PI;
      const [x, y] = P(r * Math.sin(t), r * Math.cos(t));
      if (a) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.stroke();
  }
  ctx.beginPath();
  for (let k = 0; k < 20; k++) {
    const t = ((k * 18 + 9) * Math.PI) / 180;
    const [x0, y0] = P(RING.outerBull * Math.sin(t), RING.outerBull * Math.cos(t));
    const [x1, y1] = P(RING.doubleOut * Math.sin(t), RING.doubleOut * Math.cos(t));
    ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
  }
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.font = `600 ${fontSize}px -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  SEGMENTS.forEach((n, k) => {
    const t = (k * 18 * Math.PI) / 180;
    const [x, y] = P(190 * Math.sin(t), 190 * Math.cos(t));
    uprightText(ctx, turn, String(n), x, y);
  });
}

/** Kleines Schema-Board (SVG-Inhalt, viewBox -200 -200 400 400) mit dem gesuchten Punkt. */
export function miniBoardSVG(done, line = '#a3abb6', text = '#f3f4f6') {
  const n = Math.min(done, 3);
  const rings = [170, 162, 107, 99, 15.9].map((r) => `<circle r="${r}" fill="none" stroke="${line}" stroke-width="3"/>`).join('');
  const lines = Array.from({ length: 20 }, (_, k) => {
    const t = ((k * 18 + 9) * Math.PI) / 180;
    return `<line x1="${16 * Math.sin(t)}" y1="${-16 * Math.cos(t)}" x2="${170 * Math.sin(t)}" y2="${-170 * Math.cos(t)}" stroke="${line}" stroke-width="2"/>`;
  }).join('');
  const nums = SEGMENTS.map((v, k) => {
    const t = (k * 18 * Math.PI) / 180;
    return `<text x="${190 * Math.sin(t)}" y="${-190 * Math.cos(t) + 9}" fill="${text}" font-size="26" text-anchor="middle">${v}</text>`;
  }).join('');
  const marks = CALIB_POINTS.map((p, i) => {
    const active = done < 4 && i === n;
    const ok = i < done;
    return `<circle cx="${p.x}" cy="${-p.y}" r="${active ? 18 : 10}" fill="${active ? '#c4262e' : ok ? '#1f9d63' : 'none'}" stroke="${active || ok ? '#fff' : line}" stroke-width="3"/>`;
  }).join('');
  return rings + lines + nums + marks;
}
