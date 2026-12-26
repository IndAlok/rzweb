// the stdio server keeps listening while the engine works.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { program } from './program.mjs';
import { start } from './stdio.mjs';

const { RZWEB_WASM_DIR, RZWEB_TEST_ELF: sample } = process.env;
const skip = !RZWEB_WASM_DIR || !sample;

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
  // undoing takes most of the wait. a stage that goes on to its end takes the rest of it and the undoing.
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
  // the whole search takes at least twice as long.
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
