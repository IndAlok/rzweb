import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { expect, it, vi } from 'vitest';
import {
  clearAnalysisCache,
  computeFileHash,
  getCachedAnalysisEntry,
  getCacheStats,
  readRecoverySource,
  removeCachedAnalysis,
  setCachedAnalysis,
} from '../analysisCache';
import {
  commitRevision,
  createContext,
  deleteContext,
  getArtifact,
  getContext,
  getCurrentRzdb,
  listContextsForHash,
  listRevisionMeta,
  recoverCachedProject,
  recordAnalysisJob,
} from '../contextStore';
import { fillDisk } from './fullDisk';

const acceptProject = async () => {};

async function seed(value: number) {
  const binaryData = Uint8Array.of(value, 2, 3);
  const hash = await computeFileHash(binaryData);
  const entry = {
    hash, fileName: 'old', fileSize: 3, timestamp: value, dataSize: 5, analysisDepth: 3,
    projectData: Uint8Array.of(7, 8), binaryData,
    data: { functions: [], strings: [], sections: [], imports: [], exports: [], info: {} },
  };
  await setCachedAnalysis(entry);
  return entry;
}

it('requires explicit recovery and deduplicates concurrent retries without claiming existing projects', async () => {
  const {hash, binaryData, timestamp, projectData} = await seed(41);
  const existing = await createContext({name: 'separate', data: binaryData});
  expect(await listContextsForHash(hash)).toHaveLength(1);
  const recover = () => recoverCachedProject(hash, timestamp, 'rescued', acceptProject);
  const [first, second] = await Promise.all([recover(), recover()]);
  expect(first.id).toEqual(second.id);
  expect(first.id).not.toEqual(existing.id);
  expect(await getCurrentRzdb(first.id)).toEqual(projectData);
  expect((await listRevisionMeta(first.id))[0].achievedDepth).toBeUndefined();
  await deleteContext(first.id);
  expect(await listContextsForHash(hash)).toHaveLength(1);
  const replacement = await recover();
  expect(replacement.id).not.toEqual(first.id);
  await clearAnalysisCache();
  expect(await getCurrentRzdb(replacement.id)).toEqual(projectData);
});

it('retains old schemas and rejects changed or mismatched cache data', async () => {
  const {hash, timestamp} = await seed(42);
  const db = await openDB('rzweb-analysis-cache');
  const entry = await db.get('analyses', hash);
  await db.put('analyses', {...entry, schemaVersion: 1});
  expect(await getCachedAnalysisEntry(hash)).toBeNull();
  expect(await readRecoverySource(hash)).toBeTruthy();
  await expect(recoverCachedProject(hash, timestamp + 1, 'old', acceptProject)).rejects.toThrow('changed');
  await db.put('binaries', {hash, data: Uint8Array.of(4, 5, 6)});
  await expect(recoverCachedProject(hash, timestamp, 'old', acceptProject)).rejects.toThrow('hash');
  expect(await listContextsForHash(hash)).toHaveLength(0);
  await db.delete('binaries', hash);
  await expect(recoverCachedProject(hash, timestamp, 'old', acceptProject)).rejects.toThrow('missing');
  expect(await db.get('analyses', hash)).toBeDefined();
  db.close();
});

it('rolls back interrupted imports at each write and allows retry', async () => {
  const { hash, timestamp } = await seed(43);
  const db = await openDB('rzweb-contexts');
  const progress = await db.count('analysisIndex');
  for (const store of ['artifacts', 'revisions', 'contexts']) {
    const method = store === 'artifacts' ? 'put' : 'add';
    const add = IDBObjectStore.prototype[method];
    const spy = vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (this: IDBObjectStore, value) {
      if (this.name === store) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      return add.call(this, value);
    });
    try {
      await expect(recoverCachedProject(hash, timestamp, 'retry', acceptProject)).rejects.toMatchObject({name: 'QuotaExceededError'});
    } finally {
      spy.mockRestore();
    }
    expect(await db.count('analysisIndex')).toBe(progress);
    expect(await getArtifact(hash)).toBeUndefined();
    expect(await listContextsForHash(hash)).toHaveLength(0);
    expect(await readRecoverySource(hash)).toBeTruthy();
  }
  db.close();
  expect((await recoverCachedProject(hash, timestamp, 'retry', acceptProject)).name).toBe('retry');
});

