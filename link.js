// Verbindung zwischen Kamera (z. B. iPhone) und Zähler (iPad).
//
// Zwei Wege, beide werden gleichzeitig benutzt:
// - Auf demselben Gerät (zwei Tabs): BroadcastChannel, ganz ohne Netz.
// - Zwischen zwei Geräten: WebRTC über PeerJS. Der öffentliche PeerJS-Server
//   vermittelt nur den Verbindungsaufbau, die Daten (nur Treffer, kein Bild)
//   gehen danach direkt von Gerät zu Gerät im WLAN.
//
// Nachrichten Kamera -> Zähler: { type: 'dart', seg, mult, x, y, id }
// Nachrichten Zähler -> Kamera: { type: 'ack', id, label }, { type: 'hello' }

const PREFIX = 'dartzaehler-v1-';
const CHANNEL = 'dartzaehler-kamera';
const CODE_KEY = 'dz-kamera-code';
const OPEN_TIMEOUT_MS = 15000;
const RETRY_MAX_MS = 30000;
const SERVER_ERRORS = ['network', 'server-error', 'socket-error', 'disconnected'];

let peerLib = null;

/** PeerJS bei Bedarf laden (liegt im Ordner vendor/). */
function loadPeer() {
  if (window.Peer) return Promise.resolve(window.Peer);
  if (peerLib) return peerLib;
  peerLib = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL('./vendor/peerjs.min.js', import.meta.url).href;
    s.onload = () => (window.Peer ? resolve(window.Peer) : reject(new Error('PeerJS fehlt')));
    s.onerror = () => { peerLib = null; reject(new Error('PeerJS konnte nicht geladen werden')); };
    document.head.appendChild(s);
  });
  return peerLib;
}

function newCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

/** Kopplungscode des Zählers (bleibt gleich, damit die Kamera sich neu verbinden kann). */
export function scorerCode() {
  let c = localStorage.getItem(CODE_KEY);
  if (!/^\d{4}$/.test(c || '')) { c = newCode(); localStorage.setItem(CODE_KEY, c); }
  return c;
}

/**
 * Zählerseite: wartet auf Kameras.
 * onMessage(msg, reply) wird für jede Nachricht aufgerufen.
 * onStatus({ state, cameras, error }) meldet den Zustand.
 */
export class ScorerLink {
  constructor(onMessage, onStatus) {
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.conns = new Set();
    this.peer = null;
    this.state = 'aus';
    this.error = null;
    this.bc = null;
    this.retries = 0;
    this.retryTimer = null;
    this.localSeen = false;
  }

  get code() { return scorerCode(); }

  status() {
    return { state: this.state, cameras: this.conns.size + (this.localSeen ? 1 : 0), error: this.error, code: this.code };
  }

  emit() { this.onStatus?.(this.status()); }

  start() {
    if (this.state !== 'aus') return;
    this.state = 'verbinde';
    this.error = null;
    if ('BroadcastChannel' in window && !this.bc) {
      this.bc = new BroadcastChannel(CHANNEL);
      this.bc.onmessage = (e) => {
        const msg = e.data;
        if (!msg || msg.code !== this.code) return;
        if (!this.localSeen) { this.localSeen = true; this.emit(); }
        this.onMessage(msg, (answer) => this.bc.postMessage({ ...answer, code: this.code }));
      };
    }
    this.emit();
    this.openPeer();
  }

  openPeer() {
    loadPeer().then((Peer) => {
      if (this.state === 'aus') return; // inzwischen beendet
      const peer = new Peer(PREFIX + this.code, { debug: 0 });
      this.peer = peer;
      peer.on('open', () => { this.state = 'bereit'; this.retries = 0; this.error = null; this.emit(); });
      peer.on('connection', (conn) => {
        conn.on('open', () => { this.conns.add(conn); this.emit(); conn.send({ type: 'hello' }); });
        conn.on('data', (msg) => this.onMessage(msg, (answer) => conn.open && conn.send(answer)));
        conn.on('close', () => { this.conns.delete(conn); this.emit(); });
        conn.on('error', () => { this.conns.delete(conn); this.emit(); });
      });
      peer.on('disconnected', () => { if (!peer.destroyed) peer.reconnect(); });
      peer.on('error', (err) => {
        if (err.type === 'peer-unavailable') return;
        if (this.peer !== peer) return;
        // Code noch belegt (z. B. App nach dem Update doppelt offen) oder Server weg:
        // nie aufgeben, sondern immer wieder neu versuchen. Anlass: 23.12. abends war
        // der PeerJS-Server weg, das iPad versuchte es nie wieder.
        if (err.type === 'unavailable-id') {
          this.error = this.retries >= 3 ? 'Kopplungscode noch belegt (App doppelt offen?). Ich versuche es weiter.' : null;
        } else {
          this.error = SERVER_ERRORS.includes(err.type)
            ? 'Vermittlungsserver nicht erreichbar (Internet?). Ich versuche es weiter.'
            : `Fehler: ${err.type || err.message}. Ich versuche es weiter.`;
        }
        this.state = 'verbinde';
        this.emit();
        this.retryPeer();
      });
    }).catch((e) => { this.error = e.message; this.emit(); this.retryPeer(); });
  }

  /** Peer wegwerfen und neu anmelden: 3 s, 6 s, 12 s … höchstens 30 s Abstand. */
  retryPeer() {
    this.peer?.destroy();
    this.peer = null;
    clearTimeout(this.retryTimer);
    const ms = Math.min(RETRY_MAX_MS, 3000 * 2 ** Math.min(this.retries, 4));
    this.retries++;
    this.retryTimer = setTimeout(() => this.openPeer(), ms);
  }

