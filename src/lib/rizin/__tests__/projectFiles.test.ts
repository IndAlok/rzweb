import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { readRecord, writeRecord } from '../../../../mcp/src/analysisRecord';
import { filesChange } from '../../../../mcp/src/changeLog';
import { addFiles, projectPath, removeFile, type ProjectFile } from '../../../../mcp/src/projectFiles';
import {
  applyStorageCleanup, commitRevision, computeFileHash, createContext, deleteContext, deleteRevision, forkContext, getArtifact, getContext,
  listRevisionMeta, planStorageCleanup, removeUnusedOriginal, setStorageLimits, storageReport,
} from '../contextStore';
import { fillDisk } from './fullDisk';

const entry = (path: string, change: Partial<ProjectFile> = {}): ProjectFile =>
  ({ path, role: 'other', sha256: 'a'.repeat(64), size: 3, addedAt: 1, ...change });
const text = (value: string) => new TextEncoder().encode('; rizin project\n/core\nraw=x\n' + value);

it.each([
  ['/usr/src/app/util.c', 'usr/src/app/util.c'], ['C:\\work\\app\\util.c', 'C:/work/app/util.c'], ['./a//b/../util.c', 'a/util.c'],
  ['../../util.c', 'util.c'], [' notes\u202e.txt ', 'notes.txt'], ['..', ''], ['', ''],
])('writes the path %j as %j', (given, path) => expect(projectPath(given)).toBe(path));

it('keeps the list of files in the project text', () => {
  const plain = text('');
  const files = [entry('lib/libgreet.so', { role: 'library', projectId: 'p1' }), entry('größe.c', { role: 'source', size: 0 })];
  const saved = writeRecord(plain, { removed: [], runs: {}, files });
  expect(readRecord(saved).files).toEqual(files);
  expect(new TextDecoder().decode(writeRecord(plain, { removed: ['0x10'], runs: {}, files: [] }))).not.toContain('files');
  const read = (rows: unknown) => readRecord(text('/rzweb\nanalysis=' + JSON.stringify({ removed: [], runs: {}, files: rows }) + '\n')).files;
  // a newer version can know more roles and fields.
  expect(read([{ ...entry('a'), role: 'newer', more: 1 }])).toEqual([entry('a')]);
  for (const damaged of [{}, [entry('')], [entry('../a')], [entry('a'), entry('a')], [entry('a', { sha256: 'x' })], [entry('a', { size: -1 })],
    [entry('a', { projectId: 5 as never })], [entry('a', { addedAt: NaN })]]) {
    expect(() => read(damaged)).toThrow('The analysis record of this project is damaged.');
  }
});

it('replaces a file with the same path and removes one', () => {
  const files = addFiles([entry('a'), entry('b')], [entry('a', { size: 9 }), entry('c')]);
  expect(files.map(({ path, size }) => [path, size])).toEqual([['b', 3], ['a', 9], ['c', 3]]);
  expect(removeFile(files, 'a').map(({ path }) => path)).toEqual(['b', 'c']);
  expect(() => removeFile(files, 'd')).toThrow('This project has no file d.');
  const many = Array.from({ length: 2001 }, (_, i) => entry('f' + i));
  expect(() => addFiles([], many)).toThrow('A project can list up to 2,000 files.');
  expect(filesChange({ added: [entry('src/util.c', { role: 'source' })] })).toBe('Source file src/util.c attached');
  expect(filesChange({ added: many })).toBe('2,001 files attached: f0, f1, f2 and 1,998 more');
  expect(filesChange({ removed: entry('libgreet.so', { role: 'library' }) })).toBe('Library libgreet.so removed from the project');
});

async function stored(value: number, size = 1000) {
  const data = new Uint8Array(size).fill(value);
  return { hash: await computeFileHash(data), data, fileName: 'file ' + value, fileSize: size };
}
type Stored = Awaited<ReturnType<typeof stored>>;
const listing = (...files: Stored[]) => writeRecord(text(''), {
  removed: [], runs: {}, files: files.map(({ hash, fileName, fileSize }) => entry(fileName, { sha256: hash, size: fileSize })),
});
const present = async (...files: Stored[]) =>
  (await Promise.all(files.map(({ hash }) => getArtifact(hash)))).map(artifact => artifact !== undefined);

