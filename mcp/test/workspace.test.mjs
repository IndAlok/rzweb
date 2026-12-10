import { createHash } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DiskContextStore } from '../dist/store.js';
import { inventoryPath, WasmEngine } from '../dist/engine.js';
import { kinds, languages, namedTypes } from './named-types.mjs';
import { readProject, writeProject } from '../dist/projectBundle.js';
import { sameProject } from '../dist/revision.js';
import { workspace } from './client.mjs';
import { needs } from './needs.mjs';

test('manual snapshots survive retention and retain the original analysis depth', async (t) => {
  const { store } = await workspace(t);
  const ctx = await store.createContext({ name: 'one', data: Uint8Array.of(1) });
  const first = await store.commitRevision(ctx.id, Uint8Array.of(2), 'manual', 1);
  for (let i = 0; i < 13; i++) await store.commitRevision(ctx.id, Uint8Array.of(i), 'analysis', 3);
  const revisions = await store.listRevisions(ctx.id);
  assert.equal(revisions.length, 11);
  assert.ok(revisions.find((row) => row.id === first.id));
  assert.equal((await store.restoreRevision(ctx.id, first.id)).achievedDepth, 1);
  assert.equal((await store.get(ctx.id)).achievedDepth, 1);
});

const skip = needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF');
const reported = !skip && Boolean(inventoryPath());
test('raw profiles survive an SDK fork, checkpoint, export and import', { skip }, async (t) => {
  const { call, root } = await workspace(t);
  const target = {
    arch: 'arm',
    bits: 32,
    bigEndian: false,
    base: 16384,
    regions: [
      { offset: 0, address: 16384, size: 64 },
      { offset: 96, address: 32768, size: 128 },
    ],
  };
  const path = join(root, 'input.bin');
  await writeFile(
    path,
    Uint8Array.from({ length: 256 }, (_, i) => i),
  );
  const { context_id } = await call('context_create', { path, target });
  await call('context_checkpoint', { context_id });
  const fork = await call('context_fork', { context_id });
  assert.deepEqual(fork.target, target);
  const output = join(root, 'project.rzwebprj');
  await call('context_export_bundle', { context_id: fork.id, path: output });
  const project = await readProject(await readFile(output));
  assert.deepEqual(project.metadata.target, target);
  const imported = await call('context_import', { path: output });
  assert.deepEqual((await call('context_get', imported)).target, target);
});

test(
  'concurrent SDK calls stay on the requested core and restore errors preserve the head',
  { skip },
  async (t) => {
    const { call, store, root, engine } = await workspace(t);
    const path = process.env.RZWEB_TEST_ELF;
    const { context_id } = await call('context_create', { path });
    const bad = await store.commitRevision(context_id, Uint8Array.of(1, 2, 3), 'manual');
    await store.commitRevision(context_id, engine.saveRzdb(), 'manual');
    await call('analysis_start', { context_id, depth: 1 });
    const before = await call('context_get', { context_id });
    assert.equal(before.achievedDepth, 1);
    await call('context_restore_revision', { context_id, revision_id: bad.id }, true);
    assert.equal((await call('context_get', { context_id })).currentRevisionId, before.currentRevisionId);
    const output = join(root, 'test.rzwebprj');
    await call('context_export_bundle', { context_id, path: output });
    assert.equal((await readProject(await readFile(output))).metadata.achievedDepth, 1);
    const second = await call('context_create', { path });
    const results = await Promise.all(
      [context_id, second.context_id, context_id, second.context_id].map((id) =>
        call('list_functions', { context_id: id, query: 'main' }),
      ),
    );
    assert.deepEqual(
      results.map((row) => row.total > 0),
      [true, false, true, false],
    );
  },
);

test('stage cancellation interrupts the active request without carrying over', { skip }, async (t) => {
  const { engine, call } = await workspace(t);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  const original = engine.cmd.bind(engine);
  const stages = [];
  let cancel;
  engine.cmd = (command) => {
    stages.push(command);
    const result = original(command);
    if (command === 'aa') cancel = call('analysis_cancel', { context_id });
    return result;
  };
  const job = await call('analysis_start', { context_id, depth: 2 });
  assert.equal((await cancel).requested, true);
  assert.equal(job.cancelled, true);
  assert.deepEqual(stages.filter(command => ['aa', 'aaa', 'aaaa'].includes(command)), ['aa']);
  assert.deepEqual(job.phases, ['aa']);
  assert.equal((await call('analysis_status', { context_id })).job, 'idle');
  assert.equal((await call('analysis_start', { context_id, depth: 1 })).status, 'idle');
  assert.equal((await call('analysis_cancel', { context_id })).requested, false);
});

test('a failed stage keeps the finished one and leaves nothing half done', { skip }, async t => {
  const { engine, client, call, store } = await workspace(t);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  const run = engine.cmd.bind(engine);
  engine.cmd = command => {
    const result = run(command);
    if (command !== 'aaa') return result;
    run('afn half_done @ main');
    throw new Error('out of memory');
  };
  const response = await client.callTool({ name: 'analysis_start', arguments: { context_id, depth: 2 } });
  assert.equal(response.isError, true);
  assert.deepEqual(JSON.parse(response.content[0].text), { code: 'failed', message: 'aaa failed: out of memory. The results of aa were saved.' });
  const saved = await store.get(context_id);
  assert.deepEqual([saved.job, saved.achievedDepth], ['failed', 1]);
  assert.deepEqual((await call('list_functions', { context_id, query: 'main' })).items.map(row => row.name), ['main']);
  engine.cmd = run;
  assert.deepEqual((await call('analysis_start', { context_id, depth: 2 })).phases, ['aaa']);
});

