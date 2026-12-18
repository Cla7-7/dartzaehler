// Zwei Kameras im Trainingsmodus: Bilder desselben Darts zusammenführen.
// Beide Kameras sind auf dasselbe Board kalibriert, die Spitze steckt in der
// Board-Ebene. Ein Punkt auf dem Board lässt sich darum von einer Ansicht in
// die andere umrechnen: einmal markieren reicht für beide Bilder. Sehen beide
// Kameras unabhängig dasselbe Feld an fast derselben Stelle, wird der Wurf
// ohne Markieren gespeichert.

import { calibrate, applyH, scoreAt } from './vision.js';
import { dartLabel } from './logic.js';

export const PAIR_WINDOW_MS = 1500; // Bilder beider Kameras zum selben Dart kommen so dicht nacheinander
export const AGREE_MM = 6; // so nah müssen beide Spitzen auf dem Board liegen

/** Punkt im Bild eines Beispiels (Pixel des Ausschnitts) -> Board (mm). */
export function sampleToBoard(sample, p) {
  const cal = sample?.calib && calibrate(sample.calib);
  if (!cal || !p) return null;
  const k = sample.box.side / sample.size;
  return applyH(cal.toBoard, sample.box.x + p.x * k, sample.box.y + p.y * k);
}

/** Board (mm) -> Pixel im Ausschnitt des Beispiels, null wenn außerhalb. */
export function boardToSample(sample, b) {
  const cal = sample?.calib && calibrate(sample.calib);
  if (!cal || !b) return null;
  const v = applyH(cal.toImage, b.x, b.y);
  const k = sample.size / sample.box.side;
  const p = { x: (v.x - sample.box.x) * k, y: (v.y - sample.box.y) * k };
  return p.x >= 0 && p.y >= 0 && p.x <= sample.size && p.y <= sample.size ? p : null;
}

/**
 * Sind sich beide Kameras einig? Gleiches Feld, keine Nachfrage, Spitzen
 * höchstens AGREE_MM auseinander. Dann { tipA, tipB, label } mit dem
 * gemittelten Board-Punkt in beiden Ansichten, sonst null.
 */
export function agreement(a, b) {
  if (a.manual || b.manual) return null;
  const la = String(a.guessLabel || ''), lb = String(b.guessLabel || '');
  if (!la || la !== lb || la.endsWith('?') || la === '–') return null;
  const pa = sampleToBoard(a, a.guess), pb = sampleToBoard(b, b.guess);
  if (!pa || !pb || Math.hypot(pa.x - pb.x, pa.y - pb.y) > AGREE_MM) return null;
  const m = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
  const label = dartLabel(scoreAt(m.x, m.y));
  if (label !== la) return null; // Mitte liegt schon im Nachbarfeld: lieber markieren
  const tipA = boardToSample(a, m), tipB = boardToSample(b, m);
  return tipA && tipB ? { tipA, tipB, label } : null;
}

/**
 * Puffer für Kamera-Bilder. add() liefert ein Paar, sobald zum Bild der einen
 * Kamera eins der anderen im Zeitfenster liegt; flush(now) gibt Bilder ohne
 * Partner nach Ablauf des Fensters einzeln zurück.
 */
export class PairBuffer {
  constructor(windowMs = PAIR_WINDOW_MS) {
    this.windowMs = windowMs;
    this.items = []; // { sample, cam, at }
  }

  add(sample, cam, at) {
    const cands = this.items.filter((x) => x.cam !== cam && Math.abs(at - x.at) <= this.windowMs);
    if (!cands.length) { this.items.push({ sample, cam, at }); return null; }
    // Mehrere Darts kurz nacheinander: den nehmen, dessen Spitze auf dem Board am nächsten liegt.
    const here = sampleToBoard(sample, sample.guess);
    const dist = (x) => {
      const p = sampleToBoard(x.sample, x.sample.guess);
      return here && p ? Math.hypot(here.x - p.x, here.y - p.y) : Math.abs(at - x.at);
    };
    const best = cands.reduce((m, x) => (dist(x) < dist(m) ? x : m));
    this.items = this.items.filter((x) => x !== best);
    return [best.sample, sample];
  }

  flush(now) {
    const out = this.items.filter((x) => now - x.at > this.windowMs).map((x) => x.sample);
    this.items = this.items.filter((x) => now - x.at <= this.windowMs);
    return out;
  }
}

/**
 * Trainingsmodus über mehrere Kameras: `cams` = [[id, { training }], …].
 * 'an' = alle sammeln, 'teils' = nur einige, 'aus' = keine.
 * Anlass (18.12.): Kamera B kam später dazu und hatte das Training aus, das iPad
 * zeigte trotzdem „an“, weil eine Kamera genügte. B lieferte kein einziges Bild.
 */
export function trainingState(cams) {
  const on = cams.filter(([, x]) => x.training).length;
  return !on ? 'aus' : on === cams.length ? 'an' : 'teils';
}

/** Ziel der Taste: sammelt nicht jede Kamera, alle einschalten, sonst alle aus. */
export function trainingToggleTarget(cams) {
  return trainingState(cams) !== 'an';
}

/**
 * Trainingsmodus gilt am iPad für alle Kameras gemeinsam (Fabian, 18.12.).
 * wanted: gewünschter Zustand am iPad (null = noch unbekannt), reported: was
 * eine Kamera gerade meldet, byUser: am Handy selbst umgeschaltet.
 * Ergebnis: neuer Wunsch, `send` = Wert für diese Kamera (oder null),
 * `all` = an alle Kameras schicken.
 */
export function syncTraining(wanted, reported, byUser = false) {
  if (byUser) return { wanted: reported, send: null, all: true };
  if (wanted == null) return reported ? { wanted: true, send: null, all: true } : { wanted: null, send: null, all: false };
  return { wanted, send: reported !== wanted ? wanted : null, all: false };
}

/**
 * Was fehlt einer Kamera, damit sie Bilder liefert? null = alles gut.
 * Anlass (18.12., Version 45): Wieder kam nur von einer Kamera etwas, und der
 * Export verriet nicht, ob die zweite überhaupt verbunden war. Das iPad prüft
 * das jetzt laufend, zeigt es im Spiel an und schreibt jede Änderung in den
 * Export (Ereignis `kamera`).
 */
export function camProblem(cam, { now, staleMs, trainWanted }) {
  if (!cam) return 'nicht verbunden';
  if (now - (cam.seen || 0) > staleMs) return 'nicht verbunden';
  if (!cam.video) return 'Kamera aus';
  if (cam.mode !== 'run') return cam.auto ? 'sucht das Board' : 'nicht kalibriert';
  if (trainWanted && !cam.training) return 'sammelt keine Bilder';
  return null;
}

/**
 * Wie viele der fürs Training eingestellten Handys fehlen? (Fabian, 18.12.:
 * am iPad einstellen, mit wie vielen Handys trainiert wird.) Ohne Einstellung
 * oder ohne Trainingsmodus: 0.
 */
export function missingPhones(expected, connected, trainWanted) {
  if (!trainWanted || !expected) return 0;
  return Math.max(0, expected - connected);
}
