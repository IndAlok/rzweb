import assert from 'node:assert/strict';
import { ChildProcess, execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { promisify } from 'node:util';
import { readConfig } from '../dist/host/config.js';
import { Engines } from '../dist/host/engines.js';
import { AccountFiles } from '../dist/host/space.js';
import { connect, modern, startHost } from './host.mjs';
import { needs } from './needs.mjs';
import { program } from './program.mjs';

const { RZWEB_WASM_DIR, RZWEB_OLDER_WASM_DIR, RZWEB_TEST_ELF: sample } = process.env;
const skip = needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF') || process.platform !== 'linux' && 'this needs linux';
const run = promisify(execFile);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

const childrenOf = async pid => (await readFile(`/proc/${pid}/task/${pid}/children`, 'utf8')).trim().split(' ').filter(Boolean).map(Number);
const enginesOf = host => childrenOf(host.child.pid);
// cpu time in hundredths of a second, 0 once ended.
const usedBy = async pid => {
  const fields = (await readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '')).split(') ')[1]?.split(' ') ?? [];
  return Number(fields[11] ?? 0) + Number(fields[12] ?? 0);
};

async function until(probe, what, limit = 60_000) {
  for (const end = Date.now() + limit; Date.now() < end; await pause(50)) {
    const value = await probe();
    if (value) return value;
  }
  throw new Error('no ' + what);
}

async function atWork(pid, send) {
  const before = await usedBy(pid);
  const answer = send();
  await until(async () => await usedBy(pid) > before + 50, 'engine at work');
  return { answer };
}

async function working(t, host, { rights, file = sample, from } = {}) {
  const account = await connect(t, host, { from });
  await account.send('sample', await readFile(file));
  if (rights) assert.equal((await account.web('/account', { method: 'PATCH', body: JSON.stringify(rights) })).status, 200);
  const { context_id } = await account.call('context_create', { path: 'sample' });
  return { ...account, context_id };
}

const commented = async ({ call, context_id }, text) => (await call('search_records', { context_id, domain: 'comments', query: text })).total > 0;

const endless = Array(200_000).fill('aaa').join(';');

test('a call that needs too much time or memory ends, and nobody else feels it', { skip }, async t => {
  const host = await startHost(t, { limits: { call_cpu_s: 4 } });
  const everything = { write: true, commands: true };
  const [bad, good] = await Promise.all([working(t, host, { rights: everything }), working(t, host, { rights: everything })]);
  await bad.call('set_comment', { context_id: bad.context_id, address: '0x1000', text: 'before' });
  const begun = Date.now();
  const long = bad.call('command', { context_id: bad.context_id, command: endless }, 'over-limit');
  for (let at = 0; at < 5; at++) assert.ok((await good.call('binary_info', { context_id: good.context_id })).bin);
  assert.match((await long).message, /more time than the server gives.*as it was last saved/);
  assert.ok(Date.now() - begun < 120_000);
  assert.equal(await commented(bad, 'before'), true);
});

