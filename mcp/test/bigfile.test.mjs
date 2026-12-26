// files above 100 mib. the library holds them as files, and a project only what was changed in them.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { diskSource } from '../dist/diskSource.js';
import { FileBytes } from '../dist/fileBytes.js';
import { diskFiles } from '../dist/fileScope.js';
import { atomicWrite, DiskContextStore } from '../dist/store.js';
import { workspace } from './client.mjs';
import { start } from './stdio.mjs';

const skip = !process.env.RZWEB_WASM_DIR;
const windows = !skip && (await fs.readFile(join(process.env.RZWEB_WASM_DIR, 'manifest.json'), 'utf8')).includes('limit-strings.patch');
const MiB = 2 ** 20;
const size = 101 * MiB + 77;
// a call of a function at 64, another one in the last bytes.
const code = Buffer.from('e81b000000c3'.padEnd(64, '90') + '31c0c3', 'hex');

async function largeFile(path) {
  const file = await fs.open(path, 'w');
  await file.truncate(size);
  await file.write(code, 0, code.length, 0);
  await file.write(Buffer.from('the last bytes'), 0, 14, size - 14);
  await file.close();
  return path;
}
const hashOf = async path => createHash('sha256').update(await fs.readFile(path)).digest('hex');
const target = { arch: 'x86', bits: 64, bigEndian: false, base: '0x10000000' };
const imports = async root => (await fs.readdir(join(root, 'artifacts'))).filter(name => name.endsWith('.import'));

test('a large file is copied into the library, edited, restored, copied and exported', { skip, timeout: 300000 }, async t => {
  const { root, store, call } = await workspace(t, true, true);
  const path = await largeFile(join(root, 'firmware.bin'));
  const hash = await hashOf(path);
  const original = await fs.readFile(path);
  const { context_id } = await call('context_create', { path, target });
  assert.deepEqual([await hashOf(join(root, 'artifacts', hash)), await imports(root)], [hash, []]);
  // the project goes on without the file it came from.
  await fs.rm(path);

  const at = size - 4096 * 3 - 10;
  const address = '0x' + (0x10000000 + at).toString(16);
  const read = async () => (await call('read_bytes', { context_id, space: 'file', address: '0x' + at.toString(16), length: 4 })).hex;
  const first = await call('command', { context_id, command: 'wx c0ffee11 @ ' + address });
  assert.equal(await read(), 'c0ffee11');
  await call('command', { context_id, command: 'wx 22 @ 0x10000001' });
  const folder = join(root, 'revisions', context_id);
  const changes = (await fs.readdir(folder)).filter(name => name.endsWith('.image'));
  assert.equal(changes.length, 2);
  for (const name of changes) assert.ok((await fs.stat(join(folder, name))).size < 16 * 1024, name);
  const revisions = await store.listRevisions(context_id);
  assert.match(revisions[0].identity.workingHash, /^changed-blocks:[0-9a-f]{64}$/);
  assert.deepEqual([revisions[0].identity.format, revisions[0].identity.originalHash, revisions[0].identity.workingBytes], [3, hash, size]);

  const expected = Buffer.from(original);
  expected.set([0xc0, 0xff, 0xee, 0x11], at);
  await call('context_close', { context_id });
  await call('context_restore_revision', { context_id, revision_id: first.revision_id });
  assert.equal(await read(), 'c0ffee11');
  const out = join(root, 'firmware.patched.bin');
  await call('context_export_bundle', { context_id, path: out, format: 'binary' });
  assert.equal(Buffer.compare(await fs.readFile(out), expected), 0);

  const copy = await call('context_fork', { context_id });
  assert.deepEqual((await call('compare_contexts', { context_id, baseline_id: copy.id, bytes: true })).total, 0);
  await call('command', { context_id: copy.id, command: 'wx 33 @ 0x10000002' });
  const { evidence, items } = await call('compare_contexts', { context_id, baseline_id: copy.id, bytes: true });
  assert.deepEqual(items.map(({ offset, before, after }) => [offset, before, after]), [[2, '33', '00']]);
  assert.notEqual(evidence.baseline_hash, evidence.current_hash);
  // the baseline is read in another engine, with its changed bytes.
  const tables = await call('compare_contexts', { context_id, baseline_id: copy.id, table: 'functions' });
  assert.deepEqual(tables.evidence, evidence);

  // both projects have the same file.
  await call('context_delete', { context_id, name: 'firmware.bin' });
  assert.equal((await call('read_bytes', { context_id: copy.id, space: 'file', address: '0x2', length: 1 })).hex, '33');
  await call('context_delete', { context_id: copy.id, name: copy.name });
  assert.deepEqual(await fs.readdir(join(root, 'artifacts')), []);
});

