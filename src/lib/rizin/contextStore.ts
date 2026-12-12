import { changeMarks, type MarkChanges } from '../../../mcp/src/savedMarks';
import { removeTalksOf } from '../assistant/kept';
import type { IDBPObjectStore, IDBPTransaction } from 'idb';
import { readRecord } from '../../../mcp/src/analysisRecord';
import { presentTarget, type RawTarget } from '../../../mcp/src/target';
import type { AttachedBytes, Workspace } from '../../../mcp/src/projectExtras';
import { extendLog, restoreChange, soundLog, summarize, type LogEntry } from '../../../mcp/src/changeLog';
import { soundReports, type CompanionRecords } from '../../../mcp/src/elfCompanion';
import { FileBytes, wholeFileBytes } from '../../../mcp/src/fileBytes';
import { withoutWork, type ProjectFile } from '../../../mcp/src/projectFiles';
import { endingOf, projectName } from '../../../mcp/src/names';
import { checkRevision, functionCount, projectBase, untouchedAnalysis, type RevisionOrigin } from '../../../mcp/src/revision';
import { cardKey, isFileUse, LIMITS, logKey, requireSound, soundContext, works } from './soundRecord';
import { applyMarks, withKeptMarks, type ProjectMarks } from './keptMarks';
import { getContext as getStored, getDB, hasArtifact, listContexts, takeEarlier, type ProjectCard, type StoredContext } from './contextList';
import { heldOf, hold, holdOf } from './jobLock';
import { atomicRemoval, atomicWrite, isStorageFull } from './transaction';
import { imageHash, isLarge, packImage, unpackImage, type StoredImage } from '../../../mcp/src/revisionImage';
import { readRecoverySource, computeFileHash } from './analysisCache';
import { openBytes } from './blobSource';
import type { ContextRevision, RevisionReason, RzwebContext, StoredArtifact } from '../context/types';

export { hasArtifact, listContexts, readCards, settleJobs, storageRefused, type ProjectCard } from './contextList';

interface LastRead { context: RzwebContext; debug?: CompanionRecords; log?: LogEntry[] }
const lastRead = new Map<string, LastRead>();
const remembered = <Context extends RzwebContext>(context: Context, more?: Omit<LastRead, 'context'>): Context => {
  lastRead.set(context.id, { ...lastRead.get(context.id), ...more, context });
  return context;
};

export async function getContext(id: string): Promise<RzwebContext | undefined> {
  const context = await getStored(id);
  return context && withKeptMarks(remembered(context));
}

// stored, or as last read if removed. debug records are large and rarely change.
export async function openProject(id: string, debugToo = true): Promise<{ stored: boolean; context?: RzwebContext; workspace: Workspace }> {
  const stored = await getStored(id);
  if (stored) remembered(stored, { log: await readLog(id), ...debugToo && { debug: (await readDebugCompanion(id)) ?? undefined } });
  const last = lastRead.get(id);
  if (!last) return { stored: false, workspace: {} };
  const context = withKeptMarks(last.context);
  return { stored: !!stored, context, workspace: { ...marksOf(context), debug: last.debug, log: last.log } };
}

export class ProjectRemoved extends Error {
  constructor() {
    super('The saved project is no longer in this browser. It was removed in another window, or together with the data of the site.');
    this.name = 'ProjectRemoved';
  }
}

export interface StorageLimits {
  autosaves: number;
  bytes: number | null;
}

const defaultLimits: StorageLimits = { autosaves: 10, bytes: null };
const countOk = (autosaves: unknown) => Number.isInteger(autosaves) && Number(autosaves) >= 1 && Number(autosaves) <= 100;
const bytesOk = (bytes: unknown) => bytes === null || Number.isSafeInteger(bytes) && Number(bytes) >= 2 ** 20;
// a damaged limit removes nothing wanted.
function limitsOf(saved?: Partial<StorageLimits>): StorageLimits {
  const { autosaves, bytes } = { ...defaultLimits, ...saved };
  return { autosaves: countOk(autosaves) ? autosaves : 100, bytes: bytesOk(bytes) ? bytes : null };
}

interface FileUse {
  hash: string;
  size: number;
}

export type RevisionMeta = Omit<ContextRevision, 'rzdb' | 'image' | 'stored' | 'editHistory'> & {
  payloadBytes: number;
  files?: FileUse[];
};
type StoredRevision = Omit<ContextRevision, 'image' | 'stored'> & { image?: StoredImage };

function revisionMeta(rev: StoredRevision): RevisionMeta {
  const { id, contextId, parentId, reason, change, createdAt, achievedDepth, identity, pinned } = rev;
  return {
    id, contextId, parentId, reason, change, createdAt, achievedDepth, identity, pinned, payloadBytes: revisionSize(rev), files: filesOf(rev.rzdb),
  };
}

const marksOf = ({ notes, tags, searches, bookmarks, text }: Partial<RzwebContext> = {}): Workspace => ({ notes, tags, searches, bookmarks, text });

const usesOf = (files: ProjectFile[] = []): FileUse[] => files.map(({ sha256, size }) => ({ hash: sha256, size }));

function filesOf(rzdb: Uint8Array) {
  try {
    const { files } = readRecord(rzdb);
    return files.length ? usesOf(files) : undefined;
  } catch {
    return undefined;
  }
}

type Transaction<Mode extends IDBTransactionMode> = IDBPTransaction<unknown, string[], Mode>;

async function attachedTo<Mode extends IDBTransactionMode>(contexts: StoredContext[], tx: Transaction<Mode>) {
  const uses = await Promise.all(contexts.map(async ({ id, files, currentRevisionId }) => {
    const index = await tx.objectStore('analysisIndex').get(id);
    const history = currentHistory(index, currentRevisionId) ? index.history : await scanHistory(tx.objectStore('revisions'), id);
    return [...usesOf(files), ...history.flatMap(row => row.files ?? [])];
  }));
  return uses.flat();
}

async function neededFiles<Mode extends IDBTransactionMode>(tx: Transaction<Mode>): Promise<FileUse[]> {
  const contexts = (await tx.objectStore('contexts').getAll() as StoredContext[]).map(soundContext);
  return [...contexts.map(({ artifactHash, fileSize }) => ({ hash: artifactHash, size: fileSize })), ...await attachedTo(contexts, tx)];
}