test('rejects changed runtime files and a mismatched pin before loading glue', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-runtime-'));
  const env = {
    RZWEB_WASM_DIR: process.env.RZWEB_WASM_DIR,
    RZWEB_MANIFEST_SHA256: process.env.RZWEB_MANIFEST_SHA256,
  };
  t.after(async () => {
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  process.env.RZWEB_WASM_DIR = root;
  const asset = { bytes: 1, sha256: 'a'.repeat(64) };
  await writeFile(
    join(root, 'manifest.json'),
    JSON.stringify({
      source: 'b'.repeat(40),
      version: '0.9.1',
      variant: 'stock',
      assets: { 'rizin.js': asset, 'rizin.wasm': asset },
    }),
  );
  await writeFile(join(root, 'rizin.js'), 'throw new Error("unverified glue executed")');
  process.env.RZWEB_MANIFEST_SHA256 = 'c'.repeat(64);
  await assert.rejects(new WasmEngine().ensureModule(), /manifest mismatch/);
  delete process.env.RZWEB_MANIFEST_SHA256;
  await assert.rejects(new WasmEngine().ensureModule(), { code: 'runtime-mismatch', message: /^rizin\.js in / });
});

test('a changed engine file is refused, also by a thread that got the compiled code', { skip }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-runtime-'));
  const { RZWEB_WASM_DIR: from, RZWEB_MANIFEST_SHA256: pin } = process.env;
  t.after(async () => {
    process.env.RZWEB_WASM_DIR = from;
    if (pin) process.env.RZWEB_MANIFEST_SHA256 = pin;
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const parts = ['manifest.json', 'rizin.js', 'rizin.wasm'];
  const place = async part => writeFile(join(root, part), await readFile(join(from, part)));
  for (const part of parts) await place(part);
  process.env.RZWEB_WASM_DIR = root;
  delete process.env.RZWEB_MANIFEST_SHA256;
  const first = new WasmEngine();
  await first.ensureModule();
  const { shared } = first;
  const load = async code => {
    const engine = new WasmEngine();
    engine.shared = code;
    await engine.ensureModule();
    return engine;
  };
  const refused = (part, code) => assert.rejects(load(code), { code: 'runtime-mismatch', message: new RegExp('^' + part.replace('.', '\\.') + ' in ') });
  assert.equal((await load(shared)).shared.code, shared.code);

  const change = async part => {
    const bytes = await readFile(join(root, part));
    bytes[bytes.length - 1] ^= 1;
    await writeFile(join(root, part), bytes);
  };
  await change('rizin.js');
  for (const code of [undefined, shared]) await refused('rizin.js', code);
  await place('rizin.js');
  await change('rizin.wasm');
  await refused('rizin.wasm');
  // another manifest makes it another engine's compiled code.
  await writeFile(join(root, 'manifest.json'), await readFile(join(from, 'manifest.json'), 'utf8') + '\n');
  await refused('rizin.wasm', shared);
  await place('rizin.wasm');
  assert.notEqual((await load(shared)).shared.code, shared.code);
});

test('resumes remaining native stages and preserves a completed fork', { skip }, async (t) => {
  const { call, engine } = await workspace(t);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  assert.deepEqual((await call('analysis_start', { context_id, depth: 1 })).phases, ['aa']);
  assert.deepEqual((await call('analysis_start', { context_id, depth: 3 })).phases, ['aaa', 'aaaa']);
  const fork = await call('context_fork', { context_id });
  assert.deepEqual((await call('analysis_start', { context_id: fork.id, depth: 3 })).phases, []);
  engine.runtimeKey = 'changed';
  assert.deepEqual((await call('analysis_start', { context_id: fork.id, depth: 1 })).phases, ['aa']);
});

test('preserves the address representation at the safe integer boundary', async () => {
  const { location } = await import('../dist/location.js');
  assert.deepEqual(location(42), { addr: 42, address: '0x2a' });
  assert.deepEqual(location('9007199254740993'), { addr: '9007199254740993', address: '0x20000000000001' });
  assert.deepEqual(location('0xffffffffffffffff'), { addr: '18446744073709551615', address: '0xffffffffffffffff' });
  for (const invalid of [undefined, -1, 2 ** 53, '18446744073709551616', '0x1;']) {
    assert.throws(() => location(invalid));
  }
});

test('compares high function locations to native Rizin over the SDK', {
  skip: skip || needs('RZWEB_CONTAINERS', 'RZWEB_NATIVE'),
}, async (t) => {
  const { execFileSync } = await import('node:child_process');
  const { parseNativeJson } = await import('../dist/nativeJson.js');
  const path = join(process.env.RZWEB_CONTAINERS, 'high.elf');
  const raw = execFileSync(process.env.RZWEB_NATIVE, ['-qq', '-c', 'aa;aflj', path], { encoding: 'utf8' });
  const entry = parseNativeJson(raw).find(fn => fn.name === 'entry0');
  const { call } = await workspace(t);
  const { context_id } = await call('context_create', { path });
  await call('analysis_start', { context_id, depth: 1 });
  const address = '0x' + BigInt(entry.offset).toString(16);
  const result = await call('list_functions', { context_id, query: address });
  assert.equal(result.items[0].addr, entry.offset);
  assert.equal(result.items[0].address, address);
  const { summary } = await call('function_briefing', { context_id, address });
  assert.equal(summary.addr, entry.offset);
  assert.equal(summary.address, address);
  assert.equal(summary.size, entry.size);
  const second = '0x' + (BigInt(address) + 1n).toString(16);
  const scoped = await call('xrefs', { context_id, address: second, scope: 'function' });
  assert.equal(scoped.scope, 'function');
  assert.deepEqual([scoped.addr, scoped.address], [entry.offset, address]);
  const instruction = await call('xrefs', { context_id, address: second });
  assert.equal(instruction.address, second);
  assert.equal(instruction.scope, 'instruction');
  assert.deepEqual(instruction.from, []);
  assert.deepEqual(instruction.to, []);
  assert.equal((await call('xrefs', { context_id, address: '0x0', scope: 'function' }, true)).code, 'not-found');
});

test('disabled tools and invalid locations never open the engine', async (t) => {
  const { call, client, engine } = await workspace(t);
  const context_id = 'closed';
  for (const [name, args] of [
    ['command', { command: 'i' }],
    ['edit_flag', { change: { kind: 'new-space', name: 'test' } }],
    ['set_comment', { address: '0x0', text: 'sample' }],
    ['rename_function', { address: '0x0', name: 'sample' }],
  ]) {
    assert.equal((await call(name, { context_id, ...args }, true)).code, 'not-permitted');
  }
  for (const address of ['0x10000000000000000', '0x', '-1', '123 45']) {
    const response = await client.callTool({ name: 'function_briefing', arguments: { context_id, address } });
    assert.equal(response.isError, true);
    assert.match(response.content[0].text, /hexadecimal uint64/);
  }
  assert.equal(engine.currentContextId, null);
});

test('SDK distinguishes missing reports, empty pages and absent functions', async (t) => {
  const { engine, call, store } = await workspace(t);
  const ctx = await store.createContext({ name: 'fixture', data: Uint8Array.of(1) });
  const args = { context_id: ctx.id };
  Object.defineProperty(engine, 'currentContextId', { value: args.context_id, configurable: true });
  const { readReport } = engine;
  const answer = output => {
    engine.cmdj = () => output ? JSON.parse(output) : null;
    engine.readReport = command => ['aflj', 'izzj'].includes(command.slice(0, 4)) ? { output } : readReport.call(engine, command);
  };
  answer('');
  for (const name of ['list_functions', 'list_strings']) {
    assert.equal((await call(name, args, true)).code, 'unavailable');
  }
  answer('[]');
  for (const name of ['list_functions', 'list_strings']) {
    assert.deepEqual((await call(name, args)).items, []);
  }
  assert.equal((await call('function_briefing', { ...args, address: '0x0' }, true)).code, 'not-analyzed');
  const { id: context_id } = await store.createContext({ name: 'analyzed', data: Uint8Array.of(1), achievedDepth: 1 });
  Object.defineProperty(engine, 'currentContextId', { value: context_id });
  assert.equal((await call('function_briefing', { context_id, address: '0x0' }, true)).code, 'not-found');
});

test('a report or reply over its limit is a typed error', { skip }, async t => {
  const { engine, call } = await workspace(t);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  await call('analysis_start', { context_id, depth: 1 });
  const { reportLimit } = engine;
  engine.reportLimit = 200;
  for (const [name, args] of [['list_functions', {}], ['list_strings', {}], ['list_flags', {}],
    ['list_records', { table: 'izzj' }], ['search_records', { domain: 'strings', query: 'a' }]]) {
    assert.equal((await call(name, { context_id, ...args }, true)).code, 'too-large', name);
  }
  engine.reportLimit = reportLimit;
  engine.cmd = () => '"'.repeat(3 * 1024 * 1024);
  assert.equal((await call('disasm', { context_id, address: '0x0' }, true)).code, 'too-large');
});

test('preserves exact high raw addresses through SDK checkpoint, export and import', { skip }, async (t) => {
  const { call, root, engine } = await workspace(t);
  const path = join(root, 'input.bin');
  await writeFile(path, Uint8Array.from({ length: 256 }, (_, i) => i));
  const target = {
    arch: 'x86', bits: 64, bigEndian: false, base: '0xffff800000001001',
    regions: [
      { offset: 0, address: '0xffff800000001001', size: 64 },
      { offset: 96, address: '0xffff800000002001', size: 128 },
    ],
  };
  const { context_id } = await call('context_create', { path, target });
  assert.equal(engine.cmd('s').trim(), target.base);
  assert.deepEqual(engine.cmdj('pxj 3 @ 0xffff800000002002'), [97, 98, 99]);
  assert.equal(engine.commandResult('zznotarealcommand').status, 'unknown');
  assert.throws(() => engine.cmdj('zznotarealcommand'), /does not exist/);
  await call('context_checkpoint', { context_id });
  const output = join(root, 'wide.rzwebprj');
  await call('context_export_bundle', { context_id, path: output });
  const imported = await call('context_import', { path: output });
  assert.deepEqual((await call('context_get', imported)).target, target);
  assert.equal(engine.cmdj('omlj')[1].from, '18446603336221204481');
});

test('discovers effective permissions and disabled tools without opening a context', async (t) => {
  const { client, engine, call } = await workspace(t);
  const profile = await call('runtime_info', {});
  assert.equal(profile.loaded, false);
  assert.deepEqual(profile.permissions, { editAnnotations: false, rawCommands: false });
  assert.equal(profile.cancellation, 'between-stages');
  const { tools } = await client.listTools();
  for (const name of ['command', 'rename_function', 'set_comment', 'edit_flag', 'context_pin_revision']) {
    assert.match(tools.find((tool) => tool.name === name).description, /^Disabled/);
  }
  if (!reported) {
    assert.equal((await call('runtime_inventory', {}, true)).code, 'unavailable');
  }
  assert.equal(engine.currentContextId, null);
});

test('SDK searches the native report with exact pagination and optional checks',
  { skip: skip || !reported && 'RZWEB_INVENTORY is not set, and the engine has no report of its own' }, async (t) => {
    const { engine, call } = await workspace(t);
    const info = await call('runtime_info', {});
    const result = await call('runtime_inventory', { family: 'session/abi', status: 'verified', limit: 2 });
    assert.equal(result.build, info.build);
    assert.equal(result.total, info.functions.length);
    assert.equal(result.items.length, 2);
    assert.ok(result.items.every((row) => row.checkCount && !row.checks));
    assert.deepEqual((await call('runtime_inventory', { query: 'abi/rzweb_load_project', offset: 1 })).items, []);
    const detail = await call('runtime_inventory', { query: 'abi/rzweb_load_project', include_checks: true });
    assert.equal(detail.items[0].checks[0].fixture, 'tiny');
    assert.equal(detail.items[0].checks[0].status, 'equal');
    assert.equal(engine.currentContextId, null);
  });


test('two disk clients cannot commit different successors to the same expected head', async (t) => {
  const { store } = await workspace(t);
  const path = await mkdtemp(join(tmpdir(), 'rzweb-multi-'));
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 5 }));
  const a = new DiskContextStore(path);
  const b = new DiskContextStore(path);
  const ctx = await a.createContext({ name: 'original', data: Uint8Array.of(1) });
  const results = await Promise.allSettled([a, b].map((client, i) =>
    client.commitRevision(ctx.id, Uint8Array.of(i + 1), 'analysis', 1, undefined, { expectedHead: null })));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.match(results.find((r) => r.status === 'rejected').reason.message, /another client/);
  assert.equal((await a.listRevisions(ctx.id)).length, 1);
  assert.equal(await store.get(ctx.id), null);
});

test('disk history checks hashes, source ownership, fork and restore provenance and retention', async (t) => {
  const { store, root, call } = await workspace(t, true);
  const ctx = await store.createContext({ name: 'a', data: Uint8Array.of(1), rzdb: Uint8Array.of(2) });
  const first = await store.commitRevision(ctx.id, Uint8Array.of(3), 'analysis', 1);
  const input = { context_id: ctx.id, revision_id: first.id };
  assert.ok((await call('context_pin_revision', { ...input, pinned: true })).pinned);
  for (let n = 0; n < 14; n++) await store.commitRevision(ctx.id, Uint8Array.of(n), 'analysis', 3);
  assert.equal((await store.listRevisions(ctx.id)).length, 12);
  const fork = await call('context_fork', input);
  assert.equal(fork.achievedDepth, 1);
  const [forked] = (await call('context_get', { context_id: fork.id })).revisions;
  assert.deepEqual(forked.identity.derivedFrom, { kind: 'fork', contextId: ctx.id, revisionId: first.id });
  assert.equal(forked.identity.databaseHash, first.identity.databaseHash);
  await assert.rejects(store.fork(fork.id, 'unrelated', first.id), /unrelated/);
  const restored = await store.restoreRevision(ctx.id, first.id);
  assert.equal(restored.identity.derivedFrom.kind, 'restore');
  await writeFile(join(root, 'revisions', ctx.id, restored.id + '.rzdb'), Uint8Array.of(6));
  await assert.rejects(store.getCurrentRzdb(ctx.id), /names and comments do not match/);
  await rm(join(root, 'revisions', ctx.id, restored.id + '.rzdb'));
  await assert.rejects(store.getCurrentRzdb(ctx.id), /Missing/);
  await writeFile(join(root, 'artifacts', ctx.artifactHash), Uint8Array.of(9));
  await assert.rejects(store.getArtifact(ctx.artifactHash), { code: 'damaged-project' });
});

test('a checksummed bundle with an unreadable Rizin database creates no project', { skip }, async (t) => {
  const { call, root } = await workspace(t);
  const original = new Uint8Array(await readFile(process.env.RZWEB_TEST_ELF));
  const file = join(root, 'unreadable.rzwebprj');
  await writeFile(file, await writeProject('bad', original, Uint8Array.of(1, 2, 3), { runtime: 'test', achievedDepth: 0 }));
  assert.equal((await call('context_import', { path: file }, true)).code, 'damaged-project');
  assert.equal((await call('context_list', {})).total, 0);
});

test('a processor with only a decoder says what does not exist for it', { skip }, async (t) => {
  const { root, call } = await workspace(t);
  const path = join(root, 'zpu.bin');
  await writeFile(path, Buffer.from('0b8051800481100488820b0c04000000', 'hex'));
  const missing = 'zpu has only a decoder: there are no functions, references, types or evaluation for it.';
  const { context_id, detected: plain, opened_as } = await call('context_create', { path, target: { arch: 'zpu', bits: 32, bigEndian: true, base: '0x0' } });
  assert.equal(opened_as.missing, missing);
  assert.deepEqual([opened_as.arch, plain.format, plain.arch, 'look' in plain], ['zpu', null, undefined, true]);
  assert.equal((await call('runtime_info', {})).missing, missing);
  assert.equal((await call('analysis_start', { context_id, depth: 1 })).warning, missing);
  const { detected } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  assert.equal(detected.missing, undefined);
  assert.equal((await call('runtime_info', {})).missing, undefined);
});