test('the memory of a program beside the engine counts for its account', { skip }, async t => {
  const { later = {} } = JSON.parse(await readFile(join(RZWEB_WASM_DIR, 'manifest.json'), 'utf8'));
  if (!later['plugins/retdec.wasm']) return t.skip('this engine has no program with memory of its own');
  const withLimit = async engine_mb => {
    const { call, context_id } = await working(t, await startHost(t, { limits: { engine_mb } }), { rights: { write: true, commands: true } });
    const run = (command, code) => call('command', { context_id, command }, code);
    await run('af @ main');
    return run;
  };
  const run = await withLimit(120);
  assert.match((await run('pdz @ main', 'over-limit')).message, /more memory than the server gives to one account/);
  assert.match((await run('%v 1+1')).output, /0x2/);
  assert.match((await (await withLimit(200))('pdz @ main')).output, /main\(/);
});

test('an analysis past a limit names it beside the steps that it saved', { skip }, async t => {
  const large = program(40000);
  const analyzed = async limits => {
    const host = await startHost(t, { limits });
    const { send, call } = await connect(t, host);
    await send('large', large);
    const { context_id } = await call('context_create', { path: 'large' });
    return { call, context_id };
  };
  const whole = await analyzed({});
  const [first, ...rest] = (await whole.call('analysis_start', { context_id: whole.context_id, depth: 3 })).steps.map(step => step.milliseconds / 1000);
  // aims between the first and the last stage on any machine.
  const middle = Math.round(first + rest.reduce((sum, time) => sum + time) / 2);
  for (const limits of [{ call_cpu_s: middle }, { call_wait_s: middle }]) {
    const { call, context_id } = await analyzed(limits);
    const { phases, depth, limit, cancelled, message, missing } = await call('analysis_start', { context_id, depth: 3 });
    const which = JSON.stringify(limits);
    assert.ok(phases.length === 1 || phases.length === 2, which + ': ' + phases);
    assert.deepEqual({ phases, depth, limit, cancelled }, { phases: ['aa', 'aaa'].slice(0, depth), depth: phases.length, limit: 'time', cancelled: false }, which);
    assert.match(message, /more time than the server gives to one call.*finished steps were saved/);
    assert.match(missing, /aaa/);
    assert.equal((await call('analysis_status', { context_id })).depth, depth);
  }
});

test('an engine that dies takes nobody with it', { skip }, async t => {
  const host = await startHost(t);
  const everything = { write: true, commands: true };
  const one = await working(t, host, { rights: everything });
  const [pid] = await enginesOf(host);
  const two = await working(t, host, { rights: everything });
  await one.call('set_comment', { context_id: one.context_id, address: '0x1000', text: 'kept' });
  const { answer } = await atWork(pid, () => one.call('command', { context_id: one.context_id, command: endless }, 'failed'));
  process.kill(pid, 'SIGKILL');
  assert.match((await answer).message, /ended while it worked/);
  assert.ok((await two.call('binary_info', { context_id: two.context_id })).bin);
  assert.equal(await commented(one, 'kept'), true);
  assert.equal((await enginesOf(host)).length, 2);
});

test('a version of the server that lies behind a link can open files', { skip }, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'rzweb-linked-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await symlink(dirname(RZWEB_WASM_DIR), join(folder, 'current'));
  const { call, context_id } = await working(t, await startHost(t, {}, { env: { RZWEB_WASM_DIR: join(folder, 'current', basename(RZWEB_WASM_DIR)) } }));
  assert.ok((await call('binary_info', { context_id })).bin);
});

test('what a killed engine held is free again, also when another process has its number', { skip }, async t => {
  const host = await startHost(t, { limits: { engine_idle_s: 1 } });
  const { call, context_id } = await working(t, host, { rights: { write: true, commands: false } });
  await until(async () => !(await enginesOf(host)).length, 'end of the idle engine', 20_000);
  const [account] = await readdir(join(host.store, 'accounts'));
  const lock = join(host.store, 'accounts', account, 'library/.write-lock');
  await mkdir(lock);
  await writeFile(join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, host: hostname(), token: '00000000-0000-4000-8000-000000000000' }));
  await call('set_comment', { context_id, address: '0x1000', text: 'saved' });
});