// large files' parts are left to removeStrayParts, as another window may hold them.
async function dropUnneeded(tx: Transaction<'readwrite'>, files: Pick<FileUse, 'hash'>[]) {
  if (!files.length) return;
  const needed = new Set((await neededFiles(tx)).map(({ hash }) => hash));
  for (const hash of new Set(files.map(file => file.hash))) if (!needed.has(hash)) await tx.objectStore('artifacts').delete(hash);
}
const dropParts = async (files: FileUse[]) => { if (files.some(({ size }) => size > wholeFileBytes)) await removeStrayParts(); };

const editsOf = ({ identity, editHistory }: Pick<StoredRevision, 'identity' | 'editHistory'>) =>
  !identity || identity.workingHash === identity.originalHash ? 0 : editHistory?.index || null;

// the old cache has no contexts, so only a requested recovery creates one. earlier marks stay.
export async function recoverCachedProject(
  hash: string, timestamp: number, name: string,
  validateProject: (name: string, binary: Uint8Array, database: Uint8Array) => Promise<unknown>,
  original?: Uint8Array,
) {
  if (!name.trim()) throw new Error('Enter a project name.');
  const cached = await readRecoverySource(hash);
  if (!cached || cached.timestamp !== timestamp) throw new Error('This analysis has changed since. Refresh storage first.');
  const data = original ?? cached.binaryData;
  if (!(data instanceof Uint8Array) || !data.length) throw new Error('Original file is missing.');
  if (data.length !== cached.fileSize || await computeFileHash(data) !== hash) {
    throw new Error(original ? 'This is not the file that was analyzed.' : 'Original file does not match its saved hash and size.');
  }
  if (cached.projectData != null && !(cached.projectData instanceof Uint8Array)) {
    throw new Error('The saved analysis cannot be read.');
  }
  const depth = [1, 2, 3].includes(cached.analysisDepth) ? cached.analysisDepth : 2;
  const project = cached.projectData;
  if (project?.length) await validateProject(name.trim(), data, project);
  const digest = project?.length ? await computeFileHash(project) : 'original';
  return insertContext({ name: name.trim(), data, analysisDepth: depth, rzdb: project },
    'recovery:' + hash + ':' + digest);
}

export const storable = (data: Uint8Array) => data.length > wholeFileBytes ? new Blob([data as Uint8Array<ArrayBuffer>]) : data;

export async function putArtifact(fileName: string, data: Uint8Array): Promise<StoredArtifact> {
  const hash = await computeFileHash(data);
  const db = await getDB();
  const artifact: StoredArtifact = { hash, data: storable(data), fileName, fileSize: data.byteLength };
  await atomicWrite(() => db.transaction('artifacts', 'readwrite'), tx => tx.store.put(artifact));
  return artifact;
}

export interface StoredFile {
  hash: string;
  size: number;
  parts?: string;
}

// large files are stored in parts while read, named by the record.
const partKeys = (id?: string) => id ? IDBKeyRange.bound(`part:${id}:`, `part:${id};`) : IDBKeyRange.bound('part:', 'part;');
const STORED_PART = 32 * 2 ** 20;
export const partLock = (id: string) => 'rzweb-import:' + id;

export async function storePart(id: string, index: number, data: Blob) {
  const db = await getDB();
  try {
    await atomicWrite(() => db.transaction('artifacts', 'readwrite'), (tx) => {
      const put = tx.store.put({ hash: `part:${id}:${String(index).padStart(6, '0')}`, data });
      // commit now, as a hashing thread blocks auto commit. safari 15+.
      tx.commit?.();
      return put;
    });
  } catch (error) {
    // webkit stores no blobs in private windows.
    if ((error as Error).name !== 'DataCloneError') throw error;
    throw new Error('This private window cannot store files above 100 MiB. Open it as a private workspace, or save it in a normal window.');
  }
}

export async function removeParts(id: string) {
  const db = await getDB();
  await atomicRemoval(() => db.transaction('artifacts', 'readwrite'), tx => tx.store.delete(partKeys(id)));
}

export async function removeStrayParts() {
  const db = await getDB();
  const keys = await db.getAllKeys('artifacts', partKeys());
  if (!keys.length) return;
  // contexts are read after the keys: an import creates its project before dropping its lock.
  const ids = [...new Set(keys.map((key) => String(key).split(':')[1]))];
  const held = await heldOf(ids.map(partLock));
  const tx = db.transaction(['contexts', 'revisions', 'analysisIndex', 'artifacts']);
  const used = new Set<string>();
  for (const { hash, size } of await neededFiles(tx)) if (size > wholeFileBytes) used.add((await tx.objectStore('artifacts').get(hash))?.parts);
  for (const id of ids)
    if (!used.has(id) && !held.has(partLock(id))) await removeParts(id);
}

const openParts = new Map<string, string>();
// kept until released, even if another window removes the project.
export async function keepParts(hash: string, page?: string): Promise<() => Promise<void>> {
  const id = navigator.locks && (await (await getDB()).get('artifacts', hash))?.parts;
  if (!id) return async () => undefined;
  let release!: () => void;
  const closed = new Promise<void>(resolve => { release = resolve; });
  let ended!: Promise<void>;
  await new Promise<void>((resolve, reject) => {
    ended = holdOf(partLock(id), () => { resolve(); return closed; }, page);
    ended.catch(reject);
  });
  openParts.set(hash, id);
  return async () => {
    release();
    await ended;
    await removeStrayParts();
  };
}

// the browser may have dropped the original, while this window can still read it.
export async function storeAgain<T>(hash: string, file: FileBytes, take: (data: Uint8Array | StoredFile) => Promise<T>): Promise<T> {
  const { size } = file;
  if (size <= wholeFileBytes) return take(file.whole());
  if (await hasArtifact(hash)) return take({ hash, size });
  const parts = openParts.get(hash);
  if (parts && await (await getDB()).count('artifacts', partKeys(parts))) return take({ hash, size, parts });
  const id = crypto.randomUUID();
  try {
    return await hold(partLock(id), async () => {
      for (let at = 0; at < size; at += STORED_PART) await storePart(id, at / STORED_PART, new Blob([file.slice(at, Math.min(at + STORED_PART, size)) as Uint8Array<ArrayBuffer>]));
      return take({ hash, size, parts: id });
    });
  } finally {
    await removeStrayParts();
  }
}