test('SDK returns the selected listing with native offsets and rejects absent engines', { skip }, async (t) => {
  const { call, client, engine } = await workspace(t);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  await call('analysis_start', { context_id, depth: 1 });
  const main = engine.cmdj('aflj').find((item) => item.name === 'main');
  const address = '0x' + main.offset.toString(16);
  const result = await call('decompile', { context_id, address, selected: 'pseudo' });
  assert.equal(result.pseudo, true);
  assert.ok(result.addresses.includes(address));
  assert.equal(result.addresses.length, result.code.split('\n').length);
  const { isError, content } = await client.callTool({ name: 'decompile', arguments: { context_id, address, selected: 'pdc' } });
  assert.ok(isError && /Invalid option.* at selected/s.test(content[0].text), content[0].text);
  if (engine.profile().variant !== 'stock') {
    const listing = await call('decompile', { context_id, address, selected: 'pdd' });
    assert.equal(listing.engine, 'pdd');
    assert.ok(listing.code.includes('inc ('));
    assert.ok(listing.code.includes('/* ' + basename(process.env.RZWEB_TEST_ELF) + ' @ ' + address + ' */'));
    assert.ok(listing.addresses.includes(address));
    const first = await call('decompile', { context_id, address });
    assert.equal(first.engine, 'pdg');
    assert.match(first.code, /\binc\(/);
    assert.ok(first.addresses.includes(address));
  }
});

test('annotation updates replace, verify and reopen exactly, including Unicode and substrings', { skip }, async t => {
  const { call, engine, store } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  await call('analysis_start', { context_id, depth: 1 });
  const main = (await call('list_functions', { context_id, query: 'main' })).items.find(row => row.name === 'main');
  const args = { context_id, address: main.address };
  const text = 'line one @ home\nσ雪🚲 ; "work" \\n ';
  const changed = await call('set_comment', { ...args, text });
  assert.equal(changed.value, text);
  assert.equal(changed.changed, true);
  assert.equal(engine.cmd('CC. @ ' + main.address), text + '\n');
  assert.equal((await call('set_comment', { ...args, text })).changed, false);
  assert.equal((await store.get(context_id)).currentRevisionId, changed.revision_id);
  assert.equal((await call('set_comment', { ...args, text: 'σ雪' })).previous, text);
  await call('context_close', { context_id });
  assert.equal((await call('set_comment', { ...args, text: '' })).previous, 'σ雪');
  assert.equal(engine.cmd('CC. @ ' + main.address), '');
  for (const name of ['', ' main', 'b\\', 'bad\nname']) {
    assert.equal((await call('rename_function', { ...args, name }, true)).code, 'invalid-annotation');
  }
  // rizin takes these names, nothing in them runs as a command.
  for (const name of ['two words', 'abc@', 'bad;name', 'a\\b', "a\\'b", 'main']) {
    assert.equal((await call('rename_function', { ...args, name })).value, name);
    assert.equal(JSON.parse(engine.cmd('afij @ ' + main.address))[0].name, name);
  }
  const rename = await call('rename_function', { ...args, name: 'renamed_main' });
  assert.equal(rename.previous, 'main');
  assert.equal((await store.get(context_id)).currentRevisionId, rename.revision_id);
  await call('context_close', { context_id });
  assert.equal((await call('list_functions', { context_id, query: 'renamed_main' })).items[0].address, main.address);
});

test('failed edits roll back the live core and exports never substitute a stale checkpoint', { skip }, async t => {
  const { call, engine, store, root } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  const head = await call('context_checkpoint', { context_id });
  const address = '0x401001';
  const previous = engine.cmd('CC. @ ' + address);
  store.commitRevision = async () => { throw new Error('storage failure'); };
  assert.equal((await call('set_comment', { context_id, address, text: 'pending' }, true)).code, 'edit-failed');
  assert.equal(engine.cmd('CC. @ ' + address), previous);
  assert.equal((await store.get(context_id)).currentRevisionId, head.id);
  engine.saveRzdb = () => null;
  const path = join(root, 'existing.rzwebprj');
  await writeFile(path, 'untouched');
  assert.equal((await call('context_export_bundle', { context_id, path }, true)).code, 'export-failed');
  assert.equal(await readFile(path, 'utf8'), 'untouched');
});

test('SDK record pages and scoped flags preserve exact addresses and aliases', { skip }, async t => {
  const { call, client, engine } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  const first = await call('list_records', { context_id, table: 'iSj', limit: 1 });
  assert.equal(first.items[0].address, null);
  assert.equal(first.items[0].file_offset, null);
  assert.equal(first.total, engine.cmdj('iSj').length);
  const section = await call('list_records', { context_id, table: 'iSj', query: '.text' });
  assert.equal(section.items[0].record.name, '.text');
  assert.equal(section.items[0].address, '0x' + BigInt(section.items[0].record.vaddr).toString(16));
  const imports = await call('list_records', { context_id, table: 'iij' });
  assert.equal(imports.items.find(i => i.record.plt == null).address, null);
  const relocations = engine.cmdj('irj');
  assert.deepEqual(imports.items.map(({ record }) => record.relocations), imports.items.map(({ record }) => relocations
    .filter(row => row.name === record.name).map(row => '0x' + BigInt(row.vaddr).toString(16))));
  assert.ok(imports.items.every(({ record }) => record.relocations.length === 1));
  const files = await call('list_records', { context_id, table: 'isj', query: 'crtstuff.c' });
  assert.ok(files.total > 0);
  for (const row of files.items) assert.deepEqual([row.address, row.file_offset], [null, null]);
  assert.equal((await call('list_records', { context_id, table: 'iSSj', query: 'GNU_STACK' })).items[0].address, null);
  const found = await call('search_records', { context_id, domain: 'symbols', query: 'crtstuff.c' });
  assert.deepEqual([found.total, found.hits[0].address, found.hits[0].offset], [files.total, null, undefined]);
  assert.equal((await call('list_records', { context_id, table: 'isj', query: '0x0' })).total, 0);
  const entry = (await call('list_records', { context_id, table: 'ihj', query: 'Entrypoint' })).items[0];
  assert.deepEqual([entry.address, entry.file_offset], [null, 24]);
  const hashes = (await call('list_records', { context_id, table: 'iTj' })).items.map(row => row.record);
  const original = await readFile(process.env.RZWEB_TEST_ELF);
  assert.equal(hashes.find(row => row.name === 'sha256').value, createHash('sha256').update(original).digest('hex'));
  const maps = (await call('list_records', { context_id, table: 'omlj', query: 'fmap.LOAD0' })).items[0];
  assert.deepEqual([maps.address, maps.file_offset, maps.destination], ['0x400000', 0, null]);
  assert.ok((await call('list_records', { context_id, table: 'iVj', query: 'GLIBC_2.34' })).total > 0);

  const invalid = await client.callTool({ name: 'list_records', arguments: { context_id, table: 'bad' } });
  assert.equal(invalid.isError, true);

  const scope = { context_id, space: 'notes' };
  const space = await call('edit_flag', { context_id, change: { kind: 'new-space', name: scope.space } });
  assert.equal(space.count, 0);
  const address = '0xffff800000001001';
  await call('edit_flag', { ...scope, change: { kind: 'add', name: 'point', address, size: 4 } });
  const link = await call('edit_flag', { ...scope, change: { kind: 'alias', name: 'after', expression: 'point+1' } });
  await call('context_close', { context_id });
  const page = await call('list_flags', scope);
  assert.equal(page.total, 2);
  assert.equal(page.items.find(f => f.name === 'after').address, null);
  assert.equal(page.items.find(f => f.name === 'point').address, address);
  assert.equal((await call('list_flags', { ...scope, query: 'after', limit: 1 })).items[0].alias, 'point+1');
  assert.ok((await call('context_get', { context_id })).revisions.some(r => r.id === link.revision_id));
  const result = await call('edit_flag', { ...scope, change: { kind: 'remove-space' } }, true);
  assert.equal(result.code, 'edit-failed');
  assert.deepEqual((await call('list_flags', scope)).items, page.items);
});

test('a file that is too large for iT gets its hashes, and the refusal of iT leads to them', { skip }, async t => {
  const { call, client, root } = await workspace(t, false, true);
  const data = Buffer.alloc(11 * 2 ** 20);
  data.set(await readFile(process.env.RZWEB_TEST_ELF));
  const path = join(root, 'large');
  await writeFile(path, data);
  const { context_id } = await call('context_create', { path });
  const { items } = await call('list_records', { context_id, table: 'iTj' });
  assert.equal(items.find(({ record }) => record.name === 'sha256').record.value, createHash('sha256').update(data).digest('hex'));
  assert.equal(items.find(({ record }) => record.name === 'crc32').record.value, crc32(data).toString(16).padStart(8, '0'));
  const { content: [{ text }] } = await client.callTool({ name: 'command', arguments: { context_id, command: 'iT' } });
  assert.match(text, /only for files up to 10 MiB.* ph sha256 @e:io.va=false @! 11534336 @ 0 calculates/);
});

test('one of two flags at an address is changed, and both survive a reopened project', { skip }, async t => {
  const { call } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  const address = '0xffff800000001001';
  const change = (change, space = 'notes', failure = false) => call('edit_flag', { context_id, space, change }, failure);
  await change({ kind: 'new-space', name: 'marks' }, '*');
  await change({ kind: 'new-space', name: 'notes' }, '*');
  for (const [name, size] of [['point', 4], ['other', 8]]) await change({ kind: 'add', name, address, size });
  const listed = async space => (await call('list_flags', { context_id, space })).items;
  const untouched = (await listed('notes')).find(flag => flag.name === 'other');
  const comment = 'größer;\nsecond line';
  const saved = await change({ kind: 'change', name: 'point', size: 6, comment, space: 'marks' });
  assert.ok(saved.revision_id);
  // from all spaces, a flag stays in its own.
  await change({ kind: 'change', name: 'point', address: 'ffff800000001005', realname: "the 'point'" }, '*');
  const { code, detail } = await change({ kind: 'change', name: 'point', size: 1, space: 'missing' }, 'marks', true);
  assert.deepEqual([code, detail], ['not-found', 'Unknown flag space.']);
  await call('context_close', { context_id });
  assert.deepEqual(await listed('notes'), [untouched]);
  const [point, ...rest] = await listed('marks');
  assert.deepEqual(rest, []);
  assert.deepEqual([point.name, point.address, point.size, point.realname, point.comment],
    ['point', '0xffff800000001005', 6, "the 'point'", comment]);
});

test('an external head change refreshes the live SDK core before editing', { skip }, async t => {
  const { call, store } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  const args = { context_id, address: '0x401001' };
  const original = await call('context_checkpoint', { context_id });
  const first = await call('set_comment', { ...args, text: 'first' });
  const restored = await store.restoreRevision(context_id, original.id);
  const second = await call('set_comment', { ...args, text: 'second' });
  assert.equal(second.previous, first.previous);
  const active = await call('context_get', { context_id });
  assert.equal(active.currentRevisionId, second.revision_id);
  assert.equal(active.revisions.find(r => r.id === second.revision_id).parentId, restored.id);
});

test('keeps a newer analysis job and its head intact when an earlier result arrives', async (t) => {
  const { root, store } = await workspace(t);
  const other = new DiskContextStore(root);
  const context = await store.createContext({ name: 'jobs', data: Uint8Array.of(1, 2) });
  await store.recordAnalysisJob(context.id, 'first', 'analyzing');
  await other.recordAnalysisJob(context.id, 'second', 'analyzing');
  await assert.rejects(store.commitRevision(context.id, Uint8Array.of(3), 'analysis', 1, undefined,
    { expectedHead: null, analysisJobId: 'first' }), /newer analysis job/);
  assert.equal(await store.recordAnalysisJob(context.id, 'first', 'failed'), false);
  assert.equal((await other.get(context.id)).analysisJobId, 'second');
  assert.equal((await other.get(context.id)).currentRevisionId, null);
  const revision = await other.commitRevision(context.id, Uint8Array.of(4), 'analysis', 1, undefined,
    { expectedHead: null, analysisJobId: 'second' });
  const saved = await store.get(context.id);
  assert.equal(saved.currentRevisionId, revision.id);
  assert.equal(saved.job, 'idle');
  assert.equal(saved.analysisJobId, undefined);
  assert.deepEqual(await store.getCurrentRzdb(context.id), Uint8Array.of(4));
});

test('exposes native decoder overrides and function bounds through the SDK', {
  skip: skip || needs('RZWEB_FIXTURES', 'RZWEB_NATIVE'),
}, async (t) => {
  const { call } = await workspace(t, true);
  const { execFileSync } = await import('node:child_process');
  const file = join(process.env.RZWEB_FIXTURES, 'tiny');
  const run = (...commands) => execFileSync(process.env.RZWEB_NATIVE,
    ['-N', '-qq', '-e', 'io.cache=false', ...commands.flatMap(cmd => ['-c', cmd]), file],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const [fn] = JSON.parse(run('aa;afij @ sym.inc'));
  const address = '0x' + fn.offset.toString(16);
  const end = '0x' + (fn.offset + 10).toString(16);
  const scope = ' @ ' + address;
  const { context_id } = await call('context_create', { path: file });
  await call('analysis_start', { context_id, depth: 1 });
  const focus = { context_id, address };
  const bound = await call('edit_function_analysis', { ...focus, change: { kind: 'resize', end } });
  assert.deepEqual(bound.function.record, JSON.parse(run('aa;afu ' + end + scope + ';afij' + scope))[0]);
  assert.equal(bound.delta.afterBytes, 10);
  const hinted = await call('edit_decode_overrides', { ...focus, change: { kind: 'size', bytes: 3 } });
  const expected = JSON.parse(run('ahs 3' + scope + ';ahl.j' + scope))[0];
  assert.deepEqual(hinted.overrides.hint, expected);
  const duplicate = await call('edit_decode_overrides', { ...focus, change: { kind: 'size', bytes: 3 } });
  assert.equal(duplicate.changed, false);
  assert.equal((await call('context_get', { context_id })).currentRevisionId, hinted.revision_id);
  const mark = await call('edit_decode_overrides', { ...focus, change: { kind: 'mark-data', bytes: 4 } });
  const native = JSON.parse(run('Cd 4' + scope + ';Cdlj')).filter(row => row.offset === fn.offset);
  assert.deepEqual(mark.overrides.data, native);
  const fork = await call('context_fork', { context_id });
  assert.deepEqual(await call('decode_overrides', { context_id: fork.id, address }), mark.overrides);
});

test('compares independent saved revisions without replacing live analysis', {
  skip: skip || needs('RZWEB_FIXTURES'),
}, async (t) => {
  const { call, engine } = await workspace(t, true);
  const first = await call('context_create', { path: join(process.env.RZWEB_FIXTURES, 'tiny') });
  await call('analysis_start', { context_id: first.context_id, depth: 1 });
  const second = await call('context_create', { path: join(process.env.RZWEB_FIXTURES, 'rebased') });
  await call('analysis_start', { context_id: second.context_id, depth: 1 });
  const current = { context_id: second.context_id };
  const baseline_id = first.context_id;
  const from = (await call('list_functions', { context_id: baseline_id, query: 'sym.inc' })).items[0].address;
  const to = (await call('list_functions', { ...current, query: 'sym.inc' })).items[0].address;
  assert.notEqual(from, to);
  const before = await call('context_get', current);
  const diff = await call('compare_contexts', { ...current, baseline_id, current_address: to,
    baseline_address: from, include_unchanged: true });
  assert.equal(diff.blocksEqual, true);
  assert.ok(diff.items.length > 1);
  assert.ok(diff.items.every(row => row.status === 'unchanged' && !('bytes' in row.current)));
  assert.equal(engine.currentContextId, second.context_id);
  assert.equal((await call('context_get', current)).currentRevisionId, before.currentRevisionId);
  const report = await call('compare_contexts', { ...current, baseline_id, limit: 1 });
  assert.equal(report.items.length, 1);
  assert.ok(report.total > 1);
  const instruction = await call('describe_location', { ...current, address: to, kind: 'instruction' });
  assert.ok(instruction.record.opex);
  const mx = await call('describe_location', { ...current, address: to, kind: 'function' });
  assert.equal(mx.record.name, 'sym.inc');
});

test('reads a matching local ELF companion and rejects the wrong build', {
  skip: skip || needs('RZWEB_CONTAINERS'),
}, async (t) => {
  const { call, engine } = await workspace(t);
  const base = process.env.RZWEB_CONTAINERS;
  const ctx = await call('context_create', { path: join(base, 'shapes-stripped') });
  const before = engine.currentContextId;
  const result = await call('debug_companion_records', {
    context_id: ctx.context_id, path: join(base, 'shapes.debug'), table: 'ixj', limit: 3,
  });
  assert.equal(result.identity.source, 'GNU debug link');
  assert.equal(result.identity.expectedName, 'shapes.debug');
  assert.equal(result.items[0].file, '/fixture/shapes.c');
  assert.equal(result.items.length, 3);
  assert.ok(result.total > 3);
  const mismatched = await call('debug_companion_records', {
    context_id: ctx.context_id, path: join(base, 'other.debug'), table: 'ixj',
  }, true);
  assert.equal(mismatched.code, 'invalid-debug-file');
  assert.match(mismatched.detail, /build ID/);
  assert.equal(engine.currentContextId, before);
});

test('closing a context saves it only when something changed', { skip }, async t => {
  const { call, store } = await workspace(t);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  await call('analysis_start', { context_id, depth: 2 });
  const counts = [];
  for (let i = 0; i < 4; i++) {
    await call('list_functions', { context_id });
    await call('context_close', { context_id });
    counts.push((await store.listRevisions(context_id)).length);
  }
  // restoring adds derived return types, so one more save can follow a reopen.
  assert.ok(counts[1] <= counts[0] + 1);
  assert.deepEqual(counts.slice(2), Array(2).fill(counts[1]));
});

for (const [name, tools, plain, analyzed] of [
  ['nothing', [], 'park', 'analysis'],
  ['a list', ['list_functions'], 'park', 'park,analysis'],
  ['reading', ['disasm', 'xrefs', 'decompile'], 'park', 'analysis'],
  ['a comment', ['set_comment'], 'edits,edits', 'edits,edits,analysis'],
  ['a comment and reading', ['set_comment', 'decompile', 'function_briefing'], 'edits,edits', 'edits,park,edits,analysis'],
  ['lists and a comment', ['list_strings', 'list_functions', 'set_comment'], 'edits,edits', 'edits,edits,analysis'],
]) test('the history after two rounds of ' + name + ' and close', { skip: skip || needs('RZWEB_FIXTURES') }, async t => {
  const { call, store } = await workspace(t, true);
  for (const [depth, expected] of [[0, plain], [2, analyzed]]) {
    const { context_id } = await call('context_create', { path: join(process.env.RZWEB_FIXTURES, 'optimized') });
    if (depth) await call('analysis_start', { context_id, depth });
    for (const text of ['first', 'second']) {
      for (const tool of tools) {
        const args = { context_id, ...!tool.startsWith('list') && { address: '0x1030' }, ...tool === 'set_comment' && { text } };
        await call(tool, args, !depth && ['disasm', 'decompile', 'function_briefing'].includes(tool));
      }
      await call('context_close', { context_id });
    }
    assert.equal((await store.listRevisions(context_id)).map(({ reason }) => reason).join(','), expected, 'depth ' + depth);
  }
});

test('the save kept while tools only read equals a new one, an edit makes another', { skip: skip || needs('RZWEB_FIXTURES') }, async t => {
  const { engine, call } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: join(process.env.RZWEB_FIXTURES, 'optimized') });
  await call('analysis_start', { context_id, depth: 2 });
  // a list makes rizin add its findings to each function.
  const [{ address }] = (await call('list_functions', { context_id })).items;
  let kept = engine.saveRzdb();
  for (const [tool, args] of [
    ['list_functions'], ['list_strings'], ['list_records', { table: 'iij' }], ['list_records', { table: 'iSj' }], ['binary_info'], ['disasm', { address }], ['decompile', { address }],
    ['xrefs', { address }], ['function_graph', { address }], ['function_briefing', { address }], ['read_bytes', { space: 'mapped', address, length: 64 }],
  ]) {
    await call(tool, { context_id, ...args });
    assert.equal(engine.savedRzdb(), kept, tool);
    const now = engine.saveRzdb();
    assert.ok(sameProject(kept, now), tool);
    kept = now;
  }
  const lists = ['aflj', 'axlj', 'izzj'];
  const texts = () => lists.map(list => engine.readReport(list));
  const listed = texts();
  for (const tool of ['xrefs', 'decompile', 'function_briefing', 'function_graph', 'disasm']) {
    await call(tool, { context_id, address, ...tool === 'disasm' && { count: 50 } });
    texts().forEach((report, i) => assert.equal(report, listed[i], tool + ' ' + lists[i]));
  }
  lists.forEach((list, i) => assert.equal(engine.commandResult(list, 'query').output, listed[i].output, list));
  const strings = async more => (await call('list_strings', { context_id, limit: 1000, ...more })).items.map(({ string }) => string);
  const all = await strings();
  assert.deepEqual([...await strings({ limit: 2 }), ...await strings({ offset: 2 })], all);
  assert.ok((await strings({ min_length: 9 })).every(text => text.length >= 9) && all.some(text => text.length < 9));
  assert.deepEqual(await strings(), all);
  const { saveRzdb } = engine;
  let saves = 0;
  engine.saveRzdb = () => { saves++; return saveRzdb.call(engine); };
  for (const text of ['mine', 'mine again']) await call('set_comment', { context_id, address, text });
  assert.equal(saves, 2);
  engine.saveRzdb = saveRzdb;
  assert.ok(!sameProject(kept, engine.savedRzdb()));
  await call('rename_function', { context_id, address, name: 'chosen' });
  assert.equal((await call('list_functions', { context_id })).items.find(row => row.address === address).name, 'chosen');
});