test('the project of a large file ends with that file, and opens in another library', { skip, timeout: 300000 }, async t => {
  const { root, call } = await workspace(t, true, true);
  const file = await largeFile(join(root, 'firmware.bin'));
  const hash = await hashOf(file);
  const { context_id } = await call('context_create', { path: file, target });
  // a file beside a program is read whole. a library of that size has another way in.
  assert.match(JSON.stringify(await call('attach_file', { context_id, path: file }, true)), /"too-large".*link_library/);
  const bare = join(root, 'bare.rzwebprj');
  await call('context_export_bundle', { context_id, path: bare, format: 'without-file' });
  assert.ok((await fs.stat(bare)).size < MiB);
  const at = size - 4096 * 3 - 10;
  const changed = { space: 'file', address: '0x' + at.toString(16), length: 4 };
  await call('command', { context_id, command: 'wx c0ffee11 @ 0x' + (0x10000000 + at).toString(16) });
  await call('context_update', { context_id, notes: 'boot code' });
  const path = join(root, 'firmware.rzwebprj');
  await call('context_export_bundle', { context_id, path });
  const start = (await fs.stat(path)).size - size;
  assert.ok(start > 0 && start < MiB, String(start));
  const project = await fs.readFile(path);
  const original = await fs.readFile(file);
  assert.equal(Buffer.compare(project.subarray(start), original), 0);
  for (const format of ['without-file', 'legacy']) {
    assert.equal((await call('context_export_bundle', { context_id, path: join(root, format + '.rzwebprj'), format }, true)).code, 'unsupported');
  }

  // the library has the file already.
  const twin = await call('context_import', { path });
  assert.deepEqual((await fs.readdir(join(root, 'artifacts'))).sort(), [hash, hash + '.json']);
  assert.equal((await call('read_bytes', { ...twin, ...changed })).hex, 'c0ffee11');
  await call('context_close', twin);

  const other = await workspace(t, true, true);
  assert.equal((await other.call('context_import', { path: bare }, true)).code, 'file-unavailable');
  const damaged = join(root, 'damaged.rzwebprj');
  const flipped = place => {
    const bytes = Buffer.from(project);
    bytes[place] ^= 1;
    return bytes;
  };
  const damage = 'This project file was cut off or changed. Copy or download it again, or export the project again from an older snapshot. ';
  for (const [bytes, message] of [
    [flipped(project.length - 1), damage + 'The original file in the project does not match its hash.'],
    [flipped(start - 100), damage + 'Project checksum mismatch.'],
    [project.subarray(0, -1), 'This project file is incomplete. Copy or download it again.'],
    [project.subarray(0, 100), 'This project file is incomplete. Copy or download it again.'],
  ]) {
    await fs.writeFile(damaged, bytes);
    assert.match((await other.call('context_import', { path: damaged }, true)).detail, new RegExp(message.replaceAll('.', '\\.')));
  }
  assert.deepEqual((await other.call('context_list', {})).items, []);
  assert.deepEqual(await fs.readdir(join(other.root, 'artifacts')), []);

  const copy = await other.call('context_import', { path });
  assert.equal((await other.call('context_get', copy)).notes, 'boot code');
  assert.equal((await other.call('read_bytes', { ...copy, ...changed })).hex, 'c0ffee11');
  const out = join(other.root, 'firmware.patched.bin');
  await other.call('context_export_bundle', { ...copy, path: out, format: 'binary' });
  original.set([0xc0, 0xff, 0xee, 0x11], at);
  assert.equal(Buffer.compare(await fs.readFile(out), original), 0);
  // now the bare one finds its file.
  const { context_id: third } = await other.call('context_import', { path: bare });
  assert.equal((await other.call('read_bytes', { context_id: third, ...changed })).hex, '00000000');
  assert.deepEqual((await fs.readdir(join(other.root, 'artifacts'))).sort(), [hash, hash + '.json']);
});

