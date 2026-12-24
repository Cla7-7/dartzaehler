// Oberfläche des Dartzählers. Alle Bildschirme werden aus dem Zustand neu
// gezeichnet; Klicks laufen über data-action-Attribute.

import {
  replay, dartLabel, isValidDart, visitEndInfo, gameStats,
  profileAverage, checkoutRate, rotatePlayers, BULL,
} from './logic.js';
import { checkoutText } from './checkout.js';
import {
  replayCutThroat, cutThroatStats, isTarget, isDead, TARGETS, profileMpr,
} from './cricket.js';
import * as store from './storage.js';
import { historyEntry, knownPlayers, headToHead, periodRange, playerKey } from './h2h.js';
import { showVersion, versionOf } from './version.js';
import { ScorerLink } from './link.js';
import { Reviewer, locateDart as locateVisit } from './review.js';
import { PairBuffer, agreement, sampleToBoard, boardToSample, PAIR_WINDOW_MS, trainingState, trainingToggleTarget, syncTraining, camProblem, missingPhones } from './pair.js';
import { Calibrator } from './calib.js';
import { AskQueue, AskDialog } from './ask.js';
import * as training from './training.js';
import { calibrate, applyH, scoreAt } from './vision.js';
import {
  Announcer, dartSpeech, visitSpeech, shouldSpeak, speechMode, speechRate, voiceLabel, voiceQuality,
  SPEECH_MODES, SPEECH_LABEL, SPEECH_RATES, RATE_LABEL,
} from './speech.js';
import {
  Caller, dartClips, visitClips, readSoundFiles, savePack, loadPack, clearPack, decryptBytes, PROTECTED_PACK,
} from './sounds.js';
import { Recorder } from './recorder.js';

const app = document.getElementById('app');
const toastEl = document.getElementById('toast');

const settings = store.loadSettings();

// Sprachansage: "alle" | "kamera" | "aus" (Taste oben im Spiel).
const announcer = new Announcer();
let speech = speechMode(settings);
announcer.rate = SPEECH_RATES[speechRate(settings)];
announcer.setVoice(settings.voice);
globalThis.speechSynthesis?.addEventListener?.('voiceschanged', () => { if (ui.dialog === 'speech') render(); });
let dartSource = 'tipp'; // Herkunft des gerade eingetragenen Darts

// Eigenes Soundpaket (nur lokal gespeichert); ohne Paket spricht die Computerstimme.
const caller = new Caller(announcer);
let soundInfo = { state: 'laden' }; // laden | leer | ok | liest | fehler
// Geschütztes Paket: liegt nur verschlüsselt im Repo, das Passwort kennt nur der Nutzer.
let protectedPack = { available: false, asking: false };
fetch(PROTECTED_PACK, { method: 'HEAD', cache: 'no-store' })
  .then((r) => { protectedPack.available = r.ok; if (ui.dialog === 'speech') render(); }).catch(() => {});

async function loadProtectedPack(password) {
  soundInfo = { state: 'liest' };
  protectedPack.asking = false;
  render();
  try {
    const res = await fetch(PROTECTED_PACK, { cache: 'no-store' });
    if (!res.ok) throw new Error('Paket nicht gefunden (Internet?).');
    const zip = await decryptBytes(await res.arrayBuffer(), password);
    const pack = await readSoundFiles([new File([zip], 'Caller.zip', { type: 'application/zip' })]);
    if (!pack.sounds.size) throw new Error('Paket ist leer.');
    await savePack(pack);
    caller.setPack(pack);
    soundInfo = { state: 'ok', name: pack.name, count: pack.sounds.size };
    caller.unlock();
    speechSample();
  } catch (err) {
    soundInfo = { state: 'fehler', text: err.message || 'Laden fehlgeschlagen.' };
    protectedPack.asking = /Passwort/.test(err.message || '');
  }
  render();
}
loadPack().then((p) => { caller.setPack(p); soundInfo = p ? { state: 'ok', name: p.name, count: p.sounds.size } : { state: 'leer' }; })
  .catch(() => { soundInfo = { state: 'leer' }; });

/** job = { alts: Sound-Möglichkeiten, text: Rückfall für die Computerstimme } */
function speak(job, source) {
  if (shouldSpeak(speech, source)) caller.say(job);
}

async function loadSoundFiles(files) {
  if (!files.length) return;
  soundInfo = { state: 'liest' };
  render();
  try {
    const pack = await readSoundFiles(files);
    if (!pack.sounds.size) throw new Error('Keine passenden Sounddateien gefunden (z. B. 180.mp3, t20.mp3, busted.mp3).');
    await savePack(pack);
    caller.setPack(pack);
    soundInfo = { state: 'ok', name: pack.name, count: pack.sounds.size };
    caller.unlock();
    speechSample();
  } catch (err) {
    soundInfo = { state: 'fehler', text: err.message || 'Laden fehlgeschlagen.' };
  }
  render();
}

const recorder = new Recorder({
  getPack: () => caller.pack,
  onChange: (pack) => {
    caller.setPack(pack);
    soundInfo = { state: 'ok', name: pack.name, count: pack.sounds.size };
    if (ui.dialog === 'speech') render();
  },
  play: (key) => { caller.stop(); caller.say({ alts: [[key]], text: '' }); },
  audioCtx: () => { caller.unlock(); return caller.ctx; },
});

async function removeSounds() {
  await clearPack().catch(() => {});
  caller.setPack(null);
  soundInfo = { state: 'leer' };
  render();
}

function setSpeech(mode) {
  speech = mode;
  store.saveSettings({ ...store.loadSettings(), speech });
  if (mode === 'aus') caller.stop();
}

function setSpeechRate(key) {
  announcer.rate = SPEECH_RATES[key];
  store.saveSettings({ ...store.loadSettings(), speechRate: key });
  speechSample();
}

function setVoice(uri) {
  announcer.setVoice(uri);
  store.saveSettings({ ...store.loadSettings(), voice: uri });
  speechSample();
}

function speechSample() {
  caller.stop();
  const t20 = { seg: 20, mult: 3 };
  for (let k = 0; k < 3; k++) caller.say({ alts: dartClips(t20), text: dartSpeech(t20) });
  caller.say({ alts: visitClips({ total: 180 }), text: 'Gesamt 180' });
}

const ui = {
  screen: 'setup', // setup | game | players
  mod: 1, // 1 = Single, 2 = Double, 3 = Triple (gilt nur für den nächsten Dart)
  editIndex: null, // Index des Darts, der gerade geändert wird
  askManual: false, // Kamera-Dart wird per Zahlentasten nachgetragen
  camWait: false, // Aufnahme fertig: Kamera wartet, bis die Darts gezogen sind
  dialog: null, // history | abort | null
  setup: {
    mode: settings.mode === 'cutthroat' ? 'cutthroat' : 'x01',
    startScore: settings.startScore,
    doubleOut: settings.doubleOut,
    players: restoreLastPlayers(settings.lastPlayers || []),
  },
  renameId: null,
  deleteId: null,
  message: null, // { text, kind } auf der Spieler-Seite
  tapped: null, // zuletzt getippte Taste im Spiel, leuchtet nach dem Neuzeichnen kurz auf
  newDart: null, // Index des gerade eingegebenen Darts, sein Feld springt kurz auf
  camera: { state: 'aus', cameras: 0, error: null, code: '' }, // Verbindung zur Dart-Kamera
  cams: new Map(), // Kameras nach Kennung: { name, mode, video, calibrated, training, seen }
  trainPhones: settings.trainPhones || 1, // mit so vielen Handys wird trainiert (Warnung, wenn eins fehlt)
  trainWanted: settings.training ?? null, // Trainingsmodus für alle Kameras (null = noch nicht festgelegt)
  scoringCam: null, // Kamera, deren Darts ins Spiel gehen (die anderen sammeln nur Trainingsbilder)
  trainCount: null, // gespeicherte Trainingsbeispiele (Trainingsmodus der Kamera)
  trainNew: null, // { total, manual }: seit dem letzten Export dazugekommen
  h2h: null, // Head-to-Head auf der Spieler-Seite: { a, b, period, mode, from, to }
};

let game = store.loadGame();
if (game && !game.committed) ui.screen = 'game';
else game = null;

function restoreLastPlayers(list) {
  const profiles = store.loadProfiles();
  return list
    .filter((p) => !p.profileId || profiles.some((x) => x.id === p.profileId))
    .map((p) => {
      const prof = p.profileId && profiles.find((x) => x.id === p.profileId);
      return { name: prof ? prof.name : p.name, profileId: p.profileId || null };
    })
    .slice(0, 4);
}

// ---------- Hilfsfunktionen ----------

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmt1(x) {
  return x.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function marksText(m) {
  return m === 1 ? '1 Mark' : `${m} Marks`;
}

// Strichsymbole wie auf der Kreidetafel: / = 1, X = 2, geschlossen = 3
const MARK_SYMBOL = ['', '/', '✕', '⊗'];

function targetLabel(t) {
  return t === BULL ? 'B' : String(t);
}

let toastTimer = null;
function showToast(text, kind) {
  toastEl.textContent = text;
  toastEl.className = 'toast' + (kind ? ' ' + kind : '');
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 1400);
}

function hideToast() {
  clearTimeout(toastTimer);
  toastEl.hidden = true;
}

function persistGame() {
  store.saveGame(game);
}

function locateDart(state, index) {
  for (let pi = 0; pi < state.players.length; pi++) {
    const visits = state.players[pi].visits;
    for (let vi = 0; vi < visits.length; vi++) {
      const pos = visits[vi].darts.indexOf(index);
      if (pos !== -1) return { player: pi, visit: vi, pos };
    }
  }
  if (state.currentVisit) {
    const pos = state.currentVisit.darts.indexOf(index);
    if (pos !== -1) return { player: state.current, visit: state.players[state.current].visits.length, pos };
  }
  return null;
}

// ---------- Spielablauf ----------

const isCT = (g) => g && g.mode === 'cutthroat';

/** Spielstand berechnen, je nach Modus 501/301 oder Cut Throat. */
function play(g) {
  return isCT(g) ? replayCutThroat(g) : replay(g);
}

// Verlauf gibt es erst seit Version 59. Das zuletzt beendete Spiel liegt noch
// gespeichert und kommt einmalig nachträglich hinein (doppelt wird nicht gespeichert).
(() => {
  const last = store.loadGame();
  if (!last || !last.committed || !last.startedAt) return;
  try {
    const st = play(last);
    if (st.finished) store.addHistory(historyEntry(last, st, isCT(last) ? cutThroatStats(st) : gameStats(st)));
  } catch { /* altes Format: überspringen */ }
})();

function startGame(players) {
  dropAsks();
  if (speech !== 'aus') caller.say({ alts: [['gameon']], text: '' }); // nur mit Soundpaket
  game = {
    mode: ui.setup.mode,
    startScore: ui.setup.startScore,
    doubleOut: ui.setup.doubleOut,
    players: players.map((p) => ({ name: p.name, profileId: p.profileId || null })),
    darts: [],
    startedAt: new Date().toISOString(),
    committed: false,
  };
  ui.mod = 1;
  ui.editIndex = null;
  ui.dialog = null;
  ui.screen = 'game';
  store.saveSettings({
    ...store.loadSettings(),
    mode: ui.setup.mode,
    startScore: ui.setup.startScore,
    doubleOut: ui.setup.doubleOut,
    lastPlayers: game.players,
    camera: ui.camera.state !== 'aus',
  });
  persistGame();
  render();
}