test('raw edits survive work on another context, raw reads add no history', { skip }, async t => {
  const { call, store } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  await call('analysis_start', { context_id, depth: 1 });
  const other = { context_id: (await call('context_create', { path: process.env.RZWEB_TEST_ELF })).context_id };
  assert.equal((await call('command', { ...other, command: 's' })).revision_id, null);
  const saved = (await store.get(context_id)).currentRevisionId;
  await call('command', { context_id, command: 'pdf @ main' });
  assert.equal((await store.get(context_id)).currentRevisionId, saved);
  const edit = await call('command', { context_id, command: 'CCu kept @ main' });
  assert.equal(edit.revision_id, (await store.get(context_id)).currentRevisionId);
  assert.notEqual(edit.revision_id, saved);
  await call('binary_info', other);
  assert.match((await call('command', { context_id, command: 'CC. @ main' })).output, /kept/);
});

for (const allowWrite of [false, true]) {
  test('exports ' + (allowWrite ? 'can replace a project file' : 'never replace a file by default'), { skip }, async t => {
    const { call, root } = await workspace(t, allowWrite);
    const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
    const notes = join(root, 'notes.txt');
    await writeFile(notes, 'keep');
    assert.equal((await call('context_export_bundle', { context_id, path: notes }, true)).code, 'invalid-path');
    assert.equal(await readFile(notes, 'utf8'), 'keep');
    const path = join(root, 'saved.rzwebprj');
    await call('context_export_bundle', { context_id, path });
    await writeFile(path, 'older');
    const again = await call('context_export_bundle', { context_id, path }, !allowWrite);
    assert.equal(again.code, allowWrite ? undefined : 'file-exists');
    assert.equal(Boolean(await readProject(await readFile(path))), allowWrite);
    assert.deepEqual((await readdir(root)).filter(name => name.endsWith('.tmp')), []);
  });
}

