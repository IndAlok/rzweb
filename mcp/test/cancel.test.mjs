import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { needs } from './needs.mjs';
import { program } from './program.mjs';
import { start } from './stdio.mjs';

const { RZWEB_TEST_ELF: sample } = process.env;
const skip = needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF');

test('a running stage can be stopped and is undone', { skip, timeout: 300000 }, async t => {
  const { root, client, call } = await start(t, []);
  const path = join(root, 'many');
  await writeFile(path, program(10000));
  const { context_id } = await call('context_create', { path });
  const analyze = onprogress => client.callTool({ name: 'analysis_start', arguments: { context_id, depth: 2 } }, undefined, { onprogress, timeout: 300000 });

  let stopped;
  const reply = await analyze(async ({ message }) => {
    if (message !== 'Running aaa.') return;
    await wait(200);
    stopped = performance.now();
    assert.equal((await call('analysis_cancel', { context_id })).requested, true);
  });
  const waited = performance.now() - stopped;
  const { phases, depth, cancelled, missing } = JSON.parse(reply.content[0].text);
  assert.deepEqual([phases, depth, cancelled], [['aa'], 1, true]);
  assert.match(missing, /^Still missing: functions that only calls lead to, .* \(aaa\)\.$/);
  const again = performance.now();
  assert.deepEqual(JSON.parse((await analyze()).content[0].text).phases, ['aaa']);
  const whole = performance.now() - again;
  // undoing takes most of the wait. a stage that ran to its end would take the rest and the undoing.
  assert.ok(waited + 200 < whole, `${waited} of ${whole} ms`);
});

test('a client that gives up a command frees the server and loses nothing saved', { skip, timeout: 300000 }, async t => {
  const { client, call } = await start(t, ['--allow-raw', '--allow-write']);
  const { context_id } = await call('context_create', { path: sample });
  await call('command', { context_id, command: 'CCu kept @ entry0' });
  const { currentRevisionId } = await call('context_get', { context_id });
  const long = 'afn lost @ entry0;' + Array(2000).fill('aaa').join(';');
  const started = performance.now();
  await assert.rejects(client.callTool({ name: 'command', arguments: { context_id, command: long } }, undefined, { timeout: 1500 }));
  assert.match((await call('command', { context_id, command: 'CC. @ entry0' })).output, /kept/);
  assert.ok(performance.now() - started < 20000);
  assert.equal((await call('context_get', { context_id })).currentRevisionId, currentRevisionId);
  assert.equal((await call('list_functions', { context_id, query: 'lost' })).total, 0);
});

test('what a stopped command wrote joins no other project', { skip, timeout: 300000 }, async t => {
  const { root, client, call } = await start(t, ['--allow-raw', '--allow-write']);
  await writeFile(join(root, 'other'), program(10));
  const { context_id } = await call('context_create', { path: sample });
  const other = { context_id: (await call('context_create', { path: join(root, 'other') })).context_id };
  const command = 'echo half > half.txt;' + Array(2000).fill('aaa').join(';');
  await assert.rejects(client.callTool({ name: 'command', arguments: { context_id, command } }, undefined, { timeout: 1500 }));
  const { output, written } = await call('command', { ...other, command: 'ls' });
  assert.doesNotMatch(output, /half/);
  assert.equal(written, undefined);
  assert.equal((await call('project_files', other)).total, 0);
});

test('a client that gives up a byte search frees the server', { skip, timeout: 300000 }, async t => {
  const { root, client, call } = await start(t, []);
  const path = join(root, 'blank');
  await writeFile(path, Buffer.alloc(64 << 20, 255));
  const { context_id } = await call('context_create', { path, target: { arch: 'x86', bits: 64, bigEndian: false, base: '0x0' } });
  const search = { name: 'search_file', arguments: { context_id, query: 'ff'.repeat(2048), kind: 'hex' } };
  const started = performance.now();
  await assert.rejects(client.callTool(search, undefined, { timeout: 1000 }));
  await call('context_get', { context_id });
  assert.ok(performance.now() - started < 8000);
});

