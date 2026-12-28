import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, statfs } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import test from 'node:test';
import { SharedProjects } from '../dist/host/shared.js';
import { startHost } from './host.mjs';
import { needs } from './needs.mjs';

const skip = needs('RZWEB_WASM_DIR');
const MiB = 2 ** 20;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const day = 24 * 3_600_000;
const code = code => error => { assert.equal(error.code, code, error.message); return true; };
async function* once(data) { yield data; }

async function room(t, limits) {
  const store = await mkdtemp(join(tmpdir(), 'rzweb-shared-'));
  t.after(() => rm(store, { recursive: true, force: true }));
  const files = async () => readdir(join(store, 'links'));
  return { shared: new SharedProjects(store, { one: MiB, all: 3 * MiB, reserve: 0, ...limits }), store, files };
}

test('a shared project comes back as it was sent, until it ends', async t => {
  const { shared, store, files } = await room(t);
  const data = randomBytes(100_000);
  const { id, remove, until } = await shared.add(1, data.length, once(data));
  assert.ok(Math.abs(Date.parse(until) - Date.now() - day) < 5000);
  const read = await shared.read(id);
  assert.equal(read.size, data.length);
  assert.ok(data.equals(await buffer(read.data)));
  const [name] = await files();
  const stored = await readFile(join(store, 'links', name));
  for (const secret of [id, remove]) assert.ok(!name.includes(secret) && !stored.includes(secret));
  assert.equal(await shared.sweep(Date.now() + day - 10_000), 0);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + day + 1000 });
  await assert.rejects(shared.read(id), code('not-found'));
  assert.equal(await shared.sweep(), 1);
  assert.deepEqual(await files(), []);
});

test('only the word from its making deletes a link', async t => {
  const { shared, files } = await room(t);
  const { id, remove } = await shared.add(7, 3, once(randomBytes(3)));
  await assert.rejects(shared.remove(id, id), code('not-permitted'));
  await assert.rejects(shared.remove('x', remove), code('not-found'));
  await shared.remove(id, remove);
  await assert.rejects(shared.read(id), code('not-found'));
  assert.deepEqual(await files(), []);
});

test('size, days, room and a half project are checked, and nothing is left of what was refused', async t => {
  const { shared, files, store } = await room(t);
  await assert.rejects(shared.add(2, 1, once(randomBytes(1))), code('invalid-argument'));
  await assert.rejects(shared.add(1, 0, once(Buffer.alloc(0))), code('invalid-argument'));
  await assert.rejects(shared.add(1, MiB + 1, once(Buffer.alloc(MiB + 1))), code('too-large'));
  await assert.rejects(shared.add(1, 10, once(Buffer.alloc(9))), code('cancelled'));
  assert.deepEqual(await files(), []);
  const many = await Promise.allSettled(Array.from({ length: 5 }, () => shared.add(30, MiB - 100, once(Buffer.alloc(MiB - 100)))));
  assert.equal(many.filter(({ status }) => status === 'fulfilled').length, 3);
  assert.equal(many.find(({ status }) => status === 'rejected').reason.code, 'storage-full');
  assert.equal((await files()).length, 3);
  const { bavail, bsize } = await statfs(store);
  const { shared: full } = await room(t, { reserve: bavail * bsize * 2 });
  await assert.rejects(full.add(1, 1, once(Buffer.alloc(1))), code('storage-full'));
});

test('a project that is on its way takes its room once', async t => {
  const { shared, files } = await room(t);
  const size = MiB - 100;
  let finish;
  const held = new Promise(resolve => { finish = resolve; });
  const added = [];
  for (let i = 0; i < 2; i++) {
    await new Promise(written => added.push(shared.add(30, size, async function* () { yield Buffer.alloc(size); written(); await held; }())));
  }
  await shared.add(30, size, once(Buffer.alloc(size)));
  await assert.rejects(shared.add(30, 400, once(Buffer.alloc(400))), code('storage-full'));
  finish();
  await Promise.all(added);
  assert.equal((await files()).length, 3);
});

test('visitors that take a project slowly do not fill the memory', { skip: skip || process.platform !== 'linux' && 'this needs linux' }, async t => {
  const host = await startHost(t);
  const data = randomBytes(20 * MiB);
  const { id } = await (await fetch(host.url + '/links?days=1', { method: 'POST', body: data })).json();
  const memory = async () => Number(/^RssAnon:\s+(\d+)/m.exec(await readFile(`/proc/${host.child.pid}/status`, 'utf8'))[1]) / 1024;
  const before = await memory();
  const open = await Promise.all(Array.from({ length: 30 }, () => new Promise((resolve, reject) => {
    const asked = request(`${host.url}/links/${id}`, response => resolve({ asked, response }));
    asked.on('error', reject).end();
  })));
  await pause(1000);
  const grown = await memory() - before;
  assert.ok(grown < 150, `${Math.round(grown)} MiB more`);
  const [{ response }, ...others] = open;
  for (const { asked } of others) asked.on('error', () => {}).destroy();
  assert.equal(response.headers['content-length'], String(data.length));
  assert.ok(data.equals(await buffer(response)));
  assert.ok(!host.log.some(line => line.includes('failed')), host.log.join());
});