test('a line tells what each edit did, also when its revision is gone', { skip }, async t => {
  const { call, root } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  await call('analysis_start', { context_id, depth: 1 });
  const { items: [{ address, name }] } = await call('list_functions', { context_id, query: 'main' });
  await call('rename_function', { context_id, address, name: 'start_here' });
  for (let i = 1; i <= 11; i++) await call('set_comment', { context_id, address, text: 'note ' + i });
  await call('command', { context_id, command: 'CCu last @ ' + address });
  await call('command', { context_id, command: 'pd 2 @ ' + address });
  const refused = { kind: 'convention', name: 'nosuch' };
  await call('edit_function_analysis', { context_id, address, change: refused }, true);
  const { revisions, log } = await call('context_get', { context_id });
  const notes = Array.from({ length: 11 }, (_, i) => `Comment at ${address}: note ${11 - i}`);
  const lines = [`Command: CCu last @ ${address}`, ...notes, `Function ${name} renamed to start_here`];
  assert.match(log.items.at(-1).text, /^Analysis: aa\. \d+ functions, /);
  assert.deepEqual(log.items.slice(0, -1).map(({ text }) => text), lines);
  assert.deepEqual(revisions.map(({ change }) => change), [...lines.slice(0, 10), log.items.at(-1).text]);
  assert.equal(log.items[0].at, revisions[0].createdAt);
  assert.equal((await call('context_get', { context_id, log_offset: 13 })).log.items.length, 1);

  const path = join(root, 'named.rzwebprj');
  await call('context_export_bundle', { context_id, path });
  const imported = await call('context_import', { path });
  assert.deepEqual((await call('context_get', imported)).log, log);
  const fork = await call('context_fork', { context_id, revision_id: revisions[2].id });
  assert.equal((await call('context_get', { context_id: fork.id })).log.total, log.total - 2);
  await call('context_restore_revision', { context_id, revision_id: revisions[2].id });
  assert.equal((await call('context_get', { context_id })).revisions[0].change, `Restored: Comment at ${address}: note 10`);
});

test('one unreadable project file does not hide the others', async t => {
  const { call, store, root } = await workspace(t);
  const kept = await store.createContext({ name: 'kept', data: Uint8Array.of(1) });
  const gone = await store.createContext({ name: 'gone', data: Uint8Array.of(1) });
  await writeFile(join(root, 'contexts', 'damaged.json'), '{ not json');
  assert.deepEqual((await call('context_list', {})).items.map(row => row.id).sort(), [kept.id, gone.id].sort());
  const last = await store.createContext({ name: 'last', data: Uint8Array.of(2) });
  await store.delete(last.id);
  assert.ok(await store.getArtifact(last.artifactHash), 'the damaged project may still need it');
  await rm(join(root, 'contexts', 'damaged.json'));
  await store.delete((await store.createContext({ name: 'last', data: Uint8Array.of(2) })).id);
  assert.equal(await store.getArtifact(last.artifactHash), null);
});

test('a file whose type databases do not load opens and says which', { skip }, async t => {
  const { call, engine, store } = await workspace(t);
  const path = process.env.RZWEB_TEST_ELF;
  await engine.ensureModule();
  const { FS } = engine.module;
  const share = '/usr/local/share/rizin', types = share + '/types';
  FS.chmod(share, 0o755);
  FS.chmod(types, 0o755);
  const without = async (file, name, args) => {
    FS.rename(file, file + '.away');
    return call(name, args).finally(() => FS.rename(file + '.away', file));
  };
  const told = async (database, name, args) => {
    const { warning } = await without(`${types}/${database}.sdb`, name, args);
    assert.ok(warning?.includes(`(${database})`), `${name} without ${database}: ${warning}`);
  };
  for (const name of ['types-atomic', 'types-libc', 'types-64', 'functions-libc', 'types-linux']) await told(name, 'context_create', { path });
  for (const [file, names] of [
    ['pe64.exe', ['types-windows', 'types-x86-windows-64', 'functions-windows']], ['mac.o', ['types-macos', 'functions-macos']],
  ]) for (const name of names) await told(name, 'context_create', { path: join(process.env.RZWEB_FIXTURES, file) });
  assert.match((await without(types, 'context_create', { path })).warning, /types-atomic, types-libc, .*functions-linux/);

  const { id } = await store.createContext({ name: 'saved', data: await readFile(path) });
  await told('functions-linux', 'analysis_start', { context_id: id, depth: 1 });
  assert.equal((await store.get(id)).achievedDepth, 1);
  assert.equal((await call('context_create', { path })).warning, undefined);
});

test('a program that only declares types of the system opens', { skip }, async t => {
  const { call } = await workspace(t);
  const path = debugSample('declared.o');
  const { context_id } = await call('context_create', { path });
  for (const name of ['tm', 'timeval', 'sigaction', '_IO_FILE', 'sigval']) {
    const { items } = await call('list_records', { context_id, table: 'tj', query: name });
    assert.equal(items.find(({ record }) => record.type === name)?.record.size, 0, name);
  }
  assert.ok((await call('analysis_start', { context_id, depth: 1 })).functions > 0);
});

test('a program opens whatever names of the type databases it takes for its own types', { skip }, async t => {
  const { root, call } = await workspace(t);
  const names = new Set();
  for (const path of [process.env.RZWEB_TEST_ELF, ...['pe64.exe', 'mac.o'].map(file => join(process.env.RZWEB_FIXTURES, file))]) {
    const { context_id } = await call('context_create', { path });
    for (let offset = 0, total = 1; offset < total; offset += 250) {
      const page = await call('list_records', { context_id, table: 'tj', offset, limit: 250 });
      total = page.total;
      for (const { record } of page.items) names.add(record.type);
    }
  }
  assert.ok(names.size > 1000);
  for (const language in languages) for (const whole of [false, true]) for (const [turn] of kinds.entries()) {
    const own = [...names].map((name, i) => ({ name, kind: kinds[(i + turn) % kinds.length] }));
    const path = join(root, `${language}-${whole}-${turn}.o`);
    await writeFile(path, namedTypes(own, { language, whole }));
    const { context_id, warning } = await call('context_create', { path });
    assert.equal(warning, undefined, path);
    const { items } = await call('list_records', { context_id, table: 'tj', query: 'sock_domain' });
    assert.equal(items[0].record.kind, own.find(({ name }) => name === 'sock_domain').kind, path);
    assert.equal((await call('analysis_start', { context_id, depth: 1 })).status, 'idle', path);
  }
});

test('a runtime that lists no type databases still opens files', { skip: skip || Boolean(process.env.RZWEB_MANIFEST_SHA256) && 'the manifest of this run is fixed' }, async t => {
  const { root, call, engine } = await workspace(t);
  const dir = process.env.RZWEB_WASM_DIR;
  for (const file of ['rizin.js', 'rizin.wasm']) await symlink(join(dir, file), join(root, file));
  process.env.RZWEB_WASM_DIR = root;
  await engine.ensureModule().finally(() => { process.env.RZWEB_WASM_DIR = dir; });
  const { FS } = engine.module;
  const data = '/usr/local/share/rizin', types = data + '/types';
  FS.chmod(data, 0o755);
  FS.rename(types, types + '.away');
  t.after(() => FS.rename(types + '.away', types));
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  assert.ok((await call('analysis_start', { context_id, depth: 1 })).functions > 0);
});

test('a prototype keeps what was not edited, and a removed function leaves the notes there', { skip }, async t => {
  const { call } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: join(process.env.RZWEB_FIXTURES, 'dwarf4') });
  await call('analysis_start', { context_id, depth: 2 });
  const { address } = (await call('list_functions', { context_id, query: 'dbg.area' })).items[0];
  const on = { context_id, address };
  const read = async () => (await call('describe_location', { ...on, kind: 'function' }));
  const edit = change => call('edit_function_analysis', { ...on, change });
  const { prototype } = await read();
  assert.deepEqual(prototype, { returns: 'int', parameters: [{ name: 'a', type: 'Point *' }] });
  assert.equal((await edit({ kind: 'prototype', ...prototype })).changed, false);
  const wanted = { returns: 'char *', parameters: [...prototype.parameters, { name: 'pick', type: 'int (*)(int a)' }], variadic: true };
  await edit({ kind: 'prototype', ...wanted });
  await call('context_close', { context_id });
  const { record, signature, prototype: kept } = await read();
  assert.deepEqual([record.name, kept.returns, kept.variadic, kept.parameters.map(row => row.name)], ['dbg.area', 'char *', true, ['a', 'pick']]);
  assert.equal(signature, 'char * dbg.area(Point *a, int (*pick)(int a), ...);');
  assert.equal((await call('function_briefing', on)).prototype, signature);

  await call('set_comment', { ...on, text: 'stays' });
  await edit({ kind: 'remove' });
  assert.equal((await call('describe_location', { ...on, kind: 'function' }, true)).code, 'not-found');
  assert.equal((await call('disasm', { ...on, count: 1 })).rows[0].comment, 'stays');
});

test('a project equals its own revision, also after it was reopened', { skip: skip || needs('RZWEB_FIXTURES') }, async t => {
  const { call } = await workspace(t, true);
  const cpp = existsSync(join(process.env.RZWEB_FIXTURES, 'classes')) ? ['classes'] : [];
  for (const name of ['debug-pie', 'dwarf4', ...cpp]) {
    const { context_id } = await call('context_create', { path: join(process.env.RZWEB_FIXTURES, name) });
    await call('analysis_start', { context_id, depth: 2 });
    await call('edit_type', { context_id, change: { kind: 'import', source: 'struct ops { int (*open)(int fd); int refs; };' } });
    const { address } = (await call('list_functions', { context_id, query: 'dbg.main' })).items[0];
    await call('edit_function_analysis', { context_id, address, change: { kind: 'prototype', returns: 'int',
      parameters: [{ name: 'ops', type: 'const struct ops *' }], variadic: true } });
    const changes = async () => (await call('compare_contexts', { context_id, baseline_id: context_id })).items;
    assert.deepEqual(await changes(), [], name);
    await call('context_close', { context_id });
    assert.deepEqual(await changes(), [], name + ' reopened');
    const { layout } = await call('inspect_type', { context_id, category: 'type', name: 'ops' });
    assert.deepEqual(layout.map(field => [field.name, field.offset]), [['open', 0], ['refs', 8]]);
  }
});

const inner = [
  'struct inner { int a; int b; };',
  'typedef struct inner inner_t;',
  'struct outer { struct inner in; int after; };',
  'struct list { struct inner *next; struct inner rows[2]; int (*each)(struct inner *row); };',
  'union either { struct inner in; long l; };',
  'struct far { struct outer o; };',
  'struct lone { int inner; };',
  'int take(struct inner *p);',
  'int keep(int inner);',
].join('\n');

test('a type in use is only renamed or removed on request', { skip }, async t => {
  const { call, client } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  const edit = change => call('edit_type', { context_id, change });
  const type = (name, address) => call('inspect_type', { context_id, category: 'type', name, address });
  await edit({ kind: 'import', source: inner });
  const listed = await call('list_records', { context_id, table: 'tj', limit: 200 });
  const before = await type('outer', '0x400000');
  const at = ({ values }, name) => values.filter(value => value.name === name).map(({ offset, value }) => [offset, value])[0];
  assert.deepEqual(at(before, 'after'), [8, '0']);

  const users = { types: ['either', 'inner_t', 'list', 'outer'], callables: ['each', 'take'], functions: [], globals: [] };
  for (const change of [{ kind: 'rename', name: 'inner', next: 'core' }, { kind: 'remove', name: 'inner' }]) {
    const refused = await client.callTool({ name: 'edit_type', arguments: { context_id, change } });
    assert.equal(refused.isError, true);
    const { code, message, detail } = JSON.parse(refused.content[0].text);
    assert.equal(code, 'type-in-use');
    assert.match(message, /either, inner_t, list, outer, each\(\), take\(\)/);
    assert.deepEqual(detail, users);
    assert.deepEqual(await call('list_records', { context_id, table: 'tj', limit: 200 }), listed);
  }

  const renamed = await edit({ kind: 'rename', name: 'inner', next: 'core', confirm: true });
  assert.deepEqual([renamed.types, renamed.callables], [['core', 'inner', ...users.types].sort(), users.callables]);
  const after = await type('outer', '0x400000');
  assert.deepEqual([after.record.size, after.values], [before.record.size, before.values]);
  assert.deepEqual(after.members.members, { in: 'struct core', after: 'int' });

  // the removed type leaves 8 unknown bytes in each user, also after reopening.
  const removed = await edit({ kind: 'remove', name: 'core', confirm: true });
  assert.deepEqual([removed.types, removed.callables], [['core', 'far', ...users.types].sort(), users.callables]);
  const left = await type('outer', '0x400000');
  assert.deepEqual([left.record.size, left.members.members], [96, { in: 'unknown_t', after: 'int' }]);
  assert.deepEqual(at(left, 'after'), [8, '0']);
  await call('context_close', { context_id });
  assert.deepEqual(await type('outer', '0x400000'), left);

  assert.deepEqual((await edit({ kind: 'remove', name: 'lone' })).types, ['lone']);
});

