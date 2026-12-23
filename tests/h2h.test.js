import { test } from 'node:test';
import assert from 'node:assert/strict';
import { historyEntry, headToHead, knownPlayers, periodRange, playerKey } from '../h2h.js';

const F = { name: 'Fabian', profileId: 'f1' };
const D = { name: 'Deckers', profileId: null };
const X = { name: 'Max', profileId: 'm1' };
const e = (at, players, winner, mode = 'x01') => ({ at, mode, startScore: 501, doubleOut: true, players: players.map((p, i) => ({ ...p, avg: 40 + i, mpr: 2 })), winner });

const hist = [
  e('2026-12-22T19:00:00', [F, D], 0),
  e('2026-12-23T19:00:00', [F, D], 1),
  e('2026-12-23T19:30:00', [D, F], 0),
  e('2026-12-23T20:00:00', [F, D, X], 2),
  e('2026-12-23T20:30:00', [F, D], 0, 'cutthroat'),
  e('2026-12-23T21:00:00', [F, X], 0),
];

test('Head-to-Head zählt nur gemeinsame Spiele, Gäste über den Namen', () => {
  const r = headToHead(hist, playerKey(F), playerKey({ name: ' deckers ' }));
  assert.equal(r.games, 5);
  assert.equal(r.winsA, 2);
  assert.equal(r.winsB, 2);
  assert.equal(r.others, 1);
  assert.equal(r.list[0].entry.at, '2026-12-23T20:30:00'); // neueste zuerst
});

test('Filter nach Zeitraum und Spielart', () => {
  const now = new Date('2026-12-23T22:00:00');
  const heute = headToHead(hist, 'p:f1', 'n:deckers', { range: periodRange('heute', now) });
  assert.equal(heute.games, 4);
  const x01 = headToHead(hist, 'p:f1', 'n:deckers', { range: periodRange('heute', now), mode: 'x01' });
  assert.deepEqual([x01.games, x01.winsA, x01.winsB, x01.others], [3, 0, 2, 1]);
  const eigen = headToHead(hist, 'p:f1', 'n:deckers', { range: periodRange('eigen', now, '2026-12-22', '2026-12-22') });
  assert.equal(eigen.games, 1);
  assert.equal(eigen.winsA, 1);
});

test('Durchschnitt je Spieler aus seiner Position im Spiel', () => {
  const r = headToHead(hist, 'p:f1', 'n:deckers', { mode: 'x01' });
  // Fabian: 40, 41 (als Zweiter), 40, 40; Deckers: 41, 41, 40, 41
  assert.equal(r.avgA, 40.25);
  assert.equal(r.avgB, 40.75);
  assert.equal(r.mprA, null);
});

test('gleicher oder fehlender Spieler ergibt nichts', () => {
  assert.equal(headToHead(hist, 'p:f1', 'p:f1').games, 0);
  assert.equal(headToHead(hist, 'p:f1', null).games, 0);
});

test('knownPlayers: Profile plus Gäste aus dem Verlauf, sortiert', () => {
  const ps = knownPlayers(hist, [{ id: 'f1', name: 'Fabian' }, { id: 'z9', name: 'Anna' }]);
  assert.deepEqual(ps.map((p) => p.name), ['Anna', 'Deckers', 'Fabian', 'Max']);
});

test('historyEntry: kurzer Eintrag mit Sieger und Durchschnitt', () => {
  const game = { mode: 'x01', startScore: 301, doubleOut: false, startedAt: '2026-12-23T19:00:00.000Z' };
  const stats = [{ name: 'Fabian', profileId: 'f1', average: 45.678 }, { name: 'Deckers', profileId: null, average: 39 }];
  const h = historyEntry(game, { winner: 1 }, stats);
  assert.deepEqual(h, { at: game.startedAt, mode: 'x01', startScore: 301, doubleOut: false, winner: 1,
    players: [{ name: 'Fabian', profileId: 'f1', avg: 45.68 }, { name: 'Deckers', profileId: null, avg: 39 }] });
});
