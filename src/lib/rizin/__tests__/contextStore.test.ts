import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { EditHistory } from '../../../../mcp/src/editHistory';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { describe, expect, it, vi } from 'vitest';
import {
  computeFileHash,
  openOriginal,
  beforeChanges,
  commitRevision,
  createContext,
  deleteContext,
  forkContext,
  getContext,
  getRevision,
  listRevisions,
  getCurrentRzdb,
  listRevisionMeta,
  restoreRevision,
  storageReport,
  planStorageCleanup,
  applyStorageCleanup,
  updateContext,
  pruneAutomaticRevisions,
  pinRevision,
  deleteRevision,
  getArtifact,
  enforceStorageLimit,
  getStorageLimits,
  setStorageLimits,
  readWorkspace,
  putArtifact,
  readCards,
  removeUnusedOriginal,
  saveCard,
  savedCounts,
} from '../contextStore';
import { fillDisk } from './fullDisk';

function bytes(values: number[]): Uint8Array {
  return new Uint8Array(values);
}
const file = (values: number[]) => FileBytes.of(bytes(values));

describe('contextStore', () => {
  it('creates a context, commits revisions, and restores a copy', async () => {
    const ctx = await createContext({
      name: 'sample.bin',
      data: bytes([1, 2, 3, 4]),
      rzdb: bytes([9, 9, 9]),
    });
    expect(ctx.name).toBe('sample.bin');
    expect(ctx.currentRevisionId).toBeTruthy();

    const first = await getCurrentRzdb(ctx.id);
    expect(Array.from(first ?? [])).toEqual([9, 9, 9]);

    const second = await commitRevision(ctx.id, bytes([8, 8, 8]), 'edits');
    expect(second?.parentId).toBe(ctx.currentRevisionId);

    const meta = await listRevisionMeta(ctx.id);
    expect(meta.length).toBe(2);
    expect(meta[0].reason).toBe('edits');

    const restored = await restoreRevision(ctx.id, meta[1].id);
    expect(restored?.reason).toBe('restore');
    expect(Array.from((await getCurrentRzdb(ctx.id)) ?? [])).toEqual([9, 9, 9]);
  });

  it('forks a context onto the same artifact', async () => {
    const ctx = await createContext({
      name: 'a.bin',
      data: bytes([4, 5, 6]),
      rzdb: bytes([1]),
    });
    const forked = await forkContext(ctx.id, 'a.bin fork');
    expect(forked).toBeTruthy();
    expect(forked!.id).not.toBe(ctx.id);
    expect(forked!.artifactHash).toBe(ctx.artifactHash);
    expect(Array.from((await getCurrentRzdb(forked!.id)) ?? [])).toEqual([1]);
  });

  it('deletes a context and drops an unused artifact', async () => {
    const ctx = await createContext({ name: 'gone.bin', data: bytes([7, 7]) });
    await deleteContext(ctx.id);
    expect(await getContext(ctx.id)).toBeUndefined();
  });
});

