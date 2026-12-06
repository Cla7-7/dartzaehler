// Spiellogik für Cut Throat (Cricket-Variante), ohne DOM.
// Wie bei 501/301 wird nur die Liste der Darts gespeichert und alles daraus berechnet.
//
// Regeln:
// - Es zählen nur 15–20 und Bull. Single = 1 Mark, Double = 2, Triple = 3,
//   25 = 1 Mark aufs Bull, Bull 50 = 2 Marks.
// - Mit 3 Marks ist ein Feld geschlossen.
// - Weitere Treffer auf ein geschlossenes Feld geben allen Gegnern, die das Feld
//   noch offen haben, den Feldwert als Punkte (Bull = 25).
// - Gewonnen hat, wer alle Felder geschlossen hat und dabei die wenigsten
//   Punkte hat (Gleichstand reicht).

import { BULL } from './logic.js';

export const TARGETS = [15, 16, 17, 18, 19, 20, BULL];

export function isTarget(seg) {
  return TARGETS.includes(seg);
}

function emptyMarks() {
  return Object.fromEntries(TARGETS.map((t) => [t, 0]));
}

/**
 * game = { mode: 'cutthroat', players: [{ name, profileId }], darts: [{ seg, mult }] }
 * Liefert dieselbe Grundform wie replay() für 501/301, damit Verlauf und Korrektur gleich funktionieren.
 */
export function replayCutThroat(game) {
  const n = game.players.length;
  const players = game.players.map((p) => ({
    name: p.name,
    profileId: p.profileId ?? null,
    marks: emptyMarks(),
    score: 0, // Strafpunkte, wenig ist gut
    visits: [], // { darts: [index...], total (Marks), given (verteilte Punkte), bust: false, checkout }
    dartsThrown: 0,
    totalMarks: 0,
  }));

  let current = 0;
  let visit = null;
  let winner = null;
  let usedDarts = 0;

  const closedAll = (p) => TARGETS.every((t) => p.marks[t] >= 3);

  for (let i = 0; i < game.darts.length; i++) {
    const d = game.darts[i];
    const p = players[current];
    if (!visit) visit = { darts: [], total: 0, given: 0, bust: false, checkout: false };
    visit.darts.push(i);
    p.dartsThrown++;
    usedDarts = i + 1;

    if (isTarget(d.seg)) {
      const hits = d.mult;
      const need = 3 - p.marks[d.seg];
      const closing = Math.min(hits, need);
      const extra = hits - closing;
      p.marks[d.seg] += closing;
      p.totalMarks += hits;
      visit.total += hits;
      if (extra > 0) {
        players.forEach((o, oi) => {
          if (oi !== current && o.marks[d.seg] < 3) {
            o.score += extra * d.seg;
            visit.given += extra * d.seg;
          }
        });
      }
    }

    if (closedAll(p) && players.every((o, oi) => oi === current || p.score <= o.score)) {
      winner = current;
      visit.checkout = true;
      p.visits.push(visit);
      visit = null;
      break;
    }

    if (visit.darts.length === 3) {
      p.visits.push(visit);
      visit = null;
      current = (current + 1) % n;
    }
  }

  for (const p of players) {
    p.mpr = p.dartsThrown ? (p.totalMarks / p.dartsThrown) * 3 : 0;
    p.lastVisit = p.visits.length ? p.visits[p.visits.length - 1] : null;
  }

  return {
    players,
    current: winner !== null ? winner : current,
    currentVisit: visit,
    dartsInVisit: visit ? visit.darts.length : 0,
    winner,
    finished: winner !== null,
    usedDarts,
  };
}

/** Feld ist für alle geschlossen und bringt nichts mehr. */
export function isDead(state, seg) {
  return state.players.every((p) => p.marks[seg] >= 3);
}

/** Statistik eines beendeten Cut-Throat-Spiels pro Spieler. */
export function cutThroatStats(state) {
  return state.players.map((p, idx) => ({
    profileId: p.profileId,
    name: p.name,
    won: state.winner === idx,
    score: p.score,
    marks: p.totalMarks,
    darts: p.dartsThrown,
    mpr: p.mpr,
  }));
}

export function emptyCutThroatProfileStats() {
  return { games: 0, wins: 0, marks: 0, darts: 0 };
}

export function addToCutThroatProfileStats(ct, g) {
  const s = { ...emptyCutThroatProfileStats(), ...(ct || {}) };
  s.games += 1;
  if (g.won) s.wins += 1;
  s.marks += g.marks;
  s.darts += g.darts;
  return s;
}

/** Marks pro Runde (3 Darts) über alle gespeicherten Spiele. */
export function profileMpr(ct) {
  return ct && ct.darts ? (ct.marks / ct.darts) * 3 : 0;
}
