import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { writeRecord } from '../../../../mcp/src/analysisRecord';
import {
  commitRevision, createContext, deleteContext, forkContext, getArtifact, getContext, getCurrentRzdb, getRevision, listContexts, listRevisionMeta,
  openOriginal, restoreRevision, storageReport, storePart,
} from '../contextStore';
import { importFile } from '../fileImport';
import { largeFile } from './fileReaderSync';
import { storedFiles, stubImportWorker } from './importWorker';

const MiB = 2 ** 20;
const GiB = 2 ** 30;
const bytes = (...values: number[]) => Uint8Array.from(values);

beforeEach(stubImportWorker);
afterEach(() => vi.unstubAllGlobals());

async function keys() {
  const { openDB } = await import('idb');
  const db = await openDB('rzweb-contexts');
  const found = await db.getAllKeys('artifacts');
  db.close();
  return found as string[];
}

const open = (file: File, name = file.name) => importFile(file, {}, (data) => createContext({ name, data, rzdb: bytes(1, 2, 3) }));

// a project of a large file that nobody had to hash.
async function stored(size: number, name: string) {
  const file = largeFile(size);
  for (let at = 0; at < size; at += GiB) await storePart(name, at / GiB, file.slice(at, at + GiB));
  return createContext({ name, data: { hash: 'a'.repeat(64), size, parts: name }, rzdb: bytes(1, 2, 3) });
}

