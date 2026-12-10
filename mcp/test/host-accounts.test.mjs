import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { createServer, request } from 'node:http';
import { connect as open } from 'node:net';
import fs, { mkdtemp, readdir, readFile, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { newKey } from '../dist/host/accountKey.js';
import { Accounts } from '../dist/host/accounts.js';
import { readConfig } from '../dist/host/config.js';
import { startHost as startHere } from '../dist/host/host.js';
import { arriving, sendError, sendStream, Visitors } from '../dist/host/web.js';
import { version } from './client.mjs';
import { connect, modern, startHost } from './host.mjs';
import { needs } from './needs.mjs';

const { RZWEB_WASM_DIR, RZWEB_TEST_ELF: sample } = process.env;
const skip = needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const run = promisify(execFile);
const MiB = 2 ** 20;
const bytes = (size, seed = 1) => {
  const data = Buffer.alloc(size);
  for (let at = 0, value = seed; at < size; at++) data[at] = (value = value * 1103515245 + 12345 & 0x7fffffff) >> 16;
  return data;
};
const json = { accept: 'application/json' };
const page = { accept: 'text/html,application/xhtml+xml' };
const everyFile = async folder => (await readdir(folder, { recursive: true, withFileTypes: true })).filter(row => row.isFile()).map(row => join(row.parentPath, row.name));

test('a file comes back as it was sent, whatever it is called', { skip }, async t => {
  const host = await startHost(t);
  const { send, web, key } = await connect(t, host);
  const names = ['plain.bin', 'mit leerzeichen & umlaut ä.exe', '日本語', '..hidden', '%2e%2e', "it's (1)*.so", 'link'];
  for (const [at, name] of names.entries()) {
    const data = bytes(70_000 + at, at + 1);
    assert.deepEqual((await send(name, data)).json(), { name, size: data.length });
    const back = await fetch(host.url + '/files/' + encodeURIComponent(name), { headers: { authorization: 'Bearer ' + key } });
    assert.equal(back.headers.get('content-length'), String(data.length));
    assert.equal(back.headers.get('content-type'), 'application/octet-stream');
    assert.equal(back.headers.get('x-content-type-options'), 'nosniff');
    assert.match(back.headers.get('content-disposition'), /^attachment; filename\*=UTF-8''[\w.%!~-]+$/);
    assert.equal(decodeURIComponent(back.headers.get('content-disposition').slice("attachment; filename*=UTF-8''".length)), name);
    assert.ok(data.equals(Buffer.from(await back.arrayBuffer())), name);
  }
  const { files, used, limit, file_limit } = (await web('/files')).json();
  assert.deepEqual(files.map(({ name }) => name).sort(), [...names].sort());
  assert.ok(used >= 7 * 70_000 && used < 7 * 90_000);
  assert.deepEqual([limit, file_limit], [256 * MiB, 100 * MiB]);
  assert.equal((await send('a\0b\u202efdp.exe\n', 'x')).json().name, 'abfdp.exe');
  assert.equal((await send('x'.repeat(300), 'x')).json().name.length, 255);
  for (const name of ['a/b', '../../secret', 'a\\b', ' ']) {
    for (const method of ['PUT', 'GET', 'DELETE']) {
      const answer = await web('/files/' + encodeURIComponent(name), { method, ...method === 'PUT' && { body: 'x' } });
      assert.ok(answer.status === 400 || (method !== 'PUT' && answer.status === 404), `${method} ${name}: ${answer.status}`);
    }
  }
  assert.equal((await web('/files/%ff')).status, 400);
  assert.equal((await web('/files/%2E%2E', { method: 'PUT', body: 'x' })).status, 405);
  assert.equal((await web('/files/plain.bin', { method: 'DELETE' })).status, 200);
  assert.equal((await web('/files/plain.bin')).status, 404);
  const folder = await mkdtemp(join(tmpdir(), 'rzweb-curl-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, 'by curl'), bytes(300_000, 9));
  const { stdout } = await run('curl', ['-sS', '-T', join(folder, 'by curl'), '-H', 'Authorization: Bearer ' + key, host.url + '/files/']);
  assert.deepEqual(JSON.parse(stdout), { name: 'by curl', size: 300_000 });
});

test('nothing on the disk can be read without the key', { skip }, async t => {
  const host = await startHost(t);
  const { send, call, key } = await connect(t, host);
  const words = 'a line that nobody else may read';
  await send('secret plans.txt', words.repeat(100));
  await send('sample program', await readFile(sample));
  const { context_id } = await call('context_create', { path: 'sample program' });
  await call('analysis_start', { context_id, depth: 1 });
  const files = await everyFile(host.store);
  assert.ok(files.length > 6);
  const code = (await readFile(sample)).subarray(4096, 4160);
  for (const file of files) {
    const data = await readFile(file);
    for (const text of [words, 'secret plans', 'sample program', key, key.slice(4, 30), 'sym.', '\x7fELF\x02\x01\x01']) assert.ok(!data.includes(text) && !file.includes(text), `${text} in ${file}`);
    assert.ok(!data.includes(context_id), file);
    assert.ok(!data.includes(code), file);
    if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o077, 0, file);
  }
  const other = await connect(t, host);
  assert.deepEqual((await other.call('file_list')).files, []);
  await other.call('context_status', { context_id }, true);
  assert.equal((await other.web('/files/sample%20program')).status, 404);
});

test('what does not fit is refused, and nothing else goes for it', { skip }, async t => {
  const host = await startHost(t, { limits: { account_mb: 3, file_mb: 2 } });
  const { send, web, call, key } = await connect(t, host);
  assert.equal((await send('first', bytes(1.5 * MiB))).status, 201);
  const large = await send('large', bytes(2 * MiB + 1));
  assert.deepEqual([large.status, large.json().code], [413, 'too-large']);
  assert.match(large.json().message, /up to 2\.0 MiB/);
  const full = await send('second', bytes(1.6 * MiB));
  assert.deepEqual([full.status, full.json().code], [507, 'storage-full']);
  assert.match(full.json().message, /1\.5 MiB of 3\.0 MiB/);
  assert.equal((await send('first', bytes(1.6 * MiB, 2))).status, 201);
  assert.ok(bytes(1.6 * MiB, 2).equals(Buffer.from(await (await fetch(host.url + '/files/first', { headers: { authorization: 'Bearer ' + key } })).arrayBuffer())));
  assert.equal((await send('sample', await readFile(sample))).status, 201);
  await call('context_create', { path: 'first' }, 'storage-full').catch(async error => {
    // a file shared with the list takes no new room, so more is needed.
    if (!/context_create/.test(error.message)) throw error;
  });
  assert.deepEqual((await call('file_list')).files.map(({ name }) => name).sort(), ['first', 'sample']);
  assert.equal((await web('/files')).json().files.length, 2);

  const put = (headers, write) => new Promise((resolve, reject) => {
    const req = request(host.url + '/files/odd', { method: 'PUT', headers: { authorization: 'Bearer ' + key, ...headers } }, res => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    write(req);
  });
  assert.equal(await put({ 'transfer-encoding': 'chunked' }, req => req.end('abc')), 411);
  await assert.rejects(put({ 'content-length': 5000 }, req => { req.write('abc'); setTimeout(() => req.destroy(), 200); }));
  assert.equal(await put({ 'content-length': 200 * MiB }, req => req.write('abc')), 413);
  assert.deepEqual((await web('/files')).json().files.map(({ name }) => name).sort(), ['first', 'sample']);
  assert.deepEqual((await everyFile(host.store)).filter(file => file.endsWith('.tmp')), []);
});

test('uploads that crawl or stop are ended', async t => {
  const results = [];
  const server = createServer((req, res) => {
    (async () => {
      let size = 0;
      for await (const chunk of arriving(req, 1000, 300)) size += chunk.length;
      return size;
    })().then(size => { results.push(size); res.end(); }, error => { results.push(error.message); sendError(res, error); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.closeAllConnections() ?? server.close());
  const upload = write => new Promise(resolve => {
    const req = request({ port: server.address().port, method: 'PUT', headers: { 'content-length': 100_000 } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', () => resolve('broken'));
    write(req);
  });
  assert.equal(await upload(req => { for (let at = 0; at < 10; at++) req.write(Buffer.alloc(10_000)); req.end(); }), 200);
  assert.equal(await upload(req => req.write('abc')), 'broken');
  assert.deepEqual(results, [100_000, 'slow']);
});

test('a client that cannot send files gets a link for its user', { skip }, async t => {
  const host = await startHost(t);
  const { call, key, web } = await connect(t, host);
  const { link, curl, minutes } = await call('file_upload_link');
  assert.equal(minutes, 15);
  assert.ok(link.startsWith(host.address + '/files/link/') && curl.includes(link));
  const open = (options = {}) => fetch(link, { redirect: 'manual', ...options, headers: { ...page, ...options.headers } });
  const shown = await open();
  assert.equal(shown.status, 200);
  assert.match(await shown.text(), /"known":false/);
  const ask = who => fetch(link, { method: 'POST', headers: { authorization: 'Bearer ' + who, origin: host.address } });
  const foreign = await ask(newKey());
  assert.deepEqual([foreign.status, foreign.headers.get('set-cookie')], [403, null]);
  assert.match((await foreign.json()).message, /another account/);
  const put = headers => fetch(link + '/from%20a%20page', { method: 'PUT', body: 'x', headers: { origin: host.address, ...headers } });
  assert.equal((await put({})).status, 403);
  assert.equal((await put({ cookie: 'rzweb=' + '0'.repeat(32) + '.' + 'A'.repeat(32) })).status, 403);
  const mine = await ask(key);
  assert.equal(mine.status, 200);
  const cookie = mine.headers.get('set-cookie');
  assert.match(cookie, /; HttpOnly;.*SameSite=Lax/);
  assert.match(await (await open({ headers: { cookie: cookie.split(';')[0] } })).text(), /"known":true/);
  assert.equal((await fetch(host.url + '/account', { headers: { ...json, cookie: cookie.split(';')[0] } })).status, 401);
  assert.deepEqual(await (await put({ cookie: cookie.split(';')[0] })).json(), { name: 'from a page', size: 1 });
  assert.equal((await put({ cookie: cookie.split(';')[0] })).status, 404);
  const ended = await open();
  assert.equal(ended.status, 404);
  assert.match(await ended.text(), /This link has ended/);

  const folder = await mkdtemp(join(tmpdir(), 'rzweb-curl-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, 'any'), bytes(50_000));
  const named = await call('file_upload_link', { name: 'my program' });
  const [, ...args] = named.curl.replace('FILE', join(folder, 'any')).split(' ');
  assert.deepEqual(JSON.parse((await run('curl', ['-sS', ...args])).stdout), { name: 'my program', size: 50_000 });
  assert.deepEqual((await call('file_list')).files.map(({ name }) => name).sort(), ['from a page', 'my program']);

  const got = await call('file_download_link', { name: 'my program' });
  assert.ok(bytes(50_000).equals(Buffer.from(await (await fetch(got.link)).arrayBuffer())));
  await call('file_download_link', { name: 'nothing' }, 'file-unavailable');
  const direct = (await web('/files/my%20program', { method: 'POST' })).json();
  assert.equal((await fetch(direct.link)).status, 200);
  assert.equal((await fetch(host.url + '/files/link/' + 'A'.repeat(32))).status, 404);
  await call('file_delete', { name: 'my program' });
  await call('file_delete', { name: 'my program' }, 'file-unavailable');
  assert.equal((await fetch(got.link)).status, 404);
  const first = await call('file_upload_link');
  for (let at = 0; at < 20; at++) await call('file_upload_link');
  assert.equal((await fetch(first.link, { headers: page })).status, 404);
});

test('a link takes one file, also when two come at the same time', { skip }, async t => {
  const host = await startHost(t);
  const { call } = await connect(t, host);
  const { link } = await call('file_upload_link');
  const slow = request(link + '/one', { method: 'PUT', headers: { 'content-length': 6 } });
  const answer = new Promise((resolve, reject) => slow.on('response', response => { response.resume(); resolve(response.statusCode); }).on('error', reject));
  slow.write('abc');
  await pause(300);
  assert.equal((await fetch(link + '/two', { method: 'PUT', body: 'x' })).status, 409);
  slow.end('def');
  assert.equal(await answer, 201);
  assert.deepEqual((await call('file_list')).files.map(({ name }) => name), ['one']);
  const second = await call('file_upload_link');
  const broken = request(second.link + '/one', { method: 'PUT', headers: { 'content-length': 6 } }).on('error', () => {});
  broken.write('abc');
  await pause(300);
  broken.destroy();
  // the link is free once the server sees that the sender is gone.
  let status = 409;
  for (let tries = 0; status === 409 && tries < 50; tries++) {
    await pause(100);
    status = (await fetch(second.link + '/three', { method: 'PUT', body: 'x' })).status;
  }
  assert.equal(status, 201);
});

test('one visitor cannot fill the memory with calls', { skip }, async t => {
  const host = await startHost(t, { visitor_header: 'x-real-ip' });
  const size = 5 * 2 ** 20;
  const large = () => {
    const call = request(host.url + '/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + newKey(), 'content-type': 'application/json', 'content-length': size, 'x-real-ip': '192.0.2.1' } });
    const status = new Promise(resolve => call.on('response', response => { response.resume(); resolve(response.statusCode); }).on('error', () => resolve('broken')));
    call.write(' '.repeat(1000));
    return { call, status };
  };
  const first = Array.from({ length: 8 }, large);
  await pause(500);
  const more = large();
  assert.equal(await more.status, 429);
  more.call.destroy();
  await assert.rejects(connect(t, host, { from: '192.0.2.1' }), /large calls/);
  await connect(t, host, { from: '192.0.2.2' });
  for (const { call } of first) call.destroy();
  await pause(300);
  await connect(t, host, { from: '192.0.2.1' });
});

test('today\'s clients show the link themselves and wait for the file', { skip }, async t => {
  const host = await startHost(t);
  const { key } = await connect(t, host);
  const ask = modern(host, key);
  const abilities = { elicitation: { url: {} } };
  const first = await ask('tools/call', { name: 'file_upload_link', arguments: {} }, { abilities });
  assert.equal(first.result.resultType, 'input_required');
  const { upload: { method, params } } = first.result.inputRequests;
  assert.equal(method, 'elicitation/create');
  assert.equal(params.mode, 'url');
  assert.match(params.message, /up to 100 MiB/);
  const { requestState } = first.result;
  const waiting = ask('tools/call', { name: 'file_upload_link', arguments: {}, requestState, inputResponses: { upload: { action: 'accept' } } }, { abilities });
  assert.equal((await fetch(params.url + '/a.bin', { method: 'PUT', body: 'abc' })).status, 201);
  const done = await waiting;
  assert.equal(done.result.resultType, 'complete');
  assert.deepEqual(JSON.parse(done.result.content[0].text), { name: 'a.bin', size: 3 });
  const plain = await ask('tools/call', { name: 'file_upload_link', arguments: {} }, { abilities: { elicitation: { form: {} } } });
  assert.match(JSON.parse(plain.result.content[0].text).link, /\/files\/link\//);
  const second = await ask('tools/call', { name: 'file_upload_link', arguments: {} }, { abilities });
  const answer = (state, action, token = ask) => token('tools/call', { name: 'file_upload_link', arguments: {}, requestState: state, inputResponses: { upload: { action } } }, { abilities });
  assert.equal(JSON.parse((await answer(second.result.requestState, 'decline')).result.content[0].text).code, 'cancelled');
  const stranger = await answer(second.result.requestState, 'accept', modern(host, newKey()));
  assert.equal(JSON.parse(stranger.result.content[0].text).code, 'not-found');
  assert.equal(JSON.parse((await answer('made up', 'accept')).result.content[0].text).code, 'not-found');
});

test('delete everything means everything, at once', { skip }, async t => {
  const host = await startHost(t);
  const { call, send, web, key } = await connect(t, host);
  const neighbour = await connect(t, host);
  await neighbour.send('stays', 'here');
  await send('sample', await readFile(sample));
  const { context_id } = await call('context_create', { path: 'sample' });
  const { link } = await call('file_upload_link');
  await call('account_delete', {}, true);
  assert.equal((await call('file_list')).files.length, 1);
  assert.equal((await call('account_delete', { confirm: 'delete everything' })).ok, true);
  assert.deepEqual([(await readdir(join(host.store, 'accounts'))).length, (await readdir(join(host.store, 'removed'))).length], [1, 0]);
  assert.equal((await fetch(link + '/x', { method: 'PUT', body: 'x' })).status, 404);
  const state = (await web('/account', { headers: json })).json();
  assert.deepEqual([state.used, state.apps, state.kept_until], [0, [], undefined]);
  assert.deepEqual((await call('file_list')).files, []);
  await call('context_status', { context_id }, true);
  await send('again', 'x');
  assert.deepEqual((await web('/account', { method: 'DELETE' })).json(), { deleted: true });
  assert.deepEqual((await web('/account', { method: 'DELETE' })).json(), { deleted: false });
  assert.deepEqual((await neighbour.call('file_list')).files.map(({ name }) => name), ['stays']);
  assert.ok(key);
});

test('an account can be made while it is deleted', async t => {
  const store = await mkdtemp(join(tmpdir(), 'rzweb-host-'));
  t.after(() => rm(store, { recursive: true, force: true, maxRetries: 5 }));
  const accounts = new Accounts(store, {}, 14, 14);
  for (let round = 0; round < 1500; round++) await Promise.all([accounts.create('a'), accounts.remove('a'), accounts.create('a'), accounts.remove('a')]);
});

test('macos has another word for a folder that goes while a file is made in it', async t => {
  const store = await mkdtemp(join(tmpdir(), 'rzweb-host-'));
  const { platform } = process;
  t.after(() => {
    Object.defineProperty(process, 'platform', { value: platform });
    return rm(store, { recursive: true, force: true, maxRetries: 5 });
  });
  const accounts = new Accounts(store, {}, 14, 14);
  t.mock.method(fs, 'writeFile', async () => { throw Object.assign(new Error('EINVAL'), { code: 'EINVAL' }); });
  Object.defineProperty(process, 'platform', { value: 'linux' });
  await assert.rejects(accounts.create('a'), { code: 'EINVAL' });
  Object.defineProperty(process, 'platform', { value: 'darwin' });
  await accounts.create('a');
});

test('windows deletes an account with an open file too, or says that it could not', async t => {
  const store = await mkdtemp(join(tmpdir(), 'rzweb-host-'));
  const { platform } = process;
  const as = value => Object.defineProperty(process, 'platform', { value });
  t.after(() => {
    as(platform);
    return rm(store, { recursive: true, force: true, maxRetries: 5 });
  });
  const accounts = new Accounts(store, {}, 14, 14);
  await accounts.create('a');
  await writeFile(join(accounts.home('a'), 'open'), 'x');
  as('win32');
  const held = async () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); };
  t.mock.method(fs, 'rename', held);
  const removing = t.mock.method(fs, 'rm', held);
  await assert.rejects(accounts.remove('a'), { code: 'busy', message: /not everything was deleted\. Delete it again/ });
  removing.mock.restore();
  assert.equal(await accounts.remove('a'), true);
  assert.equal(await accounts.exists('a'), false);
});

test('requests that come while an account is deleted are done or say so', async t => {
  const { url, log, errors } = await startHost(t, { limits: { new_accounts_per_day: 1e6, links_per_day: 1e6 } });
  const headers = { authorization: 'Bearer ' + newKey() };
  const rights = JSON.stringify({ write: true, commands: false });
  const kinds = [['/account', { method: 'PATCH', body: rights }], ['/account', { method: 'DELETE' }], ['/files/a', { method: 'PUT', body: 'x' }], ['/account', { headers: json }]];
  const seen = new Set();
  for (let round = 0; round < 60; round++) {
    await Promise.all(Array.from({ length: 12 }, async (_, at) => {
      const [path, options] = kinds[at % kinds.length];
      const answer = await fetch(url + path, { ...options, headers: { ...headers, ...options.headers } });
      const text = await answer.text();
      seen.add(answer.status);
      assert.ok(answer.status < 500, `${options.method ?? 'GET'} ${path}: ${answer.status} ${text}`);
    }));
  }
  assert.ok(seen.has(200) && seen.has(201), [...seen].join());
  assert.deepEqual([errors(), log.filter(line => line.includes('"failed"'))], ['', []]);
});

test('an account goes 14 days after its last use, not earlier', { skip }, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'rzweb-host-'));
  const store = join(folder, 'store');
  await writeFile(join(folder, 'config.json'), JSON.stringify({ listen: 0, store, limits: { disk_reserve_mb: 0 } }));
  t.after(() => rm(folder, { recursive: true, force: true }));
  t.mock.method(console, 'log', () => {});
  const real = Date.now;
  let ahead = 0;
  t.mock.method(Date, 'now', () => real() + ahead);
  const day = 24 * 3_600_000;
  const during = async task => {
    // old accounts are looked for at startup.
    const server = await startHere(readConfig(join(folder, 'config.json')));
    try {
      return await task(server);
    } finally {
      await server.close(0);
    }
  };
  const [used, unused] = [newKey(), newKey()];
  const files = (server, key, options) => fetch(server.address + '/files/a', { ...options, headers: { authorization: 'Bearer ' + key } });
  await during(async server => { for (const key of [used, unused]) assert.equal((await files(server, key, { method: 'PUT', body: 'abc' })).status, 201); });
  ahead = 13.9 * day;
  await during(async server => assert.equal((await files(server, used)).status, 200));
  assert.equal((await readdir(join(store, 'accounts'))).length, 2);
  ahead = 14.1 * day;
  await during(async server => {
    assert.equal((await readdir(join(store, 'accounts'))).length, 1);
    assert.equal((await files(server, used)).status, 200);
    assert.equal((await files(server, unused)).status, 404);
  });
  ahead = 29 * day;
  await during(async () => {});
  assert.equal((await readdir(join(store, 'accounts'))).length, 0);
});

test('an account that never stored a file goes after 30 days, also when the others are kept for longer', { skip }, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'rzweb-host-'));
  const store = join(folder, 'store');
  const config = join(folder, 'config.json');
  t.after(() => rm(folder, { recursive: true, force: true }));
  t.mock.method(console, 'log', () => {});
  const real = Date.now;
  let ahead = 0;
  t.mock.method(Date, 'now', () => real() + ahead);
  const day = 24 * 3_600_000;
  const during = async (limits, task) => {
    await writeFile(config, JSON.stringify({ listen: 0, store, limits: { disk_reserve_mb: 0, ...limits } }));
    const server = await startHere(readConfig(config));
    try {
      return await task(async (key, path, options) => {
        const answer = await fetch(server.address + path, { ...options, headers: { accept: 'application/json', authorization: 'Bearer ' + key } });
        return { status: answer.status, body: await answer.text() };
      });
    } finally {
      await server.close(0);
    }
  };
  const accounts = async () => (await readdir(join(store, 'accounts'))).length;
  const [empty, emptied, full] = [newKey(), newKey(), newKey()];
  const long = { idle_days: 60 };
  await during(long, async ask => {
    for (const key of [empty, emptied, full]) assert.equal((await ask(key, '/account', { method: 'PATCH', body: '{"write":true,"commands":false}' })).status, 200);
    for (const key of [emptied, full]) assert.equal((await ask(key, '/files/a', { method: 'PUT', body: 'abc' })).status, 201);
    assert.equal((await ask(emptied, '/files/a', { method: 'DELETE' })).status, 200);
    const left = async key => Math.round((Date.parse(JSON.parse((await ask(key, '/account')).body).kept_until) - Date.now()) / day);
    assert.deepEqual([await left(empty), await left(emptied), await left(full)], [30, 60, 60]);
    assert.match((await ask(full, '/privacy')).body, /An account that never stored a file goes after 30 days\./);
  });
  ahead = 29.9 * day;
  await during(long, async () => assert.equal(await accounts(), 3));
  ahead = 30.1 * day;
  await during(long, async ask => {
    assert.equal(await accounts(), 2);
    assert.equal((await ask(full, '/files/a')).status, 200);
  });
  await during({}, async ask => {
    assert.equal((await ask(empty, '/account', { method: 'PATCH', body: '{"write":true,"commands":false}' })).status, 200);
    assert.doesNotMatch((await ask(empty, '/privacy')).body, /never stored a file/);
  });
  assert.equal(await accounts(), 2);
  ahead = 44.2 * day;
  await during({}, async () => assert.equal(await accounts(), 0));
});

test('a full disk keeps everything that is there', { skip }, async t => {
  const { bavail, bsize } = await (await import('node:fs/promises')).statfs(tmpdir());
  const host = await startHost(t, { limits: { disk_reserve_mb: Math.ceil(bavail * bsize / MiB) + 10_000 } });
  const { send, web } = await connect(t, host);
  const answer = await send('a', 'abc');
  assert.deepEqual([answer.status, answer.json().code], [507, 'storage-full']);
  assert.match(answer.json().message, /disk/);
  assert.deepEqual((await web('/files')).json().files, []);
});

test('damage is told, not hidden', { skip }, async t => {
  const host = await startHost(t);
  const { send, call, web } = await connect(t, host);
  await send('good', 'abc');
  await send('bad', bytes(200_000));
  const [largest] = (await Promise.all((await everyFile(host.store)).map(async file => ({ file, size: (await stat(file)).size })))).sort((a, b) => b.size - a.size);
  await truncate(largest.file, 100_000);
  assert.equal((await web('/files/good')).status, 200);
  const answer = await web('/files/bad');
  assert.deepEqual([answer.status, answer.json().code], [500, 'damaged-project']);
  const list = await call('file_list');
  assert.deepEqual([list.files.map(({ name }) => name), list.damaged], [['good'], 1]);
  assert.equal((await web('/files/bad', { method: 'DELETE' })).status, 200);
  assert.equal((await call('file_list')).damaged, undefined);
});

test('other websites get no answer, and one visitor cannot make accounts without end', { skip }, async t => {
  const host = await startHost(t, { origins: ['https://tab.example'], visitor_header: 'x-real-ip' });
  const { key } = await connect(t, host);
  const auth = { authorization: 'Bearer ' + key };
  const evil = { origin: 'https://evil.example', ...auth };
  for (const [method, path] of [['POST', '/mcp'], ['GET', '/files'], ['PUT', '/files/a'], ['GET', '/account'], ['DELETE', '/account'], ['POST', '/oauth/register'], ['OPTIONS', '/mcp'], ['POST', '/oauth/token']]) {
    for (const origin of ['https://evil.example', 'null', 'https://tab.example.evil.example', host.address.replace('http', 'https')]) {
      const answer = await fetch(host.url + path, { method, headers: { ...evil, origin }, ...['POST', 'PUT'].includes(method) && { body: '{}' } });
      assert.deepEqual([answer.status, answer.headers.get('access-control-allow-origin')], [403, null], `${method} ${path} ${origin}`);
    }
  }
  const good = await fetch(host.url + '/mcp', { method: 'OPTIONS', headers: { origin: 'https://tab.example', 'access-control-request-method': 'POST' } });
  assert.deepEqual([good.status, good.headers.get('access-control-allow-origin')], [204, 'https://tab.example']);
  assert.match(good.headers.get('access-control-allow-headers'), /authorization.*mcp-method/);
  assert.equal((await fetch(host.url + '/files', { headers: { origin: 'https://tab.example', ...auth } })).status, 200);
  assert.equal((await fetch(host.url + '/files', { headers: { origin: host.address, ...auth } })).status, 200);

  const put = (who, address) => fetch(host.url + '/files/a', { method: 'PUT', body: 'x', headers: { authorization: 'Bearer ' + who, 'x-real-ip': address } });
  const keys = Array.from({ length: 7 }, newKey);
  // all networks of one customer count as one address.
  const own = ['2001:db8:1:2::1', '2001:db8:1:2:aaaa::9', '2001:0db8:0001:0002:0:0:0:3', '2001:db8:1:3::1', '2001:db8:1:ffff::1'];
  for (const [at, address] of own.entries()) assert.equal((await put(keys[at], address)).status, 201, address);
  const over = await put(keys[5], '2001:db8:1:4::1');
  assert.equal(over.status, 429);
  assert.match((await over.json()).message, /Too many new accounts/);
  assert.equal((await put(keys[0], '2001:db8:1:2::1')).status, 201);
  assert.equal((await put(keys[5], '2001:db8:2:3::1')).status, 201);
  assert.equal((await put(keys[6], '192.0.2.7')).status, 201);
  const tool = await modern(host, newKey())('tools/call', { name: 'file_upload_link', arguments: {} }, { headers: { 'x-real-ip': '2001:db8:1:2::77' } });
  assert.match(tool.result.content[0].text, /Too many new accounts/);
});

test('a refused request does not end the connection of its client', { skip }, async t => {
  const host = await startHost(t);
  const { key } = await connect(t, host);
  const { hostname, port } = new URL(host.url);
  const socket = open(Number(port), hostname);
  t.after(() => socket.destroy());
  let text = '';
  socket.on('data', data => { text += data; });
  const answers = async count => {
    while (text.split('HTTP/1.1 ').length <= count) await once(socket, 'data', { signal: AbortSignal.timeout(5000) });
    return text.split('HTTP/1.1 ').slice(1).map(part => Number(part.slice(0, 3)));
  };
  const post = (path, more, body) => socket.write(`POST ${path} HTTP/1.1\r\nhost: a\r\ncontent-type: application/json\r\n${more}\r\n\r\n${body}`);
  post('/mcp', 'content-length: 5', '');
  assert.deepEqual(await answers(1), [401]);
  socket.write('hello');
  post('/files/a', 'content-length: 2\r\norigin: https://evil.example', 'x');
  assert.deepEqual(await answers(2), [401, 403]);
  socket.write('y');
  post('/mcp', 'transfer-encoding: chunked\r\nauthorization: Bearer ' + key, '');
  const part = 'a'.repeat(MiB);
  for (let i = 0; i < 6; i++) socket.write(`100000\r\n${part}\r\n`);
  assert.deepEqual(await answers(3), [401, 403, 413]);
  const more = setInterval(() => socket.write('1\r\na\r\n'), 200);
  t.after(() => clearInterval(more));
  await once(socket, 'close', { signal: AbortSignal.timeout(15_000) });
});

test('addresses are kept as long as they count and no longer', () => {
  const visitors = new Visitors('x-real-ip');
  const from = address => ({ headers: { 'x-real-ip': address } });
  assert.deepEqual([1, 2, 3].map(() => visitors.allow(from('192.0.2.1'), 'account', 2, 60)), [true, true, false]);
  assert.ok(visitors.allow(from('192.0.2.2'), 'account', 2, 60));
  assert.ok(visitors.allow(from('192.0.2.1'), 'refused', 2, 3600));
  visitors.forget(Date.now() + 61_000);
  assert.ok(visitors.allow(from('192.0.2.1'), 'account', 1, 60));
  assert.ok(visitors.allow(from('192.0.2.1'), 'refused', 2, 3600));
  assert.ok(!visitors.allow(from('192.0.2.1'), 'refused', 2, 3600));
});

test('one customer with many networks of ipv6 gets as much as four of them', () => {
  const visitors = new Visitors('x-real-ip');
  const from = address => visitors.allow({ headers: { 'x-real-ip': address } }, 'account', 2, 60);
  assert.deepEqual([1, 2, 3, 4, 5].map(() => from('2001:db8:1:1::1')), [true, true, false, false, false]);
  assert.deepEqual([2, 3, 4, 5].flatMap(net => [from(`2001:db8:1:${net}::1`), from(`2001:db8:1:${net}::2`)]), [true, true, true, true, true, true, false, false]);
  assert.ok(from('2001:db8:2:1::1'));
  assert.ok(from('192.0.2.1'));
});

test('large calls have a limit for a customer and for all, small ones always find room', () => {
  const visitors = new Visitors('x-real-ip');
  const open = [];
  const hold = (address, size) => {
    const res = new EventEmitter();
    const taken = visitors.hold({ headers: { 'x-real-ip': address } }, res, size, 200_000, 800_000);
    if (taken) open.push(res);
    return taken;
  };
  assert.deepEqual([hold('2001:db8:1:1::1', 200_000), hold('2001:db8:1:1::2', 1000), hold('2001:db8:1:2::1', 200_000), hold('2001:db8:1:3::1', 1000)], [true, false, true, false]);
  assert.ok(hold('192.0.2.1', 200_000) && hold('192.0.2.2', 200_000));
  assert.deepEqual([hold('192.0.2.3', 100_000), hold('192.0.2.3', 1000)], [false, true]);
  for (const res of open) res.emit('close');
  assert.ok(hold('2001:db8:1:3::1', 200_000));
});

test('an answer that nobody takes ends after its time', async t => {
  const size = 80 * MiB;
  const ended = [];
  const server = createServer((req, res) => {
    res.once('close', () => ended.push(res.writableFinished));
    void sendStream(res, (function* () { for (let i = 0; i < 80; i++) yield Buffer.alloc(MiB); })(), size, { 'content-length': size });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const until = async count => { while (ended.length < count) await new Promise(resolve => setImmediate(resolve)); };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const ask = () => new Promise(resolve => request({ port: server.address().port, host: '127.0.0.1' }, resolve).on('error', () => {}).end());
  const slow = await ask();
  slow.on('error', () => {});
  t.mock.timers.tick(60_000 + size / 8 - 1);
  assert.deepEqual(ended, []);
  t.mock.timers.tick(1);
  await until(1);
  (await ask()).resume();
  await until(2);
  assert.deepEqual(ended, [false, true]);
});

test('behind a web server only the machine itself reads how much room it has and whether it works', { skip }, async t => {
  const host = await startHost(t, { visitor_header: 'x-real-ip' });
  const keys = async headers => Object.keys(await (await fetch(host.url + '/health', { headers })).json());
  const room = ['busy', 'memory_free_mb', 'disk_free_mb'];
  const inside = await keys({});
  assert.ok(room.every(key => inside.includes(key)));
  assert.deepEqual(await keys({ 'x-real-ip': '192.0.2.1' }), inside.filter(key => !room.includes(key)));
});

test('a wrong setting stops the server with a reason', { skip }, async t => {
  for (const [config, reason] of [
    [{ limit: {} }, /config file is not right.*"limit".*Did you mean limits\?/],
    [{ limits: { engines: 0 } }, /limits\.engines/],
    [{ engine: { folder: join(RZWEB_WASM_DIR, 'nothing') } }, /There is no engine in .*nothing/],
    [{ engine: { folder: RZWEB_WASM_DIR, manifest: '0'.repeat(64) } }, /Runtime manifest mismatch/],
  ]) await assert.rejects(startHost(t, config), reason);
  // the settings go before the environment.
  const host = await startHost(t, { engine: { folder: RZWEB_WASM_DIR } }, { env: { RZWEB_WASM_DIR: '/nowhere' } });
  assert.equal((await (await fetch(host.url + '/health')).json()).version, version);
});

test('the state of the server is public, the log keeps quiet', { skip }, async t => {
  const host = await startHost(t, { limits: { idle_days: 10, engine_idle_s: 120 }, operator: { name: 'Some One', contact: 'some@one.example' }, machine: { name: 'A Company', backup_days: 7 } });
  const { send, call, key } = await connect(t, host);
  await send('very secret name', await readFile(sample));
  const { context_id } = await call('context_create', { path: 'very secret name' });
  const answer = await fetch(host.url + '/health');
  assert.equal(answer.status, 200);
  const health = await answer.json();
  assert.deepEqual(Object.keys(health), ['ok', 'version', 'engine', 'runtime', 'uptime_s', 'sessions', 'session_limit', 'waiting', 'jobs_waiting', 'file_limit_mb', 'link_limit_mb', 'busy', 'memory_free_mb', 'disk_free_mb', 'disk_full']);
  assert.deepEqual([health.ok, health.version, health.sessions, health.session_limit, health.disk_full], [true, version, 1, 10, false]);
  const full = await startHost(t, { limits: { disk_reserve_mb: 1e9 } });
  assert.equal((await (await fetch(full.url + '/health')).json()).disk_full, true);
  const privacy = await (await fetch(host.url + '/privacy', { headers: page })).text();
  for (const words of ['10 days', 'up to 2 minutes', 'Some One', 'mailto:some@one.example', 'A Company', '7 days', 'account_delete', 'without what comes after the last dot']) assert.ok(privacy.includes(words), words);
  assert.equal((await fetch(host.url + '/', { headers: page })).status, 200);
  for (const path of ['/nothing', '/files/link', '/oauth/other', '/account/js/host/host.js', '/account/js/../../package.json', '/.well-known/x']) {
    assert.ok([401, 404].includes((await fetch(host.url + path, { headers: page })).status), path);
  }
  await fetch(host.url + '/mcp', { method: 'POST', body: '{"', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' } });
  const { port } = new URL(host.url);
  for (const path of ['//', '//[', 'http://a:b/']) {
    const [answer] = await once(request({ port, path }).end(), 'response');
    answer.resume();
    assert.equal(answer.statusCode, 404, path);
  }
  assert.deepEqual(host.log.filter(line => line.includes('"failed"')), []);
  const text = host.log.join('\n') + host.errors();
  for (const words of ['very secret', key, key.slice(4, 20), context_id, '127.0.0.1', '::1']) assert.ok(!text.includes(words), words);
});

test('a network that sends and takes slowly does not keep the others out', { skip }, async t => {
  const host = await startHost(t, { visitor_header: 'x-real-ip', limits: { connections: 12 } });
  const ask = (path, from, { headers, ...options } = {}) => {
    const asked = request(host.url + path, { agent: false, ...options, headers: { 'x-real-ip': from, ...headers } });
    t.after(() => asked.destroy());
    // after a refusal the connection may be reset.
    asked.on('error', () => {});
    return Object.assign(asked, { answer: once(asked, 'response').then(([response]) => response, () => null) });
  };
  const status = async (path, from, options) => {
    const asked = ask(path, from, options);
    asked.end();
    const { statusCode, headers } = await asked.answer;
    return [statusCode, headers['retry-after']];
  };
  const auth = { authorization: 'Bearer ' + newKey() };
  const file = bytes(8 * MiB);
  const put = (from, name) => ask('/files/' + name, from, { method: 'PUT', headers: { ...auth, 'content-length': file.length } });
  const first = put('192.0.2.1', 'first');
  first.end(file);
  assert.equal((await first.answer).statusCode, 201);
  const honest = put('192.0.2.1', 'second');
  honest.write(file.subarray(0, 1000));
  await pause(200);
  const half = i => {
    const asked = ask('/oauth/register', `2001:db8:1:${i % 5}::${i + 1}`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': 60_000 } });
    asked.write('{');
    return asked;
  };
  // simultaneous connections arrive in any order.
  const slow = [half(0)];
  await pause(200);
  for (let i = 1; i < 11; i++) slow.push(half(i));
  await pause(200);
  assert.deepEqual(await status('/health', '2001:db8:1:7::1'), [429, '10']);
  assert.deepEqual(await status('/health', '192.0.2.2'), [200, undefined]);
  assert.equal((await slow[0].answer).statusCode, 429);
  const unread = Array.from({ length: 11 }, () => ask('/files/first', '192.0.2.3', { headers: auth }));
  for (const asked of unread) asked.end();
  await Promise.all(unread.map(({ answer }) => answer));
  for (let i = 0; i < 4; i++) assert.deepEqual(await status('/health', '192.0.2.2'), [200, undefined]);
  honest.end(file.subarray(1000));
  assert.equal((await honest.answer).statusCode, 201);
});
