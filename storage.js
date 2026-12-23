// Speicherung lokal auf dem iPad (localStorage) und Backup als Datei.

import { emptyProfileStats, addToProfileStats } from './logic.js';
import { addToCutThroatProfileStats } from './cricket.js';

const KEY_PROFILES = 'dz.profiles';
const KEY_GAME = 'dz.game';
const KEY_SETTINGS = 'dz.settings';
const KEY_HISTORY = 'dz.history';
const HISTORY_MAX = 5000; // ca. 200 Byte pro Spiel, also höchstens ~1 MB

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  if (value === null || value === undefined) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
}

export function loadProfiles() {
  return read(KEY_PROFILES, []);
}

export function saveProfiles(profiles) {
  write(KEY_PROFILES, profiles);
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

export function createProfile(name) {
  const profiles = loadProfiles();
  const p = { id: newId(), name: name.trim(), stats: emptyProfileStats(), createdAt: new Date().toISOString() };
  profiles.push(p);
  saveProfiles(profiles);
  return p;
}

export function renameProfile(id, name) {
  const profiles = loadProfiles();
  const p = profiles.find((x) => x.id === id);
  if (p) p.name = name.trim();
  saveProfiles(profiles);
}

export function deleteProfile(id) {
  saveProfiles(loadProfiles().filter((x) => x.id !== id));
}

/** Rechnet die Statistik eines beendeten Spiels in die Profile ein (Gäste werden übersprungen). */
export function commitGameStats(stats) {
  const profiles = loadProfiles();
  for (const g of stats) {
    if (!g.profileId) continue;
    const p = profiles.find((x) => x.id === g.profileId);
    if (p) p.stats = addToProfileStats(p.stats, g);
  }
  saveProfiles(profiles);
}

/** Rechnet ein beendetes Cut-Throat-Spiel in die Profile ein (eigene Statistik, getrennt von 501/301). */
export function commitCutThroatStats(stats) {
  const profiles = loadProfiles();
  for (const g of stats) {
    if (!g.profileId) continue;
    const p = profiles.find((x) => x.id === g.profileId);
    if (p) p.stats = { ...p.stats, ct: addToCutThroatProfileStats(p.stats && p.stats.ct, g) };
  }
  saveProfiles(profiles);
}

/** Verlauf aller beendeten Spiele (für Head-to-Head), älteste zuerst. */
export function loadHistory() {
  const h = read(KEY_HISTORY, []);
  return Array.isArray(h) ? h : [];
}

export function addHistory(entry) {
  const h = loadHistory();
  if (h.some((e) => e.at === entry.at)) return; // dasselbe Spiel nicht doppelt
  h.push(entry);
  write(KEY_HISTORY, h.slice(-HISTORY_MAX));
}

export function loadGame() {
  return read(KEY_GAME, null);
}

export function saveGame(game) {
  write(KEY_GAME, game);
}

export function loadSettings() {
  return { startScore: 501, doubleOut: true, mode: 'x01', lastPlayers: [], ...read(KEY_SETTINGS, {}) };
}

export function saveSettings(s) {
  write(KEY_SETTINGS, s);
}

/** Alle Daten als JSON-Text für die Backup-Datei. */
export function exportData() {
  return JSON.stringify({
    app: 'dartzaehler',
    version: 1,
    exportedAt: new Date().toISOString(),
    profiles: loadProfiles(),
    history: loadHistory(),
  }, null, 2);
}

/**
 * Liest eine Backup-Datei ein und ersetzt die Profile.
 * Wirft einen Fehler mit verständlicher Meldung, wenn die Datei nicht passt.
 */
export function importData(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Die Datei ist keine gültige Backup-Datei.');
  }
  if (!data || data.app !== 'dartzaehler' || !Array.isArray(data.profiles)) {
    throw new Error('Die Datei ist keine Dartzähler-Backup-Datei.');
  }
  const profiles = data.profiles
    .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string')
    .map((p) => ({ ...p, stats: { ...emptyProfileStats(), ...(p.stats || {}) } }));
  saveProfiles(profiles);
  // Verlauf: ältere Backups haben keinen, dann bleibt der vorhandene stehen.
  if (Array.isArray(data.history)) {
    const seen = new Set(loadHistory().map((e) => e.at));
    const merged = [...loadHistory(), ...data.history.filter((e) => e && typeof e.at === 'string' && Array.isArray(e.players) && !seen.has(e.at))];
    merged.sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
    write(KEY_HISTORY, merged.slice(-HISTORY_MAX));
  }
  return profiles.length;
}