test('requests that arrive before the input ends are answered, then the process ends', { skip }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-pipe-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
  const child = spawn(process.execPath, [entry], { env: { ...process.env, RZWEB_CONTEXT_DIR: root }, stdio: ['pipe', 'pipe', 'ignore'] });
  const send = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  send({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'pipe', version: '1' } } });
  send({ method: 'notifications/initialized' });
  send({ id: 1, method: 'tools/call', params: { name: 'context_create', arguments: { path: sample } } });
  send({ id: 2, method: 'tools/call', params: { name: 'context_list', arguments: {} } });
  child.stdin.end();
  let text = '';
  child.stdout.on('data', data => { text += data; });
  const [code] = await once(child, 'close');
  assert.equal(code, 0);
  assert.deepEqual(text.trim().split('\n').map(line => JSON.parse(line).id).sort(), [0, 1, 2]);
});

const stuck = { NODE_OPTIONS: '--import=' + new URL('./stuck.mjs', import.meta.url) };
const endless = Array(2000).fill('aaa').join(';');
const left = async root => (await readdir(root, { recursive: true })).filter(name => /\.write-lock|\.tmp$|\.import$/.test(name));

test('a command that does not listen to its stop ends with its thread, and the calls behind it are answered', { skip, timeout: 300000 }, async t => {
  const { root, client, call } = await start(t, ['--allow-raw', '--allow-write'], { ...stuck, TEST_STUCK: 'echo stuck' });
  const { context_id } = await call('context_create', { path: sample });
  await call('command', { context_id, command: 'CCu kept @ entry0' });
  const { currentRevisionId } = await call('context_get', { context_id });
  const started = performance.now();
  const given = client.callTool({ name: 'command', arguments: { context_id, command: 'echo stuck' } }, undefined, { timeout: 1500 });
  const behind = [call('command', { context_id, command: 'CC. @ entry0' }), call('command', { context_id, command: 'CCu later @ entry0+1' }), call('context_list')];
  await assert.rejects(given, /timed out/);
  const [comment, , { total }] = await Promise.all(behind);
  assert.ok(performance.now() - started > 10000);
  assert.match(comment.output, /kept/);
  assert.equal(total, 1);
  const { currentRevisionId: head } = await call('context_get', { context_id });
  assert.notEqual(head, currentRevisionId);
  assert.match((await call('command', { context_id, command: 'CC. @ entry0+1' })).output, /later/);
  assert.deepEqual(await left(root), []);
});

test('an analysis that does not listen to its stop is cancelled and can run again', { skip, timeout: 300000 }, async t => {
  const { root, client, call } = await start(t, ['--allow-raw'], { ...stuck, TEST_STUCK: 'aaa' });
  const { context_id } = await call('context_create', { path: sample });
  let asked;
  const reply = await client.callTool({ name: 'analysis_start', arguments: { context_id, depth: 2 } }, undefined, {
    timeout: 300000, onprogress: ({ message }) => { if (message === 'Running aaa.') asked = wait(500).then(() => call('analysis_cancel', { context_id })); },
  });
  assert.deepEqual([reply.isError, JSON.parse(reply.content[0].text)], [true, { code: 'cancelled', message: 'Stopped. The project is as it was last saved.' }]);
  assert.equal((await asked).requested, true);
  const { job, other_server } = await call('analysis_status', { context_id });
  assert.deepEqual([job, other_server], ['interrupted', undefined]);
  assert.deepEqual((await call('analysis_start', { context_id, depth: 1 })).phases, ['aa']);
  assert.deepEqual(await left(root), []);
});

