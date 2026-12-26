import { commandChange } from '../../../mcp/src/changeLog';
import { requireComplete, withReason } from '../../../mcp/src/command';
import { emptyRecord } from '../../../mcp/src/analysisRecord';
import { FileBytes } from '../../../mcp/src/fileBytes';
import type { EditSnapshot } from '../../../mcp/src/editHistory';
import type { MapChanges } from '../../../mcp/src/fileMaps';
import { endingOf } from '../../../mcp/src/names';
import { engineFacts, type DataFile } from '../../../mcp/src/referenceData';
import { failure } from '../../../mcp/src/reply';
import { reportBytes } from '../../../mcp/src/records';
import { projectBase } from '../../../mcp/src/revision';
import type { JobStatus, StoredContext, StoredRevisionMeta } from '../../../mcp/src/store';
import { describeTool, readArguments, refuseCall } from '../../../mcp/src/toolCall';
import { ToolError, type ErrorCode } from '../../../mcp/src/toolError';
import { tabTable } from '../../../mcp/src/tabTable';
import type { Platform, ToolEngine, ToolStore } from '../../../mcp/src/tools';
import type { HeldRevision } from '../../../mcp/src/workingBytes';
import type { RzwebContext } from '../context/types';
import { toBlob } from './blobSource';
import { parseNativeJson } from './nativeJson';
import { differing, look, tried } from './toolChange';
import type { SaveIssue } from './rizinProtocol';
import { atOnce, type Aside, type Changed, type StartTabTools, type ToolHost } from './toolHost';

// the engine of the tab for the tools. closing it only marks the core, because the page goes on with it.
export class TabEngine implements ToolEngine {
  reportLimit = 128 * 1024 * 1024;
  lostMaps: string[] = [];
  reading: ToolEngine['reading'] = () => {};
  onlyReads = false;
  private stopped = false;
  private closed = false;
  // the image and the project that the tools have seen last.
  private seen: FileBytes | null;
  held: Uint8Array | null = null;
  // the last good state while a call can change the core.
  private safe: { project: Uint8Array; image: FileBytes; loadBase?: string; edits?: EditSnapshot } | null = null;
  private base?: string;

  constructor(private readonly host: ToolHost, readonly contextId: () => string) {
    this.seen = host.image;
  }

  stopRequested = () => this.stopped ||= this.host.stopRequested();

  async begin(changes: boolean) {
    this.stopped = this.closed = false;
    this.base = this.host.loadBase;
    this.host.readPlain(true);
    if (!changes) return;
    await this.host.settle();
    const project = this.host.save();
    if (!project) throw new ToolError('edit-failed', 'Could not save rollback data.');
    this.keep(project);
  }

  // puts the core back when a call left it half changed.
  end() {
    const { closed, safe } = this;
    this.safe = null;
    if (closed) {
      this.closed = false;
      this.seen = null;
      if (safe) this.host.open(safe.project, safe.image, safe.loadBase, safe.edits);
    }
    this.host.readPlain(false);
  }

  // a stopped analysis saves its finished steps, not what the core holds.
  resume(project: Uint8Array) {
    if (this.closed) this.applyProject(project);
    this.closed = false;
  }

  keep(project: Uint8Array) {
    const { image, loadBase, edits } = this.host;
    this.safe = { project, image, loadBase, edits };
  }

  get runtimeKey() { return this.host.runtimeKey; }
  get loadBase() { return this.host.loadBase; }
  get ownBase() { return this.host.ownBase; }
  get pdb() { return this.host.pdb; }
  get commandFiles() { return this.host.commandFiles; }
  get settingScope() { return this.host.settingScope; }
  get record() { return this.closed ? emptyRecord() : this.host.record; }
  set record(record) { if (!this.closed) this.host.record = record; }
  // the page can have changed bytes since the last call.
  get currentContextId() { return !this.closed && this.seen === this.host.image ? this.contextId() : null; }

  profile() {
    const { manifest, profile } = this.host.runtime;
    return { installed: true, loaded: true, pinned: Boolean(profile?.build), build: profile?.build, ...manifest && engineFacts(manifest) };
  }

  async openContext(id: string, image: FileBytes, { rzdb, files = [] }: Parameters<ToolEngine['openContext']>[2] = {}) {
    if (id !== this.contextId()) throw new ToolError('unsupported', 'A tab works on its own project only.');
    if (!rzdb?.length) this.host.openFresh(files);
    else if (rzdb !== this.held || this.closed || image !== this.host.image) {
      // those of another revision come when it is saved.
      const edits = [this.safe, this.host].find(state => state?.image === image)?.edits;
      this.host.open(rzdb, image, projectBase(rzdb), edits);
    }
    this.held = null;
    this.closed = false;
    this.seen = this.host.image;
  }

