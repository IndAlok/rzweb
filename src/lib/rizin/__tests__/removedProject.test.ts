import { openDB } from 'idb';
import { expect, it, onTestFinished, vi } from 'vitest';
import { decodeExtras } from '../../../../mcp/src/projectExtras';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { createContext, deleteContext, forkContext, getArtifact, getContext, keepParts, listContexts, openOriginal, readLog, saveMarks, storeAgain, storePart } from '../contextStore';
import { keptMarks } from '../keptMarks';
import { readProject } from '../projectBundle';
import { keepMarks } from '../saveMarks';
import { fixture, startSession, withEngine } from './engine';
import { FileReaderSync, largeFile } from './fileReaderSync';
import { storedFiles, stubImportWorker } from './importWorker';

const main = '0x401115';
const open = async (contextId: string) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'tiny', data: fixture('tiny') }, { enableCache: false, deferAnalysis: true, contextId });
  return session;
};
const text = (value: string) => new TextEncoder().encode(value);

withEngine('a project that is removed while it is open is saved as a new one with everything', async () => {
  const { id } = await createContext({ name: 'tiny', data: fixture('tiny'), notes: 'first', tags: ['mine'] });
  const session = await open(id);
  await session.startAnalysisJob();
  await session.editAnnotation({ kind: 'comment', address: main, value: 'before' });
  await session.projectFiles({ add: [{ path: 'notes.txt', data: text('attached') }] });
  await keepMarks(id, { bookmarks: [{ address: 5, name: 'five' }] });
  await session.editAnnotation({ kind: 'function', address: main, value: 'start' });

  await deleteContext(id);
  expect(await storedFiles()).toEqual([]);
  await session.editAnnotation({ kind: 'comment', address: main, value: 'after' });
  expect(session.snapshot()).toMatchObject({ pendingSave: true, saveIssue: { kind: 'missing', message: expect.stringContaining('no longer in this browser') } });
  expect(session.readComment(main)).toBe('after');
  await session.projectFiles({ add: [{ path: 'more.txt', data: text('later') }] });
  const marks = { notes: 'second', bookmarks: [{ address: 5, name: 'five' }, { address: 6, name: 'six' }] };
  expect(await keepMarks(id, { bookmarks: [{ address: 6, name: 'six' }], notes: { text: 'second', seen: 'first' } })).toMatchObject(marks);
  expect(keptMarks(id)?.issue.kind).toBe('missing');

  const exported = (await readProject(await session.exportProject('bundle', true)))!;
  const extras = await decodeExtras(exported, FileBytes.of(exported.binary!));
  expect(extras).toMatchObject({ ...marks, tags: ['mine'] });
  expect(extras.attached).toHaveLength(2);
  expect(await session.checkpoint()).toBe(false);
  expect(await listContexts()).toEqual([]);

  const copy = await session.forkLive('again');
  expect(session.snapshot()).toMatchObject({ pendingSave: false, saveIssue: null, head: copy.currentRevisionId });
  expect(await getContext(copy.id)).toMatchObject({ ...marks, name: 'again', tags: ['mine'], origin: { kind: 'fork', name: 'tiny' } });
  expect((await readLog(copy.id))!.map(({ text }) => text).join('\n')).toMatch(/before[^]*after/);
  await session.editAnnotation({ kind: 'function', address: main, value: 'begin' });
  await session.close();

  const later = await open(copy.id);
  expect(later.readComment(main)).toBe('after');
  expect(later.listFunctions({ limit: 500 }).items.map(({ name }) => name)).toContain('begin');
  expect(await later.projectFiles()).toMatchObject([{ path: 'notes.txt', stored: true }, { path: 'more.txt', stored: true }]);
  const files = await later.projectFiles();
  for (const [at, content] of ['attached', 'later'].entries()) expect((await getArtifact(files[at].sha256))!.data).toEqual(text(content));
});

withEngine('a copy that fails says so and leaves what is wrong with the project', async () => {
  const { id } = await createContext({ name: 'tiny', data: fixture('tiny') });
  const session = await open(id);
  await deleteContext(id);
  await session.executeCommand('f lost @ 0x401116');
  expect(await session.flush()).toBe(false);
  const { fillDisk } = await import('./fullDisk');
  const disk = fillDisk();
  await expect(session.forkLive('copy')).rejects.toThrow('no room left');
  expect(session.snapshot().saveIssue?.kind).toBe('missing');
  disk.full = false;
  await session.forkLive('copy');
  expect(session.snapshot().saveIssue).toBeNull();
});

const parts = async () => (await storedFiles()).filter(key => key.startsWith('part:') || key.startsWith('b'));

it('a large file that the browser lost is stored again from the open window', async () => {
  vi.stubGlobal('FileReaderSync', FileReaderSync);
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const file = largeFile(101 * 2 ** 20 + 3);
  const hash = 'b'.repeat(64);
  await storePart('large', 0, file);
  const first = await createContext({ name: 'disk', data: { hash, size: file.size, parts: 'large' } });
  const original = (await openOriginal(hash))!;
  await deleteContext(first.id);
  expect(await parts()).toEqual([]);
  const again = await storeAgain(hash, original, data => createContext({ name: 'disk', data }));
  const back = (await openOriginal(hash))!;
  expect([back.size, back.same(original)]).toEqual([file.size, true]);
  expect(await storeAgain(hash, original, async data => data)).toEqual({ hash, size: file.size });
  await deleteContext(again.id);
  expect(await parts()).toEqual([]);
}, 180_000);

it('a large file that another window has open keeps its bytes when its project is removed', async () => {
  stubImportWorker();
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const [hash, size] = ['c'.repeat(64), 101 * 2 ** 20];
  await storePart('kept', 0, largeFile(size));
  const { id } = await createContext({ name: 'disk', data: { hash, size, parts: 'kept' } });
  const original = (await openOriginal(hash))!;
  const [release, other] = [await keepParts(hash), await keepParts(hash, 'page')];
  await deleteContext(id);
  await other();
  const stored = await parts();
  expect([stored.length, await openOriginal(hash)]).toEqual([1, undefined]);
  const again = await storeAgain(hash, original, data => createContext({ name: 'disk', data }));
  expect(await parts()).toEqual(stored);
  await deleteContext(again.id);
  expect(await parts()).toEqual(stored);
  await release();
  expect(await parts()).toEqual([]);
}, 180_000);

it('a mark on a removed project is told and kept for a copy', async () => {
  const { id } = await createContext({ name: 'gone', data: Uint8Array.of(7) });
  await saveMarks(id, { bookmarks: [{ address: 1, name: 'one' }] });
  await deleteContext(id);
  expect((await keepMarks(id, { bookmarks: [{ address: 2, name: 'two' }] })).bookmarks).toHaveLength(2);
  expect(keptMarks(id)?.issue.kind).toBe('missing');
});

it('a copy of a project that is gone, or of one without its file, says which it is', async () => {
  const { id, artifactHash } = await createContext({ name: 'tiny', data: Uint8Array.of(9, 9, 9, 1) });
  await (await openDB('rzweb-projects')).delete('artifacts', artifactHash);
  await expect(forkContext(id, undefined, null)).rejects.toThrow('The original file of this project is no longer stored.');
  await deleteContext(id);
  await expect(forkContext(id)).rejects.toThrow('The saved project is no longer in this browser.');
});