test('a long search says how far it is and can be stopped', { skip, timeout: 300000 }, async t => {
  const { root, client, call } = await start(t, ['--allow-raw', '--allow-write']);
  const path = join(root, 'blank.bin');
  const count = 120 * MiB;
  await fs.writeFile(path, '');
  await fs.truncate(path, count);
  const seen = [];
  const run = (name, args, options) => client.callTool({ name, arguments: args }, undefined, { timeout: 300000, ...options });
  const watched = async (name, args) => {
    seen.length = 0;
    const started = performance.now();
    const reply = await run(name, args, { onprogress: step => { seen.push(step); } });
    assert.ok(!reply.isError, reply.content[0].text);
    assert.ok(seen.length, name + ' told nothing');
    assert.ok(seen.every(({ progress, total }, i) => total === count && progress < total && progress > (seen[i - 1]?.progress ?? 0)), JSON.stringify(seen));
    return performance.now() - started;
  };
  const stopped = async (name, args) => {
    const stop = new AbortController();
    const started = performance.now();
    await assert.rejects(run(name, args, { signal: stop.signal, onprogress: () => stop.abort() }));
    await call('context_get', { context_id: args.context_id });
    const waited = performance.now() - started;
    // a whole list is kept and has nothing left to stop.
    const whole = await watched(name, args);
    t.diagnostic(`${name}: stopped after ${Math.round(waited)} of ${Math.round(whole)} ms`);
    assert.ok(waited < whole * 0.7, `${name}: ${waited} of ${whole} ms`);
  };
  const { context_id } = await call('context_create', { path, target });
  // every byte of the file can begin this, so none is passed over.
  for (const space of ['file', 'mapped']) await stopped('search_file', { context_id, query: '0000ee11', kind: 'hex', space });
  // the engine reads the file itself here.
  await watched('command', { context_id, command: '/xj c0ffee11' });
  if (!windows) return t.diagnostic('this engine reads the whole file at once for its strings');
  const noise = Buffer.concat([randomBytes(MiB / 2), Buffer.alloc(count / 20 - MiB / 2)]);
  for (let i = 0; i < 20; i++) await fs.appendFile(join(root, 'noise.bin'), noise);
  const noisy = await call('context_create', { path: join(root, 'noise.bin'), target });
  await stopped('list_strings', { context_id: noisy.context_id, limit: 1 });
});

test('an import that is stopped or has no room leaves nothing in the library', { timeout: 120000 }, async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'rzweb-import-'));
  t.after(() => fs.rm(root, { recursive: true, maxRetries: 5 }));
  const path = await largeFile(join(root, 'firmware.bin'));
  const store = new DiskContextStore(root);
  const all = { offset: 0, size };
  const never = () => assert.fail('it went on');
  await assert.rejects(store.importFile(path, all, async done => { if (done > 50 * MiB) throw new Error('Stopped.'); }, never), /Stopped/);
  assert.deepEqual(await imports(root), []);

  t.mock.method(fs, 'statfs', async () => ({ bavail: 3 * MiB / 4096, bsize: 4096 }));
  // a disk that shares blocks needs none.
  const clone = t.mock.method(fs, 'copyFile', async () => { throw new Error('not supported'); });
  await assert.rejects(store.importFile(path, all, async () => {}, never), error => {
    assert.deepEqual([error.code, error.message], ['storage-full', `The file needs 0.1 GiB, and the disk of ${root} has 0.0 GiB left.`]);
    return true;
  });
  assert.ok(clone.mock.calls[0].arguments[2] & constants.COPYFILE_FICLONE_FORCE);
  t.mock.restoreAll();

  // a file that ends too early, and one that goes away.
  await assert.rejects(store.importFile(path, { offset: 0, size: size + 1 }, async () => {}, never), /firmware.bin was changed, moved or deleted/);
  await assert.rejects(store.importFile(join(root, 'gone.bin'), all, async () => {}, never), { code: 'ENOENT' });

  // a server that was killed while it copied.
  await fs.writeFile(join(root, 'artifacts', `${randomUUID()}.4194305..${(await import('node:os')).hostname()}.import`), 'left');
  await fs.writeFile(join(root, 'artifacts', `${randomUUID()}.1..another.host.import`), 'of another computer');
  await store.importFile(path, all, async () => {}, async () => {});
  assert.equal((await imports(root)).length, 1);
});