  close() {
    this.closed = true;
  }

  commandResult(command: string, call: 'command' | 'query' = 'command', limit = 16 * 1024 * 1024) {
    if (this.closed) throw new Error('The file is not open any more.');
    const report = this.host.run(command, call, limit);
    this.stopped ||= report.interrupted;
    return report;
  }

  readReport(command: string) {
    const report = this.commandResult(command, 'query', reportBytes(command, this.reportLimit));
    if (report.interrupted) throw new Error('Stopped.');
    return withReason(report);
  }

  cmd(command: string) {
    return requireComplete(this.readReport(command));
  }

  cmdj(command: string) {
    const out = this.cmd(command).trim();
    return out ? parseNativeJson(out) : null;
  }

  commandCatalog() {
    return this.host.catalog();
  }

  saveRzdb() {
    return this.closed ? null : this.host.save();
  }

  // the page can have changed the project since the last call.
  savedRzdb() {
    return this.saveRzdb();
  }

  applyProject(project: Uint8Array) {
    const { image, loadBase, edits } = this.host;
    this.host.open(project, image, loadBase, edits);
  }

  editFile(command: string, before: FileBytes) {
    const report = this.host.editBytes(command);
    this.stopped ||= report.interrupted;
    this.seen = this.host.image;
    return { report, image: this.seen === before ? undefined : this.seen };
  }

  // saving the project follows it as well, so this compares with the start of the call.
  followBase() {
    this.host.followBase();
    const moved = this.host.loadBase !== this.base;
    this.base = this.host.loadBase;
    return moved;
  }

  showMaps(maps?: MapChanges) {
    this.host.showMaps(maps);
  }

  importTypes(data: Uint8Array) {
    if (!this.host.runtime.hasHeaderImport) throw new ToolError('unsupported', 'This engine cannot check C declarations. Install a newer one to import them.');
    this.withFiles([{ path: 'types.h', data }], folder => { this.cmd('to ' + folder + '/types.h'); });
  }

  withFiles<Result>(files: readonly DataFile[], use: (folder: string) => Result) {
    return this.host.withFiles(files, use);
  }
}

const elsewhere = async (): Promise<never> => {
  throw new ToolError('unsupported', 'This is not possible in a tab.');
};
const issueCodes: Record<SaveIssue['kind'], ErrorCode> = { conflict: 'conflict', quota: 'storage-full', missing: 'not-found', storage: 'failed' };

// the project of the tab for the tools, as the page has it now and not as it was last saved.
export class TabStore implements ToolStore {
  reading: ToolStore['reading'] = async () => {};
  readonly autosaves = 0;
  // nothing is saved, only told.
  dry = false;
  // what the running call changed.
  changed?: string;
  readonly budget = undefined;
  readonly delete = elsewhere;
  readonly usage = elsewhere;
  readonly createContext = elsewhere;
  readonly fork = elsewhere;
  readonly importFile = elsewhere;
  readonly hashBytes = elsewhere;
  readonly putArtifact = elsewhere;
  private readonly privateId = crypto.randomUUID();
  private readonly opened = Date.now();
  readonly engine: TabEngine;

  constructor(private readonly host: ToolHost) {
    this.engine = new TabEngine(host, () => this.id);
  }

  get id() {
    return this.host.contextId ?? this.privateId;
  }

  private savedId() {
    const { contextId } = this.host;
    if (!contextId) throw new ToolError('unsupported', 'This tab is private, so nothing is saved. Save it as a project first.');
    return contextId;
  }

  private async described(saved?: RzwebContext): Promise<StoredContext> {
    const { host } = this;
    const now = {
      target: host.file.target, loadBase: host.loadBase, options: host.file.options, ending: host.file.ending ?? endingOf(host.file.name), achievedDepth: host.depth,
      analysisKey: host.depth ? await host.analysisKey() : undefined, currentRevisionId: host.head,
    };
    if (!saved) {
      return { id: this.id, name: host.file.name, artifactHash: host.hash, fileSize: host.original.size, job: 'idle',
        analysisDepth: host.analysisDepth, createdAt: this.opened, updatedAt: this.opened, ...now };
    }
    const { jobDetail, ...rest } = saved;
    for (const own of ['searches', 'bookmarks', 'text', 'seek', 'downloadedHash'] as const) delete rest[own];
    return { ...rest, jobStage: jobDetail, ...now };
  }