  /** Nachricht an alle verbundenen Kameras schicken. Gibt die Anzahl zurück. */
  send(msg) {
    let n = 0;
    for (const conn of this.conns) if (conn.open) { conn.send(msg); n++; }
    if (this.bc && this.localSeen) { this.bc.postMessage({ ...msg, code: this.code }); n++; }
    return n;
  }

  stop() {
    clearTimeout(this.retryTimer);
    this.retries = 0;
    this.peer?.destroy();
    this.peer = null;
    this.bc?.close();
    this.bc = null;
    this.conns.clear();
    this.localSeen = false;
    this.state = 'aus';
    this.emit();
  }
}

/**
 * Kameraseite: verbindet sich mit dem Zähler über dessen Code.
 * onStatus({ state, error }) meldet den Zustand, onMessage(msg) Antworten.
 */
export class CameraLink {
  constructor(onMessage, onStatus) {
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.state = 'getrennt';
    this.error = null;
    this.peer = null;
    this.conn = null;
    this.code = null;
    this.bc = 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL) : null;
    if (this.bc) {
      this.bc.onmessage = (e) => {
        const msg = e.data;
        if (msg && msg.code === this.code && msg.type !== 'dart') this.onMessage?.(msg);
      };
    }
    this.retryTimer = null;
  }

  emit() { this.onStatus?.({ state: this.state, error: this.error, code: this.code }); }

  connect(code) {
    this.code = code;
    this.error = null;
    this.state = 'verbinde';
    this.emit();
    clearTimeout(this.retryTimer);
    loadPeer().then((Peer) => {
      // Vom Server getrennt (nicht offen): neu anmelden statt auf „open“ zu warten.
      if (this.peer && !this.peer.open && this.peer.disconnected) this.peer.destroy();
      if (!this.peer || this.peer.destroyed) {
        this.peer = new Peer({ debug: 0 });
        this.peer.on('error', (err) => {
          if (err.type === 'peer-unavailable') {
            this.error = `Kein Zähler mit Code ${this.code} gefunden. Ist die Kamera-Verbindung auf dem iPad geöffnet?`;
          } else if (SERVER_ERRORS.includes(err.type)) {
            this.error = 'Vermittlungsserver nicht erreichbar (Internet?). Ich versuche es weiter.';
            // Abgebrochenen Anschluss wegwerfen, sonst wartet der Neuversuch ewig auf „open“.
            this.peer?.destroy();
          } else {
            this.error = `Verbindungsfehler: ${err.type || err.message}`;
          }
          this.state = 'getrennt';
          this.emit();
          this.scheduleRetry();
        });
        this.peer.on('disconnected', () => { if (!this.peer.destroyed) this.peer.reconnect(); });
      }
      const go = () => this.openConn();
      if (this.peer.open) go(); else this.peer.once('open', go);
    }).catch((e) => { this.error = e.message; this.state = 'getrennt'; this.emit(); });
  }

  openConn() {
    this.conn?.close();
    const conn = this.peer.connect(PREFIX + this.code, { reliable: true });
    this.conn = conn;
    conn.on('open', () => { clearTimeout(this.openTimer); this.state = 'verbunden'; this.error = null; this.emit(); });
    // Kommt die Verbindung nicht zustande (WLAN, NAT), meldet PeerJS oft gar
    // nichts: das Handy hing dann ewig bei „verbinde …“. Nach 15 s neu versuchen.
    clearTimeout(this.openTimer);
    this.openTimer = setTimeout(() => {
      if (this.conn !== conn || conn.open) return;
      this.error = 'Keine Antwort vom iPad. Ich versuche es weiter.';
      conn.close();
      this.lost();
    }, OPEN_TIMEOUT_MS);
    conn.on('data', (msg) => this.onMessage?.(msg));
    const lost = () => { if (this.conn === conn) this.lost(); };
    conn.on('close', lost);
    conn.on('error', lost);
  }

  /** Verbindung weg: anzeigen und in 5 s neu verbinden. */
  lost() {
    if (this.state === 'getrennt') { this.scheduleRetry(); return; }
    this.state = 'getrennt';
    this.emit();
    this.scheduleRetry();
  }

  scheduleRetry() {
    clearTimeout(this.retryTimer);
    if (!this.code) return;
    this.retryTimer = setTimeout(() => { if (this.state !== 'verbunden') this.connect(this.code); }, 5000);
  }

  /** Nachricht an den Zähler schicken. Gibt zurück, ob sie unterwegs ist. */
  send(msg) {
    const full = { ...msg, code: this.code };
    let sent = false;
    // iOS beendet die Verbindung beim Sperren oft ohne „close“: dann neu verbinden,
    // statt still ins Leere (BroadcastChannel) zu schicken. Anlass: 18.12., die
    // zweite Kamera lieferte zwei Spiele lang nichts.
    if (this.conn && !this.conn.open && this.state === 'verbunden') this.lost();
    if (this.conn?.open) { this.conn.send(full); sent = true; }
    else if (this.bc && this.code) { this.bc.postMessage(full); sent = true; }
    return sent;
  }

  disconnect() {
    clearTimeout(this.retryTimer);
    clearTimeout(this.openTimer);
    this.code = null;
    this.conn?.close();
    this.peer?.destroy();
    this.peer = null;
    this.state = 'getrennt';
    this.emit();
  }
}