test('a page makes, opens and deletes a link', { skip }, async t => {
  const origin = 'https://page.test';
  const host = await startHost(t, { origins: [origin], limits: { links_per_day: 2 } });
  const data = randomBytes(5000);
  const ask = (path, options = {}) => fetch(host.url + path, { ...options, headers: { origin, ...options.headers } });
  const made = await ask('/links?days=7', { method: 'POST', body: data });
  assert.equal(made.status, 201);
  assert.equal(made.headers.get('access-control-allow-origin'), origin);
  const { id, remove, until } = await made.json();
  const read = await ask('/links/' + id);
  assert.equal(Math.floor(Date.parse(until) / 1000), Date.parse(read.headers.get('expires')) / 1000);
  assert.ok(data.equals(Buffer.from(await read.arrayBuffer())));
  assert.equal((await ask('/links/' + id, { method: 'DELETE' })).status, 403);
  assert.equal((await ask('/links/' + id, { method: 'DELETE', headers: { authorization: 'Bearer ' + remove } })).status, 200);
  assert.equal((await ask('/links/' + id)).status, 404);
  assert.equal((await ask('/links/..%2fsecret')).status, 404);
  assert.equal((await ask('/links?days=7', { method: 'POST', body: data })).status, 201);
  assert.equal((await ask('/links?days=7', { method: 'POST', body: data })).status, 429);
  assert.equal((await fetch(host.url + '/links/' + id, { headers: { origin: 'https://other.test' } })).status, 403);
  assert.ok(host.log.every(line => !line.includes(id)));
});

test('one network alone never fills the room of all links', { skip }, async t => {
  const host = await startHost(t, { visitor_header: 'x-real-ip', limits: { link_mb: 1, links_mb: 80 } });
  const send = async (from, size) => (await fetch(host.url + '/links?days=30', { method: 'POST', body: Buffer.alloc(size), headers: { 'x-real-ip': from } })).status;
  assert.equal(await send('192.0.2.1', 1.5 * MiB), 413);
  assert.deepEqual([await send('192.0.2.1', MiB), await send('192.0.2.1', 0.75 * MiB), await send('192.0.2.1', 0.5 * MiB)], [201, 201, 429]);
  assert.equal(await send('192.0.2.1', 0.25 * MiB), 201);
  assert.equal(await send('192.0.2.2', MiB), 201);
  assert.deepEqual([await send('2001:db8:1:1::1', MiB), await send('2001:db8:1:2::1', MiB), await send('2001:db8:1:3::1', MiB)], [201, 201, 429]);
});

test('only links that exist count for the day, and refused requests have a limit of their own', { skip }, async t => {
  const host = await startHost(t, { visitor_header: 'x-real-ip', limits: { link_mb: 1, links_mb: 80, links_per_day: 3 } });
  const ask = async (from, days, size) => {
    const response = await fetch(`${host.url}/links?days=${days}`, { method: 'POST', body: Buffer.alloc(size), headers: { 'x-real-ip': from } });
    return [response.status, (await response.json()).message];
  };
  const send = async (days, size, from = '192.0.2.1') => (await ask(from, days, size))[0];
  assert.deepEqual([await send(7, 100), await send(5, 100), await send(7, 1.5 * MiB), await send(7, 0)], [201, 400, 413, 400]);
  await new Promise(resolve => {
    const sent = request(host.url + '/links?days=7', { method: 'POST', headers: { 'content-length': MiB, 'x-real-ip': '192.0.2.1' } });
    sent.on('error', () => {}).on('close', resolve);
    sent.write(randomBytes(1000), () => setTimeout(() => sent.destroy(), 200));
  });
  for (const end = Date.now() + 10_000; await send(7, MiB) !== 201; await pause(100)) assert.ok(Date.now() < end, 'nothing given back');
  assert.equal(await send(7, 0.9 * MiB), 201);
  const [status, message] = await ask('192.0.2.1', 7, 100);
  assert.equal(status, 429);
  assert.match(message, /^Too many links from your network today/);

  let refused = 0;
  while (await send(5, 100, '192.0.2.2') === 400) assert.ok(++refused < 1000, 'no limit');
  assert.equal(refused, 100);
  assert.match((await ask('192.0.2.2', 7, 100))[1], /^Your network has sent too many requests that the server could not take\. Try again in an hour/);
  assert.equal(await send(7, 100, '192.0.2.3'), 201);
});

test('a server that is killed while something arrives starts again, and nothing of it can be read', { skip }, async t => {
  const store = await mkdtemp(join(tmpdir(), 'rzweb-shared-'));
  t.after(() => rm(store, { recursive: true, force: true, maxRetries: 5 }));
  const first = await startHost(t, {}, { store });
  const half = path => {
    const sent = request(first.url + path, { method: 'POST', headers: { 'content-length': 2 * MiB } });
    sent.on('error', () => {});
    sent.write(randomBytes(MiB));
  };
  half('/links?days=1');
  half('/jobs?plan=' + encodeURIComponent('{"depth":2}'));
  const files = async folder => (await readdir(join(store, folder), { recursive: true })).filter(name => name.endsWith('.tmp'));
  for (const end = Date.now() + 30_000; !(await files('links')).length || !(await files('jobs')).length; await pause(50)) assert.ok(Date.now() < end, 'nothing arrives');
  first.child.kill('SIGKILL');
  await first.ended;
  const again = await startHost(t, {}, { store });
  assert.equal((await fetch(again.url + '/health')).status, 200);
  assert.deepEqual(await readdir(join(store, 'jobs')), []);
  const [name] = await files('links');
  assert.equal((await fetch(again.url + '/links/' + name)).status, 404);
  await new SharedProjects(store, { one: MiB, all: MiB, reserve: 0 }).sweep(Date.now() + 2 * 3_600_000);
  assert.deepEqual(await files('links'), []);
});
