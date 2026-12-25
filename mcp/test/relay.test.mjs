// the real worker of the relay between two real ends, with a stand-in for the sockets of cloudflare.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import relay, { ends, limits, Pair } from '../../relay/worker.js';
import { randomText, sealedWire } from '../dist/sealedWire.js';

class Socket extends EventTarget {
  readyState = 1;
  accept() {}
  send(data) {
    if (this.readyState !== 1) throw new Error('closed');
    const { peer } = this;
    setImmediate(() => { if (peer.readyState === 1) peer.take(typeof data === 'string' ? data : new Uint8Array(data).slice().buffer); });
  }
  close(code = 1005, reason = '') {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    const { peer } = this;
    setImmediate(() => { if (peer.readyState === 1) { peer.readyState = 3; peer.gone(code, reason); } });
  }
  take(data) { this.dispatchEvent(Object.assign(new Event('message'), { data })); }
  gone(code) { this.dispatchEvent(Object.assign(new Event('close'), { code })); }
  serializeAttachment(value) { this.kept = structuredClone(value); }
  deserializeAttachment() { return structuredClone(this.kept); }
}
globalThis.WebSocketRequestResponsePair = class {};
globalThis.WebSocketPair = class {
  constructor() { [this[0], this[1]] = [new Socket(), new Socket()]; [this[0].peer, this[1].peer] = [this[1], this[0]]; }
};
// node does not build an answer with the status 101.
const Answer = globalThis.Response;
globalThis.Response = class extends Answer {
  constructor(body, { status = 200, webSocket, ...init } = {}) { super(body, { status: status === 101 ? 200 : status, ...init }); this.webSocket = webSocket; }
};

function place() {
  const pairs = new Map(), seen = [], alarms = [];
  const make = () => {
    const sockets = new Map();
    const state = {
      setWebSocketAutoResponse() {},
      getWebSockets: tag => [...sockets].filter(([socket, tags]) => socket.readyState === 1 && (!tag || tags.includes(tag))).map(([socket]) => socket),
      getTags: socket => sockets.get(socket),
      acceptWebSocket(socket, tags) {
        sockets.set(socket, tags);
        socket.take = data => { seen.push(data); pair.webSocketMessage(socket, data); };
        socket.gone = () => { sockets.delete(socket); void pair.webSocketClose(socket); };
      },
      storage: { async setAlarm(time) { alarms.push(time); }, async deleteAlarm() {}, async deleteAll() {} },
    };
    const pair = new Pair(state);
    return pair;
  };
  const env = { PAGES: 'https://rzweb.example https://other.example', PAIRS: { idFromName: name => name, get: name => pairs.get(name) ?? pairs.set(name, make()).get(name) } };
  const ask = (path, headers = { Upgrade: 'websocket' }) => relay.fetch(new Request('https://relay.example' + path, { headers }), env);
  return { pairs, seen, alarms, ask, join: async (pair, side) => (await ask(`/${pair}/${side}`)).webSocket };
}

const got = wire => new Promise(resolve => { wire.onmessage = resolve; });
const over = wire => new Promise(resolve => { wire.onclose = resolve; });

async function linked(t, secrets = [randomText(32)]) {
  const at = place(), pair = randomText(16);
  const server = sealedWire(await at.join(pair, 'server'), secrets[0], 'server');
  const tab = sealedWire(await at.join(pair, 'tab'), secrets.at(-1), 'tab');
  const ends = { server: await server, tab: await tab };
  t.after(() => { ends.server.close(); ends.tab.close(); });
  return { at, pair, ...ends };
}

test('messages arrive whole and in order, and the relay cannot read them', async t => {
  const { at, server, tab } = await linked(t);
  const big = 'secret name ü ' + 'x'.repeat(3e6), read = [];
  const all = new Promise(resolve => { server.onmessage = text => { read.push(text); if (read.length === 3) resolve(); }; });
  for (const text of ['one', big, '']) tab.send(text);
  await all;
  assert.deepEqual(read, ['one', big, '']);
  const back = got(tab);
  server.send('answer');
  assert.equal(await back, 'answer');
  assert.ok(at.seen.every(data => data.byteLength <= limits.message && !Buffer.from(data).includes('secret name')));
});

test('a changed, repeated or foreign message ends the link', async t => {
  for (const spoil of [data => { new Uint8Array(data)[9] ^= 1; return [data]; }, data => [data, data]]) {
    const { at, pair, server, tab } = await linked(t);
    const [socket] = at.pairs.get(pair).state.getWebSockets('tab');
    const { take } = socket;
    socket.take = data => spoil(data).forEach(take);
    const reason = over(server);
    tab.send('hello');
    assert.match(await reason, /changed on its way/);
  }
  const { server, tab } = await linked(t, [randomText(32), randomText(32)]);
  const reason = over(server);
  tab.send('hello');
  assert.match(await reason, /do not have the same link/);
});

test('a second tab and a link without a server are told apart', async t => {
  const { at, pair } = await linked(t);
  await assert.rejects(sealedWire(await at.join(pair, 'tab'), randomText(32), 'tab'), /Another tab/);
  await assert.rejects(sealedWire(await at.join(randomText(16), 'tab'), randomText(32), 'tab'), /Nobody waits/);
});

test('one end that leaves ends the other, and the pair is forgotten', async t => {
  const { at, pair, server, tab } = await linked(t);
  const reason = over(server);
  tab.close();
  assert.equal(await reason, 'The other side has left.');
  assert.deepEqual(at.pairs.get(pair).state.getWebSockets(), []);
});

test('too large, too many and too long unused', async t => {
  for (const send of [socket => socket.send(new Uint8Array(limits.message + 1)), socket => { for (let i = 0; i <= limits.messages; i++) socket.send('x'); }]) {
    const at = place(), pair = randomText(16), socket = await at.join(pair, 'server');
    const closed = new Promise(resolve => socket.addEventListener('close', ({ code }) => resolve(code)));
    send(socket);
    assert.equal(await closed, ends.tooMuch);
  }
  const { at, pair, server } = await linked(t);
  const reason = over(server), object = at.pairs.get(pair), now = Date.now();
  await object.alarm();
  assert.ok(at.alarms.at(-1) >= now + limits.idle - 5000, 'it looks again later');
  t.mock.method(Date, 'now', () => now + limits.idle + 1000);
  await object.alarm();
  assert.match(await reason, /too long/);
});

test('only pages on the list, and only sockets', async () => {
  const { ask } = place(), path = `/${randomText(16)}/tab`;
  assert.equal((await ask('/')).status, 404);
  assert.equal((await ask(path, {})).status, 426);
  assert.equal((await ask(path, { Upgrade: 'websocket', Origin: 'https://evil.example' })).status, 403);
  assert.ok((await ask(path, { Upgrade: 'websocket', Origin: 'https://other.example' })).webSocket);
});