test('a new definition reaches everything that uses the type', { skip }, async t => {
  const { call } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  const edit = (change, refused) => call('edit_type', { context_id, change }, refused);
  const type = name => call('inspect_type', { context_id, category: 'type', name });
  const names = ['inner', 'outer', 'list', 'either', 'far', 'level', 'label_t', 'visit_t', 'grid_t', 'inner_t'];
  const all = async () => Object.fromEntries(await Promise.all(names.map(async name => [name, await type(name)])));
  await edit({ kind: 'import', source: [inner, 'enum level { LOW = 1, HIGH = 2 };', 'typedef char label_t[16];',
    'typedef int (*visit_t)(struct inner *row);', 'typedef struct inner *grid_t[2][3];'].join('\n') });
  const before = await all();
  assert.equal(before.label_t.declaration.trim(), 'typedef char label_t[16];');
  assert.equal(before.grid_t.declaration.trim(), 'typedef struct inner * grid_t[2][3];');

  for (const name of names) {
    const { changed } = await edit({ kind: 'replace', name, source: before[name].declaration, confirm: true });
    assert.equal(changed, false, name);
  }
  assert.deepEqual(await all(), before);

  const source = before.inner.declaration.replace('int b;', 'int b;\n\tlong c;');
  const refused = await edit({ kind: 'replace', name: 'inner', source }, true);
  assert.deepEqual([refused.code, refused.detail.types], ['type-in-use', ['either', 'grid_t', 'inner_t', 'list', 'outer', 'visit_t']]);
  for (const [text, reason] of [
    ['struct inner { int', /line 1/], ['struct other { int a; };', /has to define inner/],
    ['struct inner { MISSING a; };', /does not know the type of inner\.a/], ['struct inner { int a; };\nstruct outer { int b; };', /outer/],
  ]) {
    assert.match(JSON.stringify(await edit({ kind: 'replace', name: 'inner', source: text, confirm: true }, true)), reason);
    assert.deepEqual(await all(), before);
  }

  await edit({ kind: 'replace', name: 'inner', source, confirm: true });
  const after = await all();
  assert.deepEqual(['inner', 'outer', 'list', 'either', 'far'].map(name => [before[name].size, after[name].size]),
    [[8, 16], [12, 24], [32, 48], [8, 16], [12, 24]]);
  await edit({ kind: 'replace', name: 'level', source: 'enum level { LOW = 1, HIGH = 4, MAX = 8 };' });
  await edit({ kind: 'replace', name: 'label_t', source: 'typedef char label_t[32];' });
  const edited = await all();
  assert.deepEqual(edited.level.members.values, { LOW: 1, HIGH: 4, MAX: 8 });
  assert.equal(edited.label_t.target, 'char [32]');
  await call('context_close', { context_id });
  assert.deepEqual(await all(), edited);
});

const debugSample = name => fileURLToPath(new URL('debug/' + name, import.meta.url));

test('a definition from debug information that is saved without a change stays the same', { skip: skip || needs('RZWEB_FIXTURES', 'RZWEB_CONTAINERS') }, async t => {
  const { call } = await workspace(t, true);
  const rows = async (context_id, table) => (await call('list_records', { context_id, table, limit: 250 })).items.map(({ record }) => record);
  const { context_id: plain } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  const known = new Set((await rows(plain, 'tsj')).concat(await rows(plain, 'tuj'), await rows(plain, 'tej')).map(({ name }) => name));
  for (const path of [
    debugSample('callbacks.o'), debugSample('virtual.o'),
    ...['classes', 'dwarf4', 'globals', 'libmaths.so', 'templates'].map(file => join(process.env.RZWEB_FIXTURES, file)),
    ...['shapes.debug', 'point.exe'].map(file => join(process.env.RZWEB_CONTAINERS, file)),
  ]) {
    const { context_id } = await call('context_create', { path });
    if (path.endsWith('.exe')) {
      for (const { name } of (await rows(context_id, 'tsj')).concat(await rows(context_id, 'tuj'), await rows(context_id, 'tej'))) known.add(name);
      await call('attach_file', { context_id, path: path.replace('.exe', '.pdb') });
      await call('analysis_start', { context_id, depth: 1 });
    }
    const own = (await rows(context_id, 'tsj')).concat(await rows(context_id, 'tuj'), await rows(context_id, 'tej')).filter(({ name }) => !known.has(name));
    assert.ok(path.endsWith('.exe') ? own.some(({ name }) => name === 'point') : own.length, path);
    for (const { name, members } of own) {
      const type = () => call('inspect_type', { context_id, category: 'type', name });
      const before = await type();
      for (const member of Object.keys(members ?? {})) assert.match(before.declaration, new RegExp('\\b' + member.replaceAll('.', '\\.') + '\\b'), `${path}: ${name}`);
      // the same text is not read again, with a comment behind it, it is. no c text declares a template.
      for (const added of (/\W/.test(name) ? [''] : ['', '// read again'])) {
        const { changed } = await call('edit_type', { context_id, change: { kind: 'replace', name, source: before.declaration + added, confirm: true } });
        assert.equal(changed, false, `${path}: ${name}`);
        assert.deepEqual(await type(), before, path);
      }
    }
  }
});

test('an edited definition from debug information keeps the names of its other members', { skip }, async t => {
  const { call } = await workspace(t, true);
  for (const [file, name, names] of [
    ['callbacks.o', 'operations', ['open', 'close', 'find', 'table', 'chain', 'pick', 'handler', 'data', 'fixed', 'write', 'added']],
    ['callbacks.o', 'action', ['simple', 'full', 'flags', 'added']],
    ['virtual.o', 'shape', ['_vptr.shape', 'id', 'callback', 'method', 'field', 'added']],
  ]) {
    const { context_id } = await call('context_create', { path: debugSample(file) });
    const type = () => call('inspect_type', { context_id, category: 'type', name });
    const source = (await type()).declaration.replace(/\};\s*$/, '\tint added;\n};');
    assert.equal((await call('edit_type', { context_id, change: { kind: 'replace', name, source, confirm: true } })).changed, true);
    const { members, layout } = await type();
    assert.deepEqual([Object.keys(members.members), layout.map(field => field.name)], [names, names]);
    await call('context_close', { context_id });
    assert.deepEqual((await type()).members, members);
  }
});

test('an edited definition keeps its offsets from debug information, or says which types were aligned anew', { skip }, async t => {
  const { call } = await workspace(t, true);
  for (const [file, name, source, offsets, size, realigned] of [
    ['callbacks.o', 'packed', 'unsigned char label; int (*call)(short);', [0, 1], 9],
    ['callbacks.o', 'packed', 'char tag; int (*call)(short); int more; char last;', [0, 1, 9, 13], 14],
    ['virtual.o', 'square', 'unsigned side; bool (*accept)(const struct square *);', [48, 56], 64],
    ['virtual.o', 'square', 'int side;', [48], 52],
    ['callbacks.o', 'packed', 'short tag; int (*call)(short);', [0, 8], 16, ['packed']],
    ['virtual.o', 'square', 'int side; int more; bool (*accept)(const struct square *);', [48, 52, 56], 64, ['square']],
  ]) {
    for (const kind of ['replace', 'import']) {
      const { context_id } = await call('context_create', { path: debugSample(file) });
      const layout = () => call('inspect_type', { context_id, category: 'type', name });
      assert.deepEqual((await layout()).layout.map(({ offset }) => offset), name === 'packed' ? [0, 1] : [48, 56]);
      const text = `struct ${name} { ${source} };`;
      const done = await call('edit_type', { context_id, change: { kind, ...(kind === 'replace' && { name }), source: text, confirm: true } });
      assert.deepEqual([done.changed, done.realigned], [true, realigned], source);
      const after = await layout();
      assert.deepEqual([after.layout.map(({ offset }) => offset), after.size], [offsets, size], kind + ' ' + source);
      await call('context_close', { context_id });
      assert.deepEqual(await layout(), after);
      await call('context_close', { context_id });
    }
  }
});

test('an object file with several variables at one address opens again', { skip }, async t => {
  const { call } = await workspace(t);
  const { context_id } = await call('context_create', { path: debugSample('callbacks.o') });
  const names = async () => (await call('list_records', { context_id, table: 'avglj' })).items.map(({ record }) => record.name).sort();
  assert.deepEqual(await names(), ['action', 'holder', 'operations', 'packed', 'sized']);
  await call('analysis_start', { context_id, depth: 1 });
  await call('context_close', { context_id });
  assert.deepEqual(await names(), ['action', 'holder', 'operations', 'packed', 'sized']);
});

test('a type used only by variables is not removed silently', { skip: skip || needs('RZWEB_FIXTURES') }, async t => {
  const { call, client } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: join(process.env.RZWEB_FIXTURES, 'dwarf4') });
  await call('analysis_start', { context_id, depth: 1 });
  const change = { kind: 'remove', name: 'Point' };
  const refused = await client.callTool({ name: 'edit_type', arguments: { context_id, change } });
  const { detail } = JSON.parse(refused.content[0].text);
  assert.ok(detail.globals.includes('origin'), JSON.stringify(detail));
  assert.ok(detail.functions.some(name => name.endsWith('.area')), JSON.stringify(detail));
});

// as gcc 14 on x86-64 lays them out.
const enumLayouts = [
  ['tone', '{ DARK = -2, PALE, MID = 0x7fffffff }', 4, 28, [4, 12, 26], { DARK: -2, PALE: -1, MID: 2147483647 }],
  ['plain', '{ ZERO, ONE, SEVEN = 7 }', 4, 28, [4, 12, 26], { ZERO: 0, ONE: 1, SEVEN: 7 }],
  ['mask', '{ HIGH = 0x80000000, ALL = ~0u }', 4, 28, [4, 12, 26], { HIGH: 2147483648, ALL: 4294967295 }],
  ['mixed', '{ LEAST = -1, MOST = 0xffffffff }', 8, 56, [8, 24, 50], { LEAST: -1, MOST: 4294967295 }],
  ['wide', '{ FAR = 1ll << 40, NEAR = -5000000000 }', 8, 56, [8, 24, 50], { FAR: 1099511627776, NEAR: -5000000000 }],
  ['top', '{ LARGEST = 0x7fffffffffffffff, LESS = -0x80000001ll }', 8, 56, [8, 24, 50], { LARGEST: '9223372036854775807', LESS: -2147483649 }],
  ['full', '{ LAST = 0xfffffffffffffffe, NEXT }', 8, 56, [8, 24, 50], { LAST: '18446744073709551614', NEXT: '18446744073709551615' }],
  ['upper', '{ HALF = 1ull << 63, REST = ~0ull }', 8, 56, [8, 24, 50], { HALF: '9223372036854775808', REST: '18446744073709551615' }],
  ['byte', ': unsigned char { B0 = 1, B1 = 255 }', 1, 10, [1, 3, 8], { B0: 1, B1: 255 }],
  ['narrow', ': short { N0 = -3, N1 }', 2, 16, [2, 6, 14], { N0: -3, N1: -2 }],
  ['large', ': unsigned long long { L0 = 1, L1 = ~0ull }', 8, 56, [8, 24, 50], { L0: 1, L1: '18446744073709551615' }],
  ['word', ': long { W0 = -1, W1 = 1 }', 8, 56, [8, 24, 50], { W0: -1, W1: 1 }],
];