async function readArtifact(hash: string) {
  const db = await getDB();
  const tx = db.transaction('artifacts');
  const row = await tx.store.get(hash);
  const data: Uint8Array | Blob | undefined = row?.parts ? new Blob((await tx.store.getAll(partKeys(row.parts))).map((part) => part.data)) : row?.data;
  await tx.done;
  return { row, data };
}

// unchecked, only for drawing. large files come as a blob.
export async function storedBytes(hash: string): Promise<Uint8Array | Blob | undefined> {
  const { data } = await readArtifact(hash);
  return data instanceof Uint8Array && data.length > 8 << 20 ? new Blob([data as Uint8Array<ArrayBuffer>]) : data;
}

export async function getArtifact(hash: string): Promise<StoredArtifact | undefined> {
  const { row, data } = await readArtifact(hash);
  if (!row) return undefined;
  const { fileName, fileSize } = row;
  // only we write the store, and hashing large files takes a minute.
  const intact = data instanceof Blob ? data.size === fileSize : !!data && data.length === fileSize && await computeFileHash(data) === hash;
  if (!data || row.hash !== hash || !intact) throw new Error('The original file does not match its hash.');
  return { hash, fileName, fileSize, data };
}

export async function openOriginal(hash: string, picked?: Blob): Promise<FileBytes | undefined> {
  // the disk is faster, but may have changed since picking.
  if (picked && picked.size <= wholeFileBytes && await hasArtifact(hash)) {
    const data = await picked.arrayBuffer().then(bytes => new Uint8Array(bytes), () => undefined);
    if (data && await computeFileHash(data) === hash) return FileBytes.of(data);
  }
  const artifact = await getArtifact(hash);
  return artifact && openBytes(artifact.data);
}

type RevisionDetails = {
  derivedFrom?: RevisionOrigin;
  runtimeKey?: string;
  changes?: string[];
};

type NewContext = RevisionDetails & Workspace & Pick<RzwebContext, 'pinned' | 'archived' | 'editedFrom' | 'loadBase' | 'options' | 'origin' | 'files' | 'work'> & {
  target?: RzwebContext['target'];
  name: string;
  ending?: string;
  data: Uint8Array | StoredFile;
  hash?: string;
  attached?: { hash: string; data: AttachedBytes['data'] | Blob }[];
  analysisDepth?: number;
  rzdb?: Uint8Array;
  image?: FileBytes;
  original?: FileBytes;
  stored?: StoredImage;
  editHistory?: ContextRevision['editHistory'];
  analysisKey?: string;
  achievedDepth?: number;
  id?: string;
  seek?: string;
  source?: string;
};

export function createContext(params: NewContext): Promise<RzwebContext> {
  return insertContext(params);
}

async function insertContext(params: NewContext, recoveryKey?: string): Promise<RzwebContext> {
  const { data, image } = params;
  const [hash, databaseHash] = await Promise.all([
    params.hash ?? (data instanceof Uint8Array ? computeFileHash(data) : data.hash),
    params.rzdb && computeFileHash(params.rzdb),
  ]);
  const size = data instanceof Uint8Array ? data.length : data.size;
  // rewrite only a damaged copy, as it can be 100 mib.
  const kept = await getArtifact(hash).catch(() => undefined);
  const record = data instanceof Uint8Array ? { data } : data.parts ? { parts: data.parts } : undefined;
  if (!kept && !record) throw new Error('The original file of this project is no longer stored.');
  let packed = params.stored;
  if (image && !packed) packed = packImage(hash, params.original ?? await openBytes(data instanceof Uint8Array ? data : kept!.data), image);
  const workingHash = await imageHash(hash, packed, image);
  const functions = params.rzdb && functionCount(params.rzdb);
  const now = Date.now();
  const listed = params.rzdb?.length ? readRecord(params.rzdb).files : params.files ?? [];
  const paths = new Map(listed.map(({ sha256, path }) => [sha256, path]));
  const id = params.id ?? crypto.randomUUID();
  const context: StoredContext = {
    id,
    name: projectName(params.name),
    target: params.target,
    loadBase: params.loadBase,
    options: params.options,
    ending: params.ending ?? endingOf(projectName(params.name)) ?? '',
    artifactHash: hash,
    editedFrom: params.editedFrom,
    origin: params.origin && { ...params.origin, name: projectName(params.origin.name) },
    fileSize: size,
    currentRevisionId: null,
    job: 'idle',
    analysisDepth: params.analysisDepth ?? 2,
    pinned: params.pinned,
    archived: params.archived,
    searches: params.searches,
    notes: params.notes,
    tags: params.tags,
    bookmarks: params.bookmarks,
    text: params.text,
    seek: params.seek,
    files: params.rzdb?.length ? undefined : params.files,
    work: params.rzdb?.length ? undefined : params.work,
    createdAt: now,
    updatedAt: now,
  };
  const db = await getDB();
  return atomicWrite(() => db.transaction(['contexts', 'artifacts', 'revisions', 'analysisIndex'], 'readwrite'), async tx => {
    if (recoveryKey) {
      const index = tx.objectStore('analysisIndex');
      const progress = await index.get(recoveryKey);
      const existing = progress && await tx.objectStore('contexts').get(progress.recoveredId);
      if (existing) {
        return existing;
      }
      await index.put({ contextId: recoveryKey, recoveredId: id });
    }
    const stored: StoredContext | undefined = params.source ? soundContext(await tx.objectStore('contexts').get(params.source)) : undefined;
    const source = stored && withKeptMarks(stored);
    let { log } = params;
    if (source) {
      const { notes, tags, searches, bookmarks, text, seek, editedFrom } = source;
      Object.assign(context, {
        notes, tags, searches, bookmarks, text, editedFrom, seek: params.seek ?? seek, origin: { kind: 'fork', name: source.name },
      });
      const index = tx.objectStore('analysisIndex');
      const { format, kinds, levels } = await index.get(cardKey(source.id)) ?? {};
      if (levels) await index.put({ contextId: cardKey(id), format, kinds, levels });
      const debug = await index.get('debug:' + source.id);
      if (debug?.artifactHash === hash) await index.put({ ...debug, contextId: 'debug:' + id });
      const revision: StoredRevision | undefined = params.derivedFrom &&
        await tx.objectStore('revisions').get(params.derivedFrom.revisionId);
      const edits = soundLog((await index.get(logKey(source.id)))?.entries);
      log = revision && edits.filter(({ at }) => at <= revision.createdAt);
    }
    log = extendLog(log, params.changes, now);
    if (log.length) await tx.objectStore('analysisIndex').put({ contextId: logKey(id), entries: log });
    if (params.debug) await tx.objectStore('analysisIndex').put({ contextId: 'debug:' + id, artifactHash: hash, records: params.debug });
    const artifacts = tx.objectStore('artifacts');
    if (!kept || !(await artifacts.getKey(hash))) {
      if (!record) throw new Error('The original file of this project is no longer stored.');
      await artifacts.put({ hash, ...record, fileName: params.name, fileSize: size });
    }
    for (const { hash, data } of params.attached ?? []) await artifacts.put({ hash, data, fileName: paths.get(hash) ?? '', fileSize: data instanceof Blob ? data.size : data.length });
    if (params.rzdb?.length && databaseHash) {
      context.currentRevisionId = crypto.randomUUID();
      const initial: StoredRevision = {
        id: context.currentRevisionId,
        contextId: id,
        parentId: null,
        reason: 'open',
        change: summarize(params.changes),
        createdAt: now,
        rzdb: params.rzdb,
        image: packed,
        editHistory: params.editHistory,
        analysisKey: params.analysisKey,
        achievedDepth: params.achievedDepth,
        identity: {
          format: isLarge({ size }, image ?? { size }) ? 3 : 2, originalHash: hash, workingHash, databaseHash,
          workingBytes: image?.size ?? size, databaseBytes: params.rzdb.byteLength,
          runtimeKey: params.runtimeKey, derivedFrom: params.derivedFrom,
        },
      };
      await tx.objectStore('revisions').add(initial);
      const index = tx.objectStore('analysisIndex');
      await index.put({ contextId: id, history: [revisionMeta(initial)] });
      await index.put({ ...await index.get(cardKey(id)), functions, edits: editsOf(initial), contextId: cardKey(id) });
    }
    await tx.objectStore('contexts').add(context);
    return context;
  });
}

