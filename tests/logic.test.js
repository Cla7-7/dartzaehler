import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  replay, dartLabel, isValidDart, gameStats, addToProfileStats, emptyProfileStats,
  rotatePlayers, visitEndInfo, checkoutRate,
} from '../logic.js';
import { checkoutText, bestCheckout } from '../checkout.js';

const S = (n) => ({ seg: n, mult: 1 });
const D = (n) => ({ seg: n, mult: 2 });
const T = (n) => ({ seg: n, mult: 3 });
const MISS = { seg: 0, mult: 1 };
const BULL50 = { seg: 25, mult: 2 };

function mkGame(darts, opts = {}) {
  return {
    startScore: opts.startScore ?? 501,
    doubleOut: opts.doubleOut ?? true,
    players: opts.players ?? [{ name: 'A' }, { name: 'B' }],
    darts,
  };
}

test('Labels', () => {
  assert.equal(dartLabel(T(20)), 'T20');
  assert.equal(dartLabel(D(16)), 'D16');
  assert.equal(dartLabel(S(5)), '5');
  assert.equal(dartLabel(S(25)), '25');
  assert.equal(dartLabel(BULL50), 'Bull');
  assert.equal(dartLabel(MISS), '–');
});

test('Triple-Bull ist ungültig', () => {
  assert.equal(isValidDart({ seg: 25, mult: 3 }), false);
  assert.equal(isValidDart(BULL50), true);
  assert.equal(isValidDart({ seg: 21, mult: 1 }), false);
});

test('Punkte werden abgezogen und nach 3 Darts wechselt der Spieler', () => {
  const s = replay(mkGame([T(20), T(20), T(20), S(1)]));
  assert.equal(s.players[0].rest, 321);
  assert.equal(s.players[1].rest, 500);
  assert.equal(s.current, 1);
  assert.equal(s.dartsInVisit, 1);
  assert.equal(s.players[0].visits[0].total, 180);
});

test('Bust bei Rest unter 0 setzt auf Stand vor der Aufnahme zurück und wechselt sofort', () => {
  const s = replay(mkGame([S(20), T(20)], { startScore: 50, players: [{ name: 'A' }, { name: 'B' }] }));
  // 50 - 20 = 30, dann 60 -> unter 0 -> Bust
  assert.equal(s.players[0].rest, 50);
  assert.equal(s.players[0].visits[0].bust, true);
  assert.equal(s.current, 1);
  assert.equal(s.players[0].dartsThrown, 2);
  assert.equal(s.players[0].points, 0);
});

test('Double-Out: Rest 1 ist Bust', () => {
  const s = replay(mkGame([S(19)], { startScore: 20 }));
  assert.equal(s.players[0].rest, 20);
  assert.equal(s.players[0].visits[0].bust, true);
});

test('Double-Out: auf 0 ohne Double ist Bust', () => {
  const s = replay(mkGame([S(20)], { startScore: 20 }));
  assert.equal(s.finished, false);
  assert.equal(s.players[0].rest, 20);
});

test('Double-Out: Checkout mit Double gewinnt', () => {
  const s = replay(mkGame([D(10)], { startScore: 20 }));
  assert.equal(s.finished, true);
  assert.equal(s.winner, 0);
  assert.equal(s.players[0].rest, 0);
});

test('Bull zählt als Double fürs Auschecken', () => {
  const s = replay(mkGame([BULL50], { startScore: 50 }));
  assert.equal(s.finished, true);
});

test('Single-Out: Checkout mit Single und Rest 1 ist erlaubt', () => {
  const s1 = replay(mkGame([S(20)], { startScore: 20, doubleOut: false }));
  assert.equal(s1.finished, true);
  const s2 = replay(mkGame([S(19)], { startScore: 20, doubleOut: false }));
  assert.equal(s2.finished, false);
  assert.equal(s2.players[0].rest, 1);
});

test('Darts nach dem Checkout werden ignoriert', () => {
  const s = replay(mkGame([D(10), S(5), S(5)], { startScore: 20 }));
  assert.equal(s.usedDarts, 1);
  assert.equal(s.players[1].dartsThrown, 0);
});

test('Kein Treffer zählt als Dart mit 0 Punkten', () => {
  const s = replay(mkGame([MISS, MISS, S(20)]));
  assert.equal(s.players[0].rest, 481);
  assert.equal(s.players[0].dartsThrown, 3);
  assert.equal(s.current, 1);
});

test('Ändern eines frühen Darts rechnet alles neu', () => {
  const g = mkGame([T(20), T(20), T(20), S(20), S(20), S(20)]);
  g.darts[1] = S(1);
  const s = replay(g);
  assert.equal(s.players[0].rest, 501 - 121);
  assert.equal(s.players[1].rest, 441);
});

