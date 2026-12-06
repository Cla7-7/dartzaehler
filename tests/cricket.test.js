import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  replayCutThroat, cutThroatStats, addToCutThroatProfileStats, profileMpr, isDead,
} from '../cricket.js';

const S = (n) => ({ seg: n, mult: 1 });
const D = (n) => ({ seg: n, mult: 2 });
const T = (n) => ({ seg: n, mult: 3 });
const MISS = { seg: 0, mult: 1 };
const B25 = { seg: 25, mult: 1 };
const B50 = { seg: 25, mult: 2 };

const mk = (darts, n = 2) => ({
  mode: 'cutthroat',
  players: Array.from({ length: n }, (_, i) => ({ name: 'P' + i })),
  darts,
});

test('Marks werden gezählt, Spielerwechsel nach 3 Darts', () => {
  const s = replayCutThroat(mk([S(20), D(20), S(19), S(18)]));
  assert.equal(s.players[0].marks[20], 3);
  assert.equal(s.players[0].marks[19], 1);
  assert.equal(s.players[1].marks[18], 1);
  assert.equal(s.current, 1);
  assert.equal(s.players[0].visits[0].total, 4);
});

test('Überzählige Treffer geben offenen Gegnern Punkte', () => {
  // P0: T20 schließt, dann T20 = 60 für alle Gegner, die 20 offen haben
  const s = replayCutThroat(mk([T(20), T(20), MISS], 3));
  assert.equal(s.players[0].score, 0);
  assert.equal(s.players[1].score, 60);
  assert.equal(s.players[2].score, 60);
});

test('Teilweise schließen: Rest des Treffers zählt als Punkte', () => {
  const s = replayCutThroat(mk([S(19), T(19), MISS]));
  assert.equal(s.players[0].marks[19], 3);
  assert.equal(s.players[1].score, 19);
});

test('Gegner mit geschlossenem Feld bekommt keine Punkte', () => {
  const s = replayCutThroat(mk([T(20), MISS, MISS, T(20), MISS, MISS, T(20)]));
  assert.equal(s.players[1].score, 0);
  assert.equal(s.players[0].score, 0);
  assert.equal(isDead(s, 20), true);
});

test('Bull: 25 = 1 Mark, Bull 50 = 2 Marks, Punkte 25 pro Mark', () => {
  const s = replayCutThroat(mk([B25, B50, B50]));
  assert.equal(s.players[0].marks[25], 3);
  assert.equal(s.players[1].score, 50);
});

test('Zahlen außerhalb 15–20 zählen nicht', () => {
  const s = replayCutThroat(mk([S(5), T(14), MISS]));
  assert.equal(s.players[0].totalMarks, 0);
});

const closeAll = [T(15), T(16), T(17), MISS, MISS, MISS, T(18), T(19), T(20), MISS, MISS, MISS, B50, B25];

test('Sieg: alles geschlossen und wenigste Punkte', () => {
  const s = replayCutThroat(mk(closeAll));
  assert.equal(s.finished, true);
  assert.equal(s.winner, 0);
  assert.equal(s.usedDarts, closeAll.length);
});

test('Kein Sieg, solange man mehr Punkte hat', () => {
  // P1 schließt 20 und gibt P0 40 Punkte, danach schließt P0 alles
  const darts = [
    T(15), T(16), T(17),
    T(20), D(20), MISS,
    T(18), T(19), MISS,
    MISS, MISS, MISS,
    B50, B25, MISS, // P0 hat noch 20 offen
  ];
  let s = replayCutThroat(mk(darts));
  assert.equal(s.players[0].score, 40);
  assert.equal(s.finished, false);
  // P0 schließt 20, hat aber 40 Punkte mehr als P1 -> noch kein Sieg
  s = replayCutThroat(mk([...darts, MISS, MISS, MISS, T(20), MISS, MISS]));
  assert.equal(s.finished, false);
  // P0 trifft die 15 erneut (P1 hat sie offen): P1 bekommt 45, damit hat P0 weniger -> Sieg sofort
  s = replayCutThroat(mk([...darts, MISS, MISS, MISS, T(20), T(15), D(15)]));
  assert.equal(s.players[1].score, 45);
  assert.equal(s.finished, true);
  assert.equal(s.winner, 0);
  assert.equal(s.usedDarts, darts.length + 5); // der Dart danach wird ignoriert
});

test('Statistik und Profil-MPR', () => {
  const s = replayCutThroat(mk(closeAll));
  const st = cutThroatStats(s);
  assert.equal(st[0].won, true);
  assert.equal(st[0].marks, 21);
  let ct = addToCutThroatProfileStats(undefined, st[0]);
  assert.deepEqual(ct, { games: 1, wins: 1, marks: 21, darts: 8 });
  assert.equal(profileMpr(ct), 21 / 8 * 3);
});