export async function listContextsForHash(hash: string): Promise<RzwebContext[]> {
  const all = await listContexts();
  return all.filter((ctx) => ctx.artifactHash === hash);
}

type ContextPatch = Partial<Pick<RzwebContext, 'name' | 'job' | 'analysisDepth' | 'pinned' | 'archived' | 'notes' | 'tags'>>;

export async function updateContext(id: string, patch: ContextPatch, marks: MarkChanges = {}): Promise<void> {
  const db = await getDB();
  return atomicWrite(() => db.transaction('contexts', 'readwrite'), async tx => {
    const current = soundContext(await tx.store.get(id));
    if (!current) throw new Error('Project no longer exists.');
    const name = projectName(patch.name ?? current.name);
    const ending = current.ending ?? endingOf(current.name) ?? '';
    await tx.store.put({ ...current, ...patch, ...changeMarks(current, marks), name, ending, updatedAt: Math.max(Date.now(), current.updatedAt + 1) });
  });
}

async function remember(id: string, state: Pick<RzwebContext, 'seek' | 'downloadedHash' | 'loadBase'>) {
  const db = await getDB();
  return atomicWrite(() => db.transaction('contexts', 'readwrite'), async tx => {
    const ctx = soundContext(await tx.store.get(id));
    if (!ctx) return false;
    await tx.store.put({ ...ctx, ...state });
    return true;
  });
}

export const rememberSeek = (id: string, seek: string) => remember(id, { seek });
export const rememberDownload = (id: string, downloadedHash: string) => remember(id, { downloadedHash });
export const rememberBase = (id: string, loadBase: string | undefined) => remember(id, { loadBase });

// only the job's own worker records its end.
export async function recordAnalysisJob(
  contextId: string,
  jobId: string,
  status: 'analyzing' | 'idle' | 'failed',
  jobDetail?: string,
  analysisDepth?: number,
) {
  const db = await getDB();
  return atomicWrite(() => db.transaction('contexts', 'readwrite'), async tx => {
    const ctx = soundContext(await tx.store.get(contextId));
    if (!ctx || (status !== 'analyzing' && ctx.analysisJobId !== jobId)) return false;
    await tx.store.put({
      ...ctx, job: status, jobDetail, analysisJobId: status === 'analyzing' ? jobId : undefined,
      analysisDepth: analysisDepth ?? ctx.analysisDepth,
      updatedAt: Math.max(Date.now(), ctx.updatedAt + 1),
    });
    return true;
  });
}

export async function recordAnalysisStage(contextId: string, jobId: string, stage: string) {
  const db = await getDB();
  return atomicWrite(() => db.transaction('contexts', 'readwrite'), async tx => {
    const ctx = soundContext(await tx.store.get(contextId));
    if (ctx?.analysisJobId !== jobId) return false;
    await tx.store.put({ ...ctx, jobDetail: stage });
    return true;
  });
}

export async function deleteContext(id: string): Promise<void> {
  await removeTalksOf(id);
  const db = await getDB();
  const dropped = await atomicRemoval(() => db.transaction(['contexts', 'revisions', 'analysisIndex', 'artifacts'], 'readwrite'), async tx => {
    const contexts = tx.objectStore('contexts');
    const index = tx.objectStore('analysisIndex');
    const ctx: StoredContext | undefined = soundContext(await contexts.get(id));
    const attached = ctx ? await attachedTo([ctx], tx) : [];
    const revisions = tx.objectStore('revisions');
    for (const key of await revisions.index('contextId').getAllKeys(id)) await revisions.delete(key);
    for (const key of [id, 'debug:' + id, logKey(id), cardKey(id)]) await index.delete(key);
    await contexts.delete(id);
    const files = ctx ? [{ hash: ctx.artifactHash, size: ctx.fileSize }, ...attached] : [];
    await dropUnneeded(tx, files);
    return files;
  });
  await dropParts(dropped);
  // also removed from the earlier release's database.
  await takeEarlier();
}

export class ProjectConflict extends Error {
  constructor() {
    super('Project changed in another tab. Your changes did not replace the saved version.');
    this.name = 'ProjectConflict';
  }
}

