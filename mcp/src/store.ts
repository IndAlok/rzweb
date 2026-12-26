import { nullIfDamaged, ToolError } from './toolError.js';
import { move } from './move.js';
import { currentProcess, stopped, withLibraryLock, type ProcessOwner } from './libraryLock.js';
import { projectName } from './names.js';
import { checkRevision, projectBase, untouchedAnalysis, type RevisionIdentity, type RevisionOrigin } from './revision.js';
import { diskSource, fileDamaged, type DiskSource } from './diskSource.js';
import { BLOCK, CHUNK, FileBytes, fileGone, wholeFileBytes, type ByteSource, type FilePart } from './fileBytes.js';
import { imageHash, isLarge, packImage } from './revisionImage.js';
import type { ProjectOrigin } from './projectBundle.js';
import type { ProjectFile } from './projectFiles.js';
import { readWorking, type WorkingBytes } from './workingBytes.js';
import { decodeExtras, encodeExtras, readMarks, type Workspace } from './projectExtras.js';
import { changeMarks, type MarkChanges } from './savedMarks.js';
import { readRecord } from './analysisRecord.js';
import type { OwnWork } from './ownWork.js';
import { extendLog, restoreChange, soundLog, summarize, type LogEntry } from './changeLog.js';
import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export type JobStatus = 'idle' | 'analyzing' | 'failed' | 'interrupted';
export type RevisionReason = 'open' | 'analysis' | 'edits' | 'manual' | 'restore' | 'park';

export interface StoredContext {
  analysisKey?: string;
  achievedDepth?: number;
  target?: import('./target.js').RawTarget;
  // where a recognised file is loaded instead of at its own base.
  loadBase?: string;
  options?: import('./startOptions.js').OpenedWith;
  id: string;
  name: string;
  // of the file's own name, where rizin goes by it.
  ending?: string;
  artifactHash: string;
  // the original of a file that was already edited when it was imported without it.
  editedFrom?: string;
  origin?: ProjectOrigin;
  // the files beside the program, until the first revision lists them.
  files?: ProjectFile[];
  // notes of the project that this one was started from, until the first revision.
  work?: OwnWork;
  notes?: string;
  tags?: string[];
  pinned?: boolean;
  archived?: boolean;
  fileSize: number;
  currentRevisionId: string | null;
  job: JobStatus;
  analysisJobId?: string;
  // the process that runs the job and the stage it is in.
  jobOwner?: ProcessOwner;
  jobStage?: string;
  analysisDepth: number;
  createdAt: number;
  updatedAt: number;
}

export interface StoredRevisionMeta {
  identity?: RevisionIdentity;
  pinned?: boolean;
  analysisKey?: string;
  achievedDepth?: number;
  id: string;
  contextId: string;
  parentId: string | null;
  reason: RevisionReason;
  // what was edited since the revision before.
  change?: string;
  // the hashes of the attached files that it lists.
  files?: string[];
  createdAt: number;
}

// a file beside the program that is stored together with the project.
export interface AttachedFile {
  name: string;
  data: Uint8Array;
}

export interface StoredArtifactMeta {
  hash: string;
  fileName: string;
  fileSize: number;
  // when a large file was written. it is hashed again only after that has changed.
  modified?: number;
}

// a stretch of a file, or what a decoder makes of it. that can have a size that nobody knows before the end.
export type ImportPart = FilePart | { size?: number; unpack: () => Iterable<Uint8Array> };

export interface StoreLimits {
  // automatic revisions each project keeps.
  autosaves?: number;
  // bytes that all projects may use together.
  budget?: number;
}

export interface StoredRevision {
  meta: StoredRevisionMeta;
  rzdb: Uint8Array;
  // the working bytes as their difference from the original.
  working?: Uint8Array;
}

type RevisionOptions = {
  expectedHead?: string | null;
  analysisJobId?: string;
  runtimeKey?: string;
  derivedFrom?: RevisionOrigin;
  working?: WorkingBytes;
  loadBase?: string;
  // a line for each edit since the revision before.
  changes?: string[];
  attached?: AttachedFile[];
};

interface HistoryRow {
  meta: StoredRevisionMeta;
  // the path of its files without their extension.
  base: string;
}

const extensions = ['.json', '.rzdb', '.image'];
const automatic = (meta: StoredRevisionMeta) => !meta.pinned && meta.reason !== 'manual' && meta.reason !== 'open';

function filesOf(rzdb: Uint8Array) {
  try {
    const { files } = readRecord(rzdb);
    return files.length ? files.map(({ sha256 }) => sha256) : undefined;
  } catch {
    // a damaged state cannot be opened, so it needs no files.
    return undefined;
  }
}

function validId(id: string) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

// clients of this process queue before the lock between processes.
const writers = new Map<string, Promise<void>>();
async function serialize<T>(root: string, task: () => Promise<T>) {
  const key = path.resolve(root);
  const promise = (writers.get(key) ?? Promise.resolve()).then(() => withLibraryLock(key, task));
  const settled = promise.then(() => undefined, () => undefined);
  writers.set(key, settled);
  try {
    return await promise;
  } finally {
    if (writers.get(key) === settled) writers.delete(key);
  }
}

