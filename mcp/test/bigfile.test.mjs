// files above 100 mib. the library holds them as files, and a project only what was changed in them.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DiskContextStore } from '../dist/store.js';
import { workspace } from './client.mjs';

const skip = !process.env.RZWEB_WASM_DIR;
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

test('a stored file is hashed again only after it was written, and a changed one is refused', { timeout: 120000 }, async t => {
  const root = await fs.mkdtemp(join(tmpdir(), 'rzweb-stored-'));
  t.after(() => fs.rm(root, { recursive: true, maxRetries: 5 }));
  const path = await largeFile(join(root, 'firmware.bin'));
  const store = new DiskContextStore(root);
  const made = await store.importFile(path, { offset: 0, size }, async () => {}, data => store.createContext({ name: 'firmware', data }));
  const stored = join(root, 'artifacts', made.artifactHash);
  const again = new DiskContextStore(root);
  const { data } = await again.getArtifact(made.artifactHash);
  assert.equal(Buffer.from(data.slice(size - 14)).toString(), 'the last bytes');
  // a library that was copied has new dates.
  await fs.utimes(stored, 1, 1);
  assert.ok(await again.getArtifact(made.artifactHash));
  assert.equal(JSON.parse(await fs.readFile(stored + '.json', 'utf8')).modified, 1000);
  const file = await fs.open(stored, 'r+');
  await file.write(Buffer.from('x'), 0, 1, size - 14);
  await file.close();
  await assert.rejects(again.getArtifact(made.artifactHash), { code: 'damaged-project', message: 'The original file of this project was changed on disk.' });
});
