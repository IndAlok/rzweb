import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ofTests } from '../dist/options.js';
import { needs } from './needs.mjs';
import { start } from './stdio.mjs';

const entry = file => fileURLToPath(new URL('../dist/' + file, import.meta.url));

async function ends(t, file, args, env = {}, expected = 1) {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-options-'));
  const child = spawn(process.execPath, [entry(file), ...args], { env: { ...process.env, RZWEB_CONTEXT_DIR: join(root, 'projects'), HOME: root, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(async () => { child.kill(); await rm(root, { recursive: true, force: true }); });
  let text = '';
  child[expected ? 'stderr' : 'stdout'].on('data', data => { text += data; });
  const [code] = await once(child, 'close');
  assert.equal(code, expected, args.join(' '));
  assert.deepEqual(await readdir(root), [], 'nothing is stored');
  return text;
}

test('the local server names an option that it cannot use', async t => {
  for (const [args, words] of [
    [['--library', '/some/folder'], /^Unknown option --library\. The options are --files, .*RZWEB_CONTEXT_DIR/],
    [['--storage-buget', '5'], /^Unknown option --storage-buget\. Did you mean --storage-budget\?$/m],
    [['--allow-write', '--alow-raw'], /--alow-raw\. Did you mean --allow-raw\?/],
    [['/some/folder'], /^Unknown option \/some\/folder\./],
    [['--allow-write', 'yes'], /^Unknown option yes\./],
    [['--files=/some/folder'], /Write --files and its value with a space/],
    [['--allow-write=0'], /--allow-write takes no value/],
    [['--files', '--allow-write'], /--files needs a folder/],
    [['--storage-budget', '5', '--storage-budget', '6'], /--storage-budget is given twice/],
    [['--keep-revisions'], /--keep-revisions needs a number/],
  ]) assert.match(await ends(t, 'index.js', args), words);
});

test('a variable with a value or a name that the server does not know ends the start', async t => {
  for (const [env, words] of [
    [{ RZWEB_ALLOW_WRITE: 'yes' }, /^RZWEB_ALLOW_WRITE takes 1 for yes or 0 for no, not yes\.$/m],
    [{ RZWEB_ALLOW_NETWORK: 'true' }, /^RZWEB_ALLOW_NETWORK takes 1/],
    [{ RZWEB_ALOW_WRITE: '1' }, /^Unknown variable RZWEB_ALOW_WRITE\. Did you mean RZWEB_ALLOW_WRITE\?$/m],
    [{ RZWEB_FILE: '/some/folder' }, /Did you mean RZWEB_FILES\?/],
    [{ RZWEB_CONTEXTS_DIR: '/some/folder' }, /Did you mean RZWEB_CONTEXT_DIR\?/],
  ]) assert.match(await ends(t, 'index.js', [], env), words);
});

async function silent(t, given) {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-options-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('RZWEB_')));
  const { status, stderr } = spawnSync(process.execPath, [entry('index.js')], { env: { ...env, RZWEB_CONTEXT_DIR: root, ...given }, input: '', encoding: 'utf8', timeout: 60000 });
  return [status, stderr];
}

test('a variable that the server does not know is named, and those of the tests are not', async t => {
  assert.deepEqual(await silent(t, { RZWEB_ENABLE_RAW: '1', RZWEB_COLOUR: 'red' }),
    [0, 'The server does not know RZWEB_COLOUR, RZWEB_ENABLE_RAW in the environment and starts without. --help lists its variables.\n']);
  assert.deepEqual(await silent(t, { RZWEB_FIXTURES: '/some/folder', RZWEB_ALLOW_RAW: '0' }), [0, '']);
});

test('the server ends with its input, also when nobody asked it anything', async t => {
  for (const RZWEB_WASM_DIR of [process.env.RZWEB_WASM_DIR ?? '', '/some/folder']) assert.deepEqual(await silent(t, { RZWEB_WASM_DIR }), [0, '']);
});

test('the server knows each variable of the suites and the tests', async () => {
  const top = new URL('../../', import.meta.url), names = new Set();
  const read = async (file, found) => { for (const [, name] of (await readFile(new URL(file, top), 'utf8')).matchAll(found)) names.add(name); };
  for (const file of await readdir(new URL('scripts/', top))) if (/\.(py|mjs|sh|cjs)$/.test(file)) await read('scripts/' + file, /\bRZWEB_([A-Z0-9_]*[A-Z0-9])\b/g);
  for (const file of ['vite.config.ts', 'build.sh']) await read(file, /\bRZWEB_([A-Z0-9_]*[A-Z0-9])\b/g);
  for (const file of await readdir(new URL('mcp/test/', top))) if (file.endsWith('.mjs') && !['options.test.mjs', 'needs.test.mjs'].includes(file)) await read('mcp/test/' + file, /\bRZWEB_([A-Z0-9_]*[A-Z0-9])\b/g);
  const known = [...ofTests, 'CONTEXT_DIR', 'WASM_DIR', 'MANIFEST_SHA256', 'INVENTORY', 'FILES', 'ALLOW_WRITE', 'ALLOW_RAW', 'ALLOW_NETWORK'];
  assert.deepEqual([...names].filter(name => !known.includes(name)), []);
});

test('both servers list their options', async t => {
  const text = await ends(t, 'index.js', ['--help'], {}, 0);
  for (const name of ['--files <folder>', '--allow-write', '--http [port]', '--help', 'RZWEB_CONTEXT_DIR', 'RZWEB_ALLOW_RAW']) assert.ok(text.includes('\n  ' + name), name);
  assert.match(await ends(t, 'host/index.js', ['-h'], {}, 0), /^Options:\n {2}--config <file> /);
});

test('both servers tell their version and the one of their engine', async t => {
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  for (const file of ['index.js', 'host/index.js']) {
    const none = await ends(t, file, ['--version'], { RZWEB_WASM_DIR: '', RZWEB_MANIFEST_SHA256: '' }, 0);
    assert.equal(none, `RzWeb ${version}\nNo engine is installed. Run npm run engine.\n`);
    if (!process.env.RZWEB_WASM_DIR) continue;
    const manifest = JSON.parse(await readFile(join(process.env.RZWEB_WASM_DIR, 'manifest.json'), 'utf8'));
    const [server, engine, ...rest] = (await ends(t, file, ['--version'], {}, 0)).split('\n');
    assert.equal(server, 'RzWeb ' + version);
    assert.ok(engine.startsWith('Rizin ' + manifest.version) && /, build [0-9a-f]{16}$/.test(engine), engine);
    assert.deepEqual(rest, ['']);
    assert.match(await ends(t, file, ['--version'], { RZWEB_MANIFEST_SHA256: '0'.repeat(64) }, 0), /^RzWeb .*\nThe engine cannot be used\. Runtime manifest mismatch\.\n$/);
  }
});

test('the online server names an option that it cannot use', async t => {
  for (const [args, words] of [
    [['--confg', 'server.json'], /^Unknown option --confg\. Did you mean --config\?/],
    [['server.json'], /^Unknown option server\.json\. The options are --config\./],
    [['--config'], /--config needs a file/],
  ]) assert.match(await ends(t, 'host/index.js', args), words);
});

test('a tool names an argument that it does not know, and takes what clients add around the call', { skip: needs('RZWEB_WASM_DIR') }, async t => {
  const { client } = await start(t, []);
  const refused = await client.callTool({ name: 'context_list', arguments: { filtre: 'x' } });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /Unrecognized key: "filtre"/);
  assert.ok(!(await client.callTool({ name: 'context_list', arguments: {}, _meta: { 'example.com/from': 'test' } })).isError);
});
