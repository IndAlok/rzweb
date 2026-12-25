import type { IDBPObjectStore, IDBPTransaction } from 'idb';
import type { SavedQuery } from '../../../mcp/src/workspaceSearch';
import { readRecord } from '../../../mcp/src/analysisRecord';
import type { AttachedBytes, Workspace } from '../../../mcp/src/projectExtras';
import { extendLog, restoreChange, summarize, type LogEntry } from '../../../mcp/src/changeLog';
import type { CompanionRecords } from '../../../mcp/src/elfCompanion';
import { FileBytes, wholeFileBytes } from '../../../mcp/src/fileBytes';
import { withoutWork, type ProjectFile } from '../../../mcp/src/projectFiles';
import { projectName } from '../../../mcp/src/names';
import { checkRevision, functionCount, projectBase, untouchedAnalysis, type RevisionOrigin } from '../../../mcp/src/revision';
import { heldOf, runningJobs } from './jobLock';
import { address64 } from './mappedPage';
import { atomicRemoval, atomicWrite, isStorageFull, isStorageRefused, sharedDatabase } from './transaction';
import { imageHash, isLarge, packImage, unpackImage, type StoredImage } from '../../../mcp/src/revisionImage';
import { readRecoverySource, computeFileHash } from './analysisCache';
import { openBytes } from './blobSource';
import type { ContextRevision, RevisionReason, RzwebContext, StoredArtifact } from '../context/types';

const DB_NAME = 'rzweb-contexts';
// earlier builds open version 1. they would drop snapshots and edited bytes that they do not know.
const DB_VERSION = 2;

export interface StorageLimits {
  // automatic snapshots each project keeps.
  autosaves: number;
  // what all projects may use together. null for no limit.
  bytes: number | null;
}

const LIMITS = 'limits';
const defaultLimits: StorageLimits = { autosaves: 10, bytes: null };

interface FileUse {
  hash: string;
  size: number;
}

export type RevisionMeta = Omit<ContextRevision, 'rzdb' | 'image' | 'stored' | 'editHistory'> & {
  payloadBytes: number;
  // the attached files that it lists.
  files?: FileUse[];
};
type StoredRevision = Omit<ContextRevision, 'image' | 'stored'> & { image?: StoredImage };

function revisionMeta(rev: StoredRevision): RevisionMeta {
  const { id, contextId, parentId, reason, change, createdAt, achievedDepth, identity, pinned } = rev;
  return {
    id, contextId, parentId, reason, change, createdAt, achievedDepth, identity, pinned, payloadBytes: revisionSize(rev), files: filesOf(rev.rzdb),
  };
}

const usesOf = (files: ProjectFile[] = []): FileUse[] => files.map(({ sha256, size }) => ({ hash: sha256, size }));

function filesOf(rzdb: Uint8Array) {
  try {
    const { files } = readRecord(rzdb);
    return files.length ? usesOf(files) : undefined;
  } catch {
    // a damaged state cannot be opened, so it needs no files.
    return undefined;
  }
}

type Transaction<Mode extends IDBTransactionMode> = IDBPTransaction<unknown, string[], Mode>;

// the attached files of the projects with all their snapshots.
async function attachedTo<Mode extends IDBTransactionMode>(contexts: StoredContext[], tx: Transaction<Mode>) {
  const uses = await Promise.all(contexts.map(async ({ id, files, currentRevisionId }) => {
    const index = await tx.objectStore('analysisIndex').get(id);
    const history = currentHistory(index, currentRevisionId) ? index.history : await scanHistory(tx.objectStore('revisions'), id);
    return [...usesOf(files), ...history.flatMap(row => row.files ?? [])];
  }));
  return uses.flat();
}

async function neededFiles<Mode extends IDBTransactionMode>(tx: Transaction<Mode>): Promise<FileUse[]> {
  const contexts = await tx.objectStore('contexts').getAll() as StoredContext[];
  return [...contexts.map(({ artifactHash, fileSize }) => ({ hash: artifactHash, size: fileSize })), ...await attachedTo(contexts, tx)];
}