it('stores the bytes of attached files once and as long as a saved state lists them', async () => {
  const [one, two, program] = [await stored(1), await stored(2), await stored(3, 10)];
  const ctx = await createContext({ name: 'app', data: program.data, rzdb: listing() });
  await commitRevision(ctx.id, listing(one, two), 'edits', { attached: [one, two] });
  await commitRevision(ctx.id, listing(one), 'edits');
  expect(await present(one, two)).toEqual([true, true]);
  const report = await storageReport();
  expect(report.unused).toEqual([]);
  expect(report.originalBytes).toBe(2010);
  await expect(removeUnusedOriginal(two.hash)).rejects.toThrow('A project uses this file now.');

  const fork = (await forkContext(ctx.id))!;
  const other = await createContext({ name: 'other', data: Uint8Array.of(5), rzdb: listing(one) });
  const old = (await listRevisionMeta(ctx.id))[1];
  await deleteRevision(ctx.id, old.id);
  expect(await present(one, two)).toEqual([true, false]);
  await deleteContext(ctx.id);
  await deleteContext(other.id);
  expect(await present(one, program)).toEqual([true, true]);
  await deleteContext(fork.id);
  expect(await present(one, program)).toEqual([false, false]);
});

it('drops attached files with the last snapshot that lists them, and keeps a library that another project needs', async () => {
  const [one, two] = [await stored(11), await stored(12)];
  const ctx = await createContext({ name: 'app', data: Uint8Array.of(1), rzdb: listing() });
  await commitRevision(ctx.id, listing(one), 'edits', { attached: [one] });
  await setStorageLimits({ autosaves: 1, bytes: null });
  await commitRevision(ctx.id, listing(two), 'edits', { attached: [two] });
  expect(await present(one, two)).toEqual([false, true]);
  await setStorageLimits({ autosaves: 10, bytes: null });
  await commitRevision(ctx.id, listing(), 'edits');
  expect(await present(two)).toEqual([true]);
  await applyStorageCleanup(planStorageCleanup(await storageReport(), 0).groups);
  expect(await present(two)).toEqual([false]);

  const library = await createContext({ name: 'libgreet.so', data: one.data });
  await commitRevision(ctx.id, listing(one), 'edits');
  await deleteContext(library.id);
  expect(await present(one)).toEqual([true]);
  await deleteContext(ctx.id);
  expect(await present(one)).toEqual([false]);
});

it('keeps the files that a project lists after a removal on a full disk', async () => {
  const [one, two] = [await stored(31), await stored(32)];
  const ctx = await createContext({ name: 'app', data: Uint8Array.of(7), rzdb: listing() });
  await commitRevision(ctx.id, listing(one, two), 'edits', { attached: [one, two] });
  await commitRevision(ctx.id, listing(one), 'edits');
  const [, both] = await listRevisionMeta(ctx.id);
  fillDisk();
  await deleteRevision(ctx.id, both.id);
  expect(await present(one, two)).toEqual([true, false]);
  expect((await storageReport()).unused).toEqual([]);
  await expect(removeUnusedOriginal(one.hash)).rejects.toThrow('A project uses this file now.');
  await deleteContext(ctx.id);
  expect(await present(one)).toEqual([false]);
});

it('starts a copy from the original bytes with the files of the project', async () => {
  const one = await stored(21);
  const ctx = await createContext({ name: 'app', data: Uint8Array.of(1, 2), rzdb: listing(one), attached: [one] });
  const fresh = (await forkContext(ctx.id, 'fresh', null))!;
  expect(fresh.currentRevisionId).toBeNull();
  expect(fresh.files).toEqual(readRecord(listing(one)).files);
  await deleteContext(ctx.id);
  expect(await present(one)).toEqual([true]);
  expect((await storageReport()).unused).toEqual([]);
  await commitRevision(fresh.id, listing(), 'open');
  expect((await getContext(fresh.id))!.files).toBeUndefined();
  await deleteContext(fresh.id);
});