test('an imported enum has the size, the sign and the values that a compiler gives it', { skip }, async t => {
  const { call } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  const source = enumLayouts.map(([name, body]) => `enum ${name} ${body};
struct ${name}_box { char a; enum ${name} one; char b; enum ${name} many[3]; enum ${name} few : 5; short c; };`).join('\n') + '\nenum sizes { BYTE = sizeof(enum byte), NARROW = sizeof( enum narrow ), WORD = sizeof(enum word), PLAIN = sizeof(enum plain), SHORT = sizeof(enum short_name) };\nenum short_name : unsigned { S0 = 4000000000 };';
  await call('edit_type', { context_id, change: { kind: 'import', source } });
  const type = name => call('inspect_type', { context_id, category: 'type', name });
  const read = async () => {
    const found = [];
    for (const [name, body] of enumLayouts) {
      const { record, members } = await type(name), { size, layout } = await type(name + '_box');
      const at = Object.fromEntries(layout.map(member => [member.name, member.offset]));
      found.push([name, body, record.size / 8, size, [at.one, at.many, at.c], members.values]);
    }
    return found;
  };
  assert.deepEqual(await read(), enumLayouts);
  assert.deepEqual((await type('sizes')).members.values, { BYTE: 1, NARROW: 2, WORD: 8, PLAIN: 4, SHORT: 4 });
  assert.match((await type('short_name')).declaration, /^enum short_name : unsigned int \{\n\tS0 = 0xee6b2800\n/);
  for (const [name] of enumLayouts) {
    const { declaration } = await type(name);
    const { changed } = await call('edit_type', { context_id, change: { kind: 'replace', name, source: declaration + '\n' } });
    assert.equal(changed, false, declaration);
  }
  await call('context_close', { context_id });
  assert.deepEqual(await read(), enumLayouts);
});

test('unnamed types open and typedefs name their target', { skip }, async t => {
  const { call } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  const add = (...lines) => call('edit_type', { context_id, change: { kind: 'import', source: lines.join('\n') } });
  await add('typedef struct { int x; int y; } point_t;', 'typedef enum { RED = 1, BLUE = 4 } color_t;',
    'typedef int (*callback_t)(int code);', 'struct ops { int (*each)(int row); int n; callback_t done; };');
  const type = name => call('inspect_type', { context_id, category: 'type', name });
  const point = await type('point_t'), ops = await type('ops');
  assert.deepEqual([point.target, point.record.size], ['struct anonymous struct 0', 64]);
  assert.deepEqual((await type('anonymous struct 0')).members.members, { x: 'int', y: 'int' });
  assert.equal((await type('color_t')).target, 'enum anonymous enum 0');
  assert.deepEqual((await type('anonymous enum 0')).members.values, { RED: 1, BLUE: 4 });
  assert.equal((await call('inspect_type', { context_id, category: 'type', name: 'FILE' }, true)).code, 'not-found');

  await call('context_close', { context_id });
  assert.deepEqual([await type('point_t'), await type('ops')], [point, ops]);
  await add('typedef struct { long z; } depth_t;');
  assert.equal((await type('depth_t')).target, 'struct anonymous struct 1');
  assert.deepEqual(await type('point_t'), point);
});

test('a preview reads the same members every time', { skip }, async t => {
  const { call } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  await call('edit_type', { context_id, change: { kind: 'import', source: [
    'struct inner { int a; int b; };', 'struct outer { struct inner in; struct inner *next; struct inner many[2]; int after; };',
  ].join('\n') } });
  const preview = () => call('inspect_type', { context_id, category: 'type', name: 'outer', address: '0x400000' });
  const first = await preview();
  assert.equal(first.values.at(-1).offset, 0x20);
  assert.deepEqual(await preview(), first);
});

test('removing an unused type changes no other', { skip }, async t => {
  const { call } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  const edit = change => call('edit_type', { context_id, change });
  await edit({ kind: 'import', source: 'typedef int (*callback_t)(int code);\nstruct lone { int z; };' });
  const type = () => call('inspect_type', { context_id, category: 'type', name: 'callback_t' });
  const before = await type();
  assert.match(before.target, /int code/);
  assert.deepEqual((await edit({ kind: 'remove', name: 'lone' })).types, ['lone']);
  assert.deepEqual(await type(), before);
});

test('headers import with comments, and a refused one says why', { skip }, async t => {
  const { call, client } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  const receipt = await call('edit_type', { context_id, change: { kind: 'import', source: [
    '/*', ' # packet header, "not closed', ' */', 'struct packet { int kind; /* bytes */ int length; };',
    'int deliver(struct packet *p /* never null */, int n); // end of file',
  ].join('\n') } });
  assert.deepEqual([receipt.types, receipt.callables], [['packet'], ['deliver']]);
  for (const [source, reason] of [
    ['struct tagged { int kind; union { int i; float f; }; };', /Rizin needs a name for every struct or union member/],
    ['struct ok { int a; };\nint send(int a);', /Rizin already has a function type named send\./],
    ['struct ok { int a; };\n_Static_assert(sizeof(int) == 4, "int");', /_Static_assert/],
    ['struct ok { int a; };\n\nstruct { int', /line 3/],
  ]) {
    const answer = await client.callTool({ name: 'edit_type', arguments: { context_id, change: { kind: 'import', source } } });
    assert.equal(answer.isError, true);
    assert.match(answer.content[0].text, reason);
  }

  const again = (source, confirm, failure) => call('edit_type', { context_id, change: { kind: 'import', source, confirm } }, failure);
  const header = 'struct packet { int kind; int length; };\nint deliver(struct packet *p, int n);\n';
  assert.equal((await again(header)).changed, false);
  const wider = header.replace('int length', 'long length');
  const asked = await again(wider, undefined, true);
  assert.deepEqual([asked.code, asked.detail.types, asked.detail.callables], ['type-in-use', ['packet'], ['deliver']]);
  assert.match(asked.message, /^Rizin already has a type named packet and a function type named deliver\. Nothing was changed\. .*confirm: true/);
  assert.deepEqual((await again(wider, true)).types, ['packet']);
  assert.equal((await call('inspect_type', { context_id, category: 'type', name: 'packet' })).size, 16);
});

test('an unknown type is reported as missing', { skip }, async t => {
  const { call, client } = await workspace(t);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  for (const [category, message] of [['type', 'Unknown type.'], ['callable', 'Unknown prototype.']]) {
    const answer = await client.callTool({ name: 'inspect_type', arguments: { context_id, category, name: 'nope_t' } });
    assert.ok(answer.isError);
    assert.deepEqual(JSON.parse(answer.content[0].text), { code: 'not-found', message });
  }
});

// 0x1000 calls all others. 0x1020 also owns the block at 0x1010, 0x1030 the one at 0x1050.
const blocks = Buffer.from(['e81b000000e826000000e831000000c3', '31c0eb15', '85ff74ecb801000000c3', '83ff01741b31c0c3',
  'b80300000090c3', 'b802000000c3'].map(row => row.padEnd(32, 'c')).join(''), 'hex');

test('an address belongs to the function whose block holds it', { skip }, async t => {
  const { root, call } = await workspace(t);
  const path = join(root, 'blocks.bin');
  await writeFile(path, blocks);
  const { context_id } = await call('context_create', { path, target: { arch: 'x86', bits: 64, bigEndian: false, base: 4096 } });
  await call('analysis_start', { context_id, depth: 2 });
  for (const [address, owner] of [['0x1020', '0x1020'], ['0x1012', '0x1020'], ['0x1045', '0x1040'], ['0x1052', '0x1030']]) {
    const on = { context_id, address };
    assert.equal((await call('describe_location', { ...on, kind: 'function' })).address, owner);
    assert.equal((await call('function_briefing', on)).summary.address, owner);
    assert.equal((await call('xrefs', { ...on, scope: 'function' })).address, owner);
    const { command } = await call('search_records', { context_id, domain: 'instructions', function_address: address, query: 'r' });
    assert.equal(command, 'pdfj @ ' + owner);
  }
  for (const [name, args] of [['describe_location', { kind: 'function' }], ['function_briefing', {}], ['xrefs', { scope: 'function' }]]) {
    assert.equal((await call(name, { context_id, address: '0x1048', ...args }, true)).code, 'not-found');
  }
});

test('briefings list the variables and the strings a function refers to', { skip: skip || needs('RZWEB_FIXTURES') }, async t => {
  const { call } = await workspace(t);
  // from native aflj and izzj. 0x1150 lies past the first function's end, the code of the last two reads as text.
  for (const [file, address, variables, expected] of [
    ['stripped', '0x1130', [], []],
    ['optimized', '0x1050', ['n'], [[0x2004, 'value %d\n']]],
    ['debug-pie', '0x1170', ['n', 'v', 'var_28h', 'var_1ch', 'var_10h', 'var_ch'], [[0x2004, 'value %d\n']]],
    ['debug-pie', '0x1139', ['arg1', 'var_ch'], []],
    ['debug-pie', '0x1050', ['arg3'], []],
  ]) {
    const { context_id } = await call('context_create', { path: join(process.env.RZWEB_FIXTURES, file) });
    await call('analysis_start', { context_id, depth: 1 });
    const { vars, strings } = await call('function_briefing', { context_id, address });
    assert.deepEqual(vars.map(row => row.name), variables, file + ' ' + address);
    assert.deepEqual(strings.map(row => [row.vaddr, row.string]), expected, file + ' ' + address);
  }
});

test('briefings read whole strings at the address the code uses', { skip: skip || needs('RZWEB_FIXTURES') }, async t => {
  const { root, call } = await workspace(t);
  const briefing = async (name, data, address, target) => {
    const path = join(root, name);
    await writeFile(path, data);
    const { context_id } = await call('context_create', { path, target });
    await call('analysis_start', { context_id, depth: 2 });
    return (await call('function_briefing', { context_id, address })).strings.map(row => [row.vaddr, row.string]);
  };
  const program = await readFile(join(process.env.RZWEB_FIXTURES, 'optimized'));
  program.write('n\u00e9 \u00e0 %d', 0x2004);
  assert.deepEqual(await briefing('accents', program, '0x1050'), [[0x2004, 'n\u00e9 \u00e0 %d']]);
  for (const text of ['%d\n', '\\nd', '\u65e5\u672c', 'line\ntwo']) {
    program.write(text + '\0', 0x2004);
    assert.deepEqual(await briefing('short', program, '0x1050'), [[0x2004, text]]);
  }
  program.write('8b05ba2f0000488d3da70f0000488d351df4ffffc3', 0x1050, 'hex');
  program.write('caf\u00e9\0', 0x2004, 'utf16le');
  assert.deepEqual(await briefing('mixed', program, '0x1050'), [[0x2004, 'caf\u00e9'], [0x481, '__libc_start_main']]);
  const raw = Buffer.alloc(0x60, 0xcc);
  raw.set([0xe8, 0x0b, 0, 0, 0, 0xb8, 0x20, 0x80, 0, 0, 0xb8, 0x10, 0x80, 0, 0, 0xc3]);
  raw.set([0x41, 0x57, 0x41, 0x56, 0x41, 0x55, 0xb8, 0x30, 0x80, 0, 0, 0xc3], 0x10);
  raw.write('first text\0', 0x20);
  raw.write('second t\u00e9xt\0', 0x30);
  const target = { arch: 'x86', bits: 64, bigEndian: false, base: 0x8000 };
  assert.deepEqual(await briefing('raw', raw, '0x8000', target), [[0x8020, 'first text']]);
  assert.deepEqual(await briefing('raw', raw, '0x8010', target), [[0x8030, 'second t\u00e9xt']]);
});

test('comments are searched, listed and compared as they were written', { skip }, async t => {
  const { call } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  const copy = await call('context_fork', { context_id });
  const notes = ['config in C:\\tools\\new', 'v\u00e9rifi\u00e9', '\u6771\u4eac note', '\u043f\u0435\u0440\u0432\u044b\u0439',
    'tab\there\nand "quoted"', 'literal \\xc3\\n', 'bell \u0007 end'];
  const at = i => '0x' + (0x401106 + i).toString(16);
  for (const [i, text] of notes.entries()) await call('set_comment', { context_id, address: at(i), text });
  for (const [i, query] of ['C:\\tools', 'v\u00e9rifi\u00e9', '\u6771\u4eac', '\u043f\u0435\u0440\u0432', 'here\nand "quoted"',
    '\\xc3', '\u0007 end'].entries()) {
    const found = await call('search_records', { context_id, domain: 'comments', query });
    assert.deepEqual(found.hits.map(hit => [hit.address, hit.label]), [[at(i), notes[i]]], query);
    const listed = await call('list_records', { context_id, table: 'CClj', query });
    assert.deepEqual(listed.items.map(item => [item.address, item.record.name]), [[at(i), notes[i]]], query);
  }
  const { items } = await call('compare_contexts', { context_id, baseline_id: copy.id });
  assert.deepEqual(items.map(row => row.current?.data.name), notes);
});

test('searches and filters read the text of a record, not its address, type or field names', { skip }, async t => {
  const { call, engine } = await workspace(t);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  await call('analysis_start', { context_id, depth: 1 });
  const search = async (domain, query) =>
    (await call('search_records', { context_id, domain, query })).hits.map(hit => hit.label);
  const names = (command, field, query) => engine.cmdj(command).map(row => row[field]).filter(name => name.includes(query));
  assert.deepEqual(await search('strings', 'ascii'), []);
  assert.deepEqual(await search('strings', '40'), names('izzj', 'string', '40'));
  assert.deepEqual(await search('functions', '40'), []);
  assert.deepEqual(await search('symbols', 'func'), []);
  assert.deepEqual((await search('symbols', 'start')).sort(), names('isj', 'name', 'start').sort());
  const [inc] = (await call('search_records', { context_id, domain: 'functions', query: 'sym.inc' })).hits;
  assert.deepEqual(await search('functions', inc.address), ['sym.inc']);
  assert.deepEqual(await search('functions', String(Number(inc.address))), ['sym.inc']);
  const list = async query => (await call('list_functions', { context_id, query })).items.map(item => item.name);
  assert.deepEqual(await list('40'), []);
  assert.deepEqual(await list(String(Number(inc.address))), ['sym.inc']);
  assert.ok((await list('0x4011')).includes('sym.inc'));

  const filter = async (table, query) => (await call('list_records', { context_id, table, query })).items.map(item => item.record);
  for (const query of ['size', 'vaddr', 'false', inc.address.slice(4)]) assert.deepEqual(await filter('isj', query), [], query);
  assert.ok((await filter('isj', 'func')).every(row => row.type === 'FUNC'));
  for (const query of [inc.address, inc.address.toUpperCase().replace('X', 'x'), '0x00' + inc.address.slice(2), String(Number(inc.address))]) {
    assert.deepEqual((await filter('isj', query)).map(row => row.name), ['inc'], query);
  }
  assert.ok((await filter('isj', '0x4011')).length > 1);
  assert.deepEqual((await filter('tsj', 'tv_usec')).map(row => row.name), ['timeval']);
  assert.ok((await filter('tej', 'AF_UNIX')).length);
  assert.ok((await filter('tfj', 'main')).some(row => row.args.length === 3));
});

test('references are found by the names of both ends', { skip: skip || needs('RZWEB_FIXTURES') }, async t => {
  const { root, call, engine } = await workspace(t);
  const program = { context_id: (await call('context_create', { path: join(process.env.RZWEB_FIXTURES, 'debug-pie') })).context_id };
  await call('analysis_start', { ...program, depth: 1 });
  const search = async (query, more) => (await call('search_records', { ...program, domain: 'references', query, ...more })).hits;
  const pick = hit => [hit.address, hit.label, hit.kind];
  assert.deepEqual((await search('sym.imp.printf', { exact: true })).map(pick), [
    ['0x1030', 'sym.imp.printf -> reloc.printf', 'DATA'], ['0x11cb', 'main -> sym.imp.printf', 'CALL']]);
  assert.deepEqual((await search('value')).map(pick), [['0x11bc', 'main -> str.value__d', 'DATA']]);
  assert.deepEqual((await search('sym.sum', { exact: true })).map(hit => hit.address), ['0x1152', '0x115c', '0x119e']);
  assert.deepEqual((await search('sym.main', { exact: true })).map(pick), [['0x1064', 'entry0 -> main', 'DATA']]);
  assert.deepEqual((await search('0x1139')).map(hit => hit.address), ['0x1152', '0x119e']);
  assert.deepEqual(await search('fe'), []);
  const calls = engine.cmdj('axlj').filter(row => row.type === 'CALL').map(row => '0x' + row.from.toString(16));
  assert.deepEqual((await search('call')).map(hit => hit.address), calls);

  const path = join(root, 'blocks.bin');
  await writeFile(path, Buffer.concat([blocks, Buffer.from('e9abffffff', 'hex')]));
  const split = { context_id: (await call('context_create', { path, target: { arch: 'x86', bits: 64, bigEndian: false, base: 4096 } })).context_id };
  await call('analysis_start', { ...split, depth: 2 });
  const jumps = await call('search_records', { ...split, domain: 'references', query: 'fcn.00001020', exact: true });
  assert.deepEqual(jumps.hits.map(hit => [hit.address, hit.label]), [
    ['0x1000', 'fcn.00001000 -> fcn.00001020'], ['0x1012', 'fcn.00001020 -> fcn.00001020'], ['0x1060', '0x1060 -> fcn.00001020']]);
});

test('ARM and Thumb functions of one file are read in their own mode', { skip }, async t => {
  const { root, call, engine } = await workspace(t, true);
  const path = join(root, 'mixed.bin');
  // all values are from the native release.
  await writeFile(path, Buffer.from('10402de90040a0e1010000fa040080e01080bde8' + '10b50324002801d0001900e0013810bd', 'hex'));
  const { context_id } = await call('context_create', { path, target: { arch: 'arm', bits: 32, bigEndian: false, base: 0x8000 } });
  await call('analysis_start', { context_id, depth: 2 });
  const functions = {
    '0x8000': [20, [[4, 'push {r4, lr}'], [4, 'mov r4, r0'], [4, 'blx fcn.00008014'], [4, 'add r0, r0, r4'], [4, 'pop {r4, pc}']]],
    '0x8014': [16, [[2, 'push {r4, lr}'], [2, 'movs r4, 3'], [2, 'cmp r0, 0'], [2, 'beq 0x8020'], [2, 'adds r0, r0, r4'],
      [2, 'b 0x8022'], [2, 'subs r0, 1'], [2, 'pop {r4, pc}']]],
  };
  const { items } = await call('list_functions', { context_id });
  assert.deepEqual(items.map(row => [row.address, row.size]), Object.entries(functions).map(([start, [size]]) => [start, size]));
  // back and forth, so a mode left behind by one read shows in the next.
  for (const start of ['0x8014', '0x8000', '0x8014']) {
    let at = Number(start);
    for (const [size, text] of functions[start][1]) {
      const address = '0x' + at.toString(16);
      const { record } = await call('describe_location', { context_id, address, kind: 'instruction' });
      assert.deepEqual([record.size, record.disasm], [size, text], address);
      assert.equal((await call('describe_location', { context_id, address, kind: 'function' })).address, start);
      at += size;
    }
    const { hits } = await call('search_records', { context_id, domain: 'instructions', function_address: start, query: 'r0' });
    assert.deepEqual(hits.map(hit => hit.label), functions[start][1].map(([, text]) => text).filter(text => text.includes('r0')));
    const { listing } = await call('disasm', { context_id, address: start });
    for (const [, text] of functions[start][1]) assert.ok(listing.replace(/ +/g, ' ').includes(text), text);
    assert.equal(engine.cmd('e asm.bits').trim(), '32');
  }
  const { summary, xrefs } = await call('function_briefing', { context_id, address: '0x8020' });
  assert.equal(summary.address, '0x8014');
  assert.deepEqual(xrefs.to.filter(ref => ref.type === 'CALL'), [{ from: 0x8008, to: 0x8014, type: 'CALL', name: 'fcn.00008000', address: '0x8008' }]);
});

test('only plain characters are shown as text, the other bytes of a structure as numbers', { skip }, async t => {
  const { call } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  await call('edit_type', { context_id, change: { kind: 'import', source: 'struct mixed { char letter; unsigned char number; uint8_t high; int8_t low;'
    + ' unsigned char bits : 4; char part : 7; unsigned char all[3]; };' } });
  const { values } = await call('inspect_type', { context_id, category: 'type', name: 'mixed', address: '0x401106' });
  assert.deepEqual(values.map(({ name, value }) => [name, value]),
    [['letter', '"U"'], ['number', '72'], ['high', '137'], ['low', '-27'], ['bits', '9'], ['part', '-3'], ['all', '[252, 139, 69]']]);
});

test('members lie where a compiler puts them', {
  skip: skip || needs('RZWEB_FIXTURES'),
}, async t => {
  const fixture = name => join(process.env.RZWEB_FIXTURES, name);
  const { call, client } = await workspace(t, true);
  const source = 'typedef struct inner { char tag; double weight; } inner;\n'
    + 'struct sample { char a; short b; unsigned char c : 3; int d : 4; inner e[2]; void *f; unsigned g; };';
  // gcc's numbers, with -mms-bitfields for the windows file.
  const files = [
    [{ path: fixture('tiny') }, 56, 8, [0, 2, 4, 4, 8, 40, 48], 3],
    [{ path: fixture('raw.bin'), target: { arch: 'x86', bits: 32, bigEndian: false, base: '0x1000' } }, 40, 4, [0, 2, 4, 4, 8, 32, 36], 3],
    [{ path: fixture('pe64.exe') }, 64, 8, [0, 2, 4, 8, 16, 48, 56], 0],
  ];
  for (const [file, size, align, offsets, bit] of files) {
    const { context_id } = await call('context_create', file);
    await call('edit_type', { context_id, change: { kind: 'import', source } });
    const sample = await call('inspect_type', { context_id, category: 'type', name: 'sample' });
    assert.deepEqual([sample.size, sample.align, sample.layout.map(member => member.offset), sample.layout[3].bit], [size, align, offsets, bit]);
    assert.equal(sample.offsets, 'alignment');
    const types = async () => (await client.callTool({ name: 'command', arguments: { context_id, command: 'tj' } })).content[0].text;
    const before = await types();
    const refused = await call('edit_type', { context_id, change: { kind: 'import', source: 'struct holder { int ok; MISSING gone; };' } }, true);
    assert.match(refused.detail, /holder\.gone/);
    assert.equal(await types(), before);
  }
});