test('Average ist 3-Dart-Average', () => {
  const s = replay(mkGame([T(20), T(20), T(20), S(1), S(1), S(1), S(20), S(20), S(20)]));
  assert.equal(s.players[0].average, (180 + 60) / 6 * 3);
});

test('visitEndInfo meldet Aufnahme-Summe und Bust', () => {
  const g = mkGame([T(20), T(20)]);
  const before = replay(g);
  g.darts.push(S(20));
  const after = replay(g);
  assert.deepEqual(visitEndInfo(before, after), { name: 'A', total: 140, bust: false, checkout: false });
  const mid = replay(mkGame([T(20)]));
  assert.equal(visitEndInfo(replay(mkGame([])), mid), null);
});

test('Spielstatistik und Profil-Aufsummierung', () => {
  const darts = [T(20), T(20), T(20), MISS, MISS, MISS, // A 180 -> 321
    T(20), T(20), T(20), MISS, MISS, MISS, // A 180 -> 141
    T(20), T(19), D(12)]; // A checkout 141
  const s = replay(mkGame(darts));
  assert.equal(s.winner, 0);
  const st = gameStats(s);
  assert.equal(st[0].c180, 2);
  assert.equal(st[0].highestVisit, 180);
  assert.equal(st[0].highestFinish, 141);
  assert.equal(st[0].won, true);
  assert.equal(st[0].checkouts, 1);
  assert.equal(st[0].doubleAttempts, 1);
  const prof = addToProfileStats(emptyProfileStats(), st[0]);
  assert.equal(prof.games, 1);
  assert.equal(prof.wins, 1);
  assert.equal(checkoutRate(prof), 100);
  const prof2 = addToProfileStats(prof, st[1]);
  assert.equal(prof2.games, 2);
  assert.equal(prof2.wins, 1);
});

test('Rotation: der Zweite beginnt das nächste Spiel', () => {
  assert.deepEqual(rotatePlayers(['A', 'B', 'C']), ['B', 'C', 'A']);
  assert.deepEqual(rotatePlayers(['A']), ['A']);
});

test('Checkout-Vorschläge', () => {
  assert.equal(checkoutText(170), 'T20 T20 Bull');
  assert.equal(checkoutText(40), 'D20');
  assert.equal(checkoutText(50), 'Bull');
  assert.equal(checkoutText(100), 'T20 D20');
  assert.equal(checkoutText(169), null);
  assert.equal(checkoutText(171), null);
  assert.equal(checkoutText(1), null);
  assert.equal(checkoutText(121, 2), null);
  // Jeder Vorschlag muss wirklich aufgehen und mit einem Double enden.
  for (let r = 2; r <= 170; r++) {
    const route = bestCheckout(r, 3);
    if (!route) continue;
    const sum = route.reduce((a, d) => a + d.seg * d.mult, 0);
    assert.equal(sum, r, `Rest ${r}`);
    assert.equal(route[route.length - 1].mult, 2, `Rest ${r}`);
  }
  // Bekannte Bogey-Zahlen haben keinen Weg.
  for (const r of [169, 168, 166, 165, 163, 162, 159]) assert.equal(bestCheckout(r), null);
});

test('Checkout-Vorschläge bei Single-Out', () => {
  assert.equal(checkoutText(180, 3, false), 'T20 T20 T20');
  assert.equal(checkoutText(20, 3, false), '20'); // Single statt D10
  assert.equal(checkoutText(60, 3, false), 'T20');
  assert.equal(checkoutText(1, 3, false), '1');
  assert.equal(checkoutText(121, 3, false), 'T20 T20 1');
  assert.equal(checkoutText(121, 2, false), null);
  // Singles statt Doppel, wenn genug Darts übrig sind (Fabian, 23.12.).
  assert.equal(checkoutText(40, 3, false), '20 20');
  assert.equal(checkoutText(100, 3, false), 'T20 20 20');
  assert.equal(checkoutText(40, 1, false), 'D20');
  assert.equal(checkoutText(181, 3, false), null);
  // Double-Out-Vorschläge bleiben unverändert.
  assert.equal(checkoutText(20), 'D10');
  // Jeder Rest bis 180 mit einem echten Weg bekommt einen Vorschlag, der aufgeht.
  for (let r = 1; r <= 180; r++) {
    const route = bestCheckout(r, 3, false);
    if ([179, 178, 176, 175, 173, 172, 169, 166, 163].includes(r)) { assert.equal(route, null, `Rest ${r}`); continue; }
    assert.ok(route, `Rest ${r}`);
    assert.equal(route.reduce((a, d) => a + d.seg * d.mult, 0), r, `Rest ${r}`);
  }
});