test('sessions and projects outlive a restart, also one without a goodbye', { skip }, async t => {
  const host = await startHost(t);
  const { key, context_id, call, transport } = await working(t, host, { rights: { write: true, commands: true } });
  await call('set_comment', { context_id, address: '0x1000', text: 'first' });
  const session = transport.sessionId;
  const saves = Promise.all(Array.from({ length: 6 }, (_, at) => call('set_comment', { context_id, address: '0x' + (0x1010 + at).toString(16), text: 'c' + at }).catch(() => null)));
  await pause(700);
  const engines = await enginesOf(host);
  host.child.kill('SIGKILL');
  await host.ended;
  await saves;
  await until(async () => (await Promise.all(engines.map(pid => readFile(`/proc/${pid}/stat`).then(() => false, () => true)))).every(Boolean), 'end of the engines');

  const again = await startHost(t, {}, { store: host.store });
  const ask = (id, method, params) => fetch(again.url + '/mcp', {
    method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25', 'mcp-session-id': id },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  assert.equal((await ask(session, 'tools/list')).status, 200);
  assert.equal((await ask(session.slice(0, -1) + (session.endsWith('A') ? 'B' : 'A'), 'tools/list')).status, 404);
  const { call: later } = await connect(t, again, { key });
  assert.equal(await commented({ call: later, context_id }, 'first'), true);
  assert.equal((await readdir(host.store, { recursive: true })).filter(name => name.endsWith('.tmp')).length <= 2, true);

  const running = later('analysis_start', { context_id, depth: 2 });
  await pause(500);
  again.child.kill('SIGTERM');
  assert.equal((await running).status, 'idle');
  const [code] = await again.ended;
  assert.equal(code, 0);
});

test('what an account saved opens after the server got a newer engine', { skip: skip || needs('RZWEB_OLDER_WASM_DIR') }, async t => {
  const before = await startHost(t, {}, { env: { RZWEB_WASM_DIR: RZWEB_OLDER_WASM_DIR } });
  const { key, context_id, call } = await working(t, before, { rights: { write: true, commands: true } });
  await call('analysis_start', { context_id, depth: 1 });
  const { items } = await call('list_functions', { context_id });
  await call('rename_function', { context_id, address: items[0].address, name: 'named_before' });
  await call('set_comment', { context_id, address: '0x1000', text: 'first' });
  before.child.kill('SIGTERM');
  await before.ended;

  const after = await startHost(t, {}, { store: before.store });
  const { call: later } = await connect(t, after, { key });
  assert.equal(await commented({ call: later, context_id }, 'first'), true);
  const now = (await later('list_functions', { context_id })).items;
  assert.equal(now.length, items.length);
  assert.ok(now.some(({ address, name }) => address === items[0].address && name === 'named_before'));
});

test('more accounts than places take turns, and are told when it takes too long', { skip }, async t => {
  const host = await startHost(t, { limits: { engines: 1, engine_hold_s: 1, line_s: 4 } });
  const one = await working(t, host, { rights: { write: true, commands: true } });
  const two = await connect(t, host);
  await two.send('sample', await readFile(sample));
  const seen = [];
  const { context_id } = await two.call('context_create', { path: 'sample' }, false, { onprogress: ({ message }) => seen.push(message) });
  assert.match(seen[0], /All places of the server are in use\. 0 other accounts/);
  assert.equal((await enginesOf(host)).length, 1);
  assert.ok((await one.call('binary_info', { context_id: one.context_id })).bin);
  const stop = new AbortController();
  const long = one.client.callTool({ name: 'command', arguments: { context_id: one.context_id, command: endless } }, undefined, { signal: stop.signal, timeout: 120_000 }).catch(() => 'stopped');
  await pause(800);
  const refused = await two.call('binary_info', { context_id }, 'busy');
  assert.match(refused.message, /All 1 places of this server are in use/);
  const health = await (await fetch(host.url + '/health')).json();
  assert.deepEqual([health.sessions, health.session_limit], [1, 1]);
  stop.abort();
  assert.equal(await long, 'stopped');
  assert.ok((await two.call('binary_info', { context_id })).bin);
});

test('an account that never pauses gives its place to those who wait', { skip }, async t => {
  const host = await startHost(t, { limits: { engines: 1, engine_turn_s: 3, line_s: 40 } });
  const one = await working(t, host);
  let going = true;
  let answered = 0;
  const crowd = Array.from({ length: 4 }, async () => {
    for (; going; answered++) assert.ok((await one.call('binary_info', { context_id: one.context_id })).bin);
  });
  const two = await connect(t, host);
  await two.send('sample', await readFile(sample));
  const { context_id } = await two.call('context_create', { path: 'sample' });
  const before = answered;
  assert.ok((await two.call('binary_info', { context_id })).bin);
  await until(() => answered > before + 4, 'answer for the first account');
  going = false;
  await Promise.all(crowd);
});

test('a long call runs on alone, and ends when somebody waits', { skip }, async t => {
  const host = await startHost(t, { limits: { engines: 1, engine_turn_s: 2, line_s: 40 } });
  const one = await working(t, host, { rights: { write: true, commands: true } });
  await one.call('set_comment', { context_id: one.context_id, address: '0x1000', text: 'kept' });
  let ended = false;
  const long = one.call('command', { context_id: one.context_id, command: endless }, 'over-limit').finally(() => { ended = true; });
  await pause(9000);
  assert.equal(ended, false);
  const two = await connect(t, host);
  await two.send('sample', await readFile(sample));
  await two.call('context_create', { path: 'sample' });
  assert.match((await long).message, /[Oo]thers wait for a place.*as it was last saved/);
  assert.equal(await commented(one, 'kept'), true);
});

test('a free place goes to the network that has the fewest', { skip }, async t => {
  const host = await startHost(t, { visitor_header: 'x-real-ip', limits: { engines: 2, engine_turn_s: 6, line_s: 60 } });
  const crowd = await Promise.all([1, 2, 3].map(() => connect(t, host, { from: '192.0.2.1' })));
  const other = await connect(t, host, { from: '192.0.2.2' });
  for (const { send, web } of [...crowd, other]) {
    await send('sample', await readFile(sample));
    await web('/account', { method: 'PATCH', body: JSON.stringify({ write: true, commands: true }) });
  }
  const order = [];
  const work = async ({ call }, name) => {
    const { context_id } = await call('context_create', { path: 'sample' });
    order.push(name);
    await call('command', { context_id, command: endless }, 'over-limit');
  };
  const works = [work(crowd[0], 'first')];
  await until(() => order.length === 1, 'the first at work');
  await pause(6000);
  works.push(work(crowd[1], 'second'));
  await until(() => order.length === 2, 'the second at work');
  works.push(work(crowd[2], 'third').catch(() => null));
  await until(async () => (await (await fetch(host.url + '/health')).json()).waiting === 1, 'one who waits');
  const { context_id } = await other.call('context_create', { path: 'sample' });
  order.push('other');
  assert.ok((await other.call('binary_info', { context_id })).bin);
  await until(() => order.length === 4, 'place for the third');
  assert.deepEqual(order, ['first', 'second', 'other', 'third']);
});

test('one account has a limit of open calls', { skip }, async t => {
  const host = await startHost(t, { limits: { calls_per_account: 3 } });
  const { client, context_id, call } = await working(t, host, { rights: { write: false, commands: true } });
  const stop = new AbortController();
  const calls = Array.from({ length: 3 }, () => client.callTool({ name: 'command', arguments: { context_id, command: endless } }, undefined, { signal: stop.signal, timeout: 120_000 }).catch(() => 'stopped'));
  await pause(1000);
  assert.match((await call('binary_info', { context_id }, 'busy')).message, /3 calls of this account/);
  assert.ok((await client.listTools()).tools.length);
  assert.equal((await call('file_list')).files.length, 1);
  stop.abort();
  assert.deepEqual(await Promise.all(calls), ['stopped', 'stopped', 'stopped']);
  assert.ok((await call('binary_info', { context_id })).bin);
});

test('a client can stop its call, in both generations of the protocol', { skip }, async t => {
  const host = await startHost(t);
  const { key, client, context_id, call } = await working(t, host, { rights: { write: false, commands: true } });
  const command = { name: 'command', arguments: { context_id, command: endless } };
  const cpu = async () => usedBy((await enginesOf(host))[0]);
  const quiet = async () => until(async () => {
    const before = await cpu();
    await pause(400);
    return await cpu() - before < 8;
  }, 'quiet engine', 30_000);
  const older = new AbortController();
  const first = client.callTool(command, undefined, { signal: older.signal, timeout: 120_000 }).catch(() => 'stopped');
  await pause(1000);
  older.abort();
  assert.equal(await first, 'stopped');
  await quiet();
  const newer = new AbortController();
  const second = modern(host, key)('tools/call', command, { signal: newer.signal }).catch(() => 'stopped');
  await pause(1500);
  newer.abort();
  assert.equal(await second, 'stopped');
  await quiet();
  assert.ok((await call('binary_info', { context_id })).bin);
});

// the server's engines never hear that a call was given up.
const script = text => 'data:text/javascript,' + encodeURIComponent(text);
const deaf = script(`
  import processes from 'node:child_process';
  import { syncBuiltinESMExports } from 'node:module';
  const { fork } = processes;
  const engine = ${JSON.stringify(script(`
    import { isMainThread } from 'node:worker_threads';
    if (!isMainThread) Atomics.load = () => 0;
  `))};
  processes.fork = (file, args, options) => fork(file, args, { ...options, execArgv: [...options.execArgv, '--import', engine] });
  syncBuiltinESMExports();
`);

test('a call that does not listen to its stop holds up nobody, and those behind it are answered', { skip }, async t => {
  const host = await startHost(t, {}, { args: ['--import', deaf] });
  const everything = { write: true, commands: true };
  const one = await working(t, host, { rights: everything });
  await one.call('set_comment', { context_id: one.context_id, address: '0x1000', text: 'kept' });
  const stop = new AbortController();
  const [pid] = await enginesOf(host);
  const { answer: given } = await atWork(pid, () => one.client.callTool({ name: 'command', arguments: { context_id: one.context_id, command: endless } }, undefined, { signal: stop.signal, timeout: 120_000 }).catch(() => 'stopped'));
  const behind = [
    one.call('set_comment', { context_id: one.context_id, address: '0x1010', text: 'behind' }),
    one.call('command', { context_id: one.context_id, command: 'echo alive' }),
  ];
  stop.abort();
  assert.equal(await given, 'stopped');
  assert.equal((await Promise.all(behind))[1].output, 'alive\n');
  assert.ok(!(await enginesOf(host)).includes(pid));
  assert.deepEqual([await commented(one, 'kept'), await commented(one, 'behind')], [true, true]);
});

test('a call that only waited does not fail with the one before it', { skip }, async t => {
  const host = await startHost(t);
  const everything = { write: true, commands: true };
  const one = await working(t, host, { rights: everything });
  const [pid] = await enginesOf(host);
  const { answer: first } = await atWork(pid, () => one.call('command', { context_id: one.context_id, command: endless }, 'failed'));
  const second = one.call('set_comment', { context_id: one.context_id, address: '0x1000', text: 'second' });
  await pause(500);
  process.kill(pid, 'SIGKILL');
  assert.match((await first).message, /ended while it worked/);
  await second;
  assert.equal(await commented(one, 'second'), true);
});

async function bareEngines(t, name, bytes) {
  const folder = await mkdtemp(join(tmpdir(), 'rzweb-bare-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const { engines: limits, engine, space: room } = readConfig();
  const engines = new Engines(limits, () => ({ address: 'http://localhost', idleDays: 1 }), engine);
  t.after(() => engines.close(0));
  const space = { ...room, folder, key: randomBytes(32) };
  await new AccountFiles(space).put(name, bytes.length, Readable.from([bytes]));
  const account = { id: 'a', space, visitor: '', rights: { write: true, raw: false } };
  const call = async (name, args) => {
    const { content: [answer] } = await engines.call(account, { name, arguments: args }, { signal: new AbortController().signal, progress() {} });
    return JSON.parse(answer.text);
  };
  return { limits, call };
}

test('an answer that is complete stays one when the time ended before it', { skip }, async t => {
  const texts = Array.from({ length: 300 }, (_, at) => 'text' + at).join('\0');
  const { limits, call } = await bareEngines(t, 'texts', Buffer.from(texts));
  const { context_id } = await call('context_create', { path: 'texts' });
  const page = { context_id, contains: 'text', limit: 2 };
  const first = await call('list_strings', page);
  // a call's time ends when its work is done or its answer is here, read or not.
  limits.callWait = 1234;
  let end;
  const { setTimeout: later } = globalThis;
  t.mock.method(globalThis, 'setTimeout', (run, wait, ...rest) => {
    if (wait === limits.callWait * 1000) end = run;
    return later(run, wait, ...rest);
  });
  const { emit } = ChildProcess.prototype;
  let moment;
  t.mock.method(ChildProcess.prototype, 'emit', function (name, message, ...rest) {
    if (name === 'message' && moment?.(message)) {
      moment = undefined;
      end();
    }
    return emit.call(this, name, message, ...rest);
  });
  for (const next of [message => 'running' in message && message.running === undefined, message => message.result]) {
    moment = next;
    assert.deepEqual(await call('list_strings', page), first);
    assert.equal(moment, undefined);
  }
});

test('a stage that ends for want of memory names the limit and what was saved', { skip }, async t => {
  const { call } = await bareEngines(t, 'code', program(40));
  const { context_id } = await call('context_create', { path: 'code' });
  const { emit } = ChildProcess.prototype;
  t.mock.method(ChildProcess.prototype, 'emit', function (name, message, ...rest) {
    if (name !== 'message' || !message.result) return emit.call(this, name, message, ...rest);
    emit.call(this, name, { over: 'memory' });
    const text = JSON.stringify({ code: 'failed', message: 'aaa failed: out of memory. The results of aa were saved.' });
    return emit.call(this, name, { ...message, result: { isError: true, content: [{ type: 'text', text }] } }, ...rest);
  });
  const { code, message } = await call('analysis_start', { context_id, depth: 2 });
  assert.equal(code, 'over-limit');
  assert.match(message, /memory.* The results of aa were saved\.$/);
});

test('no engine starts for an account while it is deleted', { skip }, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'rzweb-shut-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const { engines: limits, engine, space } = readConfig();
  const engines = new Engines(limits, () => ({ address: 'http://localhost', idleDays: 1 }), engine);
  t.after(() => engines.close(0));
  const account = { id: 'a', space: { ...space, folder, key: randomBytes(32) }, visitor: '', rights: { write: true, raw: false } };
  const list = async () => {
    const { content: [answer] } = await engines.call(account, { name: 'context_list', arguments: {} }, { signal: new AbortController().signal, progress() {} });
    return JSON.parse(answer.text);
  };
  assert.deepEqual((await list()).items, []);
  assert.equal(await engines.without('a', async () => {
    assert.equal(engines.state.running, 0);
    return (await list()).code;
  }), 'unavailable');
  assert.deepEqual((await list()).items, []);
});

test('an engine ends after a while without calls', { skip }, async t => {
  const host = await startHost(t, { limits: { engine_idle_s: 2 } });
  const { context_id, call } = await working(t, host);
  assert.equal((await enginesOf(host)).length, 1);
  await until(async () => !(await enginesOf(host)).length, 'end of the idle engine', 20_000);
  assert.ok((await call('binary_info', { context_id })).bin);
});

test('an engine process sees its own folder and nothing else', { skip }, async t => {
  const host = await startHost(t);
  const one = await working(t, host);
  const [pid] = await enginesOf(host);
  const two = await connect(t, host);
  await two.send('other', 'x');
  const [command, ...args] = (await readFile(`/proc/${pid}/cmdline`, 'utf8')).split('\0').filter(Boolean);
  const environment = (await readFile(`/proc/${pid}/environ`, 'utf8')).split('\0').filter(Boolean).map(row => row.split('=')[0]);
  assert.deepEqual(environment.filter(name => !['RZWEB_WASM_DIR', 'RZWEB_MANIFEST_SHA256', 'NODE_CHANNEL_FD', 'NODE_CHANNEL_SERIALIZATION_MODE'].includes(name)), []);
  assert.ok(!args.join(' ').includes(one.key));
  const flags = args.filter(row => row.startsWith('--') && row !== '--expose-gc');
  const folder = flags.find(row => row.startsWith('--allow-fs-write=')).split('=')[1];
  const neighbour = (await readdir(join(host.store, 'accounts'))).map(name => join(host.store, 'accounts', name)).find(name => name !== folder);
  const probe = `
    const fs = require('fs'); const out = {};
    const attempt = (name, task) => { try { task(); out[name] = 'ok'; } catch (error) { out[name] = error.code; } };
    attempt('own', () => { fs.writeFileSync(${JSON.stringify(join(folder, 'probe'))}, 'x'); fs.rmSync(${JSON.stringify(join(folder, 'probe'))}); });
    attempt('neighbour', () => fs.readdirSync(${JSON.stringify(neighbour)}));
    attempt('secret', () => fs.readFileSync(${JSON.stringify(join(host.store, 'secret'))}));
    attempt('passwd', () => fs.readFileSync('/etc/passwd'));
    attempt('code', () => fs.writeFileSync(${JSON.stringify(join(host.store, '../x'))}, 'x'));
    require('net').connect(9, '127.0.0.1').on('error', error => { out.network = error.code; });
    attempt('shell', () => require('child_process').execSync('id'));
    process.on('exit', () => console.log(JSON.stringify(out)));`;
  const { stdout } = await run(command, [...flags, '-e', probe]);
  const { network, ...rest } = JSON.parse(stdout);
  // before node 25 only the server's unit keeps an engine off the network.
  if (process.allowedNodeEnvironmentFlags.has('--allow-net')) assert.equal(network, 'ERR_ACCESS_DENIED');
  assert.deepEqual(rest, { own: 'ok', neighbour: 'ERR_ACCESS_DENIED', secret: 'ERR_ACCESS_DENIED', passwd: 'ERR_ACCESS_DENIED', code: 'ERR_ACCESS_DENIED', shell: 'ERR_ACCESS_DENIED' });
});

test('the server opens no connection of its own', { skip }, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'rzweb-guard-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const log = join(folder, 'network');
  const guard = new URL('./no-network.mjs', import.meta.url).href;
  const host = await startHost(t, {}, { args: ['--import', guard], env: { RZWEB_NETWORK_LOG: log, RZWEB_NETWORK_LISTEN: '1' } });
  const { context_id, call } = await working(t, host);
  await call('analysis_start', { context_id, depth: 1 });
  const { client_id } = await (await fetch(host.url + '/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"redirect_uris":["https://app.example/x"]}' })).json();
  assert.ok(client_id);
  assert.equal(host.errors(), '');
  assert.equal(await readFile(log, 'utf8'), 'guarded\n');
});