const revisionDamaged = () => new ToolError('damaged-project', 'This saved state is damaged. Go back to an earlier one: context_get lists them, context_restore_revision opens one.');
const contextDamaged = (id: string) => new ToolError('damaged-project', `The record ${id}.json of this project is damaged. Put a good copy of it back, or remove the project: context_delete takes "${id}.json" as its name.`);

const text = (value: unknown) => typeof value === 'string';
const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
const optional = (value: unknown, check: (value: any) => boolean) => value === undefined || check(value);
const list = (value: unknown, check: (row: any) => boolean) => optional(value, rows => Array.isArray(rows) && rows.every(check));

function isContext(row: any, id: string): row is StoredContext {
  return row?.id === id && text(row.name) && /^[a-f0-9]{64}$/.test(row.artifactHash) && [row.fileSize, row.updatedAt, row.analysisDepth].every(count) &&
    (row.currentRevisionId === null || validId(row.currentRevisionId)) && list(row.tags, text) && list(row.files, file => text(file?.sha256) && text(file.path) && count(file.size)) &&
    [row.notes, row.loadBase, row.ending, row.jobStage, row.editedFrom].every(value => optional(value, text)) &&
    optional(row.origin, origin => text(origin?.name) && text(origin.kind)) && optional(row.jobOwner, owner => count(owner?.pid));
}

const isRevision = (row: any): row is StoredRevisionMeta =>
  text(row?.id) && text(row.contextId) && text(row.reason) && count(row.createdAt) && optional(row.change, text) && list(row.files, text);