export async function commitRevision(
  contextId: string,
  rzdb: Uint8Array,
  reason: RevisionReason,
  options: RevisionDetails & Pick<ContextRevision, 'image' | 'stored' | 'achievedDepth' | 'analysisKey' | 'editHistory'> & {
    expectedHead?: string | null;
    analysisJobId?: string;
    jobContinues?: boolean;
    original?: FileBytes;
    // bytes equal the expected head, so its copy is reused.
    sameImage?: boolean;
    // the bytes never change later, so no copy.
    lasting?: boolean;
    loadBase?: string;
    attached?: StoredArtifact[];
  } = {},
): Promise<ContextRevision | null> {
  if (!rzdb?.length) return null;
  const db = await getDB();
  const context = await getContext(contextId);
  if (!context) return null;
  const head: StoredRevision | undefined = options.image && options.sameImage && options.expectedHead
    ? await db.get('revisions', options.expectedHead) : undefined;
  const kept = head?.image && head.identity ? { image: head.image, ...head.identity } : undefined;
  // never await non-idb work in the write transaction.
  const database = options.lasting ? rzdb : rzdb.slice();
  const image = kept ? undefined : options.image;
  let packed = kept?.image ?? options.stored;
  if (image && !packed) {
    const original = options.original ?? await openOriginal(context.artifactHash);
    if (!original) throw new Error('The original file of this project is missing.');
    packed = packImage(context.artifactHash, original, image);
  }
  const [databaseHash, workingHash] = await Promise.all([
    computeFileHash(database), kept?.workingHash ?? imageHash(context.artifactHash, packed, image),
  ]);
  const workingBytes = kept?.workingBytes ?? image?.size ?? context.fileSize;
  const functions = functionCount(database);
  const saved = await atomicWrite(() => db.transaction(['contexts', 'revisions', 'analysisIndex', 'artifacts'], 'readwrite'), async tx => {
    const contexts = tx.objectStore('contexts');
    const revisions = tx.objectStore('revisions');
    const ctx = soundContext(await contexts.get(contextId));
    if (!ctx) return null;
    if (options.analysisJobId !== undefined && ctx.analysisJobId !== options.analysisJobId) {
      throw new ProjectConflict();
    }
    if (options.expectedHead !== undefined && ctx.currentRevisionId !== options.expectedHead) {
      throw new ProjectConflict();
    }
    const revision: ContextRevision = {
      id: crypto.randomUUID(),
      contextId,
      parentId: ctx.currentRevisionId,
      reason,
      change: summarize(options.changes),
      createdAt: Math.max(Date.now(), ctx.updatedAt + 1),
      rzdb: database,
      image,
      identity: {
        format: isLarge({ size: ctx.fileSize }, { size: workingBytes }) ? 3 : 2, originalHash: ctx.artifactHash, workingHash,
        databaseHash, databaseBytes: database.length, workingBytes,
        runtimeKey: options.runtimeKey, derivedFrom: options.derivedFrom,
      },
      editHistory: options.editHistory,
      analysisKey: options.analysisKey,
      achievedDepth: options.achievedDepth,
    };
    const stored: StoredRevision = { ...revision, image: packed };
    await revisions.add(stored);
    const job = options.analysisJobId === undefined || options.jobContinues ? {} : { job: 'idle', analysisJobId: undefined, jobDetail: undefined };
    for (const file of options.attached ?? []) await tx.objectStore('artifacts').put(file);
    await contexts.put({
      ...ctx, ...job, loadBase: options.loadBase, files: undefined, work: undefined, currentRevisionId: revision.id, updatedAt: revision.createdAt,
    });
    const metadata = tx.objectStore('analysisIndex');
    if (options.changes?.length) {
      const log = await metadata.get(logKey(contextId));
      await metadata.put({ contextId: logKey(contextId), entries: extendLog(log?.entries, options.changes, revision.createdAt) });
    }
    const existing = await metadata.get(contextId);
    const history = currentHistory(existing, ctx.currentRevisionId)
      ? [revisionMeta(stored), ...existing.history] : await scanHistory(revisions, contextId);
    let automatic = 0;
    const { autosaves } = limitsOf(await metadata.get(LIMITS));
    const initial = initialRevision(history);
    const exempt = lasting(history);
    const retained: RevisionMeta[] = [];
    const released = usesOf(ctx.files);
    for (const item of history) {
      if (!reclaimable(item, null, initial) || exempt.includes(item.id) || ++automatic <= autosaves || item.id === revision.id) {
        retained.push(item);
      } else {
        await revisions.delete(item.id);
        released.push(...item.files ?? []);
      }
    }
    await metadata.put({ contextId, history: retained });
    await metadata.put({ ...await metadata.get(cardKey(contextId)), functions, edits: editsOf(revision), contextId: cardKey(contextId) });
    await dropUnneeded(tx, released);
    return { revision, released };
  });
  await dropParts(saved?.released ?? []);
  return saved?.revision ?? null;
}

export async function listRevisions(contextId: string): Promise<ContextRevision[]> {
  const db = await getDB();
  const all: StoredRevision[] = await db.getAllFromIndex('revisions', 'contextId', contextId);
  const original = await openOriginal((await getContext(contextId))?.artifactHash ?? '');
  const result = [];
  for (const row of all) result.push(await materialize(row, original));
  return result.sort((a, b) => b.createdAt - a.createdAt);
}

function currentHistory(index: { history?: RevisionMeta[] } | undefined, head: string | null):
  index is { history: RevisionMeta[] } {
  return Array.isArray(index?.history) && (head === null || index.history.some((entry) => entry?.id === head)) &&
    index.history.every((entry) => Number.isSafeInteger(entry?.payloadBytes) && (entry.files === undefined || Array.isArray(entry.files) && entry.files.every(isFileUse)));
}

export const isSnapshot = (reason: RevisionReason) => ['open', 'manual', 'restore'].includes(reason);

// the last snapshot, or the analysis if nothing changed before it.
export function beforeChanges(history: RevisionMeta[]) {
  const analysis = untouchedAnalysis(history);
  return history.find(({ id, reason }) => isSnapshot(reason) || id === analysis);
}

// earlier indexes lack sizes, and full disk removals leave none. then read revisions one by one.
async function scanHistory<Stores extends string[], Mode extends IDBTransactionMode>(
  revisions: IDBPObjectStore<unknown, Stores, 'revisions', Mode>, contextId: string,
) {
  const history: RevisionMeta[] = [];
  let cursor = await revisions.index('contextId').openCursor(contextId);
  while (cursor) {
    history.push(revisionMeta(cursor.value));
    cursor = await cursor.continue();
  }
  return history.sort((a, b) => b.createdAt - a.createdAt);
}

