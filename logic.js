// Reine Spiellogik ohne DOM, damit sie im Browser und in Node-Tests läuft.
// Ein Spiel wird nur als Liste von Darts gespeichert. Alles andere
// (Restpunkte, Aufnahmen, Bust, Sieger, Statistik) wird daraus neu berechnet.
// Dadurch funktionieren Rückgängig und das Ändern einzelner Darts ohne Sonderfälle.

export const BULL = 25;

/** Punktwert eines Darts. seg: 0 (kein Treffer), 1–20 oder 25. mult: 1, 2 oder 3. */
export function dartValue(d) {
  return d.seg * d.mult;
}

export function isDouble(d) {
  return d.mult === 2 && d.seg > 0;
}

/** Kurzschreibweise für die Anzeige: T20, D16, 19, 25, Bull, – */
export function dartLabel(d) {
  if (!d || d.seg === 0) return '–';
  if (d.seg === BULL) return d.mult === 2 ? 'Bull' : '25';
  if (d.mult === 3) return 'T' + d.seg;
  if (d.mult === 2) return 'D' + d.seg;
  return String(d.seg);
}

/** Prüft, ob eine Eingabe gültig ist (z. B. kein Triple-Bull). */
export function isValidDart(d) {
  if (d.seg === 0) return d.mult === 1;
  if (d.seg === BULL) return d.mult === 1 || d.mult === 2;
  return d.seg >= 1 && d.seg <= 20 && [1, 2, 3].includes(d.mult);
}

/**
 * Darf mit diesem Rest noch mit einem einzigen Dart ausgecheckt werden?
 * Zählt für die Checkout-Quote als "Dart aufs Doppel".
 */
export function isOneDartFinish(rest, doubleOut) {
  if (doubleOut) return rest === 50 || (rest >= 2 && rest <= 40 && rest % 2 === 0);
  return rest === 50 || rest === 25 || (rest >= 1 && rest <= 20) ||
    (rest <= 40 && rest % 2 === 0) || (rest <= 60 && rest % 3 === 0);
}

/**
 * Spielt alle Darts eines Spiels durch.
 * game = { startScore, doubleOut, players: [{ name, profileId }], darts: [{ seg, mult }] }
 */
export function replay(game) {
  const n = game.players.length;
  const players = game.players.map((p) => ({
    name: p.name,
    profileId: p.profileId ?? null,
    rest: game.startScore,
    visits: [], // { darts: [index...], total, bust, checkout, startRest }
    dartsThrown: 0,
    points: 0,
    doubleAttempts: 0,
    checkouts: 0,
  }));

  let current = 0;
  let visit = null;
  let winner = null;
  let usedDarts = 0;

  const closeVisit = () => {
    players[current].visits.push(visit);
    visit = null;
    current = (current + 1) % n;
  };

  for (let i = 0; i < game.darts.length; i++) {
    if (winner !== null) break;
    const d = game.darts[i];
    const p = players[current];
    if (!visit) visit = { darts: [], total: 0, bust: false, checkout: false, startRest: p.rest };

    const restBefore = p.rest;
    if (game.doubleOut ? isOneDartFinish(restBefore, true) : isOneDartFinish(restBefore, false)) {
      p.doubleAttempts++;
    }
    const value = dartValue(d);
    const newRest = restBefore - value;
    visit.darts.push(i);
    p.dartsThrown++;
    usedDarts = i + 1;

    const bust = newRest < 0 ||
      (game.doubleOut && newRest === 1) ||
      (game.doubleOut && newRest === 0 && !isDouble(d));

    if (bust) {
      p.points -= visit.total;
      p.rest = visit.startRest;
      visit.total = 0;
      visit.bust = true;
      closeVisit();
      continue;
    }

    p.rest = newRest;
    p.points += value;
    visit.total += value;

    if (newRest === 0) {
      visit.checkout = true;
      p.checkouts++;
      winner = current;
      players[current].visits.push(visit);
      visit = null;
      break;
    }
    if (visit.darts.length === 3) closeVisit();
  }

  for (const p of players) {
    p.average = p.dartsThrown ? (p.points / p.dartsThrown) * 3 : 0;
    p.lastVisit = p.visits.length ? p.visits[p.visits.length - 1] : null;
  }

  return {
    players,
    current: winner !== null ? winner : current,
    currentVisit: visit, // laufende Aufnahme oder null
    dartsInVisit: visit ? visit.darts.length : 0,
    winner,
    finished: winner !== null,
    usedDarts, // Darts nach dem Checkout werden ignoriert
  };
}

/**
 * Was nach dem Hinzufügen eines Darts passiert ist, für die kurze Einblendung.
 * Liefert null, wenn die Aufnahme noch läuft.
 */
export function visitEndInfo(before, after) {
  const p = before.current;
  const visitsBefore = before.players[p].visits.length;
  const visitsAfter = after.players[p].visits.length;
  if (visitsAfter <= visitsBefore) return null;
  const v = after.players[p].visits[visitsAfter - 1];
  return { name: after.players[p].name, total: v.total, bust: v.bust, checkout: v.checkout, ...(v.given !== undefined && { given: v.given }) };
}

/** Statistik eines beendeten Spiels pro Spieler, wie sie im Profil aufaddiert wird. */
export function gameStats(state) {
  return state.players.map((p, idx) => {
    let highestVisit = 0, c180 = 0, c140 = 0, c100 = 0, highestFinish = 0;
    for (const v of p.visits) {
      if (v.total > highestVisit) highestVisit = v.total;
      if (v.total === 180) c180++;
      else if (v.total >= 140) c140++;
      else if (v.total >= 100) c100++;
      if (v.checkout && v.total > highestFinish) highestFinish = v.total;
    }
    return {
      profileId: p.profileId,
      name: p.name,
      won: state.winner === idx,
      points: p.points,
      darts: p.dartsThrown,
      average: p.average,
      highestVisit,
      c180, c140, c100,
      highestFinish,
      doubleAttempts: p.doubleAttempts,
      checkouts: p.checkouts,
    };
  });
}

/** Leeres Statistik-Objekt für ein neues Spielerprofil. */
export function emptyProfileStats() {
  return {
    games: 0, wins: 0, points: 0, darts: 0, highestVisit: 0,
    c180: 0, c140: 0, c100: 0, highestFinish: 0, doubleAttempts: 0, checkouts: 0,
  };
}

/** Addiert die Statistik eines Spiels auf die gespeicherte Profil-Statistik. */
export function addToProfileStats(stats, g) {
  const s = { ...emptyProfileStats(), ...stats };
  s.games += 1;
  if (g.won) s.wins += 1;
  s.points += g.points;
  s.darts += g.darts;
  s.highestVisit = Math.max(s.highestVisit, g.highestVisit);
  s.c180 += g.c180;
  s.c140 += g.c140;
  s.c100 += g.c100;
  s.highestFinish = Math.max(s.highestFinish, g.highestFinish);
  s.doubleAttempts += g.doubleAttempts;
  s.checkouts += g.checkouts;
  return s;
}

export function profileAverage(s) {
  return s.darts ? (s.points / s.darts) * 3 : 0;
}

export function checkoutRate(s) {
  return s.doubleAttempts ? (s.checkouts / s.doubleAttempts) * 100 : 0;
}

/** Reihenfolge für "Nochmal spielen": der bisher Zweite beginnt. */
export function rotatePlayers(players) {
  if (players.length < 2) return players.slice();
  return [...players.slice(1), players[0]];
}
