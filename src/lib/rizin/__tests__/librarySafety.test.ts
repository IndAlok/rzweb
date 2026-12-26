import 'fake-indexeddb/auto';
import { forceCloseDatabase } from 'fake-indexeddb';
import { openDB, unwrap } from 'idb';
import { expect, it } from 'vitest';
import {
  applyStorageCleanup, commitRevision, createContext, forkContext, getArtifact, getContext, getRevision, listContexts,
  listRevisionMeta, readDebugCompanion, rememberDebugCompanion, rememberSeek, removeUnusedOriginal, storageReport,
} from '../contextStore';

const name = 'rzweb-contexts';

// changes stored records the way an earlier build or a damaged disk would leave them.
async function rewrite(store: string, change: (row: any) => any) {
  const db = await openDB(name);
  for (const row of await db.getAll(store)) await db.put(store, change(row));
  db.close();
}

async function project(label: string, saves: number) {
  const ctx = await createContext({ name: label, data: Uint8Array.from(Buffer.from(label)) });
  for (let i = 0; i < saves; i++) await commitRevision(ctx.id, Uint8Array.of(i), 'edits');
  return ctx.id;
}

it('keeps the revision it just wrote when older ones are dated in the future', async () => {
  const id = await project('clock', 10);
  await rewrite('revisions', (row) => ({ ...row, createdAt: row.createdAt + 86_400_000 }));
  await rewrite('analysisIndex', (row) => ({ ...row, history: undefined }));
  const saved = await commitRevision(id, Uint8Array.of(99), 'edits');
  expect((await getRevision(saved!.id))?.rzdb).toEqual(Uint8Array.of(99));
});

it('cleans up around an interrupted job, a head out of date order and extra initial revisions', async () => {
  const stuck = await project('stuck', 6);
  const reordered = await project('reordered', 6);
  const reopened = await project('reopened', 6);
  await rewrite('contexts', (row) => (row.id === stuck ? { ...row, job: 'analyzing' } : row));
  await rewrite('analysisIndex', (row) => (row.contextId === reordered
    ? { ...row, history: [...row.history].reverse() } : row));
  await rewrite('analysisIndex', (row) => (row.contextId === reopened
    ? { ...row, history: row.history.map((item: any) => ({ ...item, reason: 'open' })) } : row));
  await rewrite('revisions', (row) => (row.contextId === reopened ? { ...row, reason: 'open' } : row));
  const { projects } = await storageReport();
  const ids = [stuck, reordered, reopened];
  const groups = projects.filter(({ id }) => ids.includes(id))
    .map(({ id, head, candidates }) => ({ contextId: id, head, ids: candidates.map((row) => row.id) }));
  expect(ids.map((id) => groups.find((group) => group.contextId === id)!.ids.length)).toEqual([5, 5, 4]);
  expect(await applyStorageCleanup(groups)).toBe(14);
  for (const id of ids) {
    const head = (await getContext(id))!.currentRevisionId;
    expect((await listRevisionMeta(id)).some((row) => row.id === head)).toBe(true);
  }
});

it('repairs a damaged original, and lists files that no project uses', async () => {
  const data = Uint8Array.of(1, 2, 3);
  const { artifactHash } = await createContext({ name: 'damaged', data });
  await rewrite('artifacts', (row) => (row.hash === artifactHash ? { ...row, data: Uint8Array.of(1, 2, 4) } : row));
  await expect(getArtifact(artifactHash)).rejects.toThrow('The original file does not match');
  await createContext({ name: 'again', data });
  await createContext({ name: 'a good copy is kept', data });
  expect((await getArtifact(artifactHash))?.fileName).toBe('again');
  expect((await getArtifact(artifactHash))?.data).toEqual(data);

  const db = await openDB(name);
  await db.put('artifacts', { hash: 'orphan', data, fileName: 'left behind', fileSize: 3 });
  db.close();
  expect((await storageReport()).unused).toEqual([{ hash: 'orphan', fileName: 'left behind', fileSize: 3 }]);
  await removeUnusedOriginal('orphan');
  expect((await storageReport()).unused).toEqual([]);
  await expect(removeUnusedOriginal(artifactHash)).rejects.toThrow('uses this file');
});

it('copies the position and debug records of a project into its fork', async () => {
  const ctx = await createContext({ name: 'source', data: Uint8Array.of(7), rzdb: Uint8Array.of(1) });
  const records: any = { reports: { ixfj: ['a.c'], ixj: [{ file: 'a.c', line: 1, column: 2, addr: 64 }], isj: [{ name: 'main', vaddr: 64 }] } };
  await rememberSeek(ctx.id, '0x40');
  await rememberDebugCompanion(ctx.id, ctx.artifactHash, records);
  const fork = await forkContext(ctx.id);
  expect(fork!.seek).toBe('0x40');
  expect(await readDebugCompanion(fork!.id)).toEqual(records);
  const original = await forkContext(ctx.id, 'original', null);
  expect(original!.currentRevisionId).toBeNull();
});

it('opens the library again after the browser drops the connection, and yields it to a newer build', async () => {
  const before = (await listContexts()).length;
  const connections: IDBDatabase[] = [];
  const open = indexedDB.open;
  indexedDB.open = function (...args) {
    const request = open.apply(this, args);
    request.addEventListener('success', () => connections.push(request.result));
    return request;
  };
  const probe = await openDB(name);
  forceCloseDatabase(unwrap(probe) as any);
  await expect(openDB(name, 1)).rejects.toMatchObject({ name: 'VersionError' });
  expect(await listContexts()).toHaveLength(before);
  const newer = await openDB(name, 3);
  await expect(listContexts()).rejects.toThrow('newer RzWeb');
  newer.close();
});
