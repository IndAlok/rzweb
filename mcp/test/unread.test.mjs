import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { workspace } from './client.mjs';
import { connect, startHost } from './host.mjs';
import { needs } from './needs.mjs';

const { RZWEB_WASM_DIR: engine, RZWEB_FIXTURES: fixtures } = process.env;
const manifest = engine && JSON.parse(await readFile(join(engine, 'manifest.json'), 'utf8'));
const set = Object.keys(manifest?.later ?? {}).filter(name => name.startsWith('sigdb/elf/x86/64/') && !name.includes('c++'));
const skip = needs('RZWEB_WASM_DIR', 'RZWEB_FIXTURES') || !set.length && 'this engine has no files that load later';

async function ownEngine(t) {
  const folder = await mkdtemp(join(tmpdir(), 'rzweb-unread-'));
  t.after(async () => {
    process.env.RZWEB_WASM_DIR = engine;
    await rm(folder, { recursive: true, force: true });
  });
  for (const name of ['manifest.json', 'rizin.js', 'rizin.wasm']) await cp(join(engine, name), join(folder, name));
  await mkdir(join(folder, 'data'));
  const place = name => join(folder, 'data', manifest.later[name].sha256);
  const good = name => [join(engine, 'data'), join(engine, '..', 'data')].map(data => resolve(data, manifest.later[name].sha256));
  const restore = async name => {
    await rm(place(name), { force: true });
    const [own, shared] = good(name);
    await symlink(await readFile(own).then(() => own, () => shared), place(name));
  };
  for (const name of new Map(Object.entries(manifest.later).map(([name, { sha256 }]) => [sha256, name])).values()) await restore(name);
  process.env.RZWEB_WASM_DIR = folder;
  return { folder, restore, remove: name => rm(place(name)), damage: async name => { await rm(place(name)); await writeFile(place(name), 'no'); } };
}

const signatures = ({ data }) => data.find(({ name }) => name === 'Function signatures').files;

test('an analysis without its signatures says so, and runs again when they are there', { skip, timeout: 300000 }, async t => {
  const own = await ownEngine(t);
  const { call } = await workspace(t, true, true);
  const all = signatures(await call('runtime_info', {}));
  assert.equal(all, Object.keys(manifest.later).filter(name => name.startsWith('sigdb/')).length);
  await own.damage(set[0]);
  for (const name of set.slice(1)) await own.remove(name);

  const info = await call('runtime_info', {});
  assert.equal(signatures(info), all - set.length);
  assert.deepEqual(info.unread.flatMap(({ names }) => names).sort(), [...set].sort());

  const { context_id } = await call('context_create', { path: join(fixtures, 'tiny') });
  const bad = await call('analysis_start', { context_id, depth: 2 });
  assert.match(bad.unread, /^Library functions may have no names, because (?:a signature file|\d+ signature files) for elf\/x86\/64 could not be read\. /);
  assert.match(bad.unread, /It is damaged\. Install the engine again, then run the analysis again\./);
  assert.deepEqual([bad.phases, bad.depth, bad.missing], [['aa', 'aaa'], 1, 'Still missing: names of library functions (aaa).']);

  const typed = await call('command', { context_id, command: 'aaa' });
  assert.equal(typed.unread, bad.unread);
  assert.deepEqual((await call('analysis_start', { context_id, depth: 2 })).phases, ['aaa']);

  for (const name of set) await own.restore(name);
  const good = await call('analysis_start', { context_id, depth: 2 });
  assert.deepEqual([good.phases, good.depth, good.unread, good.missing], [['aaa'], 2, undefined, undefined]);
  assert.deepEqual((await call('analysis_start', { context_id, depth: 2 })).phases, []);
  assert.equal((await call('runtime_info', {})).unread, undefined);
});

test('one signature file that cannot be read does not stop the others', { skip, timeout: 300000 }, async t => {
  const own = await ownEngine(t);
  const { call } = await workspace(t, true, true);
  await own.damage(set[0]);
  const { context_id } = await call('context_create', { path: join(fixtures, 'tiny') });
  await call('analysis_start', { context_id, depth: 1 });
  const { output, unread } = await call('command', { context_id, command: 'Fa elf/x86/64' }).catch(() => call('command', { context_id, command: 'Fa elf/x86/64' }, true));
  assert.match(unread, /because a signature file for elf\/x86\/64/);
  assert.ok(set.every(name => output.includes(name.split('/').at(-1).replace(/\.sig$/, ''))), output);
});

test('a decompiler whose files are gone says which part is missing', { skip: skip || !manifest.later['ghidra/x86-64.sla'] && 'this engine has no ghidra', timeout: 300000 }, async t => {
  const own = await ownEngine(t);
  const { call } = await workspace(t, true, true);
  await own.remove('ghidra/x86-64.sla');
  const { context_id } = await call('context_create', { path: join(fixtures, 'tiny') });
  await call('analysis_start', { context_id, depth: 1 });
  const { unread } = await call('command', { context_id, command: 'pdg @ main' }, true);
  assert.match(unread, /^The decompiler of Ghidra cannot be used, because its files could not be read\. It is not beside the engine\. Install the engine again, then try again\.$/);
});

test('the hosted server says it without a place on its disk', { skip: skip || process.platform !== 'linux' && 'this needs linux', timeout: 300000 }, async t => {
  const own = await ownEngine(t);
  await own.damage(set[0]);
  const host = await startHost(t, { engine: { folder: own.folder } });
  const { send, call } = await connect(t, host);
  await send('tiny', await readFile(join(fixtures, 'tiny')));
  const { context_id } = await call('context_create', { path: 'tiny' });
  const { unread, depth } = await call('analysis_start', { context_id, depth: 2 });
  assert.equal(depth, 1);
  assert.match(unread, /^Library functions may have no names, .* It is damaged\. Ask the owner of this server to install the engine again, then run the analysis again\.$/);
  const info = await call('runtime_info', {});
  assert.deepEqual(info.unread, [{ reason: 'it is damaged', advice: 'Ask the owner of this server to install the engine again', files: 1, names: [set[0]] }]);
  assert.ok(!JSON.stringify(info).includes(own.folder));
});
