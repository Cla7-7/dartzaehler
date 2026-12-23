// Spielverlauf und Head-to-Head: wie gehen die Duelle zwischen zwei Spielern aus?
// Jedes beendete Spiel wird als kurzer Eintrag gespeichert (storage.js, dz.history).

const DAY = 24 * 60 * 60 * 1000;

/** Kurzer Verlaufseintrag aus einem beendeten Spiel (game) und seinem Ergebnis (state, stats). */
export function historyEntry(game, state, stats, now = new Date()) {
  const ct = game.mode === 'cutthroat';
  return {
    at: game.startedAt || now.toISOString(), // Spielbeginn: eindeutig, auch nachträglich bekannt
    mode: ct ? 'cutthroat' : 'x01',
    ...(ct ? {} : { startScore: game.startScore, doubleOut: !!game.doubleOut }),
    players: stats.map((g) => ({
      name: g.name,
      profileId: g.profileId || null,
      ...(ct ? { mpr: round(g.mpr) } : { avg: round(g.average) }),
    })),
    winner: state.winner,
  };
}

const round = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : 0);

/** Schlüssel eines Spielers: Profil, sonst Name (Gäste). */
export function playerKey(p) {
  return p.profileId ? `p:${p.profileId}` : `n:${p.name.trim().toLowerCase()}`;
}

/** Alle Spieler, die im Verlauf oder als Profil vorkommen: [{ key, name }], nach Name sortiert. */
export function knownPlayers(history, profiles = []) {
  const map = new Map();
  for (const p of profiles) map.set(`p:${p.id}`, p.name);
  for (const e of history) {
    for (const p of e.players) {
      const k = playerKey(p);
      if (!map.has(k)) map.set(k, p.name);
    }
  }
  return [...map].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Zeitraum als [von, bis) in ms. period: heute | 7 | 30 | alle | eigen (dann from/to als JJJJ-MM-TT). */
export function periodRange(period, now = new Date(), from = '', to = '') {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  switch (period) {
    case 'heute': return [midnight, Infinity];
    case '7': return [midnight - 6 * DAY, Infinity];
    case '30': return [midnight - 29 * DAY, Infinity];
    case 'eigen': return [from ? localDay(from) : -Infinity, to ? localDay(to) + DAY : Infinity];
    default: return [-Infinity, Infinity];
  }
}

function localDay(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
}

/**
 * Duelle zwischen den Spielern a und b (Schlüssel aus playerKey) in den gemeinsamen Spielen.
 * mode: alle | x01 | cutthroat. Liefert Siege je Spieler, Siege anderer Mitspieler,
 * Durchschnitt (501/301) bzw. MPR (Cut Throat) und die Spiele, neueste zuerst.
 */
export function headToHead(history, a, b, { range = [-Infinity, Infinity], mode = 'alle' } = {}) {
  const res = { games: 0, winsA: 0, winsB: 0, others: 0, avgA: null, avgB: null, mprA: null, mprB: null, list: [] };
  if (!a || !b || a === b) return res;
  const sums = { avgA: [], avgB: [], mprA: [], mprB: [] };
  for (const e of history) {
    const t = Date.parse(e.at);
    if (!(t >= range[0] && t < range[1])) continue;
    if (mode !== 'alle' && e.mode !== mode) continue;
    const ia = e.players.findIndex((p) => playerKey(p) === a);
    const ib = e.players.findIndex((p) => playerKey(p) === b);
    if (ia < 0 || ib < 0) continue;
    res.games++;
    const w = e.winner === ia ? 'a' : e.winner === ib ? 'b' : 'x';
    if (w === 'a') res.winsA++; else if (w === 'b') res.winsB++; else res.others++;
    const pa = e.players[ia], pb = e.players[ib];
    if (e.mode === 'cutthroat') { sums.mprA.push(pa.mpr || 0); sums.mprB.push(pb.mpr || 0); }
    else { sums.avgA.push(pa.avg || 0); sums.avgB.push(pb.avg || 0); }
    res.list.push({ entry: e, t, ia, ib, w, winnerName: e.players[e.winner]?.name || '' });
  }
  for (const k of Object.keys(sums)) res[k] = sums[k].length ? sums[k].reduce((x, y) => x + y, 0) / sums[k].length : null;
  res.list.sort((x, y) => y.t - x.t);
  return res;
}
