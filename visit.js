// Steckende Darts nicht noch einmal zählen (Kamera-Seite, ohne DOM, testbar).
//
// Anlass (Fabian, 19.12.): Wurde nach dem dritten Dart lange geredet oder
// langsam gezogen, zählte die Kamera die noch steckenden Darts als neue Würfe.
// Beim Ziehen sieht der Bildvergleich an der Stelle des gezogenen Darts eine
// dart-förmige Änderung. Zwei Schutzregeln:
//   1. Nach der Aufnahme (3 Darts, Bust) wartet die Kamera, bis das Board leer
//      ist. Das iPad sagt, wann die Aufnahme fertig ist (Nachricht `visit`).
//   2. Ein „neuer“ Dart genau an der Stelle eines schon gezählten, noch
//      steckenden Darts zählt nicht, wenn das KI-Netz dort keine neue Spitze
//      findet (dann ist es meist der gezogene alte Dart).

export const OLD_SPOT_PX = 25; // so nah an einem gezählten Dart (1080p-Videopixel, ca. 1 cm): alte Stelle
export const BOARD_HITS_MAX = 6; // höchstens so viele gezählte Darts merken (zwei Aufnahmen)
export const EMPTY_FACTOR = 1.5; // Restunterschied zum Board vor der Aufnahme, in kleinsten Dart-Flecken

export class VisitGuard {
  constructor() {
    this.wait = false; // Aufnahme fertig, Kamera wartet aufs Ziehen
    this.hits = []; // gezählte Darts seit dem letzten leeren Board: { tip, cv } in Videopixeln
    this.check = false; // beim nächsten ruhigen Bild prüfen, ob das Board leer ist
  }

  /** Vom iPad: Aufnahme fertig (true) oder weiterzählen (false). */
  setWait(on) {
    this.wait = !!on;
    if (this.wait) this.check = true;
  }

  /** Nach einem Ereignis der Erkennung (Ziehen, Dart, ignoriert). */
  noteEvent(type) {
    if (this.wait || type === 'reset') this.check = true;
  }

  /** Gezählten Dart merken. */
  add(tip, cv) {
    this.hits.push({ tip, cv: cv || tip });
    if (this.hits.length > BOARD_HITS_MAX) this.hits.shift();
  }

  /** Spitzen gezählter Darts (für die Netz-Suche: diese Stellen auslassen). */
  get tips() { return this.hits.map((h) => h.tip); }

  /** Liegt einer der Punkte an der Stelle eines gezählten Darts? */
  nearOld(points, px) {
    return points.some((p) => p && this.hits.some((h) => [h.tip, h.cv].some((q) => Math.hypot(p.x - q.x, p.y - q.y) <= px)));
  }

  /**
   * Soll ein erkannter Dart gemeldet werden? Liefert null (melden) oder den
   * Grund fürs Weglassen. method: 'ki' = Netz hat eine neue Spitze gefunden.
   */
  verdict({ tip, cv, method }, px) {
    if (this.wait) return 'wartet';
    if (method !== 'ki' && this.nearOld([cv, tip], px)) return 'alte Stelle';
    return null;
  }

  /** Board ist leer: alles vergessen, wieder zählen. Liefert, ob vorher gewartet wurde. */
  empty() {
    const was = this.wait;
    this.wait = false;
    this.hits = [];
    this.check = false;
    return was;
  }
}

/** Board leer? diffCount: geänderte Pixel gegenüber dem Board vor der Aufnahme. */
export function looksEmpty(diffCount, minDart) {
  return diffCount < EMPTY_FACTOR * minDart;
}