async function dropUnneeded(tx: Transaction<'readwrite'>, files: Partial<FileUse>[]) {
  if (!files.length) return;
  const needed = new Set((await neededFiles(tx)).map(({ hash }) => hash));
  const sizes = new Map(files.map(({ hash, size }) => [hash!, size]));
  for (const [hash, size] of sizes) if (!needed.has(hash)) await removeArtifact(tx.objectStore('artifacts'), hash, size);
}

const logKey = (id: string) => 'log:' + id;
const cardKey = (id: string) => 'card:' + id;

// what the library shows of a project beside its record. it is made again when it is lost.
export interface ProjectCard {
  // the last time that it was opened.
  opened?: number;
  // what the first bytes say: format, processor, kind.
  format?: string[];
  // the file in a few columns: what most of each is, as an index into KINDS, and how full it is, 0 to 255.
  kinds?: Uint8Array;
  levels?: Uint8Array;
  functions?: number;
  // null for changed bytes without a list of the changes.
  edits?: number | null;
}

const editsOf = ({ identity, editHistory }: Pick<StoredRevision, 'identity' | 'editHistory'>) =>
  !identity || identity.workingHash === identity.originalHash ? 0 : editHistory?.index || null;

interface StoredContext extends Omit<RzwebContext, never> {
  id: string;
}

const getDB = sharedDatabase(DB_NAME, DB_VERSION, (db) => {
  if (!db.objectStoreNames.contains('artifacts')) {
    db.createObjectStore('artifacts', { keyPath: 'hash' });
  }
  if (!db.objectStoreNames.contains('contexts')) {
    const contexts = db.createObjectStore('contexts', { keyPath: 'id' });
    contexts.createIndex('artifactHash', 'artifactHash');
    contexts.createIndex('updatedAt', 'updatedAt');
  }
  if (!db.objectStoreNames.contains('revisions')) {
    const revisions = db.createObjectStore('revisions', { keyPath: 'id' });
    revisions.createIndex('contextId', 'contextId');
  }
  if (!db.objectStoreNames.contains('analysisIndex')) {
    db.createObjectStore('analysisIndex', { keyPath: 'contextId' });
  }
});

export const storageRefused = (): Promise<boolean> => getDB().then(() => false, isStorageRefused);

// a job that no worker runs any more ended with its worker, unless its result came in since.
export async function settleJobs(contexts: RzwebContext[]): Promise<RzwebContext[]> {
  const jobs = contexts.filter(ctx => ctx.job === 'analyzing').map(ctx => ctx.analysisJobId ?? '');
  if (!jobs.length) return contexts;
  const running = await runningJobs(jobs);
  const db = await getDB();
  return Promise.all(contexts.map(async (ctx) => {
    if (ctx.job !== 'analyzing' || running.has(ctx.analysisJobId ?? '')) return ctx;
    const now = await db.get('contexts', ctx.id) as StoredContext | undefined;
    return now && (now.job !== 'analyzing' || now.analysisJobId !== ctx.analysisJobId) ? now : {
      ...ctx, job: 'failed' as const,
      jobDetail: `Analysis ended unexpectedly${ctx.jobDetail ? ' during ' + ctx.jobDetail : ''}.`,
    };
  }));
}

export async function listContexts(): Promise<RzwebContext[]> {
  const db = await getDB();
  const all = (await db.getAll('contexts')) as StoredContext[];
  return settleJobs(all.sort((a, b) => b.updatedAt - a.updatedAt));
}

// The old cache was keyed by file hash, not context. Only an explicit
// recovery can establish a new owner. Keep prior migration markers intact.
export async function recoverCachedProject(
  hash: string, timestamp: number, name: string,
  validateProject: (name: string, binary: Uint8Array, database: Uint8Array) => Promise<unknown>,
  // for an entry that lost its binary.
  original?: Uint8Array,
) {
  if (!name.trim()) throw new Error('Enter a project name.');
  const cached = await readRecoverySource(hash);
  if (!cached || cached.timestamp !== timestamp) throw new Error('Cache entry changed. Refresh storage first.');
  const data = original ?? cached.binaryData;
  if (!(data instanceof Uint8Array) || !data.length) throw new Error('Original file is missing.');
  if (data.length !== cached.fileSize || await computeFileHash(data) !== hash) {
    throw new Error(original ? 'This is not the file that was analyzed.' : 'Original file does not match its saved hash and size.');
  }
  if (cached.projectData != null && !(cached.projectData instanceof Uint8Array)) {
    throw new Error('Invalid cached project data.');
  }
  const depth = [1, 2, 3].includes(cached.analysisDepth) ? cached.analysisDepth : 2;
  const project = cached.projectData;
  if (project?.length) await validateProject(name.trim(), data, project);
  const digest = project?.length ? await computeFileHash(project) : 'original';
  return insertContext({ name: name.trim(), data, analysisDepth: depth, rzdb: project },
    'recovery:' + hash + ':' + digest);
}

