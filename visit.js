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
// Version 51: Erkennt die Kamera das leere Board nicht (Version 50: ca. 4 von 10
// Aufnahmen), ging sonst der erste Dart der nächsten Aufnahme verloren. Ein Dart
// zählt deshalb auch beim Warten, wenn das Netz in mehreren Bildern sicher eine
// neue Spitze findet, die weit weg von allen gezählten Darts liegt.
export const WAIT_NEW_FAR = 2; // so viele OLD_SPOT_PX (ca. 2 cm) weg von gezählten Darts
// Version 60: Am 23.12. blieb die Kamera bei 21 von 167 Aufnahmen im Warten hängen
// (Bildvergleich und Netz meldeten das Board nicht leer, geprüft wurde nur nach
// einem Ereignis), die ganze nächste Aufnahme fehlte. Darts ziehen geht nicht ohne
// Hand im Bild (große Änderung). War sie da und ist danach Ruhe, gilt das Board
// als leer: die Erkennung hat ihr Referenzbild nach der Hand neu gesetzt, ein
// gezogener Dart hinterlässt dann keinen Fleck mehr. Außerdem wird beim Warten
// regelmäßig neu geprüft, nicht nur nach einem Ereignis.
export const PULL_QUIET_MS = 2500; // so lange Ruhe nach der Hand beim Ziehen
export const EMPTY_RECHECK_MS = 3000; // beim Warten so oft erneut prüfen

export class VisitGuard {
  constructor() {
    this.wait = false; // Aufnahme fertig, Kamera wartet aufs Ziehen
    this.hits = []; // gezählte Darts seit dem letzten leeren Board: { tip, cv } in Videopixeln
    this.check = false; // beim nächsten ruhigen Bild prüfen, ob das Board leer ist
    this.pulledAt = 0; // Zeit der letzten großen Änderung (Hand) beim Warten
    this.checkedAt = 0; // Zeit der letzten Leer-Prüfung
  }

  /** Vom iPad: Aufnahme fertig (true) oder weiterzählen (false). */
  setWait(on) {
    this.wait = !!on;
    this.pulledAt = 0;
    if (this.wait) this.check = true;
  }

  /** Nach einem Ereignis der Erkennung (Ziehen, Dart, ignoriert). now: Zeit in ms. */
  noteEvent(type, now = 0) {
    if (this.wait || type === 'reset') this.check = true;
    if (this.wait && type === 'reset') this.pulledAt = now;
  }

  /** Leer-Prüfung gelaufen (für die regelmäßige Wiederholung beim Warten). */
  checked(now) {
    this.check = false;
    this.checkedAt = now;
  }

  /**
   * Ruhiges Bild beim Warten (Version 60): Liefert 'ziehen', wenn nach der Hand
   * beim Ziehen lange genug Ruhe war (Board gilt als leer). Sonst wird die
   * Leer-Prüfung alle EMPTY_RECHECK_MS wiederholt. settleUntil: bis dahin
   * beruhigt sich die Erkennung nach der großen Änderung.
   */
  quiet(now, settleUntil = 0) {
    if (!this.wait) return null;
    if (this.pulledAt && now >= Math.max(this.pulledAt, settleUntil) + PULL_QUIET_MS) return 'ziehen';
    if (now - this.checkedAt >= EMPTY_RECHECK_MS) this.check = true;
    return null;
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
   * Grund fürs Weglassen. method: 'ki' = Netz hat eine neue Spitze gefunden;
   * sure: Netz in mehreren Bildern sicher (nur dann zählt ein Dart beim Warten).
   */
  verdict({ tip, cv, method, sure = false }, px) {
    if (this.wait) return method === 'ki' && sure && !this.nearOld([tip, cv], WAIT_NEW_FAR * px) ? null : 'wartet';
    if (method !== 'ki' && this.nearOld([cv, tip], px)) return 'alte Stelle';
    return null;
  }

  /** Board ist leer: alles vergessen, wieder zählen. Liefert, ob vorher gewartet wurde. */
  empty() {
    const was = this.wait;
    this.wait = false;
    this.hits = [];
    this.check = false;
    this.pulledAt = 0;
    return was;
  }
}

/** Board leer? diffCount: geänderte Pixel gegenüber dem Board vor der Aufnahme. */
export function looksEmpty(diffCount, minDart) {
  return diffCount < EMPTY_FACTOR * minDart;
}