/** Zählende Kamera, falls sie gerade verbunden ist und Bilder liefert. */
function scoringCamera() {
  const cam = ui.scoringCam && ui.cams.get(ui.scoringCam);
  if (!cameraLink || !cam || cam.mode !== 'run' || Date.now() - cam.seen > CAM_STALE_MS) return null;
  return ui.scoringCam;
}

/**
 * Von Hand eingetragen oder korrigiert, obwohl die Kamera läuft: Kamera schickt
 * ein Bild vom ganzen Board, das als Trainingsbeispiel gespeichert wird.
 * ref = ID des Kamera-Darts, der korrigiert wurde.
 */
function requestCapture(dart, reason, ref) {
  const cam = scoringCamera();
  if (!cam || (reason === 'übersehen' && dart.seg === 0)) return null;
  const id = `hand-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  cameraLink.send({
    type: 'capture', to: cam === 'alt' ? undefined : cam,
    id, ref: ref || undefined, reason, label: dartLabel(dart),
  });
  return id;
}

function enterDart(seg, forcedMult) {
  let mult = forcedMult ?? (seg === 0 ? 1 : ui.mod);
  if (ui.askManual) {
    // Wert für den nachgefragten Kamera-Dart (statt eines neuen Darts).
    if (!isValidDart({ seg, mult })) return;
    ui.askManual = false;
    const ref = askQueue.current?.msg.id;
    const hid = requestCapture({ seg, mult }, 'korrigiert', ref);
    if (hid && ref) handDarts.set(hid, { ref }); // Dart steht erst nach der Antwort im Spiel
    ui.mod = 1;
    askQueue.answer({ seg, mult });
    return;
  }
  if (seg === BULL && mult === 3) return;
  const dart = { seg, mult };
  if (!isValidDart(dart)) return;
  if (isCT(game) && seg !== 0 && !isTarget(seg)) return;

  if (ui.editIndex !== null) {
    const camId = [...cameraDarts].find(([, i]) => i === ui.editIndex)?.[0];
    const old = game.darts[ui.editIndex];
    if (camId && (old.seg !== dart.seg || old.mult !== dart.mult)) {
      const hid = requestCapture(dart, 'korrigiert', camId);
      if (hid) handDarts.set(hid, ui.editIndex);
    }
    game.darts[ui.editIndex] = dart;
    ui.newDart = ui.editIndex;
    ui.editIndex = null;
    ui.mod = 1;
    const after = play(game);
    if (after.finished) game.darts = game.darts.slice(0, after.usedDarts);
    speak({ alts: dartClips(dart), text: `Geändert: ${dartSpeech(dart)}` }, dartSource);
    persistGame();
    render();
    return;
  }

  const before = play(game);
  if (before.finished) return;
  if (dartSource !== 'kamera') {
    const hid = requestCapture(dart, 'übersehen');
    if (hid) handDarts.set(hid, game.darts.length);
  }
  game.darts.push(dart);
  ui.newDart = game.darts.length - 1;
  ui.mod = 1;
  const after = play(game);
  persistGame();

  const info = visitEndInfo(before, after);
  // Kamera nach der Aufnahme warten lassen, bis die Darts gezogen sind. Trägt
  // jemand den ersten Dart des nächsten Spielers von Hand ein, zählt sie wieder.
  if (after.finished) setCamWait(false);
  else if (info) setCamWait(true, info.bust ? 'Bust' : 'Aufnahme fertig');
  else if (dartSource !== 'kamera') setCamWait(false);
  const endOpts = { ct: isCT(game), finished: after.finished, winnerName: after.finished ? after.players[after.winner].name : '' };
  const end = visitSpeech(info, endOpts);
  speak({ alts: dartClips(dart), text: dartSpeech(dart) }, dartSource);
  if (end) speak({ alts: visitClips(info, endOpts), text: end }, dartSource); // eigene Ansage, damit eine kurze Pause entsteht
  if (after.finished) { hideToast(); refreshTrainNew(); if (reviewer.count) reviewer.open(true); }
  else if (info) {
    if (info.bust) showToast(`${info.name}: Bust`, 'bust');
    else if (isCT(game)) showToast(`${info.name}: ${marksText(info.total)}${info.given ? ` · ${info.given} verteilt` : ''}`);
    else showToast(`${info.name}: ${info.total}`);
  }
  render();
}

function undo() {
  if (ui.editIndex !== null) { ui.editIndex = null; render(); return; }
  if (!game.darts.length) return;
  setCamWait(false);
  game.darts.pop();
  ui.mod = 1;
  persistGame();
  render();
}

// ---------- Dart-Kamera ----------

// Die Kamera-Seite (camera.html, z. B. auf dem iPhone) schickt erkannte
// Darts. Sie werden wie getippte Darts eingetragen und lassen sich genauso
// korrigieren.
let cameraLink = null;

function startCameraLink() {
  if (!cameraLink) {
    cameraLink = new ScorerLink(onCameraMessage, (st) => {
      const changed = st.state !== ui.camera.state || st.cameras !== ui.camera.cameras || st.error !== ui.camera.error;
      ui.camera = st;
      if (changed && (ui.screen === 'game' || ui.dialog === 'camera')) render();
    });
  }
  cameraLink.start();
  store.saveSettings({ ...store.loadSettings(), camera: true });
}

function stopCameraLink() {
  cameraLink?.stop();
  store.saveSettings({ ...store.loadSettings(), camera: false });
}

/**
 * Aufnahme fertig (3 Darts, Bust): alle Kameras warten, bis das Board leer ist,
 * damit langsam gezogene oder noch steckende Darts nicht als neue Würfe zählen.
 * Die Kamera meldet „leer“ selbst (visit.js).
 */
function setCamWait(on, why = '') {
  on = !!on;
  if (ui.camWait === on) return;
  ui.camWait = on;
  cameraLink?.send({ type: 'visit', wait: on });
  if (on) logCameraEvent('wartet', why);
}

/** Offene Nachfragen verwerfen (neues oder abgebrochenes Spiel). */
function dropAsks() {
  setCamWait(false);
  ui.askManual = false;
  askQueue.clear();
  askDialog.close();
}

const askDialog = new AskDialog({
  onPick: (dart) => askQueue.answer(dart),
  // Beides falsch: nächster Tipp auf die Zahlentasten ist der Wert dieses Darts.
  onManual: () => { ui.askManual = true; ui.mod = 1; render(); },
});
const askQueue = new AskQueue({
  apply: applyCameraDart,
  show: (item) => askDialog.open(item, ui.cams.size > 1 ? camName(item.camId) : ''),
});

// Kamera-Dart-ID -> Index in game.darts (für Korrekturen aus dem Trainingsmodus)
const cameraDarts = new Map();
// Von Hand eingetragene Darts: Aufnahme-ID -> Index in game.darts (oder { ref } = Kamera-Dart der Nachfrage)
const handDarts = new Map();

/** Index in game.darts zu einem Trainingsbild, falls bekannt. */
function sampleDartIndex(item) {
  if (cameraDarts.has(item.id)) return cameraDarts.get(item.id);
  if (item.partner && cameraDarts.has(item.partner.id)) return cameraDarts.get(item.partner.id);
  const h = handDarts.get(item.id);
  if (h == null) return null;
  return typeof h === 'number' ? h : cameraDarts.get(h.ref) ?? null;
}

/** Zu welcher Aufnahme gehört das Trainingsbild? (für das Markieren pro Aufnahme) */
function locateSample(item) {
  if (!game) return null;
  const idx = sampleDartIndex(item);
  if (idx == null || !game.darts[idx]) {
    // Kamera-Dart noch in der Nachfrage: kurz warten, dann allein markieren.
    return !item.manual && idx == null && !play(game).finished ? { pending: true } : null;
  }
  const loc = locateVisit(play(game), idx);
  if (!loc) return null;
  const camId = [...cameraDarts].find(([, i]) => i === idx)?.[0];
  const ask = camId ? deferredAsks.get(camId) : null;
  return { ...loc, label: dartLabel(game.darts[idx]), ...(ask ? { alt: ask.alt, why: ask.why } : {}) };
}

const reviewer = new Reviewer((sample, tip) => {
  // Von Hand eingetragener Dart ohne markierte Spitze: kein brauchbares Beispiel
  // (außer mit Problem-Notiz, die soll in den Export).
  if (sample && (!(sample.manual && !tip) || sample.note)) saveTrainingSample(sample, tip);
  // Zwei Kameras: die markierte Spitze in die Ansicht der anderen Kamera übertragen.
  const partner = sample?.partner;
  if (partner) {
    const ptip = tip ? boardToSample(partner, sampleToBoard(sample, tip)) : null;
    if (!tip || ptip) saveTrainingSample(partner, ptip, 'übertragen');
    else reviewer.add({ ...partner, alone: true }); // liegt außerhalb ihres Ausschnitts: dort selbst markieren
  }
  render();
}, locateSample, relabelSample);

/**
 * Beim Markieren: Zahl eines Darts im Spiel ändern (Kamera schlug z. B. 5 vor,
 * es war 12). Liefert die neue Anzeige oder null, wenn das nicht geht.
 */
function relabelSample(item, dart) {
  if (!game || !isValidDart(dart)) return null;
  const idx = sampleDartIndex(item);
  if (idx == null || !game.darts[idx]) return null;
  const old = game.darts[idx];
  if (old.seg === dart.seg && old.mult === dart.mult) return dartLabel(dart);
  if (isCT(game) && dart.seg !== 0 && !isTarget(dart.seg)) { showToast(`${dartLabel(dart)} zählt bei Cut Throat nicht`, 'bust'); return null; }
  const was = play(game);
  const darts = game.darts.slice();
  darts[idx] = dart;
  const after = play({ ...game, darts });
  // Ein beendetes Spiel bleibt beendet (Statistik ist schon gespeichert).
  if (was.finished && (!after.finished || after.winner !== was.winner)) {
    showToast('Spiel ist schon vorbei, Ergebnis bleibt', 'bust');
    return null;
  }
  game.darts = after.finished ? darts.slice(0, after.usedDarts) : darts;
  ui.newDart = idx;
  persistGame();
  speak({ alts: dartClips(dart), text: `Geändert: ${dartSpeech(dart)}` }, 'tipp');
  render();
  return dartLabel(dart);
}

// Zwei Kameras im Training: Bilder desselben Darts zusammenführen (pair.js).
const pairs = new PairBuffer();
let pairTimer = null;
ui.autoPairs = 0; // ohne Markieren gespeicherte Würfe (beide Kameras einig)

function queueSample(sample) {
  reviewer.add(sample);
  // Markiert wird pro Aufnahme: das Fenster öffnet, sobald sie fertig geworfen ist
  // (auch über render(), wenn der letzte Dart erst danach eingetragen wird).
  reviewer.open();
}

function flushPairs() {
  for (const s of pairs.flush(Date.now())) queueSample(s);
  clearTimeout(pairTimer);
  pairTimer = pairs.items.length ? setTimeout(() => { flushPairs(); render(); }, PAIR_WINDOW_MS + 100) : null;
}

function receiveSample(sample, camId) {
  if (sample.manual || activeCams().length < 2) { queueSample(sample); return; }
  const pair = pairs.add(sample, camId, Date.now());
  if (pair) {
    const [a, b] = pair;
    const ok = agreement(a, b);
    if (ok) {
      saveTrainingSample(a, ok.tipA, 'zwei-kameras');
      saveTrainingSample(b, ok.tipB, 'zwei-kameras');
      ui.autoPairs++;
    } else {
      queueSample({ ...a, partner: b }); // einmal markieren, die andere Ansicht rechnet die App aus
    }
  }
  flushPairs();
}

/** Markierte Spitze speichern und den Dart im Spiel korrigieren, falls nötig. */
async function saveTrainingSample(sample, tip, labelSource = 'markiert') {
  let label = null;
  let dart = null;
  if (tip && sample.calib) {
    const k = sample.box.side / sample.size;
    const cal = calibrate(sample.calib);
    const b = applyH(cal.toBoard, sample.box.x + tip.x * k, sample.box.y + tip.y * k);
    dart = scoreAt(b.x, b.y);
    label = dartLabel(dart);
  }
  const blob = await (await fetch(sample.image)).blob();
  const rp = sample.replay;
  const extra = rp ? {
    before: await (await fetch(rp.before)).blob(),
    after: await (await fetch(rp.after)).blob(),
  } : null;
  await training.saveSample({
    id: `${sample.time}-${Math.random().toString(36).slice(2, 7)}`,
    image: blob,
    extra,
    meta: {
      time: sample.time,
      isDart: !!tip,
      size: sample.size,
      tip: tip ? { x: +tip.x.toFixed(1), y: +tip.y.toFixed(1) } : null,
      guess: sample.guess,
      guessLabel: sample.guessLabel,
      label,
      box: sample.box,
      video: sample.video,
      calib: sample.calib,
      view: sample.view || 'crop',
      cam: sample.cam || null,
      replay: rp ? { w: rp.w, h: rp.h, crop: rp.crop, scale: rp.scale, threshold: rp.threshold, tip: rp.tip, netTip: rp.netTip || null, known: rp.known || null } : null,
      manual: sample.manual || null, // 'übersehen' | 'korrigiert': Wert kam von Hand
      relabel: sample.relabel || null, // beim Markieren Zahl geändert: { from, to }
      note: sample.note || null, // „Problem melden“ beim Markieren: Freitext (Kamera hing …)
      cameraLabel: sample.cameraLabel || null,
      camVersion: sample.camVersion || null, // Version der Kamera-Seite beim Wurf
      appVersion: versionOf(import.meta.url),
      model: sample.model || null, // Spitzen-Netz der Kamera
      labelSource, // markiert | übertragen (aus der anderen Kamera) | zwei-kameras (beide einig, nicht markiert)
    },
  }).catch(() => showToast('Speichern fehlgeschlagen', 'bust'));
  ui.trainCount = await training.countSamples().catch(() => ui.trainCount);
  if (game) refreshTrainNew(); // Zähler für „Training exportieren“ (auch mitten im Spiel)
  // Spiel korrigieren: falscher Wert oder gar kein Dart.
  const idx = sample.manual ? null : cameraDarts.get(sample.id); // von Hand eingetragen: Wert steht schon
  if (game && idx != null && idx < game.darts.length) {
    let fixed = tip ? dart : null;
    if (fixed && isCT(game) && fixed.seg !== 0 && !isTarget(fixed.seg)) fixed = { seg: 0, mult: 1 };
    const old = game.darts[idx];
    if (fixed && (fixed.seg !== old.seg || fixed.mult !== old.mult)) {
      game.darts[idx] = fixed;
      const after = play(game);
      if (after.finished) game.darts = game.darts.slice(0, after.usedDarts);
      persistGame();
      showToast(`Korrigiert: ${dartLabel(old)} → ${dartLabel(fixed)}`);
    }
  }
  render();
}

/** Trainingsmodus für alle Kameras festlegen (am iPad gespeichert). all: gleich an alle schicken. */
function setTrainWanted(on, all) {
  ui.trainWanted = on;
  store.saveSettings({ ...store.loadSettings(), training: on });
  if (all && on != null) cameraLink?.send({ type: 'training', on });
}

const CAM_STALE_MS = 30000; // so lange ohne Lebenszeichen gilt eine Kamera als weg

/** Verbundene Kameras (mit Lebenszeichen in den letzten 30 s), älteste zuerst. */
function activeCams() {
  const now = Date.now();
  return [...ui.cams.entries()].filter(([, c]) => now - c.seen < CAM_STALE_MS);
}

function camName(id) {
  return ui.cams.get(id)?.name || 'Kamera';
}

/** Kamera merken bzw. aktualisieren. Neue Kameras heißen A, B, C … */
function touchCam(id) {
  let c = ui.cams.get(id);
  if (!c) {
    c = { name: `Kamera ${String.fromCharCode(65 + ui.cams.size)}`, seen: 0 };
    ui.cams.set(id, c);
  }
  c.seen = Date.now();
  // Zählende Kamera: die erste; ist sie weg, übernimmt die nächste.
  const scorer = ui.scoringCam && ui.cams.get(ui.scoringCam);
  if (!scorer || Date.now() - scorer.seen > CAM_STALE_MS) ui.scoringCam = id;
  return c;
}

const calibrator = new Calibrator({
  onSnap: (cam, full) => cameraLink?.send({ type: 'snap', full: !!full, to: cam || undefined }),
  onSend: (points, w, h, cam, crop) => cameraLink?.send({ type: 'calib', points, w, h, crop, to: cam || undefined }),
  onClose: () => render(),
  onAuto: (cam) => { if (cameraLink?.send({ type: 'autocalib', to: cam || undefined })) showToast('Kamera sucht das Board …'); },
  camName: (cam) => (ui.cams.size > 1 && cam ? camName(cam) : ''),
});

/** Kalibrierung am iPad starten: Standbild vom iPhone holen. */
function startRemoteCalibration(cam) {
  if (!cameraLink?.send({ type: 'snap', to: cam || undefined })) return;
  ui.dialog = null;
  calibrator.open(cam);
  render();
}

function onCameraMessage(msg, reply) {
  if (!msg) return;
  const camId = msg.cam || 'alt'; // ältere Kamera-Seiten schicken keine Kennung
  if (msg.type !== 'hello') touchCam(camId);
  if (msg.type === 'hello') return;
  if (msg.type === 'status') {
    const cam = ui.cams.get(camId);
    const before = cam.mode ? { mode: cam.mode, video: cam.video } : null;
    const auto = !!msg.auto;
    const wasAuto = !!cam.auto;
    Object.assign(cam, { mode: msg.mode, video: !!msg.video, calibrated: !!msg.calibrated, training: !!msg.training, auto, version: msg.version || cam.version || null });
    // Trainingsmodus gilt für alle Kameras gemeinsam: abweichende Kamera angleichen.
    const sync = syncTraining(ui.trainWanted, !!msg.training, !!msg.trainingByUser);
    if (sync.wanted !== ui.trainWanted) setTrainWanted(sync.wanted, sync.all);
    if (sync.send != null) reply({ type: 'training', on: sync.send, to: msg.cam || undefined });
    // Kamera wartet noch aufs Ziehen, das iPad nicht mehr (z. B. von Hand weitergezählt): angleichen.
    if (msg.wait && !ui.camWait) reply({ type: 'visit', wait: false, to: msg.cam || undefined });
    // iPhone wartet auf die Kalibrierung: gleich hier am iPad anbieten.
    // Solange es sich selbst kalibriert, abwarten.
    const waiting = msg.mode === 'calibrate' && msg.video && !auto;
    if (waiting && !(before?.mode === 'calibrate' && before.video && !wasAuto) && !calibrator.isOpen && !reviewer.isOpen) {
      calibrator.open(msg.cam);
      reply({ type: 'snap', to: msg.cam });
    }
    // Am iPhone selbst fertig kalibriert: Fenster am iPad schließen.
    if (before?.mode === 'calibrate' && msg.mode === 'run' && calibrator.isOpen && calibrator.cam === msg.cam) calibrator.close();
    if (checkCams() || ui.dialog === 'camera') render();
    return;
  }
  if (msg.type === 'moved') {
    const why = typeof msg.text === 'string' ? msg.text.slice(0, 60) : 'Kamera wurde bewegt';
    logCameraEvent('pause', why, camId);
    showToast(`${ui.cams.size > 1 ? `${camName(camId)}: ` : ''}${why}. Zählen pausiert, sie kalibriert sich neu …`);
    return;
  }
  if (msg.type === 'autocalib') {
    const name = ui.cams.size > 1 ? `${camName(camId)}: ` : '';
    logCameraEvent(!msg.ok ? 'nicht-gefunden' : msg.same ? 'weiter' : 'kalibriert', typeof msg.text === 'string' ? msg.text.slice(0, 60) : '', camId);
    showToast(msg.ok ? `${name}${msg.same ? 'Lage unverändert, es wird wieder gezählt.' : msg.again ? 'Neu kalibriert, es wird wieder gezählt.' : 'Board automatisch kalibriert.'}` : `${name}Automatisch nicht erkannt (${msg.text}). Bitte die 4 Punkte antippen.`);
    // Ergebnis zum Nachsehen zeigen: Standbild mit dem gelben Gitter.
    if (msg.ok && !msg.again && !reviewer.isOpen && (!calibrator.isOpen || calibrator.cam === msg.cam)) {
      if (calibrator.isOpen) calibrator.close();
      ui.dialog = null;
      calibrator.open(msg.cam, { auto: msg.text || '' });
      reply({ type: 'snap', to: msg.cam });
      render();
    }
    return;
  }
  if (msg.type === 'leer') {
    // Zählende Kamera sieht das Board leer: alle Kameras zählen wieder.
    if (ui.scoringCam === camId && ui.camWait) {
      setCamWait(false);
      const how = { ki: 'KI', wurf: 'neuer Dart', ziehen: 'Ziehen' }[msg.how] || 'Bild';
      const why = msg.why ? ` (vorher Bild ${msg.why.bild ?? '–'}, Netz ${msg.why.netz ?? '–'})` : '';
      logCameraEvent('leer', how + why, camId);
      render();
    }
    return;
  }
  if (msg.type === 'skip') {
    if (ui.scoringCam === camId) logCameraEvent('ignoriert', msg.why === 'wartet' ? 'wartet' : 'alte Stelle', camId);
    return;
  }
  if (msg.type === 'frame') {
    calibrator.setFrame(msg);
    return;
  }
  if (msg.type === 'sample') {
    receiveSample({ ...msg, camName: ui.cams.size > 1 ? camName(camId) : '' }, camId);
    render();
    return;
  }
  if (msg.type !== 'dart') return;
  const answer = (note) => reply({ type: 'ack', id: msg.id, note });
  // Mehrere Kameras: nur eine zählt, die anderen liefern nur Trainingsbilder.
  if (ui.scoringCam !== camId) {
    answer('nur Training');
    logCameraEvent('nur-training', camName(camId), camId); // im Export sichtbar: weitere Kamera war verbunden und hat Darts gesehen
    return;
  }
  if (ui.screen !== 'game' || !game) { answer('kein Spiel offen'); return; }
  const dart = { seg: Number(msg.seg), mult: Number(msg.mult) };
  if (!isValidDart(dart)) return;
  // Knapp am Draht: Kamera schickt zwei mögliche Felder, das iPad fragt nach.
  const alt = Array.isArray(msg.alt) && msg.alt.length >= 1 && msg.alt.length <= 3
    ? msg.alt.map((d) => ({ seg: Number(d.seg), mult: Number(d.mult) }))
    : null;
  const ok = alt && alt.every(isValidDart) && new Set(alt.map(dartLabel)).size === alt.length;
  const why = msg.why === 'unsicher' ? 'unsicher' : 'draht';
  // Trainingsmodus: nicht nach jedem Dart fragen. Der Vorschlag zählt erst einmal,
  // die Felder stehen nach der Aufnahme in der Markier-Ansicht (eine Zeile je Dart).
  if (ok && deferAsk(camId, dart, alt)) {
    deferredAsks.set(msg.id, { alt, why });
    askQueue.push({ msg, dart, alt: null, why, answer, camId, deferred: true });
    return;
  }
  askQueue.push({ msg, dart, alt: ok ? alt : null, why, answer, camId });
}

// Kamera-Dart-ID -> { alt, why }: Nachfrage, die erst beim Markieren beantwortet wird
const deferredAsks = new Map();

/**
 * Nachfrage aufs Markieren nach der Aufnahme verschieben? Nur im Trainingsmodus
 * (die Kamera schickt dann zu jedem Dart ein Bild) und nur, wenn keins der
 * Felder das Spiel beenden oder überwerfen würde: das muss sofort stimmen.
 */
function deferAsk(camId, dart, alt) {
  if (!ui.trainWanted || !ui.cams.get(camId)?.training || !game) return false;
  const before = play(game);
  if (before.finished) return false;
  return [dart, ...alt].every((d) => {
    const after = play({ ...game, darts: [...game.darts, d] });
    return !after.finished && !visitEndInfo(before, after)?.bust;
  });
}

/** Kamera-Dart eintragen (aus der Nachfrage-Schlange, in Wurf-Reihenfolge). */
function applyCameraDart(item, chosen) {
  const { msg, answer } = item;
  if (ui.screen !== 'game' || !game) { answer('kein Spiel offen'); return; }
  const state = play(game);
  if (state.finished) { answer('Spiel ist vorbei'); return; }
  let { seg, mult } = chosen || item.dart;
  // Cut Throat: Felder außerhalb 15–20/Bull zählen als "kein Treffer".
  if (isCT(game) && seg !== 0 && !isTarget(seg)) { seg = 0; mult = 1; }
  if (seg === 0) mult = 1;
  ui.editIndex = null;
  ui.dialog = ui.dialog === 'camera' ? null : ui.dialog;
  const before = game.darts.length;
  dartSource = 'kamera';
  try { enterDart(seg, mult); } finally { dartSource = 'tipp'; }
  if (game.darts.length > before) {
    cameraDarts.set(msg.id, game.darts.length - 1);
    training.logCameraDart({ time: Date.now(), id: msg.id, label: dartLabel({ seg, mult }), asked: !!chosen || !!item.deferred, ...(item.deferred ? { deferred: true } : {}), ...(msg.netMs ? { netMs: msg.netMs } : {}), ...(msg.q ? { q: msg.q } : {}) });
  }
  answer(chosen ? 'nachgefragt' : item.deferred ? 'beim Markieren' : '');
}

/**
 * Kamera-Ereignis im Spiel merken (Pause, neu kalibriert, Neustart …): landet
 * im Export bei den Kamera-Darts, `tools/summary.py` zählt es. So lässt sich
 * nachprüfen, wie oft und warum die Kamera im Spiel pausiert.
 */
function logCameraEvent(event, text, camId) {
  if (ui.screen !== 'game' || !game || play(game).finished) return;
  const cam = camId ? ui.cams.get(camId) : null;
  training.logCameraDart({ time: Date.now(), event, text, ...(cam ? { cam: cam.name, camId } : {}) });
}

/**
 * Zustand jeder Kamera prüfen (verbunden, kalibriert, sammelt Bilder).
 * Jede Änderung kommt als Ereignis `kamera` in den Export, im Spiel gibt es
 * bei einem neuen Problem einen Hinweis. Gibt zurück, ob sich etwas änderte.
 */
function checkCams() {
  if (!cameraLink) return false;
  const now = Date.now();
  let changed = false;
  for (const [id, c] of ui.cams) {
    if (c.mode == null) continue; // noch keine Statusmeldung
    const p = camProblem(c, { now, staleMs: CAM_STALE_MS, trainWanted: !!ui.trainWanted });
    if (p === c.problem) continue;
    const first = c.problem === undefined;
    c.problem = p;
    changed = true;
    logCameraEvent('kamera', `${p || 'ok'}${c.version ? `, Version ${c.version}` : ''}`, id);
    // Hinweis nur bei mehreren Kameras (eine einzelne sieht man ohnehin am Zählen).
    if (p && !first && ui.cams.size > 1 && ui.screen === 'game') showToast(`${c.name}: ${p}`, 'bust');
  }
  // Eingestellte Zahl der Handys fürs Training: fehlt eins, Hinweis und Ereignis.
  const n = activeCams().length;
  const miss = missingPhones(ui.trainPhones, n, ui.trainWanted);
  if (miss !== ui.phonesMissing) {
    if (ui.phonesMissing !== undefined || miss) logCameraEvent('handys', `${n} von ${ui.trainPhones} verbunden`);
    if (miss > (ui.phonesMissing || 0) && ui.screen === 'game') showToast(`Training: nur ${n} von ${ui.trainPhones} Handys verbunden`, 'bust');
    ui.phonesMissing = miss;
    changed = true;
  }
  return changed;
}
setInterval(() => { if (checkCams()) render(); }, 5000);

/** Kurzer Warnhinweis an der Kamera-Taste, z. B. „B: nicht verbunden“. */
function camWarning() {
  if (!cameraLink) return '';
  if (ui.phonesMissing) return `${activeCams().length} von ${ui.trainPhones} Handys`;
  if (ui.cams.size < 2) return '';
  const bad = [...ui.cams.values()].find((c) => c.problem);
  return bad ? `${bad.name.replace('Kamera ', '')}: ${bad.problem}` : '';
}

function finishAndCommit() {
  const state = play(game);
  if (state.finished && !game.committed) {
    const stats = isCT(game) ? cutThroatStats(state) : gameStats(state);
    if (isCT(game)) store.commitCutThroatStats(stats);
    else store.commitGameStats(stats);
    store.addHistory(historyEntry(game, state, stats));
    game.committed = true;
  }
}

function playAgain() {
  finishAndCommit();
  const next = rotatePlayers(game.players);
  ui.setup.mode = isCT(game) ? 'cutthroat' : 'x01';
  ui.setup.startScore = game.startScore;
  ui.setup.doubleOut = game.doubleOut;
  startGame(next);
}

function newGame() {
  dropAsks();
  finishAndCommit();
  ui.setup.players = game.players.map((p) => ({ ...p }));
  game = null;
  store.saveGame(null);
  ui.screen = 'setup';
  ui.dialog = null;
  render();
}

function abortGame() {
  dropAsks();
  ui.setup.players = game.players.map((p) => ({ ...p }));
  game = null;
  store.saveGame(null);
  ui.screen = 'setup';
  ui.dialog = null;
  ui.editIndex = null;
  render();
}

// ---------- Darstellung ----------

function render() {
  if (ui.screen !== 'game') hideToast();
  if (ui.screen === 'game' && game) app.innerHTML = renderGame();
  else if (ui.screen === 'players') app.innerHTML = renderPlayers();
  else app.innerHTML = renderSetup();
  if (ui.askDelete) app.insertAdjacentHTML('beforeend', renderDeleteAsk());
  showTapFeedback();
  // Fertig geworfene Aufnahme mit Trainingsbildern: Markier-Fenster öffnen.
  if (reviewer.count && !reviewer.isOpen && !calibrator.isOpen) reviewer.open();
}

// Rückmeldung beim Tippen: Da jeder Tipp alles neu zeichnet, würde ein
// gedrückter Zustand sofort verschwinden. Deshalb wird die getippte Taste
// nach dem Neuzeichnen gesucht und kurz eingefärbt, und der neue Dart
// springt in seinem Feld kurz auf.
function showTapFeedback() {
  const t = ui.tapped;
  const d = ui.newDart;
  ui.tapped = null;
  ui.newDart = null;
  if (ui.screen !== 'game') return;
  if (t) {
    let sel = `[data-action="${t.action}"]`;
    if (t.seg != null) sel += `[data-seg="${t.seg}"]`;
    if (t.v != null) sel += `[data-v="${t.v}"]`;
    const el = app.querySelector(`.keypad ${sel}`);
    if (el) el.classList.add('tapped');
  }
  if (d != null) {
    const slot = app.querySelector(`.slot[data-i="${d}"]`);
    if (slot) slot.classList.add('new');
  }
}

// Sofortige Rückmeldung schon beim Aufsetzen des Fingers, noch vor dem Loslassen.
app.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('button');
  if (el && !el.disabled) el.classList.add('pressed');
});
const unpress = () => app.querySelectorAll('.pressed').forEach((el) => el.classList.remove('pressed'));
app.addEventListener('pointerup', unpress);
app.addEventListener('pointercancel', unpress);
app.addEventListener('pointerleave', unpress);

function renderSetup() {
  const s = ui.setup;
  const ct = s.mode === 'cutthroat';
  const profiles = store.loadProfiles();
  const chosenIds = new Set(s.players.map((p) => p.profileId).filter(Boolean));
  const available = profiles.filter((p) => !chosenIds.has(p.id));
  const full = s.players.length >= 4;
  const savedGame = store.loadGame();
  const canResume = savedGame && !savedGame.committed;

  const list = s.players.length
    ? `<ul class="player-list">${s.players.map((p, i) => `
        <li>
          <span class="pos">${i + 1}.</span>
          <span class="name">${esc(p.name)} ${p.profileId ? '' : '<span class="tag">Gast</span>'}</span>
          <button class="icon-btn" data-action="move-up" data-i="${i}" aria-label="Nach oben" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button class="icon-btn" data-action="move-down" data-i="${i}" aria-label="Nach unten" ${i === s.players.length - 1 ? 'disabled' : ''}>↓</button>
          <button class="icon-btn" data-action="remove-player" data-i="${i}" aria-label="Entfernen">×</button>
        </li>`).join('')}</ul>`
    : '<p class="muted">Noch keine Spieler. Wähle unten ein Profil oder füge einen Gast hinzu.</p>';

  return `
  <div class="setup">
    <div class="setup-header">
      <h1>Dartzähler</h1>
      <span class="spacer"></span>
      <a class="btn ghost" href="start.html" aria-label="Zur Startseite (Kamera oder Zähler wählen)">⌂ Startseite</a>
      <button class="btn" data-action="goto-players">Spieler &amp; Statistik</button>
    </div>
    ${canResume ? `<div class="panel row"><span>Es gibt ein laufendes Spiel.</span><span class="spacer"></span><button class="btn primary" data-action="resume">Spiel fortsetzen</button></div>` : ''}
    <div class="setup-grid">
      <section class="panel stack">
        <div class="stack" style="gap:8px">
          <span class="label">Spiel</span>
          <div class="seg" role="group" aria-label="Spielmodus">
            <button data-action="set-score" data-v="501" aria-pressed="${!ct && s.startScore === 501}">501</button>
            <button data-action="set-score" data-v="301" aria-pressed="${!ct && s.startScore === 301}">301</button>
            <button data-action="set-mode" data-v="cutthroat" aria-pressed="${ct}">Cut Throat</button>
          </div>
        </div>
        ${ct ? `<p class="muted" style="margin:0">Es zählen 15–20 und Bull, je 3 Treffer schließen ein Feld. Treffer auf ein eigenes geschlossenes Feld geben den Gegnern Punkte, solange sie es noch offen haben. Es gewinnt, wer alles geschlossen hat und die wenigsten Punkte hat.</p>` : `<div class="stack" style="gap:8px">
          <span class="label">Finish</span>
          <div class="seg" role="group" aria-label="Finish">
            <button data-action="set-out" data-v="1" aria-pressed="${s.doubleOut}">Double-Out</button>
            <button data-action="set-out" data-v="0" aria-pressed="${!s.doubleOut}">Single-Out</button>
          </div>
        </div>`}
        <span class="spacer"></span>
        <button class="btn primary start-btn" data-action="start" ${s.players.length ? '' : 'disabled'}>Spiel starten</button>
      </section>
      <section class="panel stack">
        <div class="row"><span class="label">Spieler (${s.players.length}/4) · Reihenfolge = Wurfreihenfolge</span></div>
        ${list}
        ${available.length ? `
          <div class="stack" style="gap:8px">
            <span class="label">Profil hinzufügen</span>
            <div class="chips">${available.map((p) => `<button class="chip" data-action="add-profile" data-id="${esc(p.id)}" ${full ? 'disabled' : ''}>+ ${esc(p.name)}</button>`).join('')}</div>
          </div>` : ''}
        <form class="stack" style="gap:8px" data-form="add-name">
          <label class="label" for="new-name">Neuer Spieler</label>
          <div class="row">
            <input type="text" id="new-name" name="name" maxlength="20" placeholder="Name" autocomplete="off" ${full ? 'disabled' : ''} style="flex:1;min-width:160px">
            <button class="btn" type="submit" name="kind" value="guest" ${full ? 'disabled' : ''}>Als Gast</button>
            <button class="btn" type="submit" name="kind" value="profile" ${full ? 'disabled' : ''}>Als Profil speichern</button>
          </div>
          <span class="muted" style="font-size:14px">Für Profile werden Statistiken gespeichert, für Gäste nicht.</span>
        </form>
      </section>
    </div>
  </div>`;
}

function renderGame() {
  const state = play(game);
  const n = game.players.length;
  const editing = ui.editIndex !== null;
  const editLoc = editing ? locateDart(state, ui.editIndex) : null;
  const ct = isCT(game);

  const cards = state.players.map((p, i) => {
    const active = i === state.current && !state.finished;
    let body = '';
    if (active) {
      const vDarts = state.currentVisit ? state.currentVisit.darts : [];
      const slots = [0, 1, 2].map((k) => {
        const idx = vDarts[k];
        if (idx === undefined) return '<button class="slot empty" disabled>·</button>';
        return `<button class="slot ${ui.editIndex === idx ? 'editing' : ''}" data-action="edit-dart" data-i="${idx}" aria-label="Dart ${k + 1} ändern">${dartLabel(game.darts[idx])}</button>`;
      }).join('');
      const dartsLeft = 3 - vDarts.length;
      const co = !ct && p.rest <= (game.doubleOut ? 170 : 180) ? checkoutText(p.rest, dartsLeft, game.doubleOut) : null;
      body = `<div class="slots">${slots}</div>
        ${co ? `<div class="checkout">Checkout: ${co}</div>` : ''}`;
    } else {
      const lv = p.lastVisit;
      if (ct) body = `<div class="info">${lv ? `Letzte Aufnahme: <span class="num">${marksText(lv.total)}</span>` : 'Noch nicht geworfen'}</div>`;
      else body = `<div class="info">${lv ? (lv.bust ? 'Letzte Aufnahme: <span class="bust-tag">Bust</span>' : `Letzte Aufnahme: <span class="num">${lv.total}</span>`) : 'Noch nicht geworfen'}</div>`;
    }
    if (ct) {
      const marks = TARGETS.map((t) => {
        const m = p.marks[t];
        const cls = isDead(state, t) ? 'dead' : m >= 3 ? 'closed' : '';
        return `<span class="mcell ${cls}"><span class="mlabel">${targetLabel(t)}</span><span class="msym">${MARK_SYMBOL[m]}</span></span>`;
      }).join('');
      return `<section class="pcard ct ${active ? 'active' : ''}" aria-label="${esc(p.name)}">
      <div class="head"><span class="pname">${esc(p.name)}</span><span class="avg num">MPR ${fmt1(p.mpr)}</span></div>
      <div class="rest num" title="Punkte (wenig ist gut)">${p.score}</div>
      ${body}
      <div class="marks">${marks}</div>
    </section>`;
    }
    return `<section class="pcard ${active ? 'active' : ''}" aria-label="${esc(p.name)}">
      <div class="head"><span class="pname">${esc(p.name)}</span><span class="avg num">Ø ${fmt1(p.average)}</span></div>
      <div class="rest num">${p.rest}</div>
      ${body}
    </section>`;
  }).join('');

  const nums = (ct ? TARGETS.filter((t) => t !== BULL) : Array.from({ length: 20 }, (_, k) => k + 1))
    .map((v) => `<button class="key" data-action="dart" data-seg="${v}">${v}</button>`).join('');

  const waitBanner = ui.camWait && scoringCamera() && !state.finished ? `
    <div class="edit-banner wait-banner">
      <span>Kamera wartet, bis die Darts gezogen sind.</span>
      <span class="spacer"></span>
      <button class="btn small" data-action="cam-resume">Jetzt weiterzählen</button>
    </div>` : '';
  const editBanner = ui.askManual ? `
    <div class="edit-banner">
      <span>Kamera-Dart: Tippe das richtige Feld.</span>
      <span class="spacer"></span>
      <button class="btn small" data-action="cancel-ask">Zurück zur Auswahl</button>
    </div>` : editing && editLoc ? `
    <div class="edit-banner">
      <span>Dart ändern: ${esc(state.players[editLoc.player].name)}, Aufnahme ${editLoc.visit + 1}, Dart ${editLoc.pos + 1} (bisher ${dartLabel(game.darts[ui.editIndex])}). Tippe den richtigen Wert.</span>
      <span class="spacer"></span>
      <button class="btn small" data-action="cancel-edit">Abbrechen</button>
    </div>` : waitBanner;

  return `
  <div class="game">
    <div class="topbar">
      <h1>${ct ? 'Cut Throat · wenigste Punkte gewinnen' : `${game.startScore} · ${game.doubleOut ? 'Double-Out' : 'Single-Out'}`}</h1>
      <span class="spacer"></span>
      ${reviewer.count && !reviewer.isOpen ? `<button class="btn small primary" data-action="open-review">Spitzen markieren (${reviewer.count})</button>` : ''}
      ${announcer.available ? `<button class="btn small" data-action="open-speech" aria-label="Sprachansage einstellen">Ansage: ${SPEECH_LABEL[speech]}</button>` : ''}
      ${midGameExport()}
      <button class="btn small" data-action="open-camera">Kamera${cameraBadge()}</button>
      <button class="btn small" data-action="open-history" ${game.darts.length ? '' : 'disabled'}>Verlauf / Korrigieren</button>
      <button class="btn small ghost" data-action="open-abort">Spiel beenden</button>
    </div>
    <div class="players" style="--n:${n}">${cards}</div>
    ${editBanner}
    <div class="keypad">
      <div class="mods">
        <button class="mod" data-action="mod" data-v="2" aria-pressed="${ui.mod === 2}">Double</button>
        <button class="mod" data-action="mod" data-v="3" aria-pressed="${ui.mod === 3}">Triple</button>
      </div>
      <div class="numbers mod-${ui.mod} ${ct ? 'ct' : ''}">${nums}</div>
      <div class="extras">
        <button class="key" data-action="dart" data-seg="25" ${ui.mod === 3 ? 'disabled' : ''}>${ui.mod === 2 ? 'Bull 50' : '25'}</button>
        <button class="key" data-action="bull" ${ui.mod === 3 ? 'disabled' : ''}>Bull 50</button>
        <button class="key" data-action="miss">Kein Treffer</button>
        <button class="key" data-action="undo" ${game.darts.length || editing ? '' : 'disabled'}>${editing ? 'Abbrechen' : 'Rückgängig'}</button>
      </div>
    </div>
  </div>
  ${state.finished ? renderResult(state) : ''}
  ${ui.dialog === 'history' ? renderHistory(state) : ''}
  ${ui.dialog === 'abort' ? renderAbort() : ''}
  ${ui.dialog === 'speech' ? renderSpeech() : ''}
  ${ui.dialog === 'camera' ? renderCamera() : ''}
  ${ui.dialog === 'train-clear' ? renderTrainClear() : ''}`;
}

function renderResultCT(state) {
  const w = state.players[state.winner];
  const rows = cutThroatStats(state).map((g) => `<tr>
      <td>${esc(g.name)}${g.won ? ' 🏆' : ''}</td>
      <td class="num">${g.score}</td>
      <td class="num">${g.marks}</td>
      <td class="num">${fmt1(g.mpr)}</td>
      <td class="num">${g.darts}</td>
    </tr>`).join('');
  return `<div class="overlay" role="dialog" aria-modal="true" aria-labelledby="res-title">
    <div class="dialog">
      <span class="label" id="res-title">Cut Throat gewonnen</span>
      <div class="winner">${esc(w.name)}</div>
      <div class="muted" style="font-size:18px">Alle Felder geschlossen mit ${w.score} Punkten in ${w.dartsThrown} Darts</div>
      <div class="table-wrap"><table>
        <thead><tr><th>Spieler</th><th>Punkte</th><th>Marks</th><th>MPR</th><th>Darts</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      ${trainNote()}
      <div class="row">
        <button class="btn" data-action="undo">Letzten Dart zurücknehmen</button>
        <span class="spacer"></span>
        <button class="btn" data-action="new-game" ${gateAttr()}>Neues Spiel</button>
        <button class="btn primary" data-action="play-again" ${gateAttr()}>Nochmal spielen</button>
      </div>
      <span class="muted" style="font-size:14px">Bei „Nochmal spielen“ beginnt ${esc(rotatePlayers(game.players)[0].name)}. Statistiken werden für Profile gespeichert.</span>
    </div>
  </div>`;
}

function renderResult(state) {
  if (isCT(game)) return renderResultCT(state);
  const w = state.players[state.winner];
  const lastVisit = w.visits[w.visits.length - 1];
  const stats = gameStats(state);
  const rows = stats.map((g) => `<tr>
      <td>${esc(g.name)}${g.won ? ' 🏆' : ''}</td>
      <td class="num">${fmt1(g.average)}</td>
      <td class="num">${g.darts}</td>
      <td class="num">${g.highestVisit}</td>
      <td class="num">${g.c180}</td>
    </tr>`).join('');
  return `<div class="overlay" role="dialog" aria-modal="true" aria-labelledby="res-title">
    <div class="dialog">
      <span class="label" id="res-title">Spiel gewonnen</span>
      <div class="winner">${esc(w.name)}</div>
      <div class="muted" style="font-size:18px">Checkout mit ${lastVisit.total} Punkten in ${w.dartsThrown} Darts</div>
      <div class="table-wrap"><table>
        <thead><tr><th>Spieler</th><th>Ø 3 Darts</th><th>Darts</th><th>Höchste</th><th>180er</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      ${trainNote()}
      <div class="row">
        <button class="btn" data-action="undo">Letzten Dart zurücknehmen</button>
        <span class="spacer"></span>
        <button class="btn" data-action="new-game" ${gateAttr()}>Neues Spiel</button>
        <button class="btn primary" data-action="play-again" ${gateAttr()}>Nochmal spielen</button>
      </div>
      <span class="muted" style="font-size:14px">Bei „Nochmal spielen“ beginnt ${esc(rotatePlayers(game.players)[0].name)}. Statistiken werden für Profile gespeichert.</span>
    </div>
  </div>`;
}

function renderHistory(state) {
  const n = state.players.length;
  const rounds = Math.max(...state.players.map((p) => p.visits.length + (state.currentVisit && state.players.indexOf(p) === state.current ? 1 : 0)), 0);
  const visitCell = (p, pi, r) => {
    let v = p.visits[r];
    let open = false;
    if (!v && state.currentVisit && pi === state.current && r === p.visits.length) { v = state.currentVisit; open = true; }
    if (!v) return '<td></td>';
    const chips = v.darts.map((idx) => `<button class="vchip" data-action="edit-dart" data-i="${idx}">${dartLabel(game.darts[idx])}</button>`).join('');
    const label = v.bust ? 'Bust' : isCT(game) ? `${v.total} M` : v.total;
    const total = open ? '' : `<span class="vtotal ${v.bust ? 'bust' : ''}">${label}</span>`;
    return `<td><span class="vchips">${chips}${total}</span></td>`;
  };
  let body = '';
  for (let r = 0; r < rounds; r++) {
    body += `<tr><td class="num">${r + 1}</td>${state.players.map((p, pi) => visitCell(p, pi, r)).join('')}</tr>`;
  }
  return `<div class="overlay" role="dialog" aria-modal="true" aria-labelledby="hist-title">
    <div class="dialog">
      <div class="row"><h2 id="hist-title">Verlauf</h2><span class="spacer"></span><button class="btn" data-action="close-dialog">Schließen</button></div>
      <p class="muted" style="margin:0">Tippe auf einen Dart, um ihn zu ändern. Danach wird alles neu berechnet.</p>
      <div class="table-wrap"><table class="history">
        <thead><tr><th>#</th>${state.players.map((p) => `<th style="text-align:left">${esc(p.name)}</th>`).join('')}</tr></thead>
        <tbody>${body}</tbody>
      </table></div>
    </div>
  </div>`;
}

function cameraBadge() {
  const c = ui.camera;
  if (c.state === 'aus') return '';
  const warn = camWarning();
  const cls = warn ? 'err' : c.cameras > 0 ? 'on' : c.error ? 'err' : 'wait';
  return `<span class="cam-dot ${cls}"></span>${warn ? ` <span class="cam-warn">${esc(warn)}</span>` : ''}`;
}

function renderCamera() {
  const c = ui.camera;
  const on = c.state !== 'aus';
  const url = new URL('camera.html', location.href).href;
  const cams = on ? activeCams() : [];
  const camOk = cams.length > 0;
  const train = trainingState(cams);
  const allTraining = ui.trainWanted ?? train === 'an';
  let status = 'Aus';
  if (on) {
    if (c.cameras > 0) status = `<span class="ok">${cams.length > 1 ? `${cams.length} Kameras verbunden` : 'Kamera verbunden'}</span>`;
    else if (c.error) status = `<span class="error">${esc(c.error)}</span>`;
    else if (c.state === 'bereit') status = 'Warte auf die Kamera …';
    else status = 'Verbinde …';
  }
  return `<div class="overlay" role="dialog" aria-modal="true" aria-labelledby="cam-title">
    <div class="dialog narrow">
      <h2 id="cam-title">Dart-Kamera</h2>
      <p class="muted" style="margin:0">Erkannte Darts werden automatisch eingetragen. Falsche Werte korrigierst du wie gewohnt über das Antippen des Darts.</p>
      ${on ? `<div class="cam-code"><span class="muted">Code</span><strong class="num">${esc(c.code)}</strong></div>` : ''}
      <p style="margin:0">Status: ${status}</p>
      <ol class="cam-steps">
        <li>Auf dem iPhone in Safari öffnen: <a href="${esc(url)}" target="_blank"><strong>${esc(url)}</strong></a></li>
        <li>Oben den Code eingeben, auf „Verbinden“ und dann auf „Kamera starten“ tippen.</li>
        <li>iPhone hinstellen, sodass das ganze Board im Bild ist. Die Kamera kalibriert sich dann selbst. Klappt das nicht, tippst du hier am iPad vier Punkte an.</li>
      </ol>
      ${cams.map(([id, x]) => `<div class="row cam-row">
        <strong>${cams.length > 1 ? esc(x.name) : 'Kamera'}</strong>
        <span class="muted">${x.version ? `Version ${esc(x.version)} · ` : ''}${x.auto ? 'sucht das Board …' : x.calibrated ? 'kalibriert' : 'nicht kalibriert'}${cams.length > 1 ? (ui.scoringCam === id ? ' · zählt im Spiel' : ' · nur Training') : ''}${cams.length > 1 ? (x.training ? ' · sammelt Bilder' : ' · <span class="error">sammelt keine Bilder</span>') : ''}</span>
        <span class="spacer"></span>
        <button class="btn small ${x.calibrated ? '' : 'primary'}" data-action="cam-auto" data-cam="${esc(id)}" ${x.auto ? 'disabled' : ''}>Automatisch kalibrieren</button>
        <button class="btn small" data-action="cam-calib" data-cam="${esc(id)}">Von Hand</button>
      </div>`).join('')}
      ${on && ui.cams.size > 1 ? [...ui.cams.values()].filter((x) => x.problem === 'nicht verbunden').map((x) => `<div class="row cam-row"><strong>${esc(x.name)}</strong><span class="error">nicht mehr verbunden: am Handy die Kamera-Seite öffnen und prüfen, ob oben „verbunden“ steht</span></div>`).join('') : ''}
      <div class="train-box">
        <strong>Trainingsmodus${camOk ? `: ${allTraining ? `<span class="ok">an${cams.length > 1 ? ' (alle Kameras)' : ''}</span>` : 'aus'}` : ''}</strong>
        <span class="muted">Nach jeder Aufnahme markierst du hier die Spitzen. Gespeichert: ${ui.trainCount ?? '…'} Beispiele${ui.autoPairs ? `, davon ${ui.autoPairs} Würfe ohne Markieren (beide Kameras einig)` : ''}. Zum Sammeln können auch zwei Handys gleichzeitig filmen (gleicher Code), gezählt wird nur mit einem. Sind sich beide einig, speichert die App den Wurf selbst; sonst markierst du einmal für beide.</span>
        <div class="row">
          <span>Handys:</span>${[1, 2, 3].map((k) => `<button class="btn small ${ui.trainPhones === k ? 'primary' : ''}" data-action="train-phones" data-n="${k}" aria-pressed="${ui.trainPhones === k}">${k}</button>`).join('')}
        </div>
        ${on && allTraining && cams.length < ui.trainPhones ? `<span class="error">Nur ${cams.length} von ${ui.trainPhones} Handys verbunden: am fehlenden Handy die Kamera-Seite öffnen und den Code ${esc(c.code)} eingeben.</span>` : ''}
        <div class="row">
          ${camOk ? `<button class="btn small ${allTraining ? '' : 'primary'}" data-action="cam-train">${allTraining ? 'Training ausschalten' : 'Training einschalten'}</button>` : ''}
          <button class="btn small" data-action="train-export" ${ui.trainCount ? '' : 'disabled'}>Exportieren</button>
          <button class="btn small ghost" data-action="train-clear" ${ui.trainCount ? '' : 'disabled'}>Löschen</button>
        </div>
      </div>
      <div class="row"><span class="spacer"></span>
        ${on ? '<button class="btn" data-action="camera-off">Ausschalten</button>' : '<button class="btn primary" data-action="camera-on">Einschalten</button>'}
        <button class="btn ${on ? 'primary' : ''}" data-action="close-dialog">Schließen</button>
      </div>
    </div>
  </div>`;
}

function renderTrainClear() {
  return `<div class="overlay" role="dialog" aria-modal="true">
    <div class="dialog narrow">
      <h2>Trainingsdaten löschen?</h2>
      <p class="muted" style="margin:0">${ui.trainCount} gespeicherte Beispiele werden von diesem iPad gelöscht. Exportiere sie vorher, wenn du sie noch brauchst.</p>
      <div class="row"><span class="spacer"></span>
        <button class="btn" data-action="open-camera">Abbrechen</button>
        <button class="btn primary" data-action="train-clear-yes">Löschen</button>
      </div>
    </div>
  </div>`;
}

/** Noch nicht exportierte Trainingsbeispiele zählen (für den Hinweis am Spielende). */
function refreshTrainNew() {
  const since = store.loadSettings().trainingExportedAt || 0;
  training.countSince(since).then((n) => {
    if (n.total === ui.trainNew?.total && n.manual === ui.trainNew?.manual) return;
    ui.trainNew = n;
    render();
  }).catch(() => {});
}

function markExported() {
  store.saveSettings({ ...store.loadSettings(), trainingExportedAt: Date.now() });
  ui.trainNew = { total: 0, manual: 0 };
  ui.askDelete = true; // Speicher am iPad: exportierte Bilder gleich löschen?
  render();
}

/** Nach dem Export: Bilder vom iPad löschen, damit der Speicher nicht unbemerkt wächst. */
function renderDeleteAsk() {
  return `<div class="overlay" role="dialog" aria-modal="true" aria-labelledby="del-title">
    <div class="dialog narrow">
      <h2 id="del-title">Exportierte Bilder vom iPad löschen?</h2>
      <p class="muted" style="margin:0">${ui.askDelete === 'unsicher' ? '<b>Der Export wurde abgebrochen oder ist fehlgeschlagen.</b> Prüfe, ob die ZIP-Datei angekommen ist (z. B. in der Dateien-App); sonst behalten und nochmal exportieren.' : 'Der Export ist gespeichert.'} Die ${ui.trainCount ?? ''} Trainingsbilder auf diesem iPad brauchen Platz (etwa 250 KB pro Bild). Lösche sie erst, wenn die ZIP-Datei sicher angekommen ist.</p>
      <div class="row"><span class="spacer"></span>
        <button class="btn" data-action="delete-keep">Behalten</button>
        <button class="btn primary" data-action="delete-yes">Vom iPad löschen</button>
      </div>
    </div>
  </div>`;
}

/**
 * Training am Spielende: erst offene Spitzen markieren, dann exportieren.
 * Solange das offen ist, geht es erst nach Export oder „Überspringen“ weiter.
 */
function trainGate() {
  if (!game || game.trainSkipped) return null;
  const open = reviewer.count;
  const n = ui.trainNew?.total || 0;
  if (!open && !n) return null;
  return { open, n, manual: ui.trainNew?.manual || 0 };
}

/** Hinweis im Ergebnis-Fenster. */
function trainNote() {
  const g = trainGate();
  if (!g) return '';
  if (g.open) {
    return `<div class="train-note">
      <span>Noch ${g.open === 1 ? '1 Spitze' : `${g.open} Spitzen`} zu markieren, danach die Trainingsdaten exportieren.</span>
      <span class="spacer"></span>
      <button class="btn small primary" data-action="open-review">Markieren</button>
      <button class="btn small ghost" data-action="train-skip">Überspringen</button>
    </div>`;
  }
  return `<div class="train-note">
      <span>${g.n === 1 ? '1 neues Trainingsbild' : `${g.n} neue Trainingsbilder`}${g.manual ? `, davon ${g.manual} von Hand eingetragen` : ''}. Bitte exportieren und im Chat hochladen.</span>
      <span class="spacer"></span>
      <button class="btn small primary" data-action="train-export-new">Exportieren</button>
      <button class="btn small ghost" data-action="train-skip">Überspringen</button>
    </div>`;
}

/**
 * Training mitten im Spiel exportieren: Taste oben, sobald neue (markierte)
 * Trainingsbilder da sind. Exportiert nur die neuen, danach kommt wie immer
 * die Frage, ob die Bilder vom iPad gelöscht werden sollen.
 */
function midGameExport() {
  const n = ui.trainNew?.total || 0;
  if (!game || !n || play(game).finished) return '';
  return `<button class="btn small" data-action="train-export-new" title="Neue Trainingsbilder jetzt exportieren, das Spiel läuft weiter">Training exportieren (${n})</button>`;
}

/** Ergebnis-Fenster: Weiter-Tasten erst nach Export oder Überspringen. */
const gateAttr = () => (trainGate() ? 'disabled title="Erst Trainingsdaten exportieren oder überspringen"' : '');

/** onlyNew: nur seit dem letzten Export dazugekommene Bilder (Export pro Spiel). */
async function exportTraining(onlyNew = false) {
  const since = onlyNew ? store.loadSettings().trainingExportedAt || 0 : 0;
  const { blob, count } = await training.exportZip(since);
  if (!count) return;
  const name = `dart-training-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.zip`;
  const file = new File([blob], name, { type: 'application/zip' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Dart-Trainingsdaten' });
      markExported();
      return;
    } catch (e) {
      // Abgebrochen oder Speichern fehlgeschlagen: Ob die Datei angekommen ist,
      // weiß nur Fabian. Löschen trotzdem anbieten, mit Hinweis, erst zu prüfen.
      if (e?.name === 'AbortError') { ui.askDelete = 'unsicher'; render(); return; }
      // Sonst (z. B. NotAllowedError, weil das Packen zu lange dauerte): normal herunterladen.
    }
  }
  markExported();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function renderSpeech() {
  const voices = announcer.voices();
  const cur = announcer.voice?.voiceURI;
  const rate = speechRate(store.loadSettings());
  const list = voices.length
    ? voices.map((v) => `<button class="btn voice" data-action="set-voice" data-uri="${esc(v.voiceURI)}" aria-pressed="${v.voiceURI === cur}">${esc(voiceLabel(v))}</button>`).join('')
    : '<p class="muted">Keine deutsche Stimme gefunden.</p>';
  const better = voices.some((v) => voiceQuality(v) !== 'einfach');
  return `<div class="overlay" role="dialog" aria-modal="true" aria-labelledby="speech-title">
    <div class="dialog">
      <h2 id="speech-title">Ansage</h2>
      <div class="seg">${SPEECH_MODES.map((m) => `<button data-action="set-speech" data-v="${m}" aria-pressed="${speech === m}">${SPEECH_LABEL[m]}</button>`).join('')}</div>
      <h3>Tempo</h3>
      <div class="seg">${Object.keys(SPEECH_RATES).map((k) => `<button data-action="set-rate" data-v="${k}" aria-pressed="${rate === k}">${RATE_LABEL[k]}</button>`).join('')}</div>
      <h3>Soundpaket</h3>
      ${renderSoundPack()}
      <h3>Computerstimme${soundInfo.state === 'ok' ? ' (für Ansagen, die im Paket fehlen)' : ''}</h3>
      <div class="voices">${list}</div>
      <p class="muted">${better ? '' : 'Bessere Stimmen: '}Auf dem iPad unter Einstellungen › Bedienungshilfen › Gesprochene Inhalte › Stimmen › Deutsch eine Stimme mit „Premium“ oder „Erweitert“ laden (z. B. Anna). Danach die App neu öffnen, dann erscheint sie hier.</p>
      <div class="row">
        <button class="btn" data-action="speech-sample">Probe hören</button>
        <span class="spacer"></span>
        <button class="btn primary" data-action="close-dialog">Fertig</button>
      </div>
    </div>
  </div>`;
}

function renderSoundPack() {
  const si = soundInfo;
  const pick = (label) => `<label class="btn" style="display:inline-flex;align-items:center">${label}<input type="file" multiple accept="audio/*,.mp3,.wav,.m4a,.zip,application/zip" data-input="sounds" hidden></label>`;
  if (si.state === 'liest') return '<p class="muted">Sounds werden gelesen und gespeichert …</p>';
  const msg = si.state === 'ok'
    ? `<p><b>${esc(si.name)}</b>: ${si.count} Ansagen, nur auf diesem Gerät gespeichert.</p>`
    : si.state === 'fehler' ? `<p class="bust-tag">${esc(si.text)}</p>`
      : '<p class="muted">Eigene Sounddateien (z. B. eines Callers) als ZIP oder mehrere Dateien auswählen. Sie bleiben nur auf diesem Gerät. Dateinamen wie bei „Tools for Autodarts“: 180.mp3, t20.mp3, d16.mp3, bull.mp3, outside.mp3, busted.mp3, gameshot.mp3.</p>';
  const pw = protectedPack.asking
    ? `<form class="row" data-form="pack-pw"><input type="password" name="name" placeholder="Passwort" autocomplete="current-password" class="pw-input" autofocus>
        <button class="btn primary">Entsperren</button><button type="button" class="btn" data-action="pack-pw-cancel">Abbrechen</button></form>`
    : '';
  return `${msg}${pw}<div class="row">${pick(si.state === 'ok' ? 'Anderes Paket laden' : 'Soundpaket laden')}
    ${protectedPack.available && !protectedPack.asking ? '<button class="btn" data-action="pack-pw">Geschütztes Paket laden</button>' : ''}
    <button class="btn" data-action="sounds-record">${si.state === 'ok' ? 'Aufnahmen bearbeiten' : 'Selbst aufnehmen'}</button>
    ${si.state === 'ok' ? '<button class="btn" data-action="sounds-remove">Entfernen</button>' : ''}</div>`;
}

function renderAbort() {
  return `<div class="overlay" role="dialog" aria-modal="true" aria-labelledby="abort-title">
    <div class="dialog narrow">
      <h2 id="abort-title">Spiel beenden?</h2>
      <p class="muted" style="margin:0">Das laufende Spiel wird verworfen und nicht in die Statistik übernommen.</p>
      <div class="row"><span class="spacer"></span>
        <button class="btn" data-action="close-dialog">Weiterspielen</button>
        <button class="btn primary" data-action="abort">Spiel beenden</button>
      </div>
    </div>
  </div>`;
}

/** Head-to-Head-Auswahl: anfangs die ersten beiden Spieler des letzten Spiels. */
function h2hState(players) {
  if (!ui.h2h) {
    const last = (store.loadSettings().lastPlayers || []).map(playerKey).filter((k) => players.some((p) => p.key === k));
    ui.h2h = { a: last[0] || players[0]?.key || null, b: last[1] || players[1]?.key || null, period: 'heute', mode: 'alle', from: '', to: '' };
  }
  return ui.h2h;
}

const H2H_PERIODS = [['heute', 'Heute'], ['7', '7 Tage'], ['30', '30 Tage'], ['alle', 'Alles'], ['eigen', 'Zeitraum']];
const H2H_MODES = [['alle', 'Alle Spiele'], ['x01', '501/301'], ['cutthroat', 'Cut Throat']];

function renderH2H(profiles) {
  const history = store.loadHistory();
  const players = knownPlayers(history, profiles);
  if (players.length < 2) return '';
  const h = h2hState(players);
  const nameOf = (k) => players.find((p) => p.key === k)?.name || '–';
  const chips = (side) => players.map((p) => `<button class="chip" data-action="h2h-pick" data-side="${side}" data-v="${esc(p.key)}" aria-pressed="${h[side] === p.key}" ${h[side === 'a' ? 'b' : 'a'] === p.key ? 'disabled' : ''}>${esc(p.name)}</button>`).join('');
  const seg = (list, key) => `<div class="seg" role="group">${list.map(([v, label]) => `<button data-action="h2h-set" data-k="${key}" data-v="${v}" aria-pressed="${h[key] === v}">${label}</button>`).join('')}</div>`;
  const r = headToHead(history, h.a, h.b, { range: periodRange(h.period, new Date(), h.from, h.to), mode: h.mode });
  const dateFmt = (t) => new Date(t).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const modeText = (e) => (e.mode === 'cutthroat' ? 'Cut Throat' : `${e.startScore} ${e.doubleOut ? 'DO' : 'SO'}`);
  const val = (e, i) => (e.mode === 'cutthroat' ? `MPR ${fmt1(e.players[i].mpr || 0)}` : `Ø ${fmt1(e.players[i].avg || 0)}`);
  const rows = r.list.slice(0, 50).map((g) => `<tr>
      <td>${esc(dateFmt(g.t))}</td><td>${esc(modeText(g.entry))}</td>
      <td class="num">${val(g.entry, g.ia)}</td><td class="num">${val(g.entry, g.ib)}</td>
      <td><strong>${esc(g.winnerName)}</strong>${g.entry.players.length > 2 ? ` <span class="tag">${g.entry.players.length} Spieler</span>` : ''}</td>
    </tr>`).join('');
  const avgLine = [
    r.avgA !== null ? `Ø ${fmt1(r.avgA)} : ${fmt1(r.avgB)}` : '',
    r.mprA !== null ? `MPR ${fmt1(r.mprA)} : ${fmt1(r.mprB)}` : '',
    r.others ? `${r.others}× hat ein anderer gewonnen` : '',
  ].filter(Boolean).join(' · ');
  const result = !h.a || !h.b
    ? '<p class="muted" style="margin:0">Wähle zwei Spieler.</p>'
    : r.games
      ? `<div class="h2h-score"><span>${esc(nameOf(h.a))}</span><b>${r.winsA} : ${r.winsB}</b><span>${esc(nameOf(h.b))}</span></div>
        <p class="muted" style="margin:0;text-align:center">${r.games} ${r.games === 1 ? 'Spiel' : 'Spiele'} gegeneinander${avgLine ? ` · ${avgLine}` : ''}</p>
        <div class="table-wrap"><table>
          <thead><tr><th>Wann</th><th>Spiel</th><th>${esc(nameOf(h.a))}</th><th>${esc(nameOf(h.b))}</th><th>Sieger</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>`
      : '<p class="muted" style="margin:0">Keine gemeinsamen Spiele in diesem Zeitraum.</p>';
  return `<section class="panel stack">
      <h2 style="font-size:20px">Head-to-Head</h2>
      <div class="stack" style="gap:8px"><span class="label">Spieler 1</span><div class="chips">${chips('a')}</div></div>
      <div class="stack" style="gap:8px"><span class="label">Spieler 2</span><div class="chips">${chips('b')}</div></div>
      <div class="row">${seg(H2H_PERIODS, 'period')}${seg(H2H_MODES, 'mode')}</div>
      ${h.period === 'eigen' ? `<div class="row"><label class="label" for="h2h-from">Von</label><input type="date" id="h2h-from" data-h2h="from" value="${esc(h.from)}">
        <label class="label" for="h2h-to">Bis</label><input type="date" id="h2h-to" data-h2h="to" value="${esc(h.to)}"></div>` : ''}
      ${result}
      <p class="muted" style="margin:0;font-size:14px">Gezählt werden beendete Spiele seit Version 59 (abgebrochene nicht), auch mit mehr als zwei Spielern. Ältere Spiele sind nicht gespeichert.</p>
    </section>`;
}

function renderPlayers() {
  const profiles = store.loadProfiles();
  const rows = profiles.map((p) => {
    const s = p.stats;
    const nameCell = ui.renameId === p.id
      ? `<form class="row" data-form="rename" data-id="${esc(p.id)}" style="flex-wrap:nowrap"><input type="text" name="name" value="${esc(p.name)}" maxlength="20" style="min-height:40px;width:160px"><button class="btn small" type="submit">OK</button></form>`
      : `<strong>${esc(p.name)}</strong>`;
    const actions = ui.deleteId === p.id
      ? `<span class="row" style="flex-wrap:nowrap;justify-content:flex-end"><span class="error">Wirklich löschen?</span><button class="btn small danger" data-action="confirm-delete" data-id="${esc(p.id)}">Löschen</button><button class="btn small" data-action="cancel-delete">Nein</button></span>`
      : `<span class="row" style="flex-wrap:nowrap;justify-content:flex-end"><button class="btn small" data-action="rename" data-id="${esc(p.id)}">Umbenennen</button><button class="btn small danger" data-action="delete" data-id="${esc(p.id)}">Löschen</button></span>`;
    return `<tr>
      <td>${nameCell}</td>
      <td class="num">${s.games}</td>
      <td class="num">${s.wins}</td>
      <td class="num">${fmt1(profileAverage(s))}</td>
      <td class="num">${s.highestVisit}</td>
      <td class="num">${s.c180}</td>
      <td class="num">${s.c140}</td>
      <td class="num">${s.c100}</td>
      <td class="num">${s.highestFinish}</td>
      <td class="num">${fmt1(checkoutRate(s))} %</td>
      <td class="num">${s.ct ? s.ct.games : 0}</td>
      <td class="num">${s.ct ? s.ct.wins : 0}</td>
      <td class="num">${fmt1(profileMpr(s.ct))}</td>
      <td>${actions}</td>
    </tr>`;
  }).join('');

  const msg = ui.message ? `<p class="${ui.message.kind}" style="margin:0">${esc(ui.message.text)}</p>` : '';

  return `
  <div class="page">
    <div class="page-header">
      <button class="btn" data-action="goto-setup">← Zurück</button>
      <h1>Spieler &amp; Statistik</h1>
    </div>
    <section class="panel stack">
      <form class="row" data-form="new-profile">
        <label class="label" for="prof-name">Neues Profil</label>
        <input type="text" id="prof-name" name="name" maxlength="20" placeholder="Name" autocomplete="off" style="flex:1;min-width:180px">
        <button class="btn primary" type="submit">Anlegen</button>
      </form>
      ${profiles.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Name</th><th>Spiele</th><th>Siege</th><th>Ø</th><th>Höchste</th><th>180</th><th>140+</th><th>100+</th><th>High Finish</th><th>Checkout</th><th>CT Spiele</th><th>CT Siege</th><th>MPR</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>` : '<p class="muted" style="margin:0">Noch keine Profile angelegt.</p>'}
    </section>
    ${renderH2H(profiles)}
    <section class="panel stack">
      <h2 style="font-size:20px">Backup</h2>
      <p class="muted" style="margin:0">Alle Daten liegen nur auf diesem iPad. Sichere sie ab und zu als Datei (z. B. in der Dateien-App oder iCloud Drive).</p>
      <div class="row">
        <button class="btn" data-action="export">Backup speichern</button>
        <label class="btn" style="display:inline-flex;align-items:center">Backup laden<input type="file" accept="application/json,.json" data-input="import" hidden></label>
      </div>
      ${msg}
    </section>
  </div>`;
}

// ---------- Ereignisse ----------

app.addEventListener('click', (e) => {
  caller.unlock();
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const a = el.dataset.action;
  const s = ui.setup;
  const i = Number(el.dataset.i);
  if (ui.screen === 'game' && el.closest('.keypad')) {
    ui.tapped = { action: a, seg: el.dataset.seg ?? null, v: el.dataset.v ?? null };
  }

  switch (a) {
    // Startbildschirm
    case 'set-score': s.startScore = Number(el.dataset.v); s.mode = 'x01'; break;
    case 'set-mode': s.mode = el.dataset.v; break;
    case 'set-out': s.doubleOut = el.dataset.v === '1'; break;
    case 'move-up': if (i > 0) [s.players[i - 1], s.players[i]] = [s.players[i], s.players[i - 1]]; break;
    case 'move-down': if (i < s.players.length - 1) [s.players[i + 1], s.players[i]] = [s.players[i], s.players[i + 1]]; break;
    case 'remove-player': s.players.splice(i, 1); break;
    case 'add-profile': {
      const p = store.loadProfiles().find((x) => x.id === el.dataset.id);
      if (p && s.players.length < 4) s.players.push({ name: p.name, profileId: p.id });
      break;
    }
    case 'start': if (s.players.length) { startGame(s.players); return; } break;
    case 'resume': game = store.loadGame(); ui.screen = 'game'; break;
    case 'goto-players': ui.screen = 'players'; ui.message = null; break;
    case 'h2h-pick': ui.h2h[el.dataset.side] = el.dataset.v; break;
    case 'h2h-set': ui.h2h[el.dataset.k] = el.dataset.v; break;
    case 'goto-setup': ui.screen = 'setup'; ui.renameId = null; ui.deleteId = null; break;

    // Spiel
    case 'mod': {
      const v = Number(el.dataset.v);
      ui.mod = ui.mod === v ? 1 : v;
      break;
    }
    case 'dart': enterDart(Number(el.dataset.seg)); return;
    case 'bull': enterDart(BULL, 2); return;
    case 'miss': enterDart(0, 1); return;
    case 'undo': if (ui.askManual) { ui.askManual = false; askQueue.run(); break; } undo(); return;
    case 'edit-dart': ui.editIndex = i; ui.mod = 1; ui.dialog = null; break;
    case 'cancel-edit': ui.editIndex = null; break;
    case 'cancel-ask': ui.askManual = false; askQueue.run(); break;
    case 'cam-resume': setCamWait(false); logCameraEvent('weiterzählen', 'von Hand'); break;
    case 'open-speech': hideToast(); ui.dialog = 'speech'; break;
    case 'set-speech': setSpeech(el.dataset.v); break;
    case 'set-rate': setSpeechRate(el.dataset.v); break;
    case 'set-voice': setVoice(el.dataset.uri); break;
    case 'speech-sample': speechSample(); return;
    case 'sounds-remove': removeSounds(); return;
    case 'sounds-record': recorder.open(); return;
    case 'pack-pw': protectedPack.asking = true; break;
    case 'pack-pw-cancel': protectedPack.asking = false; break;
    case 'open-history': ui.dialog = 'history'; break;
    case 'open-abort': ui.dialog = 'abort'; break;
    case 'open-camera':
      ui.dialog = 'camera';
      if (ui.camera.state === 'aus') startCameraLink();
      training.countSamples().then((n) => { if (n !== ui.trainCount) { ui.trainCount = n; render(); } }).catch(() => {});
      break;
    case 'camera-on': startCameraLink(); break;
    case 'camera-off': stopCameraLink(); break;
    case 'open-review': reviewer.open(true); break;
    case 'cam-calib': startRemoteCalibration(el.dataset.cam === 'alt' ? null : el.dataset.cam); return;
    case 'cam-auto': calibrator.onAuto(el.dataset.cam === 'alt' ? null : el.dataset.cam); return;
    case 'train-phones':
      ui.trainPhones = Number(el.dataset.n) || 1;
      store.saveSettings({ ...store.loadSettings(), trainPhones: ui.trainPhones });
      checkCams();
      break;
    case 'cam-train':
      // Alle Kameras gemeinsam ein- bzw. ausschalten.
      setTrainWanted(ui.trainWanted == null ? trainingToggleTarget(activeCams()) : !ui.trainWanted, true);
      render();
      return;
    case 'train-export': exportTraining().catch((e) => showToast(`Export fehlgeschlagen: ${e.message}`)); return;
    case 'train-export-new': exportTraining(true).catch((e) => showToast(`Export fehlgeschlagen: ${e.message}`)); return;
    case 'train-clear': ui.dialog = 'train-clear'; break;
    case 'delete-keep': ui.askDelete = false; break;
    case 'delete-yes': ui.askDelete = false; training.clearSamples().then(() => { ui.trainCount = 0; render(); }); return;
    case 'train-clear-yes': training.clearSamples().then(() => { ui.trainCount = 0; ui.dialog = 'camera'; render(); }); return;
    case 'close-dialog': ui.dialog = null; break;
    case 'abort': abortGame(); return;
    case 'play-again': if (!trainGate()) playAgain(); return;
    case 'new-game': if (!trainGate()) newGame(); return;
    case 'train-skip': if (game) { game.trainSkipped = true; persistGame(); } break;

    // Spieler-Seite
    case 'rename': ui.renameId = el.dataset.id; ui.deleteId = null; break;
    case 'delete': ui.deleteId = el.dataset.id; ui.renameId = null; break;
    case 'cancel-delete': ui.deleteId = null; break;
    case 'confirm-delete':
      store.deleteProfile(el.dataset.id);
      s.players = s.players.filter((p) => p.profileId !== el.dataset.id);
      ui.deleteId = null;
      break;
    case 'export': exportBackup(); break;
    default: return;
  }
  render();
});

app.addEventListener('submit', (e) => {
  const form = e.target.closest('[data-form]');
  if (!form) return;
  e.preventDefault();
  const name = (new FormData(form).get('name') || '').toString().trim();
  const kind = form.dataset.form;
  if (kind === 'pack-pw') { if (name) loadProtectedPack(name); return; }

  if (kind === 'add-name') {
    if (!name || ui.setup.players.length >= 4) return;
    const asProfile = e.submitter && e.submitter.value === 'profile';
    if (asProfile) {
      const p = store.createProfile(name);
      ui.setup.players.push({ name: p.name, profileId: p.id });
    } else {
      ui.setup.players.push({ name, profileId: null });
    }
  } else if (kind === 'new-profile') {
    if (!name) return;
    store.createProfile(name);
  } else if (kind === 'rename') {
    if (!name) return;
    store.renameProfile(form.dataset.id, name);
    for (const p of ui.setup.players) if (p.profileId === form.dataset.id) p.name = name;
    ui.renameId = null;
  }
  render();
});

app.addEventListener('change', async (e) => {
  if (e.target.dataset.h2h && ui.h2h) { ui.h2h[e.target.dataset.h2h] = e.target.value; render(); return; }
  if (e.target.dataset.input === 'sounds') { loadSoundFiles([...(e.target.files || [])]); return; }
  if (e.target.dataset.input !== 'import') return;
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const count = store.importData(await file.text());
    ui.setup.players = restoreLastPlayers(ui.setup.players);
    ui.message = { text: `Backup geladen: ${count} Profile.`, kind: 'ok' };
  } catch (err) {
    ui.message = { text: err.message, kind: 'error' };
  }
  render();
});

function exportBackup() {
  const blob = new Blob([store.exportData()], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `dartzaehler-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  ui.message = { text: 'Backup-Datei wurde erstellt.', kind: 'ok' };
}

render();
if (game) refreshTrainNew(); // Nach Neuladen: Taste „Training exportieren“ wieder zeigen

// Kamera-Verbindung wieder aufnehmen, wenn sie beim letzten Mal an war.
if (settings.camera) startCameraLink();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

showVersion(versionOf(import.meta.url));