export async function putArtifact(fileName: string, data: Uint8Array): Promise<StoredArtifact> {
  const hash = await computeFileHash(data);
  const db = await getDB();
  const artifact: StoredArtifact = { hash, data, fileName, fileSize: data.byteLength };
  await atomicWrite(() => db.transaction('artifacts', 'readwrite'), tx => tx.store.put(artifact));
  return artifact;
}

// a file that is already in the store, or a large one whose parts are.
export interface StoredFile {
  hash: string;
  size: number;
  parts?: string;
}

// a large file is stored in parts while it is read, and its record names them.
const partKeys = (id?: string) => id ? IDBKeyRange.bound(`part:${id}:`, `part:${id};`) : IDBKeyRange.bound('part:', 'part;');
export const partLock = (id: string) => 'rzweb-import:' + id;

export async function storePart(id: string, index: number, data: Blob) {
  const db = await getDB();
  try {
    await atomicWrite(() => db.transaction('artifacts', 'readwrite'), (tx) => {
      const put = tx.store.put({ hash: `part:${id}:${String(index).padStart(6, '0')}`, data });
      // a thread that hashes has no time to end it later.
      tx.commit();
      return put;
    });
  } catch (error) {
    // webkit stores no blobs in a private window.
    if ((error as Error).name !== 'DataCloneError') throw error;
    throw new Error('This private window cannot store files above 100 MiB. Open it as a private workspace, or save it in a normal window.');
  }
}

// the parts that no project has taken, unless a window is still reading that file.
export async function removeStrayParts() {
  const db = await getDB();
  const keys = await db.getAllKeys('artifacts', partKeys());
  if (!keys.length) return;
  // asked first: a file that is being imported gets its project before its lock goes.
  const ids = [...new Set(keys.map((key) => String(key).split(':')[1]))];
  const held = await heldOf(ids.map(partLock));
  const tx = db.transaction(['contexts', 'revisions', 'analysisIndex', 'artifacts']);
  const used = new Set<string>();
  for (const { hash, size } of await neededFiles(tx)) if (size > wholeFileBytes) used.add((await tx.objectStore('artifacts').get(hash))?.parts);
  for (const id of ids)
    if (!used.has(id) && !held.has(partLock(id))) await atomicRemoval(() => db.transaction('artifacts', 'readwrite'), tx => tx.store.delete(partKeys(id)));
}

async function readArtifact(hash: string) {
  const db = await getDB();
  const tx = db.transaction('artifacts');
  const row = await tx.store.get(hash);
  const data: Uint8Array | Blob | undefined = row?.parts ? new Blob((await tx.store.getAll(partKeys(row.parts))).map((part) => part.data)) : row?.data;
  await tx.done;
  return { row, data };
}

// for a picture of the file, so nothing is checked. the browser keeps the bytes of a larger file, not the page.
export async function storedBytes(hash: string): Promise<Uint8Array | Blob | undefined> {
  const { data } = await readArtifact(hash);
  return data instanceof Uint8Array && data.length > 8 << 20 ? new Blob([data as Uint8Array<ArrayBuffer>]) : data;
}

export async function getArtifact(hash: string): Promise<StoredArtifact | undefined> {
  const { row, data } = await readArtifact(hash);
  if (!row) return undefined;
  const { fileName, fileSize } = row;
  // nobody else can write to the store, and hashing a large file takes a minute.
  const intact = data instanceof Blob ? data.size === fileSize : !!data && data.length === fileSize && await computeFileHash(data) === hash;
  if (!data || row.hash !== hash || !intact) throw new Error('Original artifact hash mismatch.');
  return { hash, fileName, fileSize, data };
}