test('a stored file is hashed again only after it was written, says how far it is, and a changed one is refused', { timeout: 120000 }, async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'rzweb-stored-'));
  t.after(() => fs.rm(root, { recursive: true, maxRetries: 5 }));
  const path = await largeFile(join(root, 'firmware.bin'));
  const store = new DiskContextStore(root);
  const made = await store.importFile(path, { offset: 0, size }, async () => {}, data => store.createContext({ name: 'firmware', data }));
  const stored = join(root, 'artifacts', made.artifactHash);
  const again = new DiskContextStore(root);
  const seen = [];
  again.reading = async (done, total) => { seen.push([done, total]); };
  const { data } = await again.getArtifact(made.artifactHash);
  assert.equal(Buffer.from(data.slice(size - 14)).toString(), 'the last bytes');
  assert.deepEqual(seen, []);
  // a library that was copied has new dates.
  await fs.utimes(stored, 1, 1);
  assert.ok(await again.getArtifact(made.artifactHash));
  assert.ok(seen.length > 10);
  assert.deepEqual(seen.at(-1), [size, size]);
  assert.equal(JSON.parse(await fs.readFile(stored + '.json', 'utf8')).modified, 1000);
  const file = await fs.open(stored, 'r+');
  await file.write(Buffer.from('x'), 0, 1, size - 14);
  await file.close();
  const damaged = { code: 'damaged-project', message: 'The original file of this project was changed on disk.' };
  await assert.rejects(again.getArtifact(made.artifactHash), damaged);
  // a server that has it open still knows the size from before.
  await fs.truncate(stored, size - 1);
  await assert.rejects(store.getArtifact(made.artifactHash), damaged);
});

test('a file of the client that is cut while it is read is named', async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'rzweb-cut-'));
  t.after(() => fs.rm(root, { recursive: true }));
  const path = join(root, 'app.rzwebprj');
  await fs.writeFile(path, 'RZWEBPRJ and more');
  const source = (await diskFiles().open(path)).source();
  await fs.truncate(path, 8);
  assert.throws(() => source.read(0, new Uint8Array(17)), {
    code: 'file-unavailable', message: 'app.rzwebprj was changed, moved or deleted while it was open. Open it again.',
  });
});

test('an export to a new place needs its room only once, and never replaces a file', async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'rzweb-export-'));
  t.after(() => fs.rm(root, { recursive: true }));
  const copies = t.mock.method(fs, 'copyFile');
  const place = join(root, 'out.bin');
  await atomicWrite(place, Buffer.from('first'), false);
  assert.equal(copies.mock.callCount(), 0);
  // a disk without second names.
  t.mock.method(fs, 'link', async () => { throw Object.assign(new Error('not permitted'), { code: 'EPERM' }); });
  await atomicWrite(join(root, 'other.bin'), Buffer.from('second'), false);
  await assert.rejects(atomicWrite(place, Buffer.from('third'), false), { code: 'EEXIST' });
  t.mock.restoreAll();
  await assert.rejects(atomicWrite(place, Buffer.from('third'), false), { code: 'EEXIST' });
  assert.deepEqual(await Promise.all((await fs.readdir(root)).sort().map(name => fs.readFile(join(root, name), 'utf8'))), ['second', 'first']);
});

test('a file that was cut off and made longer is written without the bytes that were cut', async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'rzweb-longer-'));
  t.after(() => fs.rm(root, { recursive: true }));
  const path = join(root, 'original.bin');
  await fs.writeFile(path, randomBytes(20_000));
  const file = new FileBytes(diskSource(path)).resize(9_000).resize(30_000);
  file.write(29_999, Uint8Array.of(7));
  await atomicWrite(join(root, 'out.bin'), file);
  const wanted = Buffer.concat([(await fs.readFile(path)).subarray(0, 9_000), Buffer.alloc(20_999), Buffer.of(7)]);
  assert.equal(Buffer.compare(await fs.readFile(join(root, 'out.bin')), wanted), 0);
});