  async get(id: string) {
    if (id !== this.id) return null;
    if (!this.host.contextId) return this.described();
    const saved = await this.host.library.getContext(id);
    return saved ? this.described(saved) : null;
  }

  async list() {
    const ctx = await this.get(this.id);
    return { contexts: ctx ? [ctx] : [], unreadable: [] };
  }

  async update(id: string, { bookmarks, searches, ...patch }: Parameters<ToolStore['update']>[1]) {
    if (id !== this.id) throw new ToolError('not-found', 'Project no longer exists.');
    await this.host.library.updateContext(this.savedId(), patch, { bookmarks, searches });
    this.host.changed();
    const saved = await this.get(id);
    if (!saved) throw new ToolError('not-found', 'Project no longer exists.');
    return saved;
  }

  async getArtifact(hash: string) {
    const { host } = this;
    if (hash === host.hash) return { meta: { hash, fileName: host.file.name, fileSize: host.original.size }, data: host.original };
    const data = await host.readFile(hash);
    return data ? { meta: { hash, fileName: '', fileSize: data.length }, data: FileBytes.of(data) } : null;
  }

  async hasArtifact(hash: string) {
    return Boolean(await this.getArtifact(hash));
  }

  async getHead(ctx: StoredContext): Promise<HeldRevision> {
    const { host, engine } = this;
    const rzdb = engine.held = host.save();
    if (!rzdb) throw new Error('Rizin could not save the project.');
    const meta = { id: ctx.currentRevisionId ?? '', contextId: ctx.id, parentId: null, reason: 'edits' as const, createdAt: ctx.updatedAt };
    return { meta, rzdb, working: { image: host.image, edits: host.edits } };
  }

  async getCurrentRzdb() {
    return this.host.save();
  }

  async listRevisions(): Promise<StoredRevisionMeta[]> {
    const { contextId, library } = this.host;
    if (!contextId) return [];
    return (await library.listRevisionMeta(contextId)).map(({ id, parentId, reason, change, createdAt, achievedDepth, identity, pinned, files }) => ({
      id, contextId, parentId, reason, change, createdAt, achievedDepth, identity, pinned, files: files?.length ? files.map(({ hash }) => hash) : undefined,
    }));
  }

  async getRevision(_: string, id: string): Promise<HeldRevision | null> {
    const { contextId, library, original } = this.host;
    const found = contextId ? await library.getRevision(id, original) : undefined;
    if (!found || found.contextId !== contextId) return null;
    const { rzdb, image, editHistory: edits, stored, ...meta } = found;
    return { meta, rzdb, working: stored && image && { image, edits } };
  }

  async commitRevision(...[contextId, rzdb, reason, depth, , options = {}]: Parameters<ToolStore['commitRevision']>) {
    const { changes, analysisJobId: jobId, derivedFrom, working } = options;
    const { host, engine } = this;
    if (reason === 'manual') this.savedId();
    const now = { id: null, contextId, parentId: null, reason, change: changes?.join('\n'), createdAt: Date.now() };
    const changed = changes?.join('\n') ?? '';
    if (this.dry) {
      this.changed = changed;
      return { ...now, achievedDepth: depth ?? host.depth };
    }
    engine.resume(rzdb);
    try {
      await host.commit(reason, { changes, depth, jobId, restoredFrom: derivedFrom?.kind === 'restore' ? derivedFrom.revisionId : undefined, edits: working?.edits });
    } catch (error) {
      const { saveIssue } = host;
      throw saveIssue ? new ToolError(issueCodes[saveIssue.kind], saveIssue.message) : error;
    }
    this.changed = changed;
    engine.keep(rzdb);
    const { head } = host;
    const saved = head && (await this.listRevisions()).find(({ id }) => id === head);
    if (saved) return { ...saved, analysisKey: host.depth ? await host.analysisKey() : undefined };
    return { ...now, achievedDepth: host.depth };
  }

  async pinRevision(_: string, revisionId: string, pinned: boolean) {
    const row = (await this.listRevisions()).find(({ id }) => id === revisionId);
    if (!row) throw new ToolError('not-found', 'This version of the project is not saved any more.');
    await this.host.library.pinRevision(this.savedId(), revisionId, pinned);
    return { ...row, pinned };
  }

  recordAnalysisJob(_: string, jobId: string, status: JobStatus, depth?: number, stage?: string) {
    return this.host.job(jobId, status, depth, stage);
  }