export const hasArtifact = async (hash: string) => await (await getDB()).getKey('artifacts', hash) !== undefined;

// the file that a project began with, the way a session reads it.
export async function openOriginal(hash: string): Promise<FileBytes | undefined> {
  const artifact = await getArtifact(hash);
  return artifact && openBytes(artifact.data);
}

type ArtifactStore = IDBPObjectStore<unknown, ArrayLike<string>, 'artifacts', 'readwrite'>;
async function removeArtifact(artifacts: ArtifactStore, hash: string, size?: number) {
  // the record of a small file is the file.
  const parts = size !== undefined && size <= wholeFileBytes ? undefined : (await artifacts.get(hash))?.parts;
  if (parts) await artifacts.delete(partKeys(parts));
  await artifacts.delete(hash);
}

type RevisionDetails = {
  derivedFrom?: RevisionOrigin;
  runtimeKey?: string;
  // a line for each edit since the revision before.
  changes?: string[];
};

type NewContext = RevisionDetails & Workspace & Pick<RzwebContext, 'pinned' | 'archived' | 'editedFrom' | 'loadBase' | 'origin' | 'files' | 'work'> & {
  target?: RzwebContext['target'];
  name: string;
  data: Uint8Array | StoredFile;
  // the bytes of attached files.
  attached?: AttachedBytes[];
  analysisDepth?: number;
  rzdb?: Uint8Array;
  image?: FileBytes;
  // the file that the image was made from, or the stored form of the image.
  original?: FileBytes;
  stored?: StoredImage;
  editHistory?: ContextRevision['editHistory'];
  analysisKey?: string;
  achievedDepth?: number;
  id?: string;
  seek?: string;
  // the project to copy notes, tags, searches, bookmarks, position, debug records and the log from.
  source?: string;
};

export function createContext(params: NewContext): Promise<RzwebContext> {
  return insertContext(params);
}

