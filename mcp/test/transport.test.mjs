import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { withLibraryLock } from '../dist/libraryLock.js';
import { holderOf } from '../dist/localHttp.js';

const { RZWEB_WASM_DIR, RZWEB_TEST_ELF: sample } = process.env;
const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));

async function serve(t, ...flags) {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-http-'));
  const child = spawn(process.execPath, [entry, '--http', '0', ...flags], {
    env: { ...process.env, RZWEB_CONTEXT_DIR: root }, stdio: ['ignore', 'ignore', 'pipe'],
  });
  t.after(async () => {
    child.kill();
    if (child.exitCode === null) await once(child, 'exit');
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  let text = '';
  for await (const chunk of child.stderr) {
    text += chunk;
    const address = text.match(/http:\S+/)?.[0];
    if (address) return new URL(address);
  }
  throw new Error('The server did not start: ' + text);
}

const initialize = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });

async function post(url, headers, body = initialize, path = url.pathname) {
  const req = request({ host: '127.0.0.1', port: url.port, path, method: 'POST', headers: {
    'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers } });
  req.end(body);
  const [res] = await once(req, 'response');
  res.resume();
  await once(res, 'end');
  return res.statusCode;
}

test('the holder of a connection is read from the table of the system', () => {
  const row = (near, far, uid, inode) => `   1: 0100007F:${near} 0100007F:${far} 01 00000000:00000000 00:00000000 00000000  ${uid}        0 ${inode} 1 0 20 4 30 10 -1`;
  const table = ['  sl  local_address rem_address   st', row('2254', 'C350', 1000, 7), row('C350', '2254', 1001, 8), row('C351', '2254', 0, 0),
    row('C353', '2254', 1002, 9).replaceAll('0100007F', '0000000000000000FFFF00000100007F')].join('\n');
  assert.equal(holderOf(table, 0xc350, 0x2254), 1001);
  assert.equal(holderOf(table, 0xc353, 0x2254), 1002);
  // a connection that its program has left belongs to nobody, not to root.
  assert.equal(holderOf(table, 0xc351, 0x2254), undefined);
  assert.equal(holderOf(table, 0xc352, 0x2254), undefined);
});

// needs a second user, which the machines of the checks have.
const other = process.platform === 'linux' && process.getuid() !== 0 && spawnSync('sudo', ['-n', '-u', 'nobody', 'true']).status === 0;
test('http refuses another user of the computer', { skip: !other }, async t => {
  const url = await serve(t);
  const ask = (...before) => {
    const [command, ...args] = [...before, 'curl', '-s', '-H', 'Content-Type: application/json', '-H', 'Accept: application/json, text/event-stream', '-d', initialize, url.href];
    return spawnSync(command, args, { encoding: 'utf8' }).stdout;
  };
  assert.match(ask('sudo', '-n', '-u', 'nobody'), /only answers to the user who started it/);
  assert.match(ask(), /serverInfo/);
});

test('http answers local clients and refuses names a website could use', async t => {
  const url = await serve(t);
  const refused = [{ Host: 'evil.example:' + url.port }, { Origin: 'http://evil.example' }, { Origin: 'null' }];
  for (const headers of refused) assert.equal(await post(url, headers), 403, JSON.stringify(headers));
  assert.equal(await post(url, {}, initialize, '/mcpx'), 404);
  assert.equal(await post(url, {}, '{'), 400);
  // the server hangs up before it has read such a body, so only its length is sent.
  assert.equal(await post(url, { 'Content-Length': 5 << 20 }, ' '), 413);
  const client = new Client({ name: 'http', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(url));
  assert.ok((await client.listTools()).tools.length);
  assert.equal(JSON.parse((await client.callTool({ name: 'context_list', arguments: {} })).content[0].text).total, 0);
  await client.close();
});

const context = async (client, args = {}) => JSON.parse((await client.callTool({ name: 'context_list', arguments: args })).content[0].text);

test('http serves clients beside each other, and one that comes back', async t => {
  const url = await serve(t);
  const connect = async () => {
    const client = new Client({ name: 'http', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(url));
    return client;
  };
  const [first, second] = [await connect(), await connect()];
  // both count their requests from the same number.
  const limits = await Promise.all([first, second, first, second].map(async (client, i) => (await context(client, { limit: i + 1 })).limit));
  assert.deepEqual(limits, [1, 2, 3, 4]);
  await first.close();
  assert.equal((await context(second)).total, 0);
  const again = await connect();
  assert.equal((await context(again)).total, 0);
  assert.equal((await again.listPrompts()).prompts.length, 3);
  assert.match(again.getInstructions(), /opens no connection/);
  await Promise.all([second.close(), again.close()]);
});

test('http tells the progress of a call and stops one that its client gave up', { skip: !RZWEB_WASM_DIR || !sample, timeout: 300000 }, async t => {
  const url = await serve(t, '--allow-raw');
  const [client, other] = [new Client({ name: 'http', version: '1' }), new Client({ name: 'http', version: '1' })];
  await client.connect(new StreamableHTTPClientTransport(url));
  await other.connect(new StreamableHTTPClientTransport(url));
  const { context_id } = JSON.parse((await client.callTool({ name: 'context_create', arguments: { path: sample } })).content[0].text);
  const told = [];
  await client.callTool({ name: 'analysis_start', arguments: { context_id, depth: 1 } }, undefined, { onprogress: ({ message }) => told.push(message) });
  assert.ok(told.includes('Running aa.'), told.join());
  const started = performance.now();
  const command = Array(2000).fill('aaa').join(';');
  await assert.rejects(client.callTool({ name: 'command', arguments: { context_id, command } }, undefined, { timeout: 1500 }), /timed out/);
  assert.ok(JSON.parse((await other.callTool({ name: 'list_functions', arguments: { context_id } })).content[0].text).total);
  assert.ok(performance.now() - started < 20000);
  await Promise.all([client.close(), other.close()]);
});

test('a call without its params is refused, and the next one is answered', async t => {
  const child = spawn(process.execPath, [entry], { stdio: ['pipe', 'pipe', 'ignore'] });
  t.after(() => child.kill());
  const lines = createInterface(child.stdout)[Symbol.asyncIterator]();
  const ask = async message => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    return JSON.parse((await lines.next()).value);
  };
  await ask(JSON.parse(initialize));
  assert.match((await ask({ id: 2, method: 'tools/call' })).error.message, /params/);
  assert.deepEqual(await ask({ id: 3, method: 'ping' }), { jsonrpc: '2.0', id: 3, result: {} });
});

test('an unusable http port is an error, not a silent stdio server', async () => {
  const child = spawn(process.execPath, [entry, '--http', '70000'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const [code] = await once(child, 'exit');
  assert.equal(code, 1);
});

test('a lock left by a reused pid is reclaimed and a foreign one is explained', async t => {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-lock-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const lock = join(root, '.write-lock');
  const plant = async owner => {
    await mkdir(lock);
    await writeFile(join(lock, 'owner.json'), JSON.stringify({ token: crypto.randomUUID(), ...owner }));
  };
  if (process.platform === 'linux') {
    await plant({ pid: process.pid, host: hostname(), started: '1' });
    assert.equal(await withLibraryLock(root, async () => 'ran', 2000), 'ran');
    assert.deepEqual(await readdir(root), []);
  }
  await plant({ pid: 12345, host: 'elsewhere' });
  await assert.rejects(withLibraryLock(root, async () => {}, 100), error =>
    error.message.includes('process 12345 on elsewhere') && error.message.includes(lock));
});
