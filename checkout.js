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

// Single-Out: Jeder Dart darf ausmachen. Ein Single ist das größte Ziel, deshalb
// lieber ein Dart mehr mit Singles (40 = 20 20) als ein Doppel (D20).
// Doppel und Bull nur, wenn es mit den übrigen Darts nicht anders geht.
const SINGLE_DART = 4; // jeder weitere Dart kostet etwas
function hardSingle(d) {
  if (d.seg === 25) return d.mult === 2 ? 10 : 3;
  return [0, 0, 8, 5][d.mult];
}

function bestSingleOut(rest, dartsLeft) {
  let best = null;
  let bestCost = Infinity;
  const consider = (route) => {
    const r = route.slice().sort((a, b) => v(b) - v(a)); // T20 vorneweg
    let cost = 0;
    for (const d of r) cost += SINGLE_DART + hardSingle(d);
    cost -= v(r[0]) * 0.001; // bei Gleichstand höchster erster Dart
    if (cost < bestCost) { bestCost = cost; best = r; }
  };
  for (const a of ALL) {
    if (v(a) === rest) consider([a]);
    if (dartsLeft < 2) continue;
    for (const b of ALL) {
      const r = rest - v(a) - v(b);
      if (r === 0) consider([a, b]);
      if (dartsLeft < 3 || r < 1 || r > 60) continue;
      for (const c of ALL) if (v(c) === r) consider([a, b, c]);
    }
  }
  return best;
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
    let cost = route.length * 100 + doubleRank(last) * 3;
    if (route.length >= 2) cost += setupRank(route[0]) * 3;
    if (route.length === 3) cost += setupRank(route[1]);
    if (cost < bestCost) { bestCost = cost; best = route; }
  };
  if (!doubleOut) {
    best = rest >= 1 && rest <= 180 ? bestSingleOut(rest, dartsLeft) : null;
  } else if (rest >= 2 && rest <= 170) {
    for (const d of DOUBLES) if (v(d) === rest) consider([d]);
    if (dartsLeft >= 2) {
      for (const a of ALL) for (const d of DOUBLES) if (v(a) + v(d) === rest) consider([a, d]);
    }
    if (dartsLeft >= 3 && !best) {
      for (const a of ALL) for (const b of ALL) {
        const r = rest - v(a) - v(b);
        if (r < 2 || r > 50) continue;
        for (const d of DOUBLES) if (v(d) === r) consider([a, b, d]);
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