async function insertContext(params: NewContext, recoveryKey?: string): Promise<RzwebContext> {
  const { data, image } = params;
  const [hash, databaseHash] = await Promise.all([
    data instanceof Uint8Array ? computeFileHash(data) : data.hash,
    params.rzdb && computeFileHash(params.rzdb),
  ]);
  const size = data instanceof Uint8Array ? data.length : data.size;
  // a damaged copy is replaced. a good one is not written again, it can hold 100 MiB.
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
    const source: StoredContext | undefined = params.source && await tx.objectStore('contexts').get(params.source);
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
      const edits: LogEntry[] = (await index.get(logKey(source.id)))?.entries ?? [];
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
    for (const { hash, data } of params.attached ?? []) await artifacts.put({ hash, data, fileName: paths.get(hash) ?? '', fileSize: data.length });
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

export async function getContext(id: string): Promise<RzwebContext | undefined> {
  const db = await getDB();
  return db.get('contexts', id) as Promise<RzwebContext | undefined>;
}

export async function updateContext(
  id: string,
  patch: Partial<
    Pick<RzwebContext, 'name' | 'job' | 'analysisDepth' | 'pinned' | 'archived' | 'tags' | 'bookmarks'>
  >,
): Promise<void> {
  const db = await getDB();
  return atomicWrite(() => db.transaction('contexts', 'readwrite'), async tx => {
    const current = await tx.store.get(id);
    if (!current) throw new Error('Project no longer exists.');
    const name = projectName(patch.name ?? current.name);
    await tx.store.put({ ...current, ...patch, name, updatedAt: Math.max(Date.now(), current.updatedAt + 1) });
  });
}

// these add no revision and do not mark the project as updated.
async function remember(id: string, state: Pick<RzwebContext, 'seek' | 'downloadedHash' | 'loadBase'>) {
  const db = await getDB();
  return atomicWrite(() => db.transaction('contexts', 'readwrite'), async tx => {
    const ctx = await tx.store.get(id);
    if (!ctx) return false;
    await tx.store.put({ ...ctx, ...state });
    return true;
  });
}

export const rememberSeek = (id: string, seek: string) => remember(id, { seek });
export const rememberDownload = (id: string, downloadedHash: string) => remember(id, { downloadedHash });
export const rememberBase = (id: string, loadBase: string | undefined) => remember(id, { loadBase });

// Only the browser worker that started a job can publish its terminal state.
export async function recordAnalysisJob(
  contextId: string,
  jobId: string,
  status: 'analyzing' | 'idle' | 'failed',
  jobDetail?: string,
  analysisDepth?: number,
) {
  const db = await getDB();
  return atomicWrite(() => db.transaction('contexts', 'readwrite'), async tx => {
    const ctx = await tx.store.get(contextId);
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
    const ctx = await tx.store.get(contextId);
    if (ctx?.analysisJobId !== jobId) return false;
    await tx.store.put({ ...ctx, jobDetail: stage });
    return true;
  });
}

export async function deleteContext(id: string): Promise<void> {
  const db = await getDB();
  return atomicRemoval(() => db.transaction(['contexts', 'revisions', 'analysisIndex', 'artifacts'], 'readwrite'), async tx => {
    const contexts = tx.objectStore('contexts');
    const index = tx.objectStore('analysisIndex');
    const ctx: StoredContext | undefined = await contexts.get(id);
    const attached = ctx ? await attachedTo([ctx], tx) : [];
    const revisions = tx.objectStore('revisions');
    for (const key of await revisions.index('contextId').getAllKeys(id)) await revisions.delete(key);
    for (const key of [id, 'debug:' + id, logKey(id), cardKey(id)]) await index.delete(key);
    await contexts.delete(id);
    if (ctx) await dropUnneeded(tx, [{ hash: ctx.artifactHash, size: ctx.fileSize }, ...attached]);
  });
}

export class ProjectConflict extends Error {
  constructor() {
    super('Project changed in another tab. Your changes did not replace the saved revision.');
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
    // another stage of the job follows.
    jobContinues?: boolean;
    // the file that the image was made from, when the caller has it open.
    original?: FileBytes;
    // the bytes are those of the expected head, so its stored copy can be reused.
    sameImage?: boolean;
    // nobody changes the bytes of the project later, so they need no copy.
    lasting?: boolean;
    loadBase?: string;
    // the bytes of files that were attached since the expected head.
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
  // never await non-IDB work in the write transaction.
  const database = options.lasting ? rzdb : rzdb.slice();
  const image = kept ? undefined : options.image;
  let packed = kept?.image ?? options.stored;
  if (image && !packed) {
    const original = options.original ?? await openOriginal(context.artifactHash);
    if (!original) throw new Error('Missing original artifact.');
    packed = packImage(context.artifactHash, original, image);
  }
  const [databaseHash, workingHash] = await Promise.all([
    computeFileHash(database), kept?.workingHash ?? imageHash(context.artifactHash, packed, image),
  ]);
  const workingBytes = kept?.workingBytes ?? image?.size ?? context.fileSize;
  const functions = functionCount(database);
  return atomicWrite(() => db.transaction(['contexts', 'revisions', 'analysisIndex', 'artifacts'], 'readwrite'), async tx => {
    const contexts = tx.objectStore('contexts');
    const revisions = tx.objectStore('revisions');
    const ctx = await contexts.get(contextId);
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
    const { autosaves }: StorageLimits = { ...defaultLimits, ...await metadata.get(LIMITS) };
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
    return revision;
  });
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
  return Array.isArray(index?.history) && (head === null || index.history.some((entry) => entry.id === head)) &&
    index.history.every((entry) => Number.isSafeInteger(entry.payloadBytes));
}

// a state that the user can name, not an automatic save.
export const isSnapshot = (reason: RevisionReason) => ['open', 'manual', 'restore'].includes(reason);

// where a project goes back to when its changes are given up: the last snapshot, or the analysis if nothing was changed before it.
export function beforeChanges(history: RevisionMeta[]) {
  const analysis = untouchedAnalysis(history);
  return history.find(({ id, reason }) => isSnapshot(reason) || id === analysis);
}

// an index of an earlier release has no sizes, and a removal on a full disk leaves none. then the revisions are read one by one.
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
    const context = await tx.objectStore('contexts').get(contextId);
    if (!context) return [];
    const index = tx.objectStore('analysisIndex');
    const existing = await index.get(contextId);
    if (currentHistory(existing, context.currentRevisionId)) return existing.history;
    const history = await scanHistory(tx.objectStore('revisions'), contextId);
    await index.put({ contextId, history });
    return history;
  }).catch(error => {
    if (!isStorageFull(error)) throw error;
    // the index only makes the next look faster.
    return scanHistory(db.transaction('revisions').store, contextId);
  });
}