export async function listRevisionMeta(contextId: string): Promise<RevisionMeta[]> {
  const db = await getDB();
  return atomicWrite(() => db.transaction(['analysisIndex', 'contexts', 'revisions'], 'readwrite'), async tx => {
    const context = soundContext(await tx.objectStore('contexts').get(contextId));
    if (!context) return [];
    const index = tx.objectStore('analysisIndex');
    const existing = await index.get(contextId);
    if (currentHistory(existing, context.currentRevisionId)) return existing.history;
    const history = await scanHistory(tx.objectStore('revisions'), contextId);
    await index.put({ contextId, history });
    return history;
  }).catch(error => {
    if (!isStorageFull(error)) throw error;
    // the index only speeds the next scan.
    return scanHistory(db.transaction('revisions').store, contextId);
  });
}

export async function pinRevision(contextId: string, revisionId: string, pinned: boolean) {
  const db = await getDB();
  await atomicWrite(() => db.transaction(['revisions', 'analysisIndex'], 'readwrite'), async tx => {
    const store = tx.objectStore('revisions');
    const row: StoredRevision | undefined = await store.get(revisionId);
    if (!row || row.contextId !== contextId) throw new Error('This version of the project is not saved any more.');
    await store.put({ ...row, pinned });
    const index = tx.objectStore('analysisIndex');
    const entry = await index.get(contextId);
    if (entry?.history) {
      entry.history = entry.history.map((item: RevisionMeta) =>
        item.id === revisionId ? { ...item, pinned } : item);
      await index.put(entry);
    }
  });
}

export async function deleteRevision(contextId: string, revisionId: string) {
  const db = await getDB();
  await dropParts(await atomicRemoval(() => db.transaction(['revisions', 'contexts', 'analysisIndex', 'artifacts'], 'readwrite'), async (tx, only) => {
    const ctx = soundContext(await tx.objectStore('contexts').get(contextId));
    const revisions = tx.objectStore('revisions');
    const row: StoredRevision | undefined = await revisions.get(revisionId);
    if (!ctx || !row || row.contextId !== contextId) throw new Error('This version of the project is not saved any more.');
    if (ctx.currentRevisionId === revisionId || row.pinned) throw new Error('The current version and pinned versions cannot be removed.');
    await revisions.delete(revisionId);
    const index = tx.objectStore('analysisIndex');
    const entry = await index.get(contextId);
    if (only) await index.delete(contextId);
    else if (entry?.history) {
      entry.history = entry.history.filter((item: RevisionMeta) => item.id !== revisionId);
      await index.put(entry);
    }
    const files = filesOf(row.rzdb) ?? [];
    await dropUnneeded(tx, files);
    return files;
  }));
}

export async function restoreRevision(
  contextId: string,
  revisionId: string,
): Promise<ContextRevision | null> {
  const ctx = await getContext(contextId);
  if (!ctx) return null;
  const rev = await getRevision(revisionId);
  if (!rev || rev.contextId !== contextId) return null;
  return commitRevision(contextId, rev.rzdb, 'restore', {
    ...rev, loadBase: baseOf(ctx, rev), expectedHead: ctx.currentRevisionId, runtimeKey: rev.identity?.runtimeKey, changes: [restoreChange(rev)],
    derivedFrom: { kind: 'restore', contextId, revisionId },
  });
}

export async function getProjectData(revisionId: string): Promise<Uint8Array | undefined> {
  const db = await getDB();
  return (await db.get('revisions', revisionId))?.rzdb;
}

export async function mappingNow(contextId: string, size: number): Promise<RawTarget> {
  const ctx = await getContext(contextId);
  if (!ctx?.target) throw new Error('This project is no longer stored.');
  const saved = ctx.currentRevisionId ? await getProjectData(ctx.currentRevisionId) : undefined;
  const maps = saved?.length ? readRecord(saved).maps : undefined;
  return maps ? presentTarget(ctx.target, maps, ctx.fileSize, size) : ctx.target;
}

// shares bytes with the caller's original.
export async function getRevision(id: string, original?: FileBytes | null): Promise<ContextRevision | undefined> {
  const db = await getDB();
  const row = await db.get('revisions', id);
  return row && materialize(row, original);
}

async function materialize(row: StoredRevision, original?: FileBytes | null): Promise<ContextRevision> {
  requireSound(row);
  const ctx = await getContext(row.contextId);
  if (!ctx) throw new Error('The project of this version is missing.');
  const stored = row.image;
  let image: FileBytes | undefined;
  if (stored instanceof Uint8Array && !original) image = FileBytes.of(stored);
  else if (stored) {
    if (!(stored instanceof Uint8Array) && ctx.artifactHash !== stored.artifactHash) throw new Error('This version belongs to another file.');
    original ??= await openOriginal(ctx.artifactHash);
    if (!original) throw new Error('The original file of this project is missing.');
    image = unpackImage(stored, original);
  }
  if (row.identity !== undefined) {
    const [working, database] = await Promise.all([
      imageHash(ctx.artifactHash, stored, image),
      computeFileHash(row.rzdb),
    ]);
    checkRevision(row.identity, ctx.artifactHash, working, database, image?.size ?? ctx.fileSize, row.rzdb.length);
  }
  return { ...row, image, stored };
}

export async function getCurrentRzdb(contextId: string): Promise<Uint8Array | undefined> {
  const ctx = await getContext(contextId);
  if (!ctx?.currentRevisionId) return undefined;
  const rev = await getRevision(ctx.currentRevisionId);
  if (!rev || rev.contextId !== contextId) throw new Error('This version of the project is missing.');
  return rev.rzdb;
}

const baseOf = ({ target, loadBase, currentRevisionId }: RzwebContext, { id, rzdb }: ContextRevision) =>
  target || id === currentRevisionId ? loadBase : projectBase(rzdb);

