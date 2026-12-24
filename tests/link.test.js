import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

// Ersatz für PeerJS: jede neue Instanz landet in `peers`, Ereignisse lösen wir von Hand aus.
const peers = [];
class FakePeer {
  constructor(id) { this.id = id; this.handlers = {}; this.destroyed = false; this.open = false; this.disconnected = false; peers.push(this); }
  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
  once(ev, fn) { this.on(ev, fn); }
  fire(ev, arg) { for (const fn of this.handlers[ev] || []) fn(arg); }
  destroy() { this.destroyed = true; }
  reconnect() {}
  connect() { const c = new FakePeer('conn'); peers.pop(); c.close = () => {}; return c; }
}
const store = {};
globalThis.window = { Peer: FakePeer };
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };

const { ScorerLink, CameraLink } = await import('../link.js');
const tick = () => new Promise((r) => setImmediate(r));

test('iPad: nach Ausfall des Vermittlungsservers versucht es weiter und heilt sich selbst', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  peers.length = 0;
  const states = [];
  const link = new ScorerLink(() => {}, (s) => states.push(s));
  link.start();
  await tick();
  assert.equal(peers.length, 1);
  for (let i = 0; i < 10; i++) { // zehnmal hintereinander Server weg: nie aufgeben
    peers.at(-1).fire('error', { type: 'server-error' });
    assert.match(link.error, /Vermittlungsserver nicht erreichbar.*versuche es weiter/);
    assert.ok(peers.at(-1).destroyed);
    mock.timers.tick(30000);
    await tick();
    assert.equal(peers.length, i + 2, `Neuversuch ${i + 1} fehlt`);
  }
  peers.at(-1).fire('open');
  assert.equal(link.state, 'bereit');
  assert.equal(link.error, null);
  link.stop();
  mock.timers.reset();
});

test('iPad: belegter Kopplungscode wird nicht nach 6 Versuchen aufgegeben', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  peers.length = 0;
  const link = new ScorerLink(() => {}, () => {});
  link.start();
  await tick();
  for (let i = 0; i < 9; i++) {
    peers.at(-1).fire('error', { type: 'unavailable-id' });
    mock.timers.tick(30000);
    await tick();
  }
  assert.equal(peers.length, 10);
  assert.match(link.error, /belegt/);
  link.stop();
  mock.timers.tick(30000);
  await tick();
  assert.equal(peers.length, 10, 'nach stop() kein weiterer Versuch');
  mock.timers.reset();
});

test('Handy: nach Serverfehler wird ein neuer Anschluss aufgebaut statt am alten zu hängen', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  peers.length = 0;
  const link = new CameraLink(() => {}, () => {});
  link.connect('1234');
  await tick();
  assert.equal(peers.length, 1);
  peers[0].fire('error', { type: 'network' });
  assert.ok(peers[0].destroyed);
  mock.timers.tick(5000);
  await tick();
  assert.equal(peers.length, 2, 'neuer Peer beim Neuversuch');
  link.disconnect();
  mock.timers.reset();
});
