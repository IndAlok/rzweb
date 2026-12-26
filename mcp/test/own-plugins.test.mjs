// --plugin of the local server: what it refuses at the start, and what an engine says about the files.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openZip } from '../dist/containers/zip.js';
import { start } from './stdio.mjs';

const { RZWEB_WASM_DIR, RZWEB_TEST_ELF: sample } = process.env;
const entry = process.env.RZWEB_MCP_SERVER ?? fileURLToPath(new URL('../dist/index.js', import.meta.url));

async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-plugins-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  return root;
}

// a file out of the kit of the engine.
async function fromKit(name) {
  const data = await readFile(join(RZWEB_WASM_DIR, 'plugin-kit.zip'));
  const kit = openZip({ size: data.length, read: (at, target) => target.set(data.subarray(at, at + target.length)) });
  const member = [...kit.members()].find(entry => entry?.name === name);
  return Buffer.concat([...kit.open(member).unpack()].filter(Boolean));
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

test('a refused plugin has its reason in runtime_info, and files open without it', { skip: !RZWEB_WASM_DIR || !sample }, async t => {
  const root = await folder(t);
  await writeFile(join(root, 'native.so'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]));
  const { call } = await start(t, ['--plugin', join(root, 'native.so')]);
  assert.match((await call('runtime_info')).ownPlugins[0].reason, /first file/);
  await call('context_create', { path: sample });
  const [{ name, loaded, reason }] = (await call('runtime_info')).ownPlugins;
  assert.deepEqual({ name, loaded }, { name: 'native.so', loaded: false });
  assert.match(reason, /operating system|loads no plugins/);
});

test('a plugin of one\'s own answers in each project', { skip: !RZWEB_WASM_DIR || !sample }, async t => {
  if (!JSON.parse(await readFile(join(RZWEB_WASM_DIR, 'manifest.json'), 'utf8')).kit) return t.skip('this engine has no kit');
  const root = await folder(t);
  await writeFile(join(root, 'hello.so'), await fromKit('hello.so'));
  await writeFile(join(root, 'half.so'), (await fromKit('hello.so')).subarray(0, 500));
  const { call } = await start(t, ['--allow-raw', '--plugin', join(root, 'hello.so'), '--plugin', join(root, 'half.so')]);
  for (const name of ['one', 'two']) {
    const { context_id } = await call('context_create', { path: sample, name });
    assert.match((await call('command', { context_id, command: 'hello you' })).output, /^hello you, 0x[0-9a-f]+, \d+ functions/);
  }
  const [half, hello] = (await call('runtime_info')).ownPlugins.sort((a, b) => a.name < b.name ? -1 : 1);
  assert.deepEqual([hello.loaded, half.loaded], [true, false]);
  assert.ok(half.reason);
});