// null restarts from the original bytes.
export async function forkContext(sourceId: string, name?: string, revisionId?: string | null): Promise<RzwebContext> {
  const source = await getContext(sourceId);
  if (!source) throw new ProjectRemoved();
  const original = await openOriginal(source.artifactHash);
  if (!original) throw new Error('The original file of this project is no longer stored.');
  const selected = revisionId === undefined ? source?.currentRevisionId : revisionId;
  const head = selected ? await getRevision(selected, original) : undefined;
  if (selected && (!head || head.contextId !== sourceId)) {
    throw new Error('This version cannot be forked. It is missing, or it belongs to another file.');
  }
  const current = !head && source.currentRevisionId ? await getProjectData(source.currentRevisionId) : undefined;
  return createContext({
    name: name ?? `${source.name} (fork)`,
    ending: source.ending ?? endingOf(source.name),
    data: { hash: source.artifactHash, size: source.fileSize },
    analysisDepth: source.analysisDepth,
    target: source.target,
    options: source.options,
    loadBase: head ? baseOf(source, head) : source.loadBase,
    source: sourceId,
    files: current ? withoutWork(readRecord(current).files) : source.files,
    work: revisionId === null ? undefined : source.work,
    rzdb: head?.rzdb,
    image: head?.image,
    stored: head?.stored,
    editHistory: head?.editHistory,
    analysisKey: head?.analysisKey,
    achievedDepth: head?.achievedDepth,
    derivedFrom: head && { kind: 'fork', contextId: sourceId, revisionId: head.id },
    runtimeKey: head?.identity?.runtimeKey,
  });
}

export { computeFileHash };

export class NotesChanged extends Error {
  constructor() {
    super('These notes were changed in another tab. Copy your text, then open them again.');
  }
}

export async function saveMarks(id: string, changes: ProjectMarks): Promise<RzwebContext> {
  const db = await getDB();
  return atomicWrite(() => db.transaction('contexts', 'readwrite'), async tx => {
    const ctx = soundContext(await tx.store.get(id) as StoredContext | undefined);
    if (!ctx) throw new ProjectRemoved();
    if (changes.notes && (ctx.notes ?? '') !== changes.notes.seen) throw new NotesChanged();
    const next = { ...applyMarks(ctx, changes), updatedAt: Math.max(Date.now(), ctx.updatedAt + 1) };
    await tx.store.put(next);
    return remembered(next);
  });
}

export const toggleBookmark = async (id: string, address: number | string, name: string | null) => (
  (await saveMarks(id, { bookmarks: [{ address, name }] })).bookmarks ?? []);

export async function saveCard(id: string, change: ProjectCard) {
  const db = await getDB();
  return atomicWrite(() => db.transaction(['analysisIndex', 'contexts'], 'readwrite'), async tx => {
    const index = tx.objectStore('analysisIndex');
    if (await tx.objectStore('contexts').getKey(id) !== undefined) await index.put({ ...await index.get(cardKey(id)), ...change, contextId: cardKey(id) });
  });
}

export async function savedCounts(revisionId: string): Promise<ProjectCard> {
  const saved: StoredRevision | undefined = await (await getDB()).get('revisions', revisionId);
  return saved ? { functions: functionCount(saved.rzdb), edits: editsOf(saved) } : {};
}

function revisionSize(row: StoredRevision) {
  const { rzdb, image, editHistory } = row;
  // damaged states count as 0 but stay listed.
  if (!works(() => requireSound(row))) return 0;
  const changes =
    image instanceof Uint8Array
      ? image.byteLength
      : image
        ? image.bytes.byteLength + image.pages.byteLength + ('blocks' in image ? image.blocks.byteLength : 0)
        : 0;
  const history = editHistory?.edits.reduce((n, e) => n + e.before.byteLength + e.after.byteLength, 0) ?? 0;
  return rzdb.byteLength + changes + history;
}

// earlier builds added an 'open' revision per reopen. only the first has no parent.
function initialRevision(history: RevisionMeta[]) {
  return history.find((row) => row.reason === 'open' && !row.parentId)?.id;
}

function reclaimable(row: RevisionMeta, head: string | null, initial?: string) {
  return !row.pinned && row.id !== head && row.reason !== 'manual' && row.id !== initial;
}

// removed only on request: the earlier release's last save and the untouched analysis.
const lasting = (history: RevisionMeta[]) => [history.find(row => !row.identity)?.id, untouchedAnalysis(history)];

export async function storageReport() {
  await removeStrayParts();
  const db = await getDB();
  // one transaction for a consistent view. only old records without sizes are read whole, once.
  const tx = db.transaction(['contexts', 'revisions', 'analysisIndex', 'artifacts'], 'readonly');
  const contexts = (await tx.objectStore('contexts').getAll() as StoredContext[]).map(soundContext);
  const index = tx.objectStore('analysisIndex');
  const histories = await Promise.all(contexts.map(ctx => index.get(ctx.id)));
  const debug = await Promise.all(contexts.map(ctx => index.get('debug:' + ctx.id)));
  const attached = new Map((await attachedTo(contexts, tx)).map(({ hash, size }) => [hash, size]));
  const used = new Set([...contexts.map(ctx => ctx.artifactHash), ...attached.keys()]);
  // earlier builds stored files before projects, so closed tabs could orphan them.
  const unused = [];
  for (const key of await tx.objectStore('artifacts').getAllKeys()) {
    const hash = String(key);
    if (used.has(hash) || hash.startsWith('part:')) continue;
    const { fileName, fileSize } = await tx.objectStore('artifacts').get(hash) as StoredArtifact;
    unused.push({ hash, fileName, fileSize });
  }
  await tx.done;
  const originals = new Map<string, { bytes: number; owners: number }>();
  for (const context of contexts) {
    const record = originals.get(context.artifactHash) ?? { bytes: context.fileSize, owners: 0 };
    record.owners++;
    originals.set(context.artifactHash, record);
  }
  const projects = [];
  for (const [i, context] of contexts.entries()) {
    const { id, name, currentRevisionId: head, artifactHash } = context;
    const existing = histories[i];
    const history = currentHistory(existing, head) ? existing.history : await listRevisionMeta(id);
    const protectedProject = !!context.pinned;
    const initial = initialRevision(history);
    const candidates = protectedProject ? [] : history.filter(record => reclaimable(record, head, initial));
    const debugBytes = debug[i] ? JSON.stringify(debug[i].records ?? null).length : 0;
    projects.push({
      id, name, head, candidates, lasting: lasting(history), protectedProject, artifactHash, debugBytes,
      owners: originals.get(artifactHash)!.owners,
      count: history.length, removable: candidates.length,
      bytes: history.reduce((sum, row) => sum + row.payloadBytes, debugBytes),
      reclaim: candidates.reduce((sum, row) => sum + row.payloadBytes, 0),
    });
  }
  for (const hash of originals.keys()) attached.delete(hash);
  const originalBytes = Array.from(originals.values()).reduce((sum, entry) => sum + entry.bytes, 0) +
    Array.from(attached.values()).reduce((sum, size) => sum + size, 0) + unused.reduce((sum, entry) => sum + entry.fileSize, 0);
  const totalBytes = projects.reduce((sum, project) => sum + project.bytes, originalBytes);
  return {
    originalBytes, totalBytes, unused,
    projects: projects.sort((a, b) => b.reclaim - a.reclaim || b.bytes - a.bytes),
  };
}

