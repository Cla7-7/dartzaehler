// Checkout-Vorschläge für Double-Out und Single-Out.
// Statt einer abgetippten Tabelle werden alle Wege mit bis zu 3 Darts
// berechnet und nach einer einfachen Bewertung der beste gewählt.

import { dartLabel } from './logic.js';

const ALL = [];
for (let s = 1; s <= 20; s++) for (const m of [1, 2, 3]) ALL.push({ seg: s, mult: m });
ALL.push({ seg: 25, mult: 1 }, { seg: 25, mult: 2 });
const DOUBLES = ALL.filter((d) => d.mult === 2);

// Beliebte Doppel zuerst (niedrig = besser).
const DOUBLE_PREF = [20, 16, 18, 12, 10, 8, 14, 6, 4, 2, 19, 17, 15, 13, 11, 9, 7, 5, 3, 25, 1];
function doubleRank(d) {
  const i = DOUBLE_PREF.indexOf(d.seg);
  return i === -1 ? 30 : i;
}

// Vorbereitungs-Darts: T20, T19, T18 … zuerst, dann hohe Singles.
function setupRank(d) {
  if (d.seg === 25) return d.mult === 2 ? 14 : 10;
  if (d.mult === 3) return 20 - d.seg;
  if (d.mult === 1) return 2 + (20 - d.seg) * 0.6;
  return 13 + (20 - d.seg) * 0.2; // Doppel als Vorbereitung nur notfalls
}

// Single-Out: letzter Dart beliebig. Single ist das größte Feld, also zuerst,
// dann Triple (T20 statt D… bei 60), Doppel, Bull zuletzt.
function lastRankSingle(d) {
  if (d.mult === 1) return d.seg === 25 ? 2 : 0;
  if (d.mult === 3) return 4;
  return d.seg === 25 ? 8 : 5;
}

const v = (d) => d.seg * d.mult;
const cache = new Map();

/** Bester Weg als Liste von Darts, oder null wenn nicht checkbar. */
export function bestCheckout(rest, dartsLeft = 3, doubleOut = true) {
  const key = rest + ':' + dartsLeft + ':' + doubleOut;
  if (cache.has(key)) return cache.get(key);
  let best = null;
  let bestCost = Infinity;
  const consider = (route) => {
    const last = route[route.length - 1];
    // Erster Dart zählt am stärksten: lieber T20/T19 vorneweg.
    let cost = route.length * 100 + (doubleOut ? doubleRank(last) : lastRankSingle(last)) * 3;
    if (route.length >= 2) cost += setupRank(route[0]) * 3;
    if (route.length === 3) cost += setupRank(route[1]);
    if (cost < bestCost) { bestCost = cost; best = route; }
  };
  const LAST = doubleOut ? DOUBLES : ALL;
  const maxLast = doubleOut ? 50 : 60;
  if (rest >= (doubleOut ? 2 : 1) && rest <= (doubleOut ? 170 : 180)) {
    for (const d of LAST) if (v(d) === rest) consider([d]);
    if (dartsLeft >= 2) {
      for (const a of ALL) for (const d of LAST) if (v(a) + v(d) === rest) consider([a, d]);
    }
    if (dartsLeft >= 3 && !best) {
      for (const a of ALL) for (const b of ALL) {
        const r = rest - v(a) - v(b);
        if (r < 1 || r > maxLast) continue;
        for (const d of LAST) if (v(d) === r) consider([a, b, d]);
      }
    }
  }
  cache.set(key, best);
  return best;
}

/** Text wie "T20 T11 D14" oder null. */
export function checkoutText(rest, dartsLeft = 3, doubleOut = true) {
  const r = bestCheckout(rest, dartsLeft, doubleOut);
  return r ? r.map(dartLabel).join(' ') : null;
}