it('rejects competing heads and preserves manual snapshots during automatic saves', async () => {
  const ctx = await createContext({ name: 'history', data: bytes([42]) });
  const manual = await commitRevision(ctx.id, bytes([1]), 'manual', {
    expectedHead: null,
    image: file([5]),
    achievedDepth: 2,
  });
  const competing = await Promise.allSettled(
    [2, 3].map((i) => commitRevision(ctx.id, bytes([i]), 'edits', { expectedHead: manual!.id })),
  );
  expect(competing.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
  for (let i = 0; i < 15; i++) await commitRevision(ctx.id, bytes([i]), 'edits');
  expect(await listRevisionMeta(ctx.id)).toHaveLength(11);
  const restored = await restoreRevision(ctx.id, manual!.id);
  const history = await listRevisionMeta(ctx.id);
  expect(history[0].id).toBe(restored?.id);
  expect(history[0]).not.toHaveProperty('image');
  expect(history[0]).not.toHaveProperty('rzdb');
  expect(restored?.image?.whole()).toEqual(bytes([5]));
  expect(restored?.achievedDepth).toBe(2);
});

it('reconstructs sparse checkpoints after pruning, forking and deleting their source', async () => {
  const original = new Uint8Array(32771);
  const ctx = await createContext({ name: 'sparse', data: original });
  const image = FileBytes.of(original).copy().write(5, bytes([42])).write(32770, bytes([33]));
  const first = await commitRevision(ctx.id, bytes([1]), 'manual', { image });
  const db = await openDB('rzweb-projects');
  const raw = await db.get('revisions', first!.id);
  expect(raw.image.pages).toEqual(Uint32Array.of(0, 32768));
  expect(raw.image.bytes.length).toBe(1027);
  for (let i = 0; i < 13; i++) {
    await commitRevision(ctx.id, bytes([i]), 'edits', { image: image.copy().write(2000 + i, bytes([1])) });
  }
  const revisions = await listRevisions(ctx.id);
  expect(revisions).toHaveLength(11);
  expect(revisions[0].image!.slice(2012, 2013)).toEqual(bytes([1]));
  await restoreRevision(ctx.id, first!.id);
  const fork = await forkContext(ctx.id);
  await deleteContext(ctx.id);
  expect((await getRevision(fork!.currentRevisionId!))!.image!.whole()).toEqual(image.whole());
  const bad = await db.get('revisions', fork!.currentRevisionId!);
  bad.image.bytes = new Uint8Array(1);
  await db.put('revisions', bad);
  await expect(getRevision(bad.id)).rejects.toThrow('byte count');
  db.close();
});

it('stores a file under the hash that is known already without computing it again', async () => {
  const data = bytes([3, 1, 4, 1, 5]);
  const hash = await computeFileHash(data);
  const digest = vi.spyOn(crypto.subtle, 'digest');
  const { artifactHash } = await createContext({ name: 'known.bin', data, hash });
  expect(digest).not.toHaveBeenCalled();
  digest.mockRestore();
  expect(artifactHash).toBe(hash);
  expect((await openOriginal(hash))!.whole()).toEqual(data);
});

it('opens the picked file only while it holds the stored bytes', async () => {
  const data = Uint8Array.of(2, 7, 1, 8);
  const { artifactHash } = await createContext({ name: 'picked.bin', data });
  const picked = new Blob([data]);
  const digest = vi.spyOn(crypto.subtle, 'digest');
  expect((await openOriginal(artifactHash, picked))!.whole()).toEqual(data);
  expect(digest).toHaveBeenCalledTimes(1);
  digest.mockRestore();
  expect((await openOriginal(artifactHash, new Blob([Uint8Array.of(2, 7, 1, 9)])))!.whole()).toEqual(data);
  const gone = Object.assign(new Blob([data]), { arrayBuffer: () => Promise.reject(new Error('gone')) });
  expect((await openOriginal(artifactHash, gone))!.whole()).toEqual(data);
  expect(await openOriginal('0'.repeat(64), picked)).toBeUndefined();
});

it('takes one of two saves in the same moment and refuses the other', async () => {
  const ctx = await createContext({ name: 'twice', data: bytes([1]) });
  const first = await commitRevision(ctx.id, bytes([1]), 'open', { expectedHead: null });
  const saves = await Promise.allSettled([2, 3].map(value => commitRevision(ctx.id, bytes([value]), 'edits', { expectedHead: first!.id })));
  expect(saves.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(saves.find(({ status }) => status === 'rejected')).toMatchObject({ reason: { name: 'ProjectConflict' } });
  expect(await listRevisionMeta(ctx.id)).toHaveLength(2);
});

it('reuses the stored bytes of the head it expects, and writes them again for older records', async () => {
  const ctx = await createContext({ name: 'reused', data: new Uint8Array(4096) });
  const image = FileBytes.of(new Uint8Array(4096).fill(7, 100, 104));
  const first = await commitRevision(ctx.id, bytes([1]), 'edits', { image, expectedHead: null });
  const digest = vi.spyOn(crypto.subtle, 'digest');
  const next = (head: string, value: number) =>
    commitRevision(ctx.id, bytes([value]), 'edits', { image, sameImage: true, expectedHead: head });
  const second = await next(first!.id, 2);
  expect(digest).toHaveBeenCalledTimes(1);
  digest.mockRestore();
  const revision = async (id: string) => {
    const { image, identity } = (await getRevision(id))!;
    return [image!.whole(), identity!.workingHash];
  };
  expect(await revision(second!.id)).toEqual([image.whole(), first!.identity!.workingHash]);
  await expect(next(first!.id, 3)).rejects.toMatchObject({ name: 'ProjectConflict' });
  const db = await openDB('rzweb-projects');
  const older = await db.get('revisions', second!.id);
  delete older.identity;
  await db.put('revisions', older);
  db.close();
  const third = await next(second!.id, 4);
  expect(await revision(third!.id)).toEqual([image.whole(), first!.identity!.workingHash]);
});

it('validates the undo and redo chain including overlapping spans', () => {
  const history = new EditHistory();
  history.record(file([0, 0, 0]), file([1, 2, 0]));
  history.record(file([1, 2, 0]), file([1, 4, 3]));
  history.apply('undo', () => {});
  const snapshot = history.snapshot()!;
  const resumed = new EditHistory();
  resumed.restore(snapshot, file([1, 2, 0]));
  expect(resumed.state).toEqual({ undo: true, redo: true });
  expect(() => resumed.restore(snapshot, file([1, 5, 0]))).toThrow('history');
  expect(() => resumed.restore(snapshot, file([1, 2, 3]))).toThrow('history');
  expect(() => resumed.restore({ ...snapshot, index: -1 }, file([1, 2, 0]))).toThrow('history');
  expect(() => new EditHistory(3).restore(snapshot, file([1, 2, 0]))).toThrow('history');
  expect(resumed.state).toEqual({ undo: false, redo: false });
});

it('measures shared originals once and only prunes non-head automatic revisions', async () => {
  const old = await storageReport();
  const stored = { name: 'storage', data: new Uint8Array(25003), rzdb: bytes([0]) };
  const ctx = await createContext(stored);
  await createContext(stored);
  await commitRevision(ctx.id, bytes([1, 2]), 'manual');
  await commitRevision(ctx.id, bytes([3]), 'edits', { image: FileBytes.of(stored.data).copy().write(8, bytes([1])) });
  const head = await commitRevision(ctx.id, bytes([4]), 'park');
  const report = await storageReport();
  expect(report.originalBytes - old.originalBytes).toBe(stored.data.length);
  const stats = report.projects.find((row) => row.id === ctx.id)!;
  expect(stats).toMatchObject({ count: 4, removable: 1, reclaim: 1029, bytes: 1033 });
  const latest = await commitRevision(ctx.id, bytes([5]), 'edits');
  await expect(pruneAutomaticRevisions(ctx.id, head!.id)).rejects.toThrow('changed');
  expect(await listRevisionMeta(ctx.id)).toHaveLength(5);
  expect(await pruneAutomaticRevisions(ctx.id, latest!.id)).toBe(2);
  expect((await listRevisionMeta(ctx.id)).map((r) => r.reason)).toEqual(['edits', 'manual', 'open']);
  expect(await getCurrentRzdb(ctx.id)).toEqual(bytes([5]));
});


it('records restore and fork origins, protects pinned snapshots and checks recovered bytes', async () => {
  const original = bytes([1, 2, 3]);
  const ctx = await createContext({ name: 'trace', data: original });
  const first = (await commitRevision(ctx.id, bytes([6]), 'edits', {
    image: file([4, 2, 3]), runtimeKey: 'runtime', achievedDepth: 1,
  }))!;
  expect(first.identity).toMatchObject({ originalHash: ctx.artifactHash, runtimeKey: 'runtime', workingBytes: 3 });
  expect(first.identity!.workingHash).not.toEqual(ctx.artifactHash);
  await pinRevision(ctx.id, first.id, true);
  for (let n = 0; n < 14; n++) await commitRevision(ctx.id, bytes([n]), 'analysis');
  const head = (await getContext(ctx.id))!.currentRevisionId;
  await pruneAutomaticRevisions(ctx.id, head);
  expect((await listRevisionMeta(ctx.id)).map((item) => item.id)).toEqual([head, first.id]);
  const fork = await forkContext(ctx.id, 'source', first.id);
  const snapshot = await getRevision(fork!.currentRevisionId!);
  expect(snapshot!.identity!.derivedFrom).toEqual({ kind: 'fork', contextId: ctx.id, revisionId: first.id });
  expect(snapshot!.image!.whole()).toEqual(bytes([4, 2, 3]));
  const restored = await restoreRevision(ctx.id, first.id);
  expect(restored!.parentId).toBe(head);
  expect(restored!.identity!.derivedFrom).toEqual({ kind: 'restore', contextId: ctx.id, revisionId: first.id });
  await expect(pinRevision(fork!.id, first.id, false)).rejects.toThrow('not saved any more');
  await expect(forkContext(fork!.id, 'wrong', first.id)).rejects.toThrow('cannot be forked');
  await pinRevision(ctx.id, first.id, false);
  await pruneAutomaticRevisions(ctx.id, restored!.id);
  expect(await getRevision(first.id)).toBeUndefined();
  expect((await getRevision(restored!.id))!.image!.whole()).toEqual(bytes([4, 2, 3]));
});

it('detects same-length corruption of dense, sparse, original and database bytes', async () => {
  const db = await openDB('rzweb-projects');
  for (const size of [3, 8192]) {
    const data = new Uint8Array(size).fill(137);
    const ctx = await createContext({ name: 'checksum', data });
    const image = FileBytes.of(data.slice().fill(138, 0, 1));
    const rev = (await commitRevision(ctx.id, bytes([1, 2, 3]), 'manual', { image }))!;
    const raw = await db.get('revisions', rev.id);
    raw.rzdb[2]++;
    await db.put('revisions', raw);
    await expect(getRevision(rev.id)).rejects.toThrow('The names and comments do not match');
    raw.rzdb[2]--;
    (raw.image.bytes ?? raw.image)[0]++;
    await db.put('revisions', raw);
    await expect(getRevision(rev.id)).rejects.toThrow('The changed bytes do not match');
    const artifact = await db.get('artifacts', ctx.artifactHash);
    artifact.data[size - 1]++;
    await db.put('artifacts', artifact);
    await expect(getArtifact(ctx.artifactHash)).rejects.toThrow('The original file does not match');
    await deleteContext(ctx.id);
  }
  db.close();
});

it('rebuilds old metadata once without rewriting legacy payloads or assigning hashes', async () => {
  const db = await openDB('rzweb-projects');
  const ctx = await createContext({ name: 'v1', data: bytes([33]), rzdb: bytes([17]) });
  const record = await db.get('revisions', ctx.currentRevisionId!);
  delete record.identity;
  await db.put('revisions', record);
  await db.put('analysisIndex', { contextId: ctx.id, history: [{ id: record.id }] });
  const [row] = await listRevisionMeta(ctx.id);
  expect(row.payloadBytes).toBe(1);
  expect(row.identity).toBeUndefined();
  expect((await db.get('analysisIndex', ctx.id)).history[0]).toEqual(row);
  expect(await db.get('revisions', record.id)).toEqual(record);
  expect(await getCurrentRzdb(ctx.id)).toEqual(bytes([17]));
  db.close();
});

it('refuses to remove the current, pinned or unrelated snapshot', async () => {
  const ctx = await createContext({ name: 'keep', data: bytes([7]) });
  const prior = (await commitRevision(ctx.id, bytes([6]), 'manual'))!;
  const head = (await commitRevision(ctx.id, bytes([8]), 'edits'))!;
  await expect(deleteRevision(ctx.id, head.id)).rejects.toThrow('current');
  await expect(deleteRevision('other', prior.id)).rejects.toThrow('not saved any more');
  await pinRevision(ctx.id, prior.id, true);
  await expect(deleteRevision(ctx.id, prior.id)).rejects.toThrow('pinned');
  await pinRevision(ctx.id, prior.id, false);
  await deleteRevision(ctx.id, prior.id);
  expect(await getRevision(prior.id)).toBeUndefined();
  expect((await listRevisionMeta(ctx.id)).map((r) => r.id)).toEqual([head.id]);
  expect(await getCurrentRzdb(ctx.id)).toEqual(bytes([8]));
});

it('plans oldest-first storage cleanup, and rechecks the whole selection before any deletion commits', async () => {
  const data = bytes([93, 92, 91]);
  const a = await createContext({ name: 'a', data, rzdb: bytes([0]) });
  const b = await createContext({ name: 'b', data });
  const pinned = await createContext({ name: 'keep', data });
  await updateContext(pinned.id, { pinned: true });
  const old = (await commitRevision(a.id, bytes([1, 2, 3]), 'edits'))!;
  await commitRevision(a.id, bytes([4]), 'manual');
  const newer = (await commitRevision(b.id, bytes([5, 6]), 'park'))!;
  await commitRevision(b.id, bytes([4]), 'analysis');
  await commitRevision(pinned.id, bytes([1, 2, 3]), 'park');
  await commitRevision(pinned.id, bytes([4]), 'analysis');
  const report = await storageReport();
  const projects = report.projects.filter(item => [a.id, b.id, pinned.id].includes(item.id));
  expect(projects.every(row => row.owners === 3)).toBe(true);
  const subset = { ...report, projects, totalBytes: projects.reduce((n, p) => n + p.bytes, data.length) };
  expect(planStorageCleanup(subset, subset.totalBytes).count).toBe(0);
  expect(planStorageCleanup(subset, subset.totalBytes - 1).count).toBe(1);
  const plan = planStorageCleanup(subset, 0);
  expect(plan).toMatchObject({ count: 2, reclaim: 5 });
  expect(plan.groups.map(g => g.contextId).sort()).toEqual([a.id, b.id].sort());
  const last = plan.groups.at(-1)!;
  await pinRevision(last.contextId, last.ids[0], true);
  await expect(applyStorageCleanup(plan.groups)).rejects.toThrow('changed');
  expect(await getRevision(old.id)).toBeDefined();
  expect(await getRevision(newer.id)).toBeDefined();
  await pinRevision(last.contextId, last.ids[0], false);
  await updateContext(b.id, { job: 'analyzing' });
  expect(await applyStorageCleanup(plan.groups)).toBe(2);
  await expect(applyStorageCleanup(plan.groups)).rejects.toThrow('changed');
  expect((await listRevisionMeta(a.id)).map(row => row.reason)).toEqual(['manual', 'open']);
  expect(await getRevision(newer.id)).toBeUndefined();
  expect((await listRevisionMeta(pinned.id)).length).toBe(2);
});

it('keeps as many autosaves as the settings say', async ({ onTestFinished }) => {
  const defaults = await getStorageLimits();
  expect(defaults).toEqual({ autosaves: 10, bytes: null });
  onTestFinished(() => setStorageLimits(defaults));
  for (const autosaves of [0, 1.5, 101]) await expect(setStorageLimits({ autosaves, bytes: null })).rejects.toThrow('autosaves');
  await expect(setStorageLimits({ autosaves: 3, bytes: 5 })).rejects.toThrow('storage');
  await setStorageLimits({ autosaves: 3, bytes: null });
  const ctx = await createContext({ name: 'few', data: bytes([70]), rzdb: bytes([0]) });
  const manual = (await commitRevision(ctx.id, bytes([1]), 'manual'))!;
  const pinned = (await commitRevision(ctx.id, bytes([2]), 'edits'))!;
  await pinRevision(ctx.id, pinned.id, true);
  for (let i = 3; i < 9; i++) await commitRevision(ctx.id, bytes([i]), 'edits');
  const kept = await listRevisionMeta(ctx.id);
  expect(kept.map(row => row.id).slice(3)).toEqual([pinned.id, manual.id, ctx.currentRevisionId]);
  expect(kept).toHaveLength(6);
});

it('keeps the last analysis before the first change, which a cleanup may still remove', async () => {
  const ctx = await createContext({ name: 'untouched', data: bytes([71]), rzdb: bytes([0]) });
  const stage = (await commitRevision(ctx.id, bytes([1]), 'analysis'))!;
  const finished = (await commitRevision(ctx.id, bytes([2]), 'analysis'))!;
  for (let i = 3; i < 16; i++) await commitRevision(ctx.id, bytes([i]), i === 9 ? 'analysis' : 'edits');
  const kept = await listRevisionMeta(ctx.id);
  expect(kept).toHaveLength(12);
  expect(kept.slice(-2).map(row => row.id)).toEqual([finished.id, ctx.currentRevisionId]);
  expect(await getRevision(stage.id)).toBeUndefined();
  await pruneAutomaticRevisions(ctx.id, kept[0].id);
  expect((await listRevisionMeta(ctx.id)).map(row => row.reason)).toEqual(['edits', 'open']);
});

it('changes go back to the last snapshot, or to the analysis before the first one', async () => {
  const ctx = await createContext({ name: 'given up', data: bytes([73]), rzdb: bytes([0]) });
  await commitRevision(ctx.id, bytes([1]), 'edits');
  expect(beforeChanges(await listRevisionMeta(ctx.id))?.id).toBe(ctx.currentRevisionId);
  const other = await createContext({ name: 'analyzed', data: bytes([74]), rzdb: bytes([0]) });
  const analysis = (await commitRevision(other.id, bytes([1]), 'analysis'))!;
  await commitRevision(other.id, bytes([2]), 'edits');
  await commitRevision(other.id, bytes([3]), 'analysis');
  expect(beforeChanges(await listRevisionMeta(other.id))?.id).toBe(analysis.id);
  const snapshot = (await commitRevision(other.id, bytes([4]), 'manual'))!;
  await commitRevision(other.id, bytes([5]), 'edits');
  expect(beforeChanges(await listRevisionMeta(other.id))?.id).toBe(snapshot.id);
});

it('keeps the ending that rizin knows a file by when the project gets another name', async () => {
  const made = async (name: string) => (await createContext({ name, data: bytes([73, name.length]) })).id;
  const ending = async (id: string) => (await getContext(id))!.ending;
  const modem = await made('modem.MDT');
  expect((await forkContext(modem))!.ending).toBe('.mdt');
  await updateContext(modem, { name: 'modem' });
  expect([await ending(modem), (await forkContext(modem))!.ending]).toEqual(['.mdt', '.mdt']);
  const plain = await made('plain');
  await updateContext(plain, { name: 'plain.bf' });
  expect([await ending(plain), (await forkContext(plain))!.ending]).toEqual(['', '']);

  const old = await made('old.bf');
  const db = await openDB('rzweb-projects');
  const row = await db.get('contexts', old);
  delete row.ending;
  await db.put('contexts', row);
  db.close();
  expect((await forkContext(old))!.ending).toBe('.bf');
  await updateContext(old, { name: 'old' });
  expect(await ending(old)).toBe('.bf');
});

it('keeps the letters of a name and drops characters that hide or reorder text', async () => {
  const ctx = await createContext({ name: 'größe 名前\u202egnp\u2069.exe\u0007\r\n', data: bytes([72]), origin: { kind: 'member', name: 'a\u200fb.a' } });
  expect([ctx.name, ctx.origin?.name]).toEqual(['größe 名前gnp.exe', 'ab.a']);
  const renamed = async (name: string) => {
    await updateContext(ctx.id, { name });
    return (await getContext(ctx.id))!.name;
  };
  // zero width joiners must survive.
  for (const name of ['می‌خواهم', '👩‍💻.bin', 'a  b']) expect(await renamed(name)).toBe(name);
  expect(await renamed(' one\ttwo\u2028three ')).toBe('one two three');
  expect(await renamed('\u202e\u0000')).toBe('unnamed');
  expect(await renamed('😀'.repeat(300))).toBe('😀'.repeat(255));
  expect((await forkContext(ctx.id, 'copy\u202e'))?.name).toBe('copy');
});

it('stays within the storage limit without touching the head, pinned or manual snapshots', async ({ onTestFinished }) => {
  const others = await storageReport();
  for (const { id } of others.projects) await deleteContext(id);
  onTestFinished(() => setStorageLimits({ autosaves: 10, bytes: null }));
  const block = (value: number) => new Uint8Array(400_000).fill(value);
  const a = await createContext({ name: 'a', data: bytes([80]), rzdb: block(0) });
  const manual = (await commitRevision(a.id, block(1), 'manual'))!;
  await commitRevision(a.id, block(2), 'edits');
  const newer = (await commitRevision(a.id, block(3), 'edits'))!;
  const head = (await commitRevision(a.id, block(4), 'edits'))!;
  expect(await enforceStorageLimit()).toBeNull();
  await setStorageLimits({ autosaves: 10, bytes: 1_700_000 });
  expect(await enforceStorageLimit()).toEqual({ removed: 1, excess: 0 });
  expect((await listRevisionMeta(a.id)).map(row => row.id)).toEqual([head.id, newer.id, manual.id, a.currentRevisionId]);
  await setStorageLimits({ autosaves: 10, bytes: 1_048_576 });
  const { removed, excess } = (await enforceStorageLimit())!;
  expect([removed, excess > 0]).toEqual([1, true]);
  expect((await listRevisionMeta(a.id)).map(row => row.id)).toEqual([head.id, manual.id, a.currentRevisionId]);
});

it('never gives up by itself what it keeps beside the autosaves, and removes it last on request', async ({ onTestFinished }) => {
  for (const { id } of (await storageReport()).projects) await deleteContext(id);
  onTestFinished(() => setStorageLimits({ autosaves: 10, bytes: null }));
  const block = (value: number) => new Uint8Array(400_000).fill(value);
  const earlier = await createContext({ name: 'earlier', data: bytes([81]), rzdb: block(0) });
  const db = await openDB('rzweb-projects');
  const { identity, ...row } = await db.get('revisions', earlier.currentRevisionId!);
  expect(identity).toBeDefined();
  await db.put('revisions', { ...row, reason: 'edits' });
  await db.delete('analysisIndex', earlier.id);
  db.close();
  await commitRevision(earlier.id, block(1), 'edits');
  const ctx = await createContext({ name: 'analyzed', data: bytes([82]), rzdb: block(2) });
  const analysis = (await commitRevision(ctx.id, block(3), 'analysis'))!;
  await commitRevision(ctx.id, block(4), 'edits');
  await commitRevision(ctx.id, block(5), 'edits');

  await setStorageLimits({ autosaves: 10, bytes: 2 ** 20 });
  expect(await enforceStorageLimit()).toMatchObject({ removed: 1 });
  const left = async () => [...await listRevisionMeta(earlier.id), ...await listRevisionMeta(ctx.id)].map(({ id }) => id);
  expect(await left()).toEqual(expect.arrayContaining([row.id, analysis.id]));

  await commitRevision(ctx.id, block(6), 'edits');
  const report = await storageReport();
  const { groups } = planStorageCleanup(report, report.totalBytes - 1);
  expect(await applyStorageCleanup(groups)).toBe(1);
  expect(await left()).toEqual(expect.arrayContaining([row.id, analysis.id]));
  expect(await applyStorageCleanup(planStorageCleanup(await storageReport(), 0).groups)).toBe(2);
  expect(await left()).not.toEqual(expect.arrayContaining([row.id]));
});

it('makes room on a full disk and saves right after it', async () => {
  const ctx = await createContext({ name: 'open', data: bytes([101]), rzdb: bytes([0]) });
  const save = (value: number) => commitRevision(ctx.id, bytes([value]), 'edits');
  for (let i = 1; i < 6; i++) await save(i);
  const [fifth, fourth, third, second, first] = (await listRevisionMeta(ctx.id)).map(row => row.id);
  const other = await createContext({ name: 'other', data: bytes([102]) });
  const { hash } = await putArtifact('left', bytes([103]));

  const disk = fillDisk();
  let value = 10;
  for (const remove of [
    () => removeUnusedOriginal(hash),
    () => deleteContext(other.id),
    () => deleteRevision(ctx.id, first),
    async () => applyStorageCleanup([{ contextId: ctx.id, head: (await getContext(ctx.id))!.currentRevisionId, ids: [second] }]),
    async () => { disk.full = false; },
  ]) {
    disk.full = true;
    await expect(save(++value)).rejects.toMatchObject({ name: 'QuotaExceededError' });
    await remove();
    expect(await save(value), String(remove)).toBeTruthy();
  }
  // browser databases may keep freed room for a while. history still opens and frees more.
  const [head, sixth] = await listRevisionMeta(ctx.id);
  const drop = (id: string) => applyStorageCleanup([{ contextId: ctx.id, head: head.id, ids: [id] }]);
  for (const id of [sixth.id, third]) {
    disk.full = true;
    await drop(id);
    Object.assign(disk, { full: true, removed: false });
    expect((await listRevisionMeta(ctx.id)).map(row => row.id)).not.toContain(id);
  }
  disk.full = disk.removed = true;
  expect(await save(value)).toBeTruthy();
  disk.full = true;
  await expect(setStorageLimits({ autosaves: 9, bytes: null })).rejects.toThrow('There is no room left in this browser.');
  await expect(putArtifact('late', bytes([104]))).rejects.toThrow('There is no room left in this browser.');
  disk.full = false;
  await setStorageLimits({ autosaves: 10, bytes: null });

  expect(await getArtifact(hash)).toBeUndefined();
  expect(await getContext(other.id)).toBeUndefined();
  const rows = await listRevisionMeta(ctx.id);
  expect(rows.slice(5).map(row => [row.id, row.payloadBytes])).toEqual([fifth, fourth, ctx.currentRevisionId].map(id => [id, 1]));
});

it('keeps the last snapshot that an earlier release wrote until it is removed on request', async () => {
  const ctx = await createContext({ name: 'before', data: bytes([90]), rzdb: bytes([0]) });
  const last = (await commitRevision(ctx.id, bytes([1]), 'edits'))!;
  const db = await openDB('rzweb-projects');
  for (const id of [ctx.currentRevisionId!, last.id]) {
    const { identity, ...row } = await db.get('revisions', id);
    expect(identity).toBeDefined();
    await db.put('revisions', row);
  }
  await db.delete('analysisIndex', ctx.id);
  db.close();
  for (let i = 2; i < 16; i++) await commitRevision(ctx.id, bytes([i]), 'edits');
  const kept = await listRevisionMeta(ctx.id);
  expect(kept.map(row => row.id).slice(-2)).toEqual([last.id, ctx.currentRevisionId]);
  expect(kept).toHaveLength(12);
  await deleteRevision(ctx.id, last.id);
  expect(await getRevision(last.id)).toBeUndefined();
});

it('records where a copy came from', async () => {
  const source = await createContext({ name: 'first', data: bytes([91]), rzdb: bytes([0]) });
  const copy = (await forkContext(source.id, 'second'))!;
  expect(copy.origin).toEqual({ kind: 'fork', name: 'first' });
  expect(source.origin).toBeUndefined();
});

it('keeps a line for every edit, also when its revision is gone', async () => {
  const ctx = await createContext({ name: 'named', data: bytes([1]), rzdb: bytes([1]) });
  const lines = Array.from({ length: 14 }, (_, i) => 'Comment at 0x' + i.toString(16));
  for (const [i, text] of lines.entries()) await commitRevision(ctx.id, bytes([i, i]), 'edits', { changes: [text] });
  const log = async (id: string) => (await readWorkspace(id)).log?.map(({ text }) => text);
  const rows = (await listRevisionMeta(ctx.id)).filter(row => row.reason === 'edits');
  expect(rows.map(row => row.change)).toEqual(lines.slice(4).reverse());
  expect(await log(ctx.id)).toEqual(lines);
  expect((await readWorkspace(ctx.id)).log!.at(-1)!.at).toBe(rows[0].createdAt);

  const fork = (await forkContext(ctx.id, undefined, rows[3].id))!;
  expect(await log(fork.id)).toEqual(lines.slice(0, 11));
  expect(await log((await forkContext(ctx.id, undefined, null))!.id)).toBeUndefined();
  await restoreRevision(ctx.id, rows[2].id);
  expect((await listRevisionMeta(ctx.id))[0].change).toBe('Restored: Comment at 0xb');

  await commitRevision(ctx.id, bytes([7]), 'edits', { changes: ['one', 'two\nlines', 'x'.repeat(400), 'four', 'five'] });
  const [head] = await listRevisionMeta(ctx.id);
  expect(head.change).toBe('one; two lines; ' + 'x'.repeat(199) + '… and 2 more');
  await deleteContext(ctx.id);
  expect(await log(ctx.id)).toBeUndefined();
  expect(await log(fork.id)).toHaveLength(11);
});

it('keeps what the library shows of a project beside it', async () => {
  const database = (functions: number) => new TextEncoder().encode(
    '/core/analysis\nnote=/core/analysis/functions\n\n/core/analysis/functions\n' + Array.from({ length: functions }, (_, i) => `0x${i}={"name":"f${i}"}\n`).join('') + '\n/core/analysis/hints\n0x1={}\n');
  const { id, currentRevisionId } = await createContext({ name: 'card', data: bytes([31, 32]), rzdb: database(3) });
  const card = async (of = id) => (await readCards()).get(of);
  expect(await card()).toEqual({ functions: 3, edits: 0 });
  expect(await savedCounts(currentRevisionId!)).toEqual({ functions: 3, edits: 0 });
  await saveCard(id, { opened: 5, format: ['ELF'], levels: bytes([1]), kinds: bytes([2]) });
  await commitRevision(id, database(4), 'edits', { image: file([31, 33]) });
  expect(await card()).toMatchObject({ functions: 4, edits: null, opened: 5, format: ['ELF'] });
  const fork = await forkContext(id);
  expect(await card(fork!.id)).toMatchObject({ functions: 4, format: ['ELF'], kinds: bytes([2]) });
  expect(await card(fork!.id)).not.toHaveProperty('opened');
  await deleteContext(id);
  await saveCard(id, { opened: 6 });
  expect(await card()).toBeUndefined();
  expect(await card(fork!.id)).toBeDefined();
});

it('a restored revision keeps the base that it was saved at', async () => {
  const at = (base: string) => new TextEncoder().encode(`/core/config\nbin.baddr=${base}\n`);
  const moved = await createContext({ name: 'moved', data: bytes([1, 2, 7]), rzdb: at('0x500000'), loadBase: '0x500000' });
  const first = (await getContext(moved.id))!.currentRevisionId!;
  await commitRevision(moved.id, at('0x500000'), 'manual', { loadBase: '0x500000' });
  await restoreRevision(moved.id, first);
  expect((await getContext(moved.id))!.loadBase).toBe('0x500000');
  await commitRevision(moved.id, at('0xffffffffffffffff'), 'manual', {});
  await restoreRevision(moved.id, first);
  expect((await getContext(moved.id))!.loadBase).toBe('0x500000');
});