describe('a file that is too large for the memory', () => {
  it('is hashed and stored in parts, and read back in pieces', async () => {
    const file = largeFile(101 * MiB + 3);
    const seen: number[] = [];
    const ctx = await importFile(file, { onProgress: (done) => seen.push(done) }, (data) => createContext({ name: file.name, data, rzdb: bytes(1) }));
    expect(ctx).toMatchObject({ name: 'disk.img', fileSize: file.size, artifactHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(seen.at(-1)).toBe(file.size);
    expect(seen).toHaveLength(4);
    const artifact = await getArtifact(ctx.artifactHash);
    expect(artifact!.data).toBeInstanceOf(Blob);
    const original = (await openOriginal(ctx.artifactHash))!;
    expect([...original.slice(100 * MiB, 100 * MiB + 5)]).toEqual([100, 0, 0, 0, 0x90]);
    expect([...original.slice(101 * MiB)]).toEqual([101, 0, 0]);
    // the hash is the one that every other program finds.
    const { createHash } = await import('node:crypto');
    const hash = createHash('sha256');
    for await (const part of file.stream()) hash.update(part);
    expect(ctx.artifactHash).toBe(hash.digest('hex'));
    await deleteContext(ctx.id);
    expect(await storedFiles()).toEqual([]);
  }, 180_000);

  it('is not stored a second time', async () => {
    const file = largeFile(102 * MiB);
    const first = await open(file);
    const stored = await storedFiles();
    const told: number[] = [];
    const again = largeFile(102 * MiB);
    const second = await importFile(again, { onProgress: (done) => told.push(done) }, (data) => createContext({ name: 'same.img', data }));
    expect(told.filter((done) => done === again.size)).toHaveLength(1);
    expect(second.artifactHash).toBe(first.artifactHash);
    expect(await storedFiles()).toEqual(stored);
    await deleteContext(first.id);
    expect(await storedFiles()).toEqual(stored);
    await deleteContext(second.id);
    expect(await storedFiles()).toEqual([]);
  }, 180_000);

  it('is read only once when another file of its size is stored', async () => {
    const size = 101 * MiB;
    const first = await open(largeFile(size));
    const told: number[] = [];
    const other = new File([largeFile(size).slice(0, -1), bytes(1)], 'other.img');
    const second = await importFile(other, { onProgress: (done) => told.push(done / size) }, (data) => createContext({ name: 'other', data }));
    expect(second.artifactHash).not.toBe(first.artifactHash);
    expect(told.filter((part) => part === 1)).toHaveLength(1);
    for (const { id } of [first, second]) await deleteContext(id);
    expect(await storedFiles()).toEqual([]);
  }, 180_000);

  it('leaves nothing behind when its import is stopped or refused', async () => {
    const stop = new AbortController();
    const file = largeFile(103 * MiB);
    // the worker of this test cannot be killed, so it is stopped when it has nothing left to write.
    const onProgress = (done: number) => { if (done === file.size) stop.abort(new Error('Cancelled')); };
    await expect(importFile(file, { signal: stop.signal, onProgress }, (data) => createContext({ name: 'a', data }))).rejects.toThrow('Cancelled');
    const refused = importFile(file, {}, async () => { throw new Error('No project was made'); });
    await expect(refused).rejects.toThrow('No project was made');
    const changed = { name: 'gone.img', size: file.size, slice: (from: number, to: number) => from ? new Blob([]) : file.slice(from, to) } as File;
    await expect(open(changed)).rejects.toMatchObject({
      code: 'file-unavailable', message: 'gone.img was changed, moved or deleted while it was open. Open it again.',
    });
    expect(await storedFiles()).toEqual([]);
    expect(await listContexts()).toEqual([]);
  }, 180_000);

  it('is refused at once by a private window that cannot store it', async () => {
    const { put } = IDBObjectStore.prototype;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, row, key) {
      if (row.data instanceof Blob) throw new DOMException('BlobURLs are not yet supported.', 'DataCloneError');
      return put.call(this, row, key);
    });
    onTestFinished(() => spy.mockRestore());
    // safari 14 refuses it on the page only.
    const worker = vi.spyOn(Worker.prototype, 'postMessage');
    const onProgress = vi.fn();
    await expect(importFile(largeFile(101 * MiB), { onProgress }, (data) => createContext({ name: 'a', data })))
      .rejects.toThrow('This private window cannot store files above 100 MiB. Open it as a private workspace, or save it in a normal window.');
    expect(worker).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
    expect(await storedFiles()).toEqual([]);
  }, 180_000);

  it('drops the parts of a window that was closed in the middle', async () => {
    const { openDB } = await import('idb');
    await storageReport();
    const db = await openDB('rzweb-contexts');
    await db.put('artifacts', { hash: 'part:left:000000', data: new Blob([bytes(1)]) });
    db.close();
    expect((await storageReport()).unused).toEqual([]);
    expect(await storedFiles()).toEqual([]);
  });

  it('is stored without web locks too, and a second window leaves the parts of a running import alone', async () => {
    vi.stubGlobal('navigator', {});
    const ctx = await importFile(largeFile(105 * MiB), {}, async (data) => {
      await storePart('left', 0, new Blob([bytes(1)]));
      await storageReport();
      expect((await keys()).every((key) => key.startsWith(`part:${data.parts}:`))).toBe(true);
      return createContext({ name: 'a', data, rzdb: bytes(1) });
    });
    expect((await getArtifact(ctx.artifactHash))!.data).toHaveProperty('size', 105 * MiB);
    await deleteContext(ctx.id);
    expect(await keys()).toEqual([]);
  }, 60_000);

  it('keeps a library that another project links to when its own project is deleted', async () => {
    const { id, artifactHash: sha256, fileSize: size } = await stored(105 * MiB, 'linked');
    const files = [{ path: 'libgreet.so', role: 'library' as const, sha256, size, addedAt: 1 }];
    const text = new TextEncoder().encode('; rizin project\n/core\nraw=x\n');
    const app = await createContext({ name: 'app', data: bytes(1), rzdb: writeRecord(text, { removed: [], runs: {}, files }) });
    await deleteContext(id);
    expect(await storageReport()).toMatchObject({ unused: [], originalBytes: size + 1 });
    expect((await getArtifact(sha256))!.data).toHaveProperty('size', size);
    await deleteContext(app.id);
    expect(await storedFiles()).toEqual([]);
  }, 180_000);

  it('keeps only what was changed in a revision, a fork and a restored state', async () => {
    const ctx = await stored(104 * MiB, 'edited');
    const original = (await openOriginal(ctx.artifactHash))!;
    const at = 100 * MiB + 7;
    const image = original.copy().write(at, bytes(1, 2, 3));
    const saved = await commitRevision(ctx.id, bytes(4, 5), 'manual', { image, original });
    const [row] = await listRevisionMeta(ctx.id);
    expect(row.payloadBytes).toBeLessThan(5000);
    expect(row.identity).toMatchObject({
      format: 3, originalHash: ctx.artifactHash, workingHash: expect.stringMatching(/^changed-blocks:[0-9a-f]{64}$/), workingBytes: image.size,
    });
    const again = await getRevision(saved!.id);
    expect([...again!.image!.slice(at - 1, at + 4)]).toEqual([0x90, 1, 2, 3, 0x90]);

    // the page makes these, and it cannot read a blob at once.
    vi.stubGlobal('FileReaderSync', undefined);
    const fork = (await forkContext(ctx.id, 'fork'))!;
    const [copied] = await listRevisionMeta(fork.id);
    expect(copied.identity).toMatchObject({ workingHash: row.identity!.workingHash, workingBytes: image.size });
    const first = (await listRevisionMeta(ctx.id)).at(-1)!;
    const back = await restoreRevision(ctx.id, first.id);
    expect(back!.identity).toMatchObject({ workingHash: ctx.artifactHash, workingBytes: original.size });
    const forward = await restoreRevision(ctx.id, saved!.id);
    expect(forward!.identity!.workingHash).toBe(row.identity!.workingHash);
    expect([...(await getCurrentRzdb(ctx.id))!]).toEqual([4, 5]);

    await deleteContext(ctx.id);
    expect((await getContext(fork.id))!.fileSize).toBe(original.size);
    expect((await getArtifact(ctx.artifactHash))!.data).toHaveProperty('size', original.size);
    await deleteContext(fork.id);
    expect(await storedFiles()).toEqual([]);
  }, 180_000);

  // blobs of older node versions end at four gibibytes, those of browsers don't.
  it.skipIf(parseInt(process.versions.node) < 26)('goes above four gibibytes', async () => {
    const size = 4 * GiB + 5;
    const ctx = await stored(size, 'huge');
    const original = (await openOriginal(ctx.artifactHash))!;
    const image = original.copy().write(size - 1, bytes(9));
    const saved = await commitRevision(ctx.id, bytes(1), 'manual', { image, original });
    expect([...(await getRevision(saved!.id))!.image!.slice(size - 5)]).toEqual([0, 16, 0, 0, 9]);
    await deleteContext(ctx.id);
  }, 180_000);
});