export async function pinRevision(contextId: string, revisionId: string, pinned: boolean) {
  const db = await getDB();
  await atomicWrite(() => db.transaction(['revisions', 'analysisIndex'], 'readwrite'), async tx => {
    const store = tx.objectStore('revisions');
    const row: StoredRevision | undefined = await store.get(revisionId);
    if (!row || row.contextId !== contextId) throw new Error('Unknown project revision.');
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
  await atomicRemoval(() => db.transaction(['revisions', 'contexts', 'analysisIndex', 'artifacts'], 'readwrite'), async (tx, only) => {
    const ctx = await tx.objectStore('contexts').get(contextId);
    const revisions = tx.objectStore('revisions');
    const row: StoredRevision | undefined = await revisions.get(revisionId);
    if (!ctx || !row || row.contextId !== contextId) throw new Error('Unknown project revision.');
    if (ctx.currentRevisionId === revisionId || row.pinned) throw new Error('Cannot remove a current or pinned revision.');
    await revisions.delete(revisionId);
    const index = tx.objectStore('analysisIndex');
    const entry = await index.get(contextId);
    // the next look at the history makes a new index.
    if (only) await index.delete(contextId);
    else if (entry?.history) {
      entry.history = entry.history.filter((item: RevisionMeta) => item.id !== revisionId);
      await index.put(entry);
    }
    await dropUnneeded(tx, filesOf(row.rzdb) ?? []);
  });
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

// its bytes share what they can with the original that the caller has open.
export async function getRevision(id: string, original?: FileBytes | null): Promise<ContextRevision | undefined> {
  const db = await getDB();
  const row = await db.get('revisions', id);
  return row && materialize(row, original);
}

async function materialize(row: StoredRevision, original?: FileBytes | null): Promise<ContextRevision> {
  const ctx = await getContext(row.contextId);
  if (!ctx) throw new Error('Missing revision context.');
  const stored = row.image;
  let image: FileBytes | undefined;
  if (stored instanceof Uint8Array && !original) image = FileBytes.of(stored);
  else if (stored) {
    if (!(stored instanceof Uint8Array) && ctx.artifactHash !== stored.artifactHash) throw new Error('Revision artifact mismatch.');
    original ??= await openOriginal(ctx.artifactHash);
    if (!original) throw new Error('Missing original artifact.');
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
  if (!rev || rev.contextId !== contextId) throw new Error('Missing project revision.');
  return rev.rzdb;
}

// the base that a project has with one of its revisions.
const baseOf = ({ target, loadBase, currentRevisionId }: RzwebContext, { id, rzdb }: ContextRevision) =>
  target || id === currentRevisionId ? loadBase : projectBase(rzdb);

// a null revision starts again from the original bytes.
export async function forkContext(sourceId: string, name?: string, revisionId?: string | null): Promise<RzwebContext | null> {
  const source = await getContext(sourceId);
  const original = source && await openOriginal(source.artifactHash);
  const selected = revisionId === undefined ? source?.currentRevisionId : revisionId;
  const head = selected ? await getRevision(selected, original) : undefined;
  if (!source || !original) return null;
  if (selected && (!head || head.contextId !== sourceId)) {
    throw new Error('Cannot fork a missing or mismatched project revision.');
  }
  const current = !head && source.currentRevisionId ? await getProjectData(source.currentRevisionId) : undefined;
  return createContext({
    name: name ?? `${source.name} (fork)`,
    data: { hash: source.artifactHash, size: source.fileSize },
    analysisDepth: source.analysisDepth,
    target: source.target,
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

export async function toggleBookmark(id: string, input: number | string, name: string | null) {
  const exact = address64(input);
  if (!exact || exact === '0xffffffffffffffff') throw new Error('Invalid bookmark address.');
  const address = Number.isSafeInteger(Number(exact)) ? Number(exact) : exact;
  const db = await getDB();
  return atomicWrite(() => db.transaction('contexts', 'readwrite'), async tx => {
    const ctx = (await tx.store.get(id)) as StoredContext | undefined;
    if (!ctx) throw new Error('Project no longer exists.');
    const bookmarks = (ctx.bookmarks ?? []).filter((m) => address64(m.address) !== exact);
    if (name) bookmarks.push({ name, address });
    await tx.store.put({ ...ctx, bookmarks, updatedAt: Math.max(Date.now(), ctx.updatedAt + 1) });
    return bookmarks;
  });
}

// replaces the notes that the writer saw last.
export async function saveNotes(id: string, notes: string, seen: string): Promise<void> {
  const db = await getDB();
  return atomicWrite(() => db.transaction('contexts', 'readwrite'), async tx => {
    const ctx = (await tx.store.get(id)) as StoredContext | undefined;
    if (!ctx) throw new Error('Project no longer exists.');
    if ((ctx.notes ?? '') !== seen) throw new Error('These notes were changed in another tab. Copy your text, then open them again.');
    await tx.store.put({ ...ctx, notes, updatedAt: Math.max(Date.now(), ctx.updatedAt + 1) });
  });
}

export async function readCards(): Promise<Map<string, ProjectCard>> {
  const rows = await (await getDB()).getAll('analysisIndex', IDBKeyRange.bound(cardKey(''), 'card;'));
  return new Map(rows.map(({ contextId, ...card }) => [contextId.slice(cardKey('').length), card]));
}

export async function saveCard(id: string, change: ProjectCard) {
  const db = await getDB();
  return atomicWrite(() => db.transaction(['analysisIndex', 'contexts'], 'readwrite'), async tx => {
    const index = tx.objectStore('analysisIndex');
    if (await tx.objectStore('contexts').getKey(id) !== undefined) await index.put({ ...await index.get(cardKey(id)), ...change, contextId: cardKey(id) });
  });
}

// the parts of a card that say how far a project is, for one that was saved before there were cards.
export async function savedCounts(revisionId: string): Promise<ProjectCard> {
  const saved: StoredRevision | undefined = await (await getDB()).get('revisions', revisionId);
  return saved ? { functions: functionCount(saved.rzdb), edits: editsOf(saved) } : {};
}

// Count typed payloads only. IndexedDB encoding and filesystem overhead vary by browser.
function revisionSize(row: StoredRevision) {
  const { image, editHistory } = row;
  const changes =
    image instanceof Uint8Array
      ? image.byteLength
      : image
        ? image.bytes.byteLength + image.pages.byteLength + ('blocks' in image ? image.blocks.byteLength : 0)
        : 0;
  const history = editHistory?.edits.reduce((n, e) => n + e.before.byteLength + e.after.byteLength, 0) ?? 0;
  return row.rzdb.byteLength + changes + history;
}

// earlier builds saved another 'open' revision each time a project was reopened. only the first has no parent.
function initialRevision(history: RevisionMeta[]) {
  return history.find((row) => row.reason === 'open' && !row.parentId)?.id;
}

function reclaimable(row: RevisionMeta, head: string | null, initial?: string) {
  return !row.pinned && row.id !== head && row.reason !== 'manual' && row.id !== initial;
}

// these only go when the user asks for it: the last save of an earlier release, and of the analysis before the first change.
const lasting = (history: RevisionMeta[]) => [history.find(row => !row.identity)?.id, untouchedAnalysis(history)];

export async function storageReport() {
  await removeStrayParts();
  const db = await getDB();
  // Read all heads and their lightweight history indexes at the same point
  // in time. Only old records without sizes need a one-time payload scan.
  const tx = db.transaction(['contexts', 'revisions', 'analysisIndex', 'artifacts'], 'readonly');
  const contexts = await tx.objectStore('contexts').getAll() as StoredContext[];
  const index = tx.objectStore('analysisIndex');
  const histories = await Promise.all(contexts.map(ctx => index.get(ctx.id)));
  const debug = await Promise.all(contexts.map(ctx => index.get('debug:' + ctx.id)));
  const attached = new Map((await attachedTo(contexts, tx)).map(({ hash, size }) => [hash, size]));
  const used = new Set([...contexts.map(ctx => ctx.artifactHash), ...attached.keys()]);
  // an earlier build stored the file before its project, so a closed tab could leave a file behind.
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
    const debugBytes = debug[i] ? JSON.stringify(debug[i].records).length : 0;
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
  return atomicRemoval(() => db.transaction(['contexts', 'revisions', 'analysisIndex', 'artifacts'], 'readwrite'), async tx => {
    await dropUnneeded(tx, [{ hash }]);
    if (await tx.objectStore('artifacts').getKey(hash)) throw new Error('A project uses this file now.');
  });
}

type StorageReport = Awaited<ReturnType<typeof storageReport>>;
export interface TrimGroup {
  contextId: string;
  head: string | null;
  ids: string[];
}

// This is only a preview. A change to the head, a new pin, or a removal
// invalidates the affected group instead of substituting another revision.
export function planStorageCleanup(report: StorageReport, budget: number, asked = true) {
  if (!Number.isSafeInteger(budget) || budget < 0) throw new Error('Invalid storage budget.');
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
  return atomicRemoval(() => db.transaction(['contexts', 'revisions', 'analysisIndex', 'artifacts'], 'readwrite'), async (tx, only) => {
    const revisions = tx.objectStore('revisions');
    const index = tx.objectStore('analysisIndex');
    const released: FileUse[] = [];
    const changed = () => new Error('Project changed. Refresh storage before removing revisions.');
    let removed = 0;
    for (const { contextId, head, ids } of groups) {
      const ctx = await tx.objectStore('contexts').get(contextId);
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
    return removed;
  });
}

export async function getStorageLimits(): Promise<StorageLimits> {
  const { autosaves, bytes } = { ...defaultLimits, ...await (await getDB()).get('analysisIndex', LIMITS) };
  return { autosaves, bytes };
}

export async function setStorageLimits({ autosaves, bytes }: StorageLimits) {
  if (!Number.isInteger(autosaves) || autosaves < 1 || autosaves > 100) throw new Error('Keep 1 to 100 autosaves.');
  if (bytes !== null && !(Number.isSafeInteger(bytes) && bytes >= 2 ** 20)) throw new Error('The storage limit starts at 1 MB.');
  const db = await getDB();
  await atomicWrite(() => db.transaction('analysisIndex', 'readwrite'), tx => tx.store.put({ contextId: LIMITS, autosaves, bytes }));
}

// the oldest autosaves go first. excess is what cannot be removed without asking.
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
  return context && saved?.artifactHash === context.artifactHash ? saved.records : null;
}

export async function readWorkspace(id: string): Promise<Workspace> {
  const { notes, tags, searches, bookmarks, text } = (await getContext(id)) ?? {};
  return { notes, tags, searches, bookmarks, text, debug: (await readDebugCompanion(id)) ?? undefined, log: await readLog(id) };
}

export async function readLog(id: string): Promise<LogEntry[] | undefined> {
  return (await (await getDB()).get('analysisIndex', logKey(id)))?.entries;
}

export async function rememberDebugCompanion(id: string, artifactHash: string, records: CompanionRecords | null) {
  const db = await getDB();
  return atomicWrite(() => db.transaction(['analysisIndex', 'contexts'], 'readwrite'), async tx => {
    const ctx = await tx.objectStore('contexts').get(id);
    if (!ctx || ctx.artifactHash !== artifactHash) throw new Error('The project changed. Reopen it before attaching debug information.');
    const index = tx.objectStore('analysisIndex');
    const key = 'debug:' + id;
    if (records) await index.put({ contextId: key, artifactHash, records });
    else await index.delete(key);
  });
}

export async function saveSearch(id: string, name: string, query: SavedQuery['query'] | null) {
  const clean = name.trim();
  if (!clean || clean.length > 80) throw new Error('Use a name of up to 80 characters.');
  const db = await getDB();
  return atomicWrite(() => db.transaction('contexts', 'readwrite'), async tx => {
    const ctx: StoredContext | undefined = await tx.store.get(id);
    if (!ctx) throw new Error('The project no longer exists.');
    const next = (ctx.searches ?? []).filter(item => item.name !== clean);
    if (query) {
      if (next.length >= 50) throw new Error('Remove a saved search before adding another.');
      next.push({ name: clean, query });
    }
    await tx.store.put({ ...ctx, searches: next, updatedAt: Math.max(Date.now(), ctx.updatedAt + 1) });
    return next;
  });
}
