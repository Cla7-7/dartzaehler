// Nachfrage bei knappen Kamera-Darts: Liegt die Spitze direkt am Draht,
// oder hat das Netz keine Spitze gefunden, schickt die Kamera die möglichen
// Felder mit. Das iPad zeigt sie als große Tasten,
// statt womöglich falsch zu zählen. Darts, die währenddessen kommen, warten in
// der Schlange, damit die Reihenfolge stimmt.

import { dartLabel } from './logic.js';

// Großes Netz (tip640-n3s), Version 53: Ab dieser Netz-Sicherheit und solange das zweitbeste
// Feld weniger als diesen Anteil der Umgebung der Spitze ausmacht, zählt der Dart ohne
// Nachfrage, und schon nach einem Bild (schnellere Ansage). Nachgerechnet an Fabians
// 139 Kamera-Darts vom 21.12. (tools/grenzen.py): 12 Nachfragen weniger, keine davon falsch.
export const NET_FAST = 0.45;
export const ALT_FAST = 0.3;
/** Netz sicher genug, dass das Nachbarfeld keine Nachfrage braucht? */
export function sureEnough(score, share) {
  return score >= NET_FAST && share < ALT_FAST;
}

/** Reihenfolge-Logik ohne DOM (testbar). */
export class AskQueue {
  /** apply(item, dart) trägt einen Dart ein; show(item) zeigt die Nachfrage. */
  constructor({ apply, show }) {
    this.apply = apply;
    this.show = show;
    this.items = [];
  }

  get waiting() { return this.items.length > 0 && !!this.items[0].alt; }
  get current() { return this.waiting ? this.items[0] : null; }

  /** item: { msg, dart: {seg,mult}, alt: 1–3 Felder | null, why: 'draht' | 'unsicher' } */
  push(item) {
    this.items.push(item);
    if (this.items.length === 1) this.run();
  }

  /** Antwort auf die offene Nachfrage. dart = gewähltes Feld. */
  answer(dart) {
    const item = this.items[0];
    if (!item?.alt) return;
    this.items.shift();
    this.apply(item, dart);
    this.run();
  }

  /** Alles verwerfen (z. B. Spiel beendet). */
  clear() { this.items = []; }

  run() {
    while (this.items.length && !this.items[0].alt) this.apply(this.items.shift(), null);
    if (this.items.length) this.show(this.items[0]);
  }
}

/**
 * Tasten für die Nachfrage aus scoreOptions (wahrscheinlichstes Feld zuerst).
 * Zwei Felder, ein drittes, wenn es genug der Umgebung ausmacht: oben am Board
 * liegt die Spitze oft im Umkreis von drei Feldern (z. B. 5, 20, 1).
 * Bei „unsicher“ (Netz ohne sichere Spitze) immer bis zu drei.
 */
export const THIRD_MIN_SHARE = 0.05;
export function pickChoices(opts, why) {
  const list = (opts || []).slice(0, 3).filter((o, i) => i < 2 || why === 'unsicher' || o.share >= THIRD_MIN_SHARE);
  return list.map(({ seg, mult }) => ({ seg, mult }));
}

/** Overlay mit großen Tasten; hängt am body, überlebt render(). */
export class AskDialog {
  constructor({ onPick, onManual }) {
    this.onPick = onPick;
    this.onManual = onManual;
    this.el = null;
  }

  open(item, title = '') {
    this.close();
    const head = item.why === 'unsicher' ? 'Spitze nicht sicher erkannt' : 'Knapp am Draht';
    const el = document.createElement('div');
    el.className = 'overlay ask-overlay';
    el.innerHTML = `
      <div class="dialog narrow ask-dialog" role="dialog" aria-modal="true" aria-labelledby="ask-title">
        <h2 id="ask-title">${title ? `${title}: ` : ''}${head} – welches Feld?</h2>
        <div class="ask-choices">
          ${item.alt.map((d, k) => `<button class="btn ask-choice" data-ask="${k}">${dartLabel(d)}<small>${longLabel(d)}</small></button>`).join('')}
        </div>
        <button class="btn" data-ask="manual">Anderes Feld eintippen</button>
      </div>`;
    el.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ask]');
      if (!btn) return;
      this.close();
      if (btn.dataset.ask === 'manual') this.onManual();
      else this.onPick(item.alt[Number(btn.dataset.ask)]);
    });
    document.body.appendChild(el);
    this.el = el;
  }

  close() {
    this.el?.remove();
    this.el = null;
  }

  get isOpen() { return !!this.el; }
}

/** Ausgeschrieben, damit Single/Double/Triple nicht verwechselt wird. */
export function longLabel(d) {
  if (!d || d.seg === 0) return 'Kein Treffer';
  if (d.seg === 25) return d.mult === 2 ? 'Bull (50)' : 'Single Bull (25)';
  return `${['', 'Single', 'Double', 'Triple'][d.mult]} ${d.seg}`;
}