it('removes cached analyses on a full disk', async () => {
  const [first, second] = [await seed(45), await seed(46)];
  const disk = fillDisk();
  await removeCachedAnalysis(first.hash);
  expect(await readRecoverySource(first.hash)).toBeNull();
  expect(await readRecoverySource(second.hash)).toBeTruthy();
  disk.full = true;
  await clearAnalysisCache();
  expect(await readRecoverySource(second.hash)).toBeNull();
});

it('rolls back head and revision if writing history fails', async () => {
  const ctx = await createContext({ name: 'quota', data: Uint8Array.of(91) });
  const put = IDBObjectStore.prototype.put;
  const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value) {
    if (this.name === 'analysisIndex') throw new DOMException('Quota exceeded', 'QuotaExceededError');
    return put.call(this, value);
  });
  try {
    await expect(commitRevision(ctx.id, Uint8Array.of(1), 'analysis')).rejects.toMatchObject({name: 'QuotaExceededError'});
  } finally {
    spy.mockRestore();
  }
  expect((await getContext(ctx.id))?.currentRevisionId).toBeNull();
  expect(await listRevisionMeta(ctx.id)).toHaveLength(0);
  expect(await commitRevision(ctx.id, Uint8Array.of(2), 'analysis', { expectedHead: null })).toBeTruthy();
});

it('leaves a legacy entry recoverable after native project validation fails', async () => {
  const { hash, timestamp, binaryData, projectData } = await seed(44);
  const reject = vi.fn().mockRejectedValue(new Error('Invalid Rizin database'));
  await expect(recoverCachedProject(hash, timestamp, 'legacy', reject)).rejects.toThrow('Invalid Rizin database');
  expect(reject).toHaveBeenCalledWith('legacy', binaryData, projectData);
  expect(await getArtifact(hash)).toBeUndefined();
  expect(await listContextsForHash(hash)).toEqual([]);
  expect(await readRecoverySource(hash)).toBeTruthy();
  expect((await recoverCachedProject(hash, timestamp, 'legacy', acceptProject)).name).toBe('legacy');
});

it('commits a completed analysis and its job state together only for the active owner', async () => {
  const ctx = await createContext({ name: 'concurrent jobs', data: Uint8Array.of(92) });
  await recordAnalysisJob(ctx.id, 'first', 'analyzing');
  await recordAnalysisJob(ctx.id, 'second', 'analyzing');
  await expect(commitRevision(ctx.id, Uint8Array.of(1), 'analysis', {
    expectedHead: null, analysisJobId: 'first',
  })).rejects.toMatchObject({ name: 'ProjectConflict' });
  expect(await recordAnalysisJob(ctx.id, 'first', 'failed')).toBe(false);
  expect(await getContext(ctx.id)).toMatchObject({ currentRevisionId: null, job: 'analyzing', analysisJobId: 'second' });
  const saved = await commitRevision(ctx.id, Uint8Array.of(2), 'analysis', {
    expectedHead: null, analysisJobId: 'second',
  });
  expect(await getContext(ctx.id)).toMatchObject({ currentRevisionId: saved!.id, job: 'idle', analysisJobId: undefined });
  expect(await getCurrentRzdb(ctx.id)).toEqual(Uint8Array.of(2));
});

it('recovers an entry without its binary from the file the user supplies', async () => {
  const { hash, timestamp, binaryData, projectData } = await seed(44);
  const db = await openDB('rzweb-analysis-cache');
  await db.delete('binaries', hash);
  await db.put('analyses', { ...await db.get('analyses', hash), binaryData: undefined });
  db.close();
  const row = (await getCacheStats()).entries.find(item => item.hash === hash)!;
  expect(row).toMatchObject({ hasOriginal: false, hasProject: true });
  await expect(recoverCachedProject(hash, timestamp, 'old', acceptProject)).rejects.toThrow('missing');
  await expect(recoverCachedProject(hash, timestamp, 'old', acceptProject, Uint8Array.of(4, 4, 4))).rejects.toThrow('not the file');
  const ctx = await recoverCachedProject(hash, timestamp, 'old', acceptProject, binaryData);
  expect(await getCurrentRzdb(ctx.id)).toEqual(projectData);
  expect((await getArtifact(hash))?.data).toEqual(binaryData);
});