export async function removeUnusedOriginal(hash: string) {
  const db = await getDB();
  await atomicRemoval(() => db.transaction(['contexts', 'revisions', 'analysisIndex', 'artifacts'], 'readwrite'), async tx => {
    await dropUnneeded(tx, [{ hash }]);
    if (await tx.objectStore('artifacts').getKey(hash)) throw new Error('A project uses this file now.');
  });
  await removeStrayParts();
}

type StorageReport = Awaited<ReturnType<typeof storageReport>>;
export interface TrimGroup {
  contextId: string;
  head: string | null;
  ids: string[];
}

// preview only. a changed head, pin or removal voids its group without substitution.
export function planStorageCleanup(report: StorageReport, budget: number, asked = true) {
  if (!Number.isSafeInteger(budget) || budget < 0) throw new Error('The storage limit is not a size.');
  const groups = new Map<string, TrimGroup>();
  const records = report.projects.flatMap(project =>
    project.candidates.map(row => ({ project, row, last: project.lasting.includes(row.id) }))).filter(({ last }) => asked || !last);
  records.sort((a, b) => Number(a.last) - Number(b.last) || a.row.createdAt - b.row.createdAt || a.row.id.localeCompare(b.row.id));
  let reclaim = 0;
  let count = 0;
  for (const { project, row } of records) {
    if (report.totalBytes - reclaim <= budget) break;
    const group = groups.get(project.id) ?? { contextId: project.id, head: project.head, ids: [] as string[] };
    group.ids.push(row.id);
    groups.set(project.id, group);
    count++;
    reclaim += row.payloadBytes;
  }
  return { groups: [...groups.values()], reclaim, count, remaining: report.totalBytes - reclaim };
}

export async function applyStorageCleanup(groups: TrimGroup[]) {
  if (!groups.length) return 0;
  const db = await getDB();
  const { removed, released } = await atomicRemoval(() => db.transaction(['contexts', 'revisions', 'analysisIndex', 'artifacts'], 'readwrite'), async (tx, only) => {
    const revisions = tx.objectStore('revisions');
    const index = tx.objectStore('analysisIndex');
    const released: FileUse[] = [];
    const changed = () => new Error('Project changed. Refresh storage before removing versions.');
    let removed = 0;
    for (const { contextId, head, ids } of groups) {
      const ctx = soundContext(await tx.objectStore('contexts').get(contextId));
      if (!ctx || ctx.currentRevisionId !== head || ctx.pinned) throw changed();
      const existing = await index.get(contextId);
      const history = currentHistory(existing, head) ? existing.history : await scanHistory(revisions, contextId);
      const initial = initialRevision(history);
      const selected = new Set(ids);
      if (selected.size !== ids.length) throw changed();
      const retained = history.filter(row => !selected.has(row.id));
      if (history.length - retained.length !== ids.length) throw changed();
      for (const id of selected) {
        const row = await revisions.get(id) as StoredRevision | undefined;
        if (!row || row.contextId !== contextId || !reclaimable(revisionMeta(row), head, initial)) throw changed();
        await revisions.delete(id);
        released.push(...filesOf(row.rzdb) ?? []);
        removed++;
      }
      if (only) await index.delete(contextId);
      else await index.put({ contextId, history: retained });
    }
    await dropUnneeded(tx, released);
    return { removed, released };
  });
  await dropParts(released);
  return removed;
}

export async function getStorageLimits(): Promise<StorageLimits> {
  return limitsOf(await (await getDB()).get('analysisIndex', LIMITS));
}

export async function setStorageLimits({ autosaves, bytes }: StorageLimits) {
  if (!countOk(autosaves)) throw new Error('Keep 1 to 100 autosaves.');
  if (!bytesOk(bytes)) throw new Error('The storage limit starts at 1 MiB.');
  const db = await getDB();
  await atomicWrite(() => db.transaction('analysisIndex', 'readwrite'), tx => tx.store.put({ contextId: LIMITS, autosaves, bytes }));
}

// oldest autosaves first. excess needs the user's consent.
export async function enforceStorageLimit() {
  const { bytes } = await getStorageLimits();
  if (bytes === null) return null;
  const plan = planStorageCleanup(await storageReport(), bytes, false);
  return { removed: await applyStorageCleanup(plan.groups), excess: Math.max(0, plan.remaining - bytes) };
}

export async function pruneAutomaticRevisions(contextId: string, expectedHead: string | null) {
  const history = await listRevisionMeta(contextId);
  const initial = initialRevision(history);
  const ids = history.filter(row => reclaimable(row, expectedHead, initial)).map(row => row.id);
  return applyStorageCleanup([{ contextId, head: expectedHead, ids }]);
}

export async function readDebugCompanion(id: string): Promise<CompanionRecords | null> {
  const db = await getDB();
  const tx = db.transaction(['analysisIndex', 'contexts'], 'readonly');
  const [context, saved] = await Promise.all([tx.objectStore('contexts').get(id),
    tx.objectStore('analysisIndex').get('debug:' + id)]);
  await tx.done;
  return context && saved && saved.artifactHash === context.artifactHash && soundReports(saved.records?.reports) ? saved.records : null;
}

export async function readWorkspace(id: string): Promise<Workspace> {
  return { ...marksOf(await getContext(id)), debug: (await readDebugCompanion(id)) ?? undefined, log: await readLog(id) };
}

export async function readLog(id: string): Promise<LogEntry[] | undefined> {
  const row = await (await getDB()).get('analysisIndex', logKey(id));
  return row && soundLog(row.entries ?? null);
}

export async function rememberDebugCompanion(id: string, artifactHash: string, records: CompanionRecords | null) {
  const db = await getDB();
  return atomicWrite(() => db.transaction(['analysisIndex', 'contexts'], 'readwrite'), async tx => {
    const ctx = soundContext(await tx.objectStore('contexts').get(id));
    if (!ctx || ctx.artifactHash !== artifactHash) throw new Error('The project changed. Reopen it before attaching debug information.');
    const index = tx.objectStore('analysisIndex');
    const key = 'debug:' + id;
    if (records) await index.put({ contextId: key, artifactHash, records });
    else await index.delete(key);
  });
}