  async getLog() {
    const { contextId, library } = this.host;
    return contextId ? await library.readLog(contextId) ?? [] : [];
  }

  // only an exported bundle packs them, and the page has its own export.
  readonly getExtras = elsewhere;

  async getMarks(): ReturnType<ToolStore['getMarks']> {
    const { contextId, library } = this.host;
    const { bookmarks, searches } = (contextId && await library.getContext(contextId)) || {};
    return { bookmarks, searches };
  }

  async readExtras() {
    const { contextId, library } = this.host;
    return contextId ? library.readWorkspace(contextId) : {};
  }

  async updateExtras(_: string, change: Parameters<ToolStore['updateExtras']>[1]) {
    const { debug } = change(await this.readExtras());
    await this.host.library.rememberDebugCompanion(this.savedId(), this.host.hash, debug ?? null);
  }
}

const noFiles = async (): Promise<never> => {
  throw new ToolError('unsupported', 'A tab cannot read or write files of the computer. Add the file under Files in the page.');
};

export const startTabTools: StartTabTools = (host, { aside, canStop }) => {
  const store = new TabStore(host);
  const { engine } = store;
  const { stopRequested } = engine;

  const readSaved: Platform['readSaved'] = async ({ data, rzdb, target, loadBase, options, start, format, exports, debug, debugFile }, signal) => {
    const beside: Pick<Aside['file'], 'start'> = debugFile ? { start: {
      files: [{ path: debugFile.path, sha256: 'debug', size: debugFile.data.length, role: 'debug', addedAt: 0 }],
      attached: [{ hash: 'debug', data: debugFile.data, fileName: debugFile.path, fileSize: debugFile.data.length }],
    } } : {};
    const { own = [], maps, ...query } = format ?? {};
    return await aside({
      file: { name: host.file.name, ending: host.file.ending, data: toBlob(data), target, loadBase, options, ...beside }, project: rzdb ?? undefined, start, exports, debug, format: format && { own, maps, query },
    }, signal).catch((error: Error & { code?: ErrorCode }) => { throw new ToolError(error.code ?? 'failed', error.message); });
  };

  const table = tabTable({
    store, engine,
    stop: canStop ? { begin: () => {}, requested: stopRequested, end: () => {} } : undefined,
    files: { open: noFiles, target: noFiles, save: noFiles },
    platform: {
      about: {}, inventory: false,
      path: { basename: String, dirname: String, extname: String, join: (...parts) => parts.join('/') },
      members: { open: noFiles, format: noFiles, hash: noFiles }, readSaved,
      pause: () => new Promise(done => setTimeout(done)),
      fetch,
    },
  });

  const answer = async (name: string, args: Record<string, unknown>, extra: { requestId: number; signal: AbortSignal }, change?: 'dry' | 'kept'): Promise<Changed> => {
    const tool = table.get(name);
    if (!tool) return { answer: refuseCall(`Tool ${name} not found`) };
    // an assistant has one project only and does not need to name it.
    const { data, refused } = readArguments(name, tool, 'context_id' in tool.inputSchema.shape ? { context_id: store.id, ...args } : args);
    if (refused) return { answer: refused };
    const run = () => tool.run(data, { ...extra, sendNotification: async () => {} });
    if (atOnce.includes(name)) return { answer: await run() };
    const see = (renamed?: boolean) => look(command => engine.cmd(command), name, data, renamed);
    store.changed = undefined;
    try {
      await engine.begin(tool.effect !== 'reads');
      if (!change) return { answer: await run() };
      const before = see();
      if (change === 'dry' && !tried.includes(name)) {
        return { change: { text: name === 'command' ? commandChange(String(data.command)) : 'Analysis of the program', ...before && { before } } };
      }
      store.dry = change === 'dry';
      const given = await run();
      const text = store.changed as string | undefined;
      if (text === undefined) return { answer: given };
      const done = { text, ...differing(before, see(true)) };
      return store.dry ? { change: done } : { answer: given, change: done };
    } catch (error) {
      return { answer: failure(error) };
    } finally {
      // the engine goes back to where it was.
      if (store.dry) engine.close();
      store.dry = false;
      engine.end();
    }
  };

  return {
    list: [...table].map(([name, tool]) => describeTool(name, tool)),
    call: async (name, args, extra) => (await answer(name, args, extra)).answer!,
    change: (name, args, { dry, ...extra }) => answer(name, args, extra, dry ? 'dry' : 'kept'),
  };
};