function missing(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

// a plain array. slice of a node buffer shares its memory instead of copying.
async function readBytes(file: string) {
  const { buffer, byteOffset, length } = await fs.readFile(file);
  return new Uint8Array(buffer, byteOffset, length);
}

const sizeOf = async (file: string) => (await fs.stat(file).catch(() => null))?.size ?? 0;

const gib = (size: number) => (size / 2 ** 30).toFixed(1) + ' GiB';

async function requireSpace(folder: string, size: number) {
  const { bavail, bsize } = await fs.statfs(folder);
  const free = bavail * bsize;
  if (size > free) throw new ToolError('storage-full', `The file needs ${gib(size)}, and the disk of ${await fs.realpath(folder)} has ${gib(free)} left.`);
}

// a copy that shares the blocks of the file. not every disk can do that.
const clone = (from: string, to: string) =>
  fs.copyFile(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE_FORCE).then(() => fs.chmod(to, 0o600)).then(() => true, () => false);

// a list is written as one file.
export type FileContents = Uint8Array | FileBytes | (Uint8Array | FileBytes)[];

export async function atomicWrite(destination: string, data: string | FileContents, replace = true) {
  const temporary = destination + '.' + randomUUID() + '.tmp';
  const stored = data instanceof FileBytes && data.source.path;
  const parts = Array.isArray(data) ? data : [data];
  try {
    const shared = stored && await clone(stored, temporary);
    if (!shared) {
      const large = parts.filter(part => part instanceof FileBytes);
      if (large.length) await requireSpace(path.dirname(destination), large.reduce((sum, { size }) => sum + size, 0));
    }
    if (stored && !shared) await fs.copyFile(stored, temporary, constants.COPYFILE_EXCL);
    const file = await fs.open(temporary, stored ? 'r+' : 'wx', 0o600);
    try {
      if (!stored) {
        for (const part of parts) {
          if (!(part instanceof FileBytes)) await file.writeFile(part);
          else for (let at = 0; at < part.size; at += CHUNK) await file.writeFile(part.slice(at, at + CHUNK));
        }
      } else {
        const { kept, blocks } = data.changes();
        await file.truncate(kept);
        await file.truncate(data.size);
        for (const [index, block] of blocks) {
          for (let done = 0; done < block.length;) done += (await file.write(block, done, block.length - done, index * BLOCK + done)).bytesWritten;
        }
      }
      await file.sync();
    } finally {
      await file.close();
    }
    if (replace) await move(temporary, destination);
    // not every disk gives a file a second name.
    else await fs.link(temporary, destination).catch(() => fs.copyFile(temporary, destination, constants.COPYFILE_EXCL));
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

export function defaultRoot(): string {
  return process.env.RZWEB_CONTEXT_DIR || path.join(os.homedir(), '.rzweb', 'contexts');
}

export class DiskContextStore {
  readonly autosaves: number;
  readonly budget: number | undefined;
  // owners of the revisions that earlier releases put into one shared folder.
  private readonly shared = new Map<string, string>();
  // large originals stay open.
  private readonly opened = new Map<string, DiskSource>();
  private readonly hashes = new WeakMap<ByteSource, string>();
  // hears how far a large original is read again after its date has changed, and can end it.
  reading: (done: number, size: number) => Promise<void> = async () => {};

  constructor(protected readonly root = defaultRoot(), { autosaves = 10, budget }: StoreLimits = {}) {
    if (!Number.isInteger(autosaves) || autosaves < 1 || autosaves > 100) throw new Error('Keep 1 to 100 autosaves.');
    if (budget !== undefined && !(Number.isSafeInteger(budget) && budget > 0)) throw new Error('Invalid storage limit.');
    this.autosaves = autosaves;
    this.budget = budget;
  }

  private artifactsDir(): string {
    return path.join(this.root, 'artifacts');
  }

  private contextsDir(): string {
    return path.join(this.root, 'contexts');
  }

  private revisionsDir(): string {
    return path.join(this.root, 'revisions');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.artifactsDir(), { recursive: true, mode: 0o700 });
    await fs.mkdir(this.contextsDir(), { recursive: true, mode: 0o700 });
    await fs.mkdir(this.revisionsDir(), { recursive: true, mode: 0o700 });
  }

  async hashBytes(data: Uint8Array): Promise<string> {
    return createHash('sha256').update(data).digest('hex');
  }

  protected artifactPath(hash: string) {
    return path.join(this.artifactsDir(), hash);
  }

  // how the files of the library lie on the disk.
  protected read(file: string): Promise<Uint8Array> {
    return readBytes(file);
  }

  protected write(file: string, data: string | Uint8Array | FileBytes): Promise<void> {
    return atomicWrite(file, data);
  }

  private async readIfPresent(file: string) {
    try {
      return await this.read(file);
    } catch (error) {
      if (missing(error)) return undefined;
      throw error;
    }
  }

  private async record<T>(file: string, check: (row: any) => row is T, damaged: () => ToolError): Promise<T> {
    const saved = new TextDecoder().decode(await this.read(file));
    let row: unknown;
    try { row = JSON.parse(saved); } catch { throw damaged(); }
    if (!check(row)) throw damaged();
    return row;
  }

  // gives a file of the disk and its hash to a task that may make a project of it. a large one is copied into the
  // library first, and the copy goes away again when no project took it. step can throw to stop.
  async importFile<T>(
    file: string, part: ImportPart, step: (done: number) => Promise<void>, use: (data: FileBytes, hash: string) => Promise<T>, opened?: (fd: number) => void,
  ): Promise<T> {
    if (!opened || 'unpack' in part) return this.importFrom(file, path.basename(file), part, step, use);
    const source = await fs.open(file);
    try {
      opened(source.fd);
      // the file that was opened, whatever its path leads to meanwhile.
      return await this.importFrom('/proc/self/fd/' + source.fd, path.basename(file), part, step, use);
    } finally {
      await source.close();
    }
  }

  private async importFrom<T>(
    file: string, name: string, part: ImportPart, step: (done: number) => Promise<void>, use: (data: FileBytes, hash: string) => Promise<T>,
  ): Promise<T> {
    const { size } = part;
    const packed = 'unpack' in part;
    const read = async function* (from: string) {
      let done = 0;
      const chunks = packed ? part.unpack() : createReadStream(from, { start: part.offset, end: part.offset + part.size - 1, highWaterMark: 1 << 20 });
      for await (const chunk of chunks as Iterable<Uint8Array>) {
        // a decoder gives nothing now and then, so that it can be stopped.
        if (chunk.length) yield chunk;
        await step(done += chunk.length);
      }
      if (size !== undefined && done !== size) throw fileGone(name);
    };
    if (size !== undefined && size <= wholeFileBytes) {
      const data = new Uint8Array(size);
      let at = 0;
      for await (const chunk of read(file)) {
        data.set(chunk, at);
        at += chunk.length;
      }
      return use(FileBytes.of(data), await this.hashBytes(data));
    }
    await this.init();
    await this.removeStrayCopies();
    const { pid, started, host } = await currentProcess();
    const copy = this.artifactPath([randomUUID(), pid, started, host].join('.') + '.import');
    try {
      const hash = createHash('sha256');
      const whole = !packed && !part.offset && size === (await fs.stat(file)).size;
      if (whole && await clone(file, copy)) {
        for await (const chunk of read(copy)) hash.update(chunk);
      } else {
        await requireSpace(this.root, size ?? 0);
        const target = await fs.open(copy, 'wx', 0o600);
        try {
          let checked = 0;
          let done = 0;
          for await (const chunk of read(file)) {
            hash.update(chunk);
            await target.writeFile(chunk);
            done += chunk.length;
            if (size !== undefined || done - checked < 1 << 28) continue;
            await requireSpace(this.root, 1 << 28);
            checked = done;
          }
          await target.sync();
        } finally {
          await target.close();
        }
      }
      const digest = hash.digest('hex');
      const known = await this.getArtifact(digest).catch(nullIfDamaged);
      if (known) {
        await fs.rm(copy, { force: true });
        return await use(known.data, digest);
      }
      if ((await fs.stat(copy)).size <= wholeFileBytes) return await use(FileBytes.of(await readBytes(copy)), digest);
      const source = diskSource(copy);
      this.hashes.set(source, digest);
      return await use(new FileBytes(source), digest);
    } finally {
      await fs.rm(copy, { force: true });
    }
  }

  // what a crash in the middle of an import left behind.
  private async removeStrayCopies() {
    for (const name of await fs.readdir(this.artifactsDir())) {
      const [, pid, started, host] = /^[0-9a-f-]{36}\.(\d+)\.(\d*)\.(.*)\.import$/.exec(name) ?? [];
      if (!pid) continue;
      const file = this.artifactPath(name);
      // a copy that is still being made was changed a moment ago.
      const old = Date.now() - ((await fs.stat(file).catch(() => null))?.mtimeMs ?? 0) > 86400000;
      if (old || await stopped({ pid: Number(pid), host, started: started || undefined })) await fs.rm(file, { force: true });
    }
  }

  async putArtifact(fileName: string, data: FileBytes): Promise<StoredArtifactMeta> {
    await this.init();
    const { source } = data;
    const hash = this.hashes.get(source) ?? await this.hashBytes(data.whole());
    // a file that comes again replaces its damaged copy.
    const existing = await this.getArtifact(hash).catch(nullIfDamaged);
    if (existing) return existing.meta;
    const meta: StoredArtifactMeta = { hash, fileName, fileSize: data.size };
    const file = this.artifactPath(hash);
    if (source.path) {
      await move(source.path, file);
      meta.modified = (await fs.stat(file)).mtimeMs;
      this.opened.set(hash, Object.assign(source, { path: file }) as DiskSource);
    } else await this.write(file, data);
    await this.write(file + '.json', JSON.stringify(meta));
    return meta;
  }

  async getArtifact(hash: string): Promise<{ meta: StoredArtifactMeta; data: FileBytes } | null> {
    if (!/^[a-f0-9]{64}$/.test(hash)) return null;
    const file = this.artifactPath(hash);
    try {
      const meta = await this.record(file + '.json', (row): row is StoredArtifactMeta => text(row?.hash) && count(row.fileSize), fileDamaged);
      const data = meta.fileSize > wholeFileBytes ? await this.openLarge(file, meta) : FileBytes.of(await this.read(file));
      if (meta.hash !== hash || meta.fileSize !== data.size || (data.source.data && await this.hashBytes(data.source.data) !== hash)) throw fileDamaged();
      return { meta, data };
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
  }

  protected async openLarge(file: string, meta: StoredArtifactMeta) {
    const { hash } = meta;
    const { mtimeMs, size } = await fs.stat(file);
    if (size !== meta.fileSize) throw fileDamaged();
    if (mtimeMs !== meta.modified) {
      const digest = createHash('sha256');
      let done = 0;
      for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 }) as AsyncIterable<Uint8Array>) {
        digest.update(chunk);
        await this.reading(done += chunk.length, size);
      }
      if (digest.digest('hex') !== hash) throw fileDamaged();
      await this.write(file + '.json', JSON.stringify({ ...meta, modified: mtimeMs }));
    }
    const opened = this.opened.get(hash);
    const source = opened?.modified === mtimeMs ? opened : diskSource(file);
    this.opened.set(hash, source);
    this.hashes.set(source, hash);
    return new FileBytes(source);
  }

  async hasArtifact(hash: string) {
    return Promise.all(['', '.json'].map(ending => fs.access(this.artifactPath(hash) + ending))).then(() => true, () => false);
  }

  async createContext(params: {
    target?: StoredContext['target'];
    analysisKey?: string;
    achievedDepth?: number;
    name: string;
    ending?: string;
    data: Uint8Array | FileBytes;
    analysisDepth?: number;
    rzdb?: Uint8Array;
    working?: WorkingBytes;
    loadBase?: string;
    options?: StoredContext['options'];
    id?: string;
    editedFrom?: string;
    origin?: ProjectOrigin;
    files?: ProjectFile[];
    work?: OwnWork;
    attached?: AttachedFile[];
    notes?: string;
    tags?: string[];
    extras?: Uint8Array;
    log?: LogEntry[];
    derivedFrom?: RevisionOrigin;
    runtimeKey?: string;
  }): Promise<StoredContext> {
    return serialize(this.root, async () => {
      if (params.id !== undefined && (!validId(params.id) || await this.get(params.id)))
        throw new Error('Invalid or duplicate project identifier.');
      const artifact = await this.putArtifact(params.name, params.data instanceof FileBytes ? params.data : FileBytes.of(params.data));
      const now = Date.now();
      const ctx: StoredContext = {
        id: params.id ?? randomUUID(),
        name: projectName(params.name),
        ending: params.ending,
        target: params.target,
        analysisKey: params.analysisKey,
        achievedDepth: params.achievedDepth ?? 0,
        artifactHash: artifact.hash,
        loadBase: params.loadBase,
        options: params.options,
        editedFrom: params.editedFrom,
        origin: params.origin && { ...params.origin, name: projectName(params.origin.name) },
        files: params.rzdb?.length ? undefined : params.files,
        work: params.rzdb?.length ? undefined : params.work,
        notes: params.notes,
        tags: params.tags,
        fileSize: artifact.fileSize,
        currentRevisionId: null,
        job: 'idle',
        analysisDepth: params.analysisDepth ?? 2,
        createdAt: now,
        updatedAt: now,
      };
      if (params.extras) await this.write(this.extrasPath(ctx.id), params.extras);
      if (params.log?.length) await this.writeLog(ctx.id, params.log);
      if (!params.rzdb?.length) {
        for (const { name, data } of params.attached ?? []) await this.putArtifact(name, FileBytes.of(data));
        await this.writeContext(ctx);
        return ctx;
      }
      // an imported context appears once its first revision is written.
      const head = await this.saveRevision(ctx, params.rzdb, 'open', undefined, undefined, params);
      return { ...ctx, currentRevisionId: head.id, updatedAt: head.createdAt };
    });
  }

  private extrasPath(id: string) {
    return path.join(this.contextsDir(), id + '.extras');
  }

  getExtras(id: string): Promise<Uint8Array | undefined> {
    return this.readIfPresent(this.extrasPath(id));
  }

  async updateExtras(id: string, change: (workspace: Workspace) => Workspace) {
    await serialize(this.root, async () => {
      const ctx = await this.get(id);
      if (!ctx) throw new ToolError('not-found', 'Project no longer exists.');
      await this.changeExtras(ctx, change);
    });
  }

  private async changeExtras({ id, artifactHash }: StoredContext, change: (workspace: Workspace) => Workspace) {
    const original = await this.getArtifact(artifactHash);
    if (!original) throw new ToolError('not-found', 'The original file of this project is no longer stored.');
    const next = encodeExtras(change(await this.readExtras(id, original.data)), original.data);
    if (next) await this.write(this.extrasPath(id), next);
    else await fs.rm(this.extrasPath(id), { force: true });
  }

  async getMarks(id: string) {
    return readMarks(await this.getExtras(id));
  }

  async readExtras(id: string, original: FileBytes): Promise<Workspace> {
    const extras = await this.getExtras(id);
    return extras ? decodeExtras({ extras }, original) : {};
  }

  private logPath(id: string) {
    return path.join(this.contextsDir(), id + '.log');
  }

  // what each edit did, the oldest first.
  async getLog(id: string): Promise<LogEntry[]> {
    const saved = await this.readIfPresent(this.logPath(id));
    if (!saved) return [];
    let log: unknown = null;
    try { log = JSON.parse(new TextDecoder().decode(saved)); } catch { /* soundLog says that lines are lost */ }
    return soundLog(log);
  }

  private writeLog(id: string, log: LogEntry[]) {
    return this.write(this.logPath(id), JSON.stringify(log));
  }

  async list() {
    await this.init();
    const contexts: StoredContext[] = [];
    const unreadable: string[] = [];
    for (const name of await fs.readdir(this.contextsDir())) {
      if (!name.endsWith('.json')) continue;
      try {
        const ctx = await this.get(name.replace(/\.json$/, ''));
        if (ctx) contexts.push(ctx);
      } catch { unreadable.push(name); }
    }
    return { contexts: contexts.sort((a, b) => b.updatedAt - a.updatedAt), unreadable };
  }

  async get(id: string): Promise<StoredContext | null> {
    if (!validId(id)) return null;
    try {
      const context = await this.record(path.join(this.contextsDir(), `${id}.json`), (row): row is StoredContext => isContext(row, id), () => contextDamaged(id));
      if (context.job === 'analyzing' && (!context.jobOwner || await stopped(context.jobOwner))) context.job = 'interrupted';
      return context;
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
  }

  async update(id: string, { bookmarks, searches, ...patch }: Partial<Pick<StoredContext, 'name' | 'notes' | 'tags' | 'pinned' | 'archived'>> & MarkChanges): Promise<StoredContext> {
    return serialize(this.root, async () => {
      const ctx = await this.get(id);
      if (!ctx) throw new ToolError('not-found', 'Project no longer exists.');
      if (bookmarks || searches) await this.changeExtras(ctx, workspace => ({ ...workspace, ...changeMarks(workspace, { bookmarks, searches }) }));
      const next = { ...ctx, ...patch, name: projectName(patch.name ?? ctx.name) };
      await this.writeContext(next);
      return next;
    });
  }

  async recordAnalysisJob(id: string, jobId: string, status: JobStatus, analysisDepth?: number, jobStage?: string) {
    return serialize(this.root, async () => {
      const context = await this.get(id);
      if (!context || (status !== 'analyzing' && context.analysisJobId !== jobId)) return false;
      const running = status === 'analyzing';
      await this.writeContext({
        ...context, job: status, analysisJobId: running ? jobId : undefined,
        jobOwner: running ? await currentProcess() : undefined, jobStage: status === 'idle' ? undefined : jobStage ?? context.jobStage,
        analysisDepth: analysisDepth ?? context.analysisDepth, updatedAt: Math.max(context.updatedAt + 1, Date.now()),
      });
      return true;
    });
  }

  async delete(id: string): Promise<void> {
    await serialize(this.root, async () => {
      const found = await this.get(id).then(ctx => ({ ctx }), nullIfDamaged);
      if (found && !found.ctx) return;
      const ctx = found?.ctx;
      if (ctx?.job === 'analyzing') throw new ToolError('busy', 'This project is being analyzed.');
      // a damaged record does not tell its files, so all are looked through.
      const names = ctx ? (await this.filesOf(ctx)).map(this.artifactName) : (await fs.readdir(this.artifactsDir())).filter(name => !name.includes('.'));
      for (const { base } of await this.history(id)) await this.removeRevision(base);
      await fs.rm(path.join(this.revisionsDir(), id), { recursive: true, force: true });
      await fs.rm(path.join(this.contextsDir(), `${id}.json`), { force: true });
      await fs.rm(this.extrasPath(id), { force: true });
      await fs.rm(this.logPath(id), { force: true });
      await this.dropFiles(names);
    });
  }

  // the hashes of the program and of every attached file.
  private async filesOf(ctx: StoredContext) {
    const listed = (ctx.files ?? []).map(({ sha256 }) => sha256);
    return [ctx.artifactHash, ...listed, ...(await this.history(ctx.id)).flatMap(({ meta }) => meta.files ?? [])];
  }

  private readonly artifactName = (hash: string) => path.basename(this.artifactPath(hash));

  private dropUnneeded(hashes: string[]) {
    return this.dropFiles(hashes.map(this.artifactName));
  }

  private async dropFiles(names: string[]) {
    if (!names.length) return;
    const { contexts, unreadable } = await this.list();
    // an unreadable project may still need them.
    if (unreadable.length) return;
    const needed = new Set((await Promise.all(contexts.map(ctx => this.filesOf(ctx)))).flat().map(this.artifactName));
    for (const name of new Set(names)) {
      if (needed.has(name)) continue;
      this.opened.delete(name);
      for (const ending of ['', '.json']) await fs.rm(path.join(this.artifactsDir(), name + ending), { force: true });
    }
  }

  async commitRevision(
    contextId: string, rzdb: Uint8Array, reason: RevisionReason, achievedDepth?: number,
    analysisKey?: string, options: RevisionOptions = {},
  ): Promise<StoredRevisionMeta | null> {
    return serialize(this.root, async () => {
      const ctx = await this.get(contextId);
      if (!ctx || !rzdb.length) return null;
      if (options.analysisJobId !== undefined && ctx.analysisJobId !== options.analysisJobId)
        throw new ToolError('conflict', 'A newer analysis job replaced this job.');
      if (options.expectedHead !== undefined && ctx.currentRevisionId !== options.expectedHead)
        throw new ToolError('conflict', 'The project was changed by another client in between. Repeat the call to work on its present state.');
      return this.saveRevision(ctx, rzdb, reason, achievedDepth, analysisKey, options);
    });
  }

  private async saveRevision(
    ctx: StoredContext, rzdb: Uint8Array, reason: RevisionReason, achievedDepth: number | undefined,
    analysisKey: string | undefined, options: RevisionOptions,
  ): Promise<StoredRevisionMeta> {
    const contextId = ctx.id;
    const database = Uint8Array.from(rzdb);
    const { working } = options;
    const original = working && (await this.getArtifact(ctx.artifactHash))?.data;
    if (working && !original) throw new ToolError('damaged-project', 'The original file of this project is missing.');
    const image = working?.image;
    const packed = image && packImage(ctx.artifactHash, original!, image);
    const difference = working && encodeExtras({ original: packed, edits: working.edits }, original!);
    const meta: StoredRevisionMeta = {
      id: randomUUID(),
      contextId,
      parentId: ctx.currentRevisionId,
      analysisKey: achievedDepth === undefined ? ctx.analysisKey : analysisKey,
      achievedDepth: achievedDepth ?? ctx.achievedDepth ?? 0,
      reason,
      change: summarize(options.changes),
      files: filesOf(database),
      createdAt: Math.max(Date.now(), ctx.updatedAt + 1),
      identity: {
        format: isLarge({ size: ctx.fileSize }, image ?? { size: 0 }) ? 3 : 2,
        originalHash: ctx.artifactHash, workingHash: await imageHash(ctx.artifactHash, packed, image),
        workingBytes: image?.size ?? ctx.fileSize,
        databaseHash: await this.hashBytes(database), databaseBytes: database.length,
        runtimeKey: options.runtimeKey, derivedFrom: options.derivedFrom,
      },
    };
    const base = path.join(this.revisionsDir(), contextId, meta.id);
    const log = options.changes?.length ? await this.getLog(contextId) : undefined;
    try {
      for (const { name, data } of options.attached ?? []) await this.putArtifact(name, FileBytes.of(data));
      await fs.mkdir(path.dirname(base), { recursive: true, mode: 0o700 });
      await this.write(base + '.rzdb', database);
      if (difference) await this.write(base + '.image', difference);
      await this.write(base + '.json', JSON.stringify(meta));
      if (log) await this.writeLog(contextId, extendLog(log, options.changes, meta.createdAt));
      const job = options.analysisJobId === undefined ? {} : {
        job: 'idle' as const, analysisJobId: undefined, jobOwner: undefined, jobStage: undefined,
      };
      await this.writeContext({
        ...ctx, ...job, currentRevisionId: meta.id, analysisKey: meta.analysisKey, loadBase: options.loadBase, files: undefined, work: undefined,
        achievedDepth: meta.achievedDepth, updatedAt: meta.createdAt,
      });
    } catch (error) {
      await this.removeRevision(base).catch(() => undefined);
      if (log) await this.writeLog(contextId, log).catch(() => undefined);
      await this.dropUnneeded(options.attached?.length ? meta.files ?? [] : []).catch(() => undefined);
      throw error;
    }
    // a failure here cannot undo a committed head. snapshots made by hand are pinned.
    try {
      const old = await this.autosavesOf(contextId, meta.id);
      await this.removeRevisions(old.slice(this.autosaves - Number(automatic(meta))));
      if (this.budget !== undefined) await this.enforceBudget(this.budget);
    } catch (error) { console.warn('Revision cleanup deferred', error); }
    return meta;
  }

  // what can go without a question, the newest first.
  private async autosavesOf(contextId: string, head: string | null) {
    const history = await this.history(contextId);
    const untouched = untouchedAnalysis(history.map(row => row.meta));
    return history.filter(({ meta }) => meta.id !== head && meta.id !== untouched && automatic(meta));
  }

  // the oldest automatic revisions of all projects go first. heads stay.
  private async enforceBudget(budget: number) {
    const { contexts, unreadable } = await this.list();
    if (unreadable.length) return;
    let { total } = await this.usage();
    const old: Array<HistoryRow> = [];
    for (const { id, currentRevisionId } of contexts) old.push(...await this.autosavesOf(id, currentRevisionId));
    old.sort((a, b) => a.meta.createdAt - b.meta.createdAt);
    const surplus: Array<HistoryRow> = [];
    for (const row of old) {
      if (total <= budget) break;
      total -= await this.revisionBytes(row.base);
      surplus.push(row);
    }
    await this.removeRevisions(surplus);
  }

  private async removeRevisions(rows: Array<HistoryRow>) {
    for (const { base } of rows) await this.removeRevision(base);
    await this.dropUnneeded(rows.flatMap(({ meta }) => meta.files ?? []));
  }

  private async revisionBytes(base: string) {
    return (await Promise.all(extensions.map(extension => sizeOf(base + extension)))).reduce((sum, size) => sum + size, 0);
  }

  private async removeRevision(base: string) {
    // without its record a revision is gone. a crash in between leaves only unused files.
    for (const extension of extensions) await fs.rm(base + extension, { force: true });
  }

  async usage() {
    const { contexts } = await this.list();
    let originals = 0;
    const hashes = (await Promise.all(contexts.map(ctx => this.filesOf(ctx)))).flat();
    for (const hash of new Set(hashes)) originals += await sizeOf(this.artifactPath(hash));
    const projects = [];
    for (const { id, name, fileSize, pinned, archived, updatedAt } of contexts) {
      const rows = await this.history(id);
      let bytes = await sizeOf(this.extrasPath(id)) + await sizeOf(this.logPath(id));
      for (const { base } of rows) bytes += await this.revisionBytes(base);
      projects.push({ context_id: id, name, original_bytes: fileSize, revision_bytes: bytes, revisions: rows.length, pinned, archived, updatedAt });
    }
    const revisions = projects.reduce((sum, row) => sum + row.revision_bytes, 0);
    const total = originals + revisions;
    return {
      total, originals, revisions, limit: this.budget ?? null,
      excess: this.budget === undefined ? 0 : Math.max(0, total - this.budget),
      projects: projects.sort((a, b) => b.revision_bytes + b.original_bytes - a.revision_bytes - a.original_bytes),
    };
  }

  // each project has its own folder. earlier releases kept all revisions in one.
  private async history(contextId: string): Promise<HistoryRow[]> {
    const rows: HistoryRow[] = [];
    if (!validId(contextId)) return rows;
    const all = this.revisionsDir();
    const own = path.join(all, contextId);
    for (const folder of [own, all]) {
      const names = await fs.readdir(folder).catch(() => []);
      for (const name of names) {
        if (!name.endsWith('.json') || (folder === all && (this.shared.get(name) ?? contextId) !== contextId)) continue;
        try {
          const meta = await this.record(path.join(folder, name), isRevision, revisionDamaged);
          if (folder === all) this.shared.set(name, meta.contextId);
          if (meta.contextId === contextId && name === meta.id + '.json') rows.push({ meta, base: path.join(folder, meta.id) });
        } catch { /* ignore */ }
      }
    }
    return rows.sort((a, b) => b.meta.createdAt - a.meta.createdAt);
  }

  async listRevisions(contextId: string): Promise<StoredRevisionMeta[]> {
    return (await this.history(contextId)).map(row => row.meta);
  }

  async getRevision(contextId: string, id: string): Promise<StoredRevision | null> {
    const ctx = await this.get(contextId);
    if (!ctx || !validId(id)) return null;
    for (const folder of [path.join(this.revisionsDir(), contextId), this.revisionsDir()]) {
      const base = path.join(folder, id);
      const meta = await this.record(base + '.json', isRevision, revisionDamaged).catch(error => {
        if (missing(error)) return null;
        throw error;
      });
      if (!meta) continue;
      if (meta.id !== id || meta.contextId !== contextId) throw new ToolError('damaged-project', 'Revision owner mismatch.');
      const rzdb = await this.readIfPresent(base + '.rzdb');
      if (!rzdb?.length) return null;
      const working = await this.readIfPresent(base + '.image');
      const { workingHash = ctx.artifactHash, workingBytes = ctx.fileSize } = (working && meta.identity) ?? {};
      checkRevision(meta.identity, ctx.artifactHash, workingHash, await this.hashBytes(rzdb), workingBytes, rzdb.length);
      return { meta, rzdb, working };
    }
    return null;
  }

  async getHead(ctx: StoredContext): Promise<StoredRevision | null> {
    if (!ctx.currentRevisionId) return null;
    const head = await this.getRevision(ctx.id, ctx.currentRevisionId);
    if (!head) throw new Error('Missing project revision.');
    return head;
  }

  async getCurrentRzdb(contextId: string): Promise<Uint8Array | null> {
    const ctx = await this.get(contextId);
    return ctx && ((await this.getHead(ctx))?.rzdb ?? null);
  }

  async pinRevision(contextId: string, revisionId: string, pinned: boolean) {
    return serialize(this.root, async () => {
      const item = (await this.history(contextId)).find((row) => row.meta.id === revisionId);
      if (!item) throw new ToolError('not-found', 'This version of the project is not saved any more.');
      const updated = { ...item.meta, pinned };
      await this.write(item.base + '.json', JSON.stringify(updated));
      return updated;
    });
  }

  private async openRevision(ctx: StoredContext, revisionId: string) {
    const [artifact, revision] = [await this.getArtifact(ctx.artifactHash), await this.getRevision(ctx.id, revisionId)];
    return artifact && revision && { ...revision, working: revision.working && await readWorking(revision, artifact.data) };
  }

  async restoreRevision(contextId: string, revisionId: string): Promise<StoredRevisionMeta | null> {
    const ctx = await this.get(contextId);
    const revision = ctx && await this.openRevision(ctx, revisionId);
    if (!revision) return null;
    const { rzdb, meta, working } = revision;
    return this.commitRevision(contextId, rzdb, 'restore', meta.achievedDepth ?? 0, meta.analysisKey, {
      expectedHead: ctx.currentRevisionId, derivedFrom: { kind: 'restore', contextId, revisionId }, changes: [restoreChange(meta)],
      runtimeKey: meta.identity?.runtimeKey, working, loadBase: ctx.target ? undefined : projectBase(rzdb),
    });
  }

  async fork(sourceId: string, name?: string, revisionId?: string): Promise<StoredContext | null> {
    const source = await this.get(sourceId);
    const artifact = source ? await this.getArtifact(source.artifactHash) : null;
    if (!source || !artifact) return null;
    const selected = revisionId ?? source.currentRevisionId;
    if (selected && !(await this.history(sourceId)).some(row => row.meta.id === selected)) {
      throw new ToolError('not-found', 'Missing or unrelated project revision.');
    }
    const revision = selected ? await this.openRevision(source, selected) : null;
    if (selected && !revision) throw new Error('Missing project revision.');
    return this.createContext({
      name: name ?? source.name + ' (fork)',
      ending: source.ending,
      data: artifact.data,
      editedFrom: source.editedFrom,
      origin: { kind: 'fork', name: source.name },
      files: source.files,
      work: source.work,
      notes: source.notes,
      tags: source.tags,
      extras: await this.getExtras(sourceId),
      log: revision ? (await this.getLog(sourceId)).filter(({ at }) => at <= revision.meta.createdAt) : undefined,
      analysisDepth: source.analysisDepth,
      target: source.target,
      options: source.options,
      loadBase: !revision || selected === source.currentRevisionId || source.target ? source.loadBase : projectBase(revision.rzdb),
      analysisKey: revision?.meta.analysisKey,
      achievedDepth: revision?.meta.achievedDepth ?? 0,
      rzdb: revision?.rzdb,
      working: revision?.working,
      derivedFrom: selected ? { kind: 'fork', contextId: source.id, revisionId: selected } : undefined,
      runtimeKey: revision?.meta.identity?.runtimeKey,
    });
  }

  private async writeContext(ctx: StoredContext): Promise<void> {
    await this.init();
    await this.write(path.join(this.contextsDir(), `${ctx.id}.json`), JSON.stringify(ctx, null, 2));
  }
}

export { MAGIC, encodeProjectBundle as encodeBundle, decodeProjectBundle as decodeBundle } from './projectBundle.js';
