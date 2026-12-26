import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { commitRevision, createContext, deleteContext, getContext, getRevision, listContexts, listRevisionMeta, openOriginal } from '../contextStore';
import { importFile } from '../fileImport';
import { exportLibrary, importLibrary } from '../library';
import { importProjectContext, openProject } from '../projectImport';
import { readZip } from '../zip';
import { largeFile } from './fileReaderSync';
import { storedFiles, stubImportWorker } from './importWorker';

const opened = vi.hoisted(() => [] as { data: Uint8Array | Blob }[]);
// the engine that checks an imported database only runs in a browser worker.
vi.mock('../RizinLoader', () => ({ createRizinWorker: async () => ({}) }));
vi.mock('../RizinInstance', () => ({
  RizinInstance: class {
    loadBase = null;
    open = async (file: { data: Uint8Array | Blob }) => { opened.push(file); };
    discard = () => {};
  },
}));
beforeEach(stubImportWorker);
afterEach(() => vi.unstubAllGlobals());

const MiB = 2 ** 20;
const size = 101 * MiB + 3;
const at = 100 * MiB + 7;
const bytes = (...values: number[]) => Uint8Array.from(values);
const projectsOf = async (zip: Blob) => {
  const files = await readZip(zip);
  const rows = JSON.parse(await (await files.get('projects.json')!()).text()) as { path: string }[];
  return Promise.all(rows.map(({ path }) => files.get(path)!()));
};
const removeAll = async () => { for (const { id } of await listContexts()) await deleteContext(id); };

async function edited() {
  const ctx = await importFile(largeFile(size), {}, (data) => createContext({ name: 'disk', data, rzdb: bytes(1, 2), notes: 'boot code' }));
  const original = (await openOriginal(ctx.artifactHash))!;
  const image = original.copy().write(at, bytes(7, 8));
  const editHistory = { index: 1, edits: [{ offset: at, before: original.slice(at, at + 2), after: bytes(7, 8) }] };
  await commitRevision(ctx.id, bytes(3, 4), 'manual', { image, original, editHistory });
  return (await getContext(ctx.id))!;
}

async function check(id: string) {
  const ctx = (await getContext(id))!;
  const revision = (await getRevision(ctx.currentRevisionId!))!;
  expect(ctx).toMatchObject({ name: 'disk', notes: 'boot code', fileSize: size });
  expect([...revision.image!.slice(at - 1, at + 3)]).toEqual([0x90, 7, 8, 0x90]);
  expect([...revision.rzdb]).toEqual([3, 4]);
  expect(revision.editHistory!.edits.map(({ offset, before }) => [offset, ...before])).toEqual([[at, 0x90, 0x90]]);
}

it('leaves in one file with its original at the end, and comes back into any library', async () => {
  const ctx = await edited();
  const { data, skipped } = await exportLibrary([ctx]);
  expect(skipped).toEqual([]);
  const [project] = await projectsOf(data);
  expect(project.size - size).toBeLessThan(10_000);
  const tail = new Uint8Array(await project.slice(-size, -size + 5 * MiB).arrayBuffer());
  expect([...tail.subarray(4 * MiB, 4 * MiB + 5)]).toEqual([4, 0, 0, 0, 0x90]);

  // the file is known here, so nobody reads it out of the project.
  const before = await storedFiles();
  const progress = vi.fn();
  const second = await importProjectContext((await openProject(project))!, 2, { onProgress: progress });
  expect(progress).not.toHaveBeenCalled();
  expect(await storedFiles()).toEqual(before);
  expect(opened.at(-1)!.data).toHaveProperty('size', size);
  await check(second.id);

  await removeAll();
  expect(await storedFiles()).toEqual([]);
  const damaged = new Blob([project.slice(0, -1), bytes(1)]);
  await expect(importProjectContext((await openProject(damaged))!, 2)).rejects.toThrow('This project file was cut off or changed. Copy or download it again, or export the project again from an older snapshot. The file does not match its hash.');
  const estimate = vi.fn(async () => ({ usage: 0, quota: 50 * MiB }));
  vi.stubGlobal('navigator', { locks: navigator.locks, storage: { estimate } });
  await expect(importProjectContext((await openProject(project))!, 2, { onProgress: progress })).rejects.toThrow(
    'There is no room for disk in this browser. It has 101 MiB, and this site can store 50 MiB more. Free space under Project storage');
  expect(progress).not.toHaveBeenCalled();
  estimate.mockResolvedValue({ usage: 0, quota: 200 * MiB });
  const stop = new AbortController();
  // this worker cannot be killed, so it is stopped when it has nothing left to write.
  const onProgress = (done: number) => { if (done === size) stop.abort(new Error('Cancelled')); };
  await expect(importProjectContext((await openProject(project))!, 2, { signal: stop.signal, onProgress })).rejects.toThrow('Cancelled');
  expect([await storedFiles(), await listContexts()]).toEqual([[], []]);

  await check((await importProjectContext((await openProject(project))!, 2)).id);
  await removeAll();
}, 120_000);

it('is part of a library export, also before its first analysis', async () => {
  const ctx = await edited();
  const original = (await openOriginal(ctx.artifactHash))!;
  const bare = await createContext({ name: 'bare', data: { hash: ctx.artifactHash, size }, original, notes: 'not analyzed', loadBase: '0x4000' });
  const small = await createContext({ name: 'small', data: bytes(1), rzdb: bytes(9) });
  const legacy = await exportLibrary([ctx, small], { legacy: true });
  expect(legacy.skipped).toEqual([{ name: 'disk', reason: 'The older format can hold a file of up to 100 MiB.' }]);

  const steps: number[] = [];
  const { data, skipped } = await exportLibrary([ctx, bare, small], { onProgress: (done, total) => steps.push(done / total) });
  expect(skipped).toEqual([]);
  expect(steps.at(-1)).toBe(1);
  const stop = new AbortController();
  await expect(exportLibrary([ctx], { signal: stop.signal, onProgress: () => stop.abort(new Error('Cancelled')) })).rejects.toThrow('Cancelled');
  expect(await importLibrary(data, 2)).toEqual({ added: 0, known: 3, skipped: [] });

  await removeAll();
  expect(await storedFiles()).toEqual([]);
  const seen: number[] = [];
  expect(await importLibrary(data, 2, { onProgress: (done, total) => seen.push(done / total) })).toEqual({ added: 3, known: 0, skipped: [] });
  // the bar moves while the first file is read.
  expect(seen.filter((part) => part > 0 && part < 1 / 3).length).toBeGreaterThan(2);
  const after = await listContexts();
  await check(after.find(({ name }) => name === 'disk')!.id);
  expect(after.find(({ name }) => name === 'bare')).toMatchObject({ notes: 'not analyzed', loadBase: '0x4000', fileSize: size, currentRevisionId: null });
  expect((await storedFiles()).filter((key) => !key.startsWith('part:'))).toHaveLength(2);
  const id = after.find(({ name }) => name === 'disk')!.id;
  expect((await listRevisionMeta(id))[0].payloadBytes).toBeLessThan(10_000);
  await removeAll();
}, 120_000);
