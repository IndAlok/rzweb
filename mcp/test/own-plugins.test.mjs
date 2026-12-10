import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { needs } from './needs.mjs';
import { endless, fromKit } from './plugin-kit.mjs';
import { start } from './stdio.mjs';

const { RZWEB_WASM_DIR, RZWEB_TEST_ELF: sample } = process.env;
const entry = process.env.RZWEB_MCP_SERVER ?? fileURLToPath(new URL('../dist/index.js', import.meta.url));

async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-plugins-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  return root;
}

test('a wrong --plugin ends the start and says why', async t => {
  const root = await folder(t);
  await writeFile(join(root, 'notes.txt'), '');
  for (const [flags, reason] of [
    [['--plugin'], /--plugin needs the path of a file/],
    [['--plugin', join(root, 'notes.txt')], /notes\.txt is no plugin/],
    [['--plugin', join(root, 'none.so')], /none\.so cannot be read \(ENOENT\)/],
    [['--plugin', join(root, 'a.so'), '--plugin', join(root, 'b', 'a.so')], /a\.so/],
    [['--tab', 'https://rzweb.example/', '--plugin', 'a.so'], /--plugin cannot be used with --tab/],
  ]) {
    const { status, stderr } = spawnSync(process.execPath, [entry, ...flags], { encoding: 'utf8', input: '', timeout: 60000 });
    assert.equal(status, 1, stderr);
    assert.match(stderr, reason);
  }
});

test('a refused plugin has its reason in runtime_info, and files open without it', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF') }, async t => {
  const root = await folder(t);
  await writeFile(join(root, 'native.so'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]));
  const { call } = await start(t, ['--plugin', join(root, 'native.so')]);
  assert.match((await call('runtime_info')).ownPlugins[0].reason, /first file/);
  await call('context_create', { path: sample });
  const [{ name, loaded, reason }] = (await call('runtime_info')).ownPlugins;
  assert.deepEqual({ name, loaded }, { name: 'native.so', loaded: false });
  assert.match(reason, /operating system|loads no plugins/);
});

test('a plugin of one\'s own answers in each project', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF') }, async t => {
  if (!JSON.parse(await readFile(join(RZWEB_WASM_DIR, 'manifest.json'), 'utf8')).kit) return t.skip('this engine has no kit');
  const root = await folder(t);
  await writeFile(join(root, 'hello.so'), await fromKit('hello.so'));
  await writeFile(join(root, 'half.so'), (await fromKit('hello.so')).subarray(0, 500));
  const { call } = await start(t, ['--allow-raw', '--plugin', join(root, 'hello.so'), '--plugin', join(root, 'half.so')]);
  let context_id;
  for (const name of ['one', 'two']) {
    ({ context_id } = await call('context_create', { path: sample, name }));
    assert.match((await call('command', { context_id, command: 'hello you' })).output, /^hello you, 0x[0-9a-f]+, \d+ functions/);
  }
  const run = command => call('command', { context_id, command });
  const { advice } = await call('command', { context_id, command: 'L- hello.so' }, 'command-failed');
  assert.match(advice, /^If hello\.so was loaded with the engine, L- \S+\/hello\.so unloads it/);
  assert.equal((await run('Lcq~?hello')).output.trim(), '1');
  await run(/L- \S+/.exec(advice)[0]);
  assert.equal((await run('Lcq~?hello')).output.trim(), '0');
  const [half, hello] = (await call('runtime_info')).ownPlugins.sort((a, b) => a.name < b.name ? -1 : 1);
  assert.deepEqual([hello.loaded, half.loaded], [true, false]);
  assert.ok(half.reason);
});

test('a plugin that does not finish starting is given up after 20 seconds, with its name', { skip: needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF'), timeout: 100000 }, async t => {
  if (!JSON.parse(await readFile(join(RZWEB_WASM_DIR, 'manifest.json'), 'utf8')).kit) return t.skip('this engine has no kit');
  const root = await folder(t);
  await writeFile(join(root, 'endless.so'), endless);
  const { call } = await start(t, ['--plugin', join(root, 'endless.so')]);
  const told = /endless\.so was still starting after 20 seconds\. Start the server without it\./;
  assert.match((await call('context_create', { path: sample }, 'no-runtime')).message, told);
  const before = performance.now();
  assert.match((await call('context_create', { path: sample }, 'no-runtime')).message, told);
  assert.ok(performance.now() - before < 15000);
  const { ownPlugins: [{ loaded, reason }] } = await call('runtime_info');
  assert.deepEqual({ loaded, reason }, { loaded: false, reason: 'It was still starting after 20 seconds.' });
  assert.deepEqual((await call('context_list')).items, []);
});