async function piped(t, { env, parent } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-pipe-'));
  const args = [fileURLToPath(new URL('../dist/index.js', import.meta.url)), '--allow-raw', '--allow-write'];
  const between = `const { spawn } = require('node:child_process');
    const child = spawn(process.execPath, ${JSON.stringify(args)}, { stdio: ['pipe', 'inherit', 'ignore'] });
    process.stdin.pipe(child.stdin);
    console.error(child.pid);`;
  const child = spawn(process.execPath, parent ? ['-e', between] : args, { env: { ...process.env, RZWEB_CONTEXT_DIR: root, ...env }, stdio: ['pipe', 'pipe', parent ? 'pipe' : 'ignore'] });
  const closed = once(child, 'close');
  const pid = parent ? Number((await once(child.stderr, 'data'))[0]) : child.pid;
  t.after(async () => {
    try { process.kill(pid, 'SIGKILL'); } catch { /* it has ended. */ }
    child.kill('SIGKILL');
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const answers = new Map();
  const waiting = new Map();
  createInterface(child.stdout).on('line', line => {
    const message = JSON.parse(line);
    answers.set(message.id, message.result);
    waiting.get(message.id)?.(message.result);
  });
  const send = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  const call = (id, name, args) => new Promise(resolve => {
    waiting.set(id, result => resolve(JSON.parse(result.content[0].text)));
    send({ id, method: 'tools/call', params: { name, arguments: args } });
  });
  send({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'pipe', version: '1' } } });
  send({ method: 'notifications/initialized' });
  const { context_id } = await call(1, 'context_create', { path: sample });
  const runs = () => { try { return process.kill(pid, 0); } catch { return false; } };
  const ended = async ms => {
    const until = performance.now() + ms;
    while (runs() && performance.now() < until) await wait(100);
    if (runs()) return false;
    if (!parent) await closed;
    return true;
  };
  return { root, child, call, context_id, answers, runs, ended };
}

test('a server whose client is gone ends in the middle of a command', { skip, timeout: 300000 }, async t => {
  const { root, child, call, context_id, runs, ended } = await piped(t, { parent: true });
  void call(2, 'command', { context_id, command: endless });
  await wait(1500);
  assert.ok(runs());
  child.kill('SIGKILL');
  assert.ok(await ended(9000), 'it still runs');
  assert.deepEqual(await left(root), []);
});

test('a server whose output nobody holds any more ends in the middle of a command', { skip: skip || (process.platform === 'win32' && 'windows does not tell'), timeout: 300000 }, async t => {
  const { root, child, call, context_id, ended } = await piped(t);
  void call(2, 'command', { context_id, command: endless });
  await wait(1500);
  child.stdin.end();
  child.stdout.destroy();
  assert.ok(await ended(9000), 'it still runs');
  assert.deepEqual([child.exitCode, await left(root)], [0, []]);
});

test('a client that is gone does not wait for a command that does not listen', { skip, timeout: 300000 }, async t => {
  const { root, child, call, context_id, ended } = await piped(t, { parent: true, env: { ...stuck, TEST_STUCK: 'echo stuck' } });
  void call(2, 'command', { context_id, command: 'echo stuck' });
  await wait(1500);
  child.kill('SIGKILL');
  assert.ok(await ended(20000), 'it still runs');
  assert.deepEqual(await left(root), []);
});

test('whoever closes only the input gets every answer, for ten minutes', { skip, timeout: 300000 }, async t => {
  for (const [command, env] of [[endless, stuck], ['echo stuck', { ...stuck, TEST_STUCK: 'echo stuck' }]]) {
    const { root, child, call, context_id, answers, ended } = await piped(t, { env });
    void call(2, 'command', { context_id, command });
    void call(3, 'command', { context_id, command: 'echo behind' });
    child.stdin.end();
    assert.ok(await ended(25000), 'it still runs');
    assert.equal(child.exitCode, 0);
    for (const id of [2, 3]) assert.equal(JSON.parse(answers.get(id)?.content[0].text ?? '{}').code, 'cancelled', `${command.slice(0, 20)} ${id}`);
    assert.deepEqual(await left(root), []);
  }
});
