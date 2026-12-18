// Gedrehtes Handy: Das Kamerabild kann seitlich oder kopfüber sein (Handy
// beliebig aufgestellt). Am iPad wird es nur für die Anzeige in Vierteldrehungen
// gedreht, damit die 20 oben steht. Bilddaten, Kalibrierung, Spitzen und
// Trainingsbeispiele bleiben in den Pixeln des Kamerabilds.

/**
 * Wie viele Vierteldrehungen im Uhrzeigersinn, damit die 20 oben steht?
 * points: die vier Kalibrierpunkte (5/20 oben, 13/6 rechts, 17/3 unten, 8/11 links)
 * in Bildpixeln, in beliebigem Maßstab und Ausschnitt.
 */
export function boardTurns(points) {
  if (!Array.isArray(points) || points.length !== 4 || !points.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))) return null;
  // Richtung „oben“ im Bild: von 17/3 nach 5/20, dazu die 13/6-11/8-Achse (robuster bei Schrägsicht).
  const ux = points[0].x - points[2].x;
  const uy = points[0].y - points[2].y;
  const rx = points[1].x - points[3].x, ry = points[1].y - points[3].y;
  // „Rechts“ um 90° gegen den Uhrzeigersinn gedreht zeigt ebenfalls nach oben.
  const vx = ux + ry, vy = uy - rx;
  if (!vx && !vy) return null;
  // Winkel von „oben“ im Uhrzeigersinn (Bild-y zeigt nach unten); die Punkte liegen 9° neben der Senkrechten.
  const deg = (Math.atan2(vx, -vy) * 180) / Math.PI + 9;
  return (((Math.round(-deg / 90) % 4) + 4) % 4);
}

/** Größe der Anzeige bei k Vierteldrehungen. */
export function turnSize(w, h, k) {
  return k % 2 ? { w: h, h: w } : { w, h };
}

/** Bildpunkt -> Anzeigepunkt. w, h: Bildgröße (ungedreht). */
export function turnPoint(p, w, h, k) {
  switch (k) {
    case 1: return { x: h - p.y, y: p.x };
    case 2: return { x: w - p.x, y: h - p.y };
    case 3: return { x: p.y, y: w - p.x };
    default: return { x: p.x, y: p.y };
  }
}

/** Anzeigepunkt -> Bildpunkt. */
export function unturnPoint(p, w, h, k) {
  switch (k) {
    case 1: return { x: p.y, y: h - p.x };
    case 2: return { x: w - p.x, y: h - p.y };
    case 3: return { x: w - p.y, y: p.x };
    default: return { x: p.x, y: p.y };
  }
}

/** Canvas so einstellen, dass danach in Bildpixeln gezeichnet wird. */
export function applyTurn(ctx, w, h, k) {
  if (k === 1) ctx.transform(0, 1, -1, 0, h, 0);
  else if (k === 2) ctx.transform(-1, 0, 0, -1, w, h);
  else if (k === 3) ctx.transform(0, -1, 1, 0, 0, w);
}

/** Text an Bildpunkt (x, y) aufrecht zeichnen, auch wenn das Bild gedreht ist. */
export function uprightText(ctx, k, text, x, y) {
  if (!k) { ctx.fillText(text, x, y); return; }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((-k * Math.PI) / 2);
  ctx.fillText(text, 0, 0);
  ctx.restore();
}
