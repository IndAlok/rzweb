import { tabState } from '@/lib/utils/tabState';
import { EngineLog } from './engineLog';
import { ListReceiver } from './longLists';
import { checkFileSize, type FilePart } from '../../../mcp/src/fileBytes';
import type { RecordSearch } from '../../../mcp/src/workspaceSearch';
import type { MappedSearch } from '../../../mcp/src/mappedSearch';
import type { TypeCategory, TypeEdit } from '../../../mcp/src/typeWorkspace';
import type { TypedAddressEdit } from '../../../mcp/src/typedAddress';
import type { FunctionEdit, InstructionEdit } from '../../../mcp/src/analysisInspection';
import type { AnalysisPlan } from '../../../mcp/src/passes';
import { addressValue, requireAddress, type Address } from './analysisModel';
import type { FlagEdit } from '../../../mcp/src/flags';
import type { TextLayout } from '../../../mcp/src/containers/hexText';
import type { Table } from '../../../mcp/src/records';
import type { AnnotationEdit } from '../../../mcp/src/annotation';
import type { StringScan } from '../../../mcp/src/stringScan';
import { decompilerOf, type DecompilerChoice } from '../../../mcp/src/decompiler';
import { commandEffect, requireComplete } from '../../../mcp/src/command';

import { noteFailure } from '../failures';
import { hasUnsavedWork, reads } from './closing';
import { endWorker } from './endWorker';
import type { ErrorCode } from '../../../mcp/src/toolError';
import type { ToolAnswer } from '../../../mcp/src/reply';
import { pageLock } from './jobLock';
import { keptMarks, onKeptMarks, setKeptMarks } from './keptMarks';
import { openProject, ProjectRemoved } from './contextStore';
import { keepMarks } from './saveMarks';
import { reasonOf } from './projectInfo';
import { atOnce, type Aside, type Changed, type ListedTool, type ToolScript } from './toolHost';
import toolPath from './tools.worker.ts?worker&url';
import type { SearchOptions } from './fileSearch';
import type { ApiName, ScriptLanguage } from './scriptApi';
import type { MapChanges, MapEdit } from '../../../mcp/src/fileMaps';
import type { DataFile } from '../../../mcp/src/referenceData';
import type { FormatQuery } from '../../../mcp/src/formatDescriptions';
import type { ChecksumRange } from '../../../mcp/src/checksum';
import type { FilesChange } from './sessionFiles';
import type {
  AnalysisData,
  FunctionDetailCacheEntry,
  ReportName,
  RizinAutocompleteResult,
  RizinCommandHelpEntry,
  RizinFile,
  RizinInstanceConfig,
  FilePosition,
  RizinControl,
  RizinMethod,
  RizinNotice,
  RizinOutbound,
  RizinRequest,
  RizinResult,
  RizinResultMap,
  RizinStateSnapshot,
  SaveIssue,
  SentAnalysis,
  RizinWorkerEvent,
  TargetQuestion,
  CallGraphMode,
  CallGraphResult,
  XrefScope,
  XrefsResult,
} from './rizinProtocol';
import type { AnalysisJob, FunctionBriefing, FunctionSummary, Paginated, RzwebContext } from '../context/types';

export type {
  AnalysisData,
  FunctionDetailCacheEntry,
  RizinAutocompleteResult,
  RizinCommandHelpEntry,
  RizinFile,
  RizinInstanceConfig,
  RizinNotice,
  CallGraphMode,
  CallGraphResult,
  XrefEntry,
  XrefScope,
  XrefsResult,
} from './rizinProtocol';

interface PendingRequest {
  method: RizinMethod;
  asks: boolean;
  resolve: (value: RizinResult) => void;
  reject: (error: Error) => void;
  atOnce: boolean;
  reading?: FilePosition;
  waited?: number;
  ended?: boolean;
  aside?: AbortController;
  listing?: { address: Address; engine: DecompilerChoice };
}

export interface HaltedListing {
  engine: DecompilerChoice;
  fault?: string;
  lost?: boolean;
}

const asksOnly = (request: RizinRequest) => reads.has(request.method) || (request.method === 'executeCommand' ? commandEffect(request.command) === 'none'
  : (request.method === 'projectFiles' || request.method === 'fileMaps') && !request.change);

const haltKey = (address: Address, engine: DecompilerChoice) => requireAddress(address) + ' ' + engine;
const haltedOf = tabState(() => new Map<string, HaltedListing>());

export type Answer<T> = Promise<T> & { id: number };

const STOP_SLOTS = 1024;
// a request still running this long after a stop only ends with its engine.
export const PATIENCE = 3000;
export const LISTING_PATIENCE = 10_000;
// edits, restores and saves are never half done. a stopped rule search is undone.
const stoppable = new Set<RizinMethod>([...reads, 'startAnalysis', 'executeCommand', 'runScript', 'searchRules', 'callTool', 'changeTool']);

// fetched by the page, as some safari workers start without the offline copy.
let toolFile: Promise<Blob> | undefined;
async function loadToolScript(): Promise<ToolScript> {
  if (!import.meta.env.PROD) return { path: toolPath };
  toolFile ??= fetch(toolPath).then(answer => {
    if (!answer.ok) throw new Error(`The server answered ${answer.status}.`);
    return answer.blob();
  });
  try {
    return { path: toolPath, file: await toolFile };
  } catch (error) {
    toolFile = undefined;
    throw new Error(`Could not load the tools for this tab. Check the connection and try again. ${error instanceof Error ? error.message : error}`);
  }
}

// unique across instances, so no page mistakes another file's revision for its own.
let revisions = 0;

export class RizinInstance {
  private readonly worker: Worker;
  private readonly listener: (event: MessageEvent<RizinOutbound>) => void;
  private lists = new ListReceiver();
  private readonly pending = new Map<number, PendingRequest>();
  // needs cross-origin isolation, and some webkit builds lack it even then.
  private readonly stopFlag = globalThis.crossOriginIsolated && globalThis.SharedArrayBuffer
    ? new Int32Array(new SharedArrayBuffer(4 * STOP_SLOTS)) : null;
  readonly log = new EngineLog();
  private answeredAt = 0;
  private nextId = 0;
  private disposed = false;
  private closing?: Promise<void>;

  private file: RizinFile | null = null;
  private analysisData: AnalysisData | null = null;
  private commandCatalog: Record<string, RizinCommandHelpEntry> = {};
  private currentAddress = '0x00000000';
  private going: { id: number; address: string } | null = null;
  private _cacheHit = false;
  analysisState: RizinStateSnapshot['analysisState'] = 'new';
  analyzed: RizinStateSnapshot['analyzed'] = { depth: 0, wanted: 0, runs: {} };
  private notices: RizinNotice[] = [];
  private lastStderr = '';
  private _writeMode = false;
  private overdue = false;
  private readonly life = new AbortController();
  readonly ended = this.life.signal;
  hexCursor = 0;
  paneCursor = 0;
  selected: { from: number; to: number } | null = null;
  hits: readonly number[] = [];
  edits = { undo: false, redo: false };
  imageRevision = 0;
  canUndoScript = false;
  undoQuestion?: string;
  private _isDirty = false;
  private _changes = { bytes: false, analysis: false, download: false };
  private engineSave: { issue: SaveIssue | null; pending: boolean } = { issue: null, pending: false };
  private storedIssue: SaveIssue | null = null;
  private projectId?: string;
  head: string | null = null;
  fileHash = '';
  failure: Error | null = null;
  lost = false;
  endedBy?: ReturnType<typeof decompilerOf>;
  temporary = false;
  private _job: AnalysisJob | null = null;
  private cancelled = '';
  private readonly searching = new Map<number, (done: number) => void>();
  private _hasApplyProject = false;
  hasHeaderImport = false;
  // until tools are listed, every call counts as a change.
  private readonly readingTools = new Set<string>();

  private noticeCallbacks: Array<(notice: RizinNotice) => void> = [];
  private withdrawCallbacks: Array<() => void> = [];
  revision = ++revisions;
  private analysisCallbacks: Array<() => void> = [];
  private stateCallbacks: Array<() => void> = [];
  private jobCallbacks: Array<(job: AnalysisJob) => void> = [];
  private seekCallbacks: Array<(address: string) => void> = [];

  constructor(worker: Worker) {
    this.worker = worker;
    this.listener = event => this.handleMessage(event.data);
    this.worker.addEventListener('message', this.listener);
    this.worker.addEventListener('error', this.fail);
    this.worker.addEventListener('messageerror', this.fail);
    if (this.stopFlag) this.control({ control: 'stopFlag', flag: this.stopFlag });
    this.ended.addEventListener('abort', onKeptMarks(id => {
      if (id !== this.projectId) return;
      this.sendMarks();
      this.changed();
    }));
  }

  get saveIssue(): SaveIssue | null {
    return this.storedIssue ?? this.engineSave.issue ?? keptMarks(this.projectId)?.issue ?? null;
  }

  get pendingSave(): boolean {
    return this.engineSave.pending || !!keptMarks(this.projectId);
  }

  // checks the stored project is still ours. saves compare again inside the write.
  async checkStored() {
    const { projectId: id, head } = this;
    if (!id || !head || this.failure) return;
    const issue = await openProject(id, false).then(({ stored, context }): SaveIssue | null => (
      !stored ? { kind: 'missing', message: new ProjectRemoved().message }
        : context!.currentRevisionId === head ? null : { kind: 'conflict', message: 'Another window has saved a newer version of this project.' }
    ), (error): SaveIssue => ({ kind: 'storage', message: reasonOf(error) }));
    if (id !== this.projectId || head !== this.head || issue?.kind === this.saveIssue?.kind) return;
    // a save issue persists unless the project is gone.
    this.storedIssue = issue?.kind === 'missing' || !this.engineSave.issue ? issue : null;
    this.changed();
  }

  sendMarks() {
    const { projectId: id } = this;
    if (id) this.control({ control: 'marks', id, kept: keptMarks(id) });
  }

  private control(message: RizinControl) {
    this.worker.postMessage(message);
  }

  private get running(): number | undefined {
    return [...this.pending].find(([, request]) => !request.atOnce)?.[0];
  }

  get reading(): FilePosition | null {
    const { running } = this;
    return running === undefined ? null : this.pending.get(running)!.reading ?? null;
  }

  ahead(id: number): RizinMethod | null {
    const { running } = this;
    return running === undefined || running === id ? null : this.pending.get(running)!.method;
  }

  stopStep(id = this.running): 'ask' | 'wait' | 'restart' {
    const request = id === undefined ? undefined : this.pending.get(id);
    if (!this.stopFlag || !request || !stoppable.has(request.method)) return 'restart';
    if (request.waited === undefined) return 'ask';
    // the request that took the stop has ended. a script may continue after it.
    const ended = request.ended || request.method !== 'runScript' && Atomics.load(this.stopFlag, id! % STOP_SLOTS) === -id!;
    return request.waited < (ended ? 10 : 1) ? 'wait' : 'restart';
  }

  // a running command may never check for a stop. a queued one never starts.
  stop(id = this.running): boolean {
    const request = id === undefined ? undefined : this.pending.get(id);
    if (!this.stopFlag || id === undefined || !request || !stoppable.has(request.method)) return false;
    if (request.waited !== undefined) return true;
    this.halt(request);
    const begun = Atomics.exchange(this.stopFlag, id % STOP_SLOTS, id) === -id;
    if (begun || id === this.running) {
      request.waited = 0;
      this.control({ control: 'stop', id });
      for (const times of [1, 10]) setTimeout(() => {
        request.waited = times;
        this.changed();
      }, times * PATIENCE);
      if (request.listing) setTimeout(() => {
        this.overdue = this.pending.get(id) === request;
        if (this.overdue) this.changed();
      }, LISTING_PATIENCE);
    } else {
      this.pending.delete(id);
      request.reject(new DOMException('Stopped before it started.', 'AbortError'));
    }
    this.changed();
    return true;
  }

  haltedAt(address: Address, engine: DecompilerChoice) { return haltedOf(this).get(haltKey(address, engine)); }

  startAgain(address: Address, engine: DecompilerChoice) {
    haltedOf(this).delete(haltKey(address, engine));
    this.changed();
  }

  private halt({ listing }: Pick<PendingRequest, 'listing'>, engine = listing?.engine, fault?: string) {
    if (listing) for (const choice of new Set([listing.engine, engine!])) haltedOf(this).set(haltKey(listing.address, choice), { engine: engine!, fault, lost: this.lost });
  }

  // a stopped listing overran, and its engine can go without loss.
  get stuck() { return this.overdue && !this.temporary && !hasUnsavedWork(this); }

  private changed = () => this.stateCallbacks.forEach(cb => cb());

  select(range: { from: number; to: number } | null) {
    this.selected = range;
    this.changed();
  }

  markHits(offsets: readonly number[]) {
    this.hits = offsets;
    this.changed();
  }

  get analysis(): AnalysisData | null {
    return this.analysisData;
  }

  get onlyDecoder() {
    return (this.analysisData?.info as { onlyDecoder?: string } | null | undefined)?.onlyDecoder;
  }

  get currentFile(): RizinFile | null {
    return this.file;
  }

  get closed(): boolean {
    return this.disposed || !!this.closing;
  }

  get cacheHit(): boolean {
    return this._cacheHit;
  }

  get isWriteMode(): boolean {
    return this._writeMode;
  }

  get isDirty(): boolean {
    return this._isDirty;
  }

  get changes() {
    return this._changes;
  }

  get job(): AnalysisJob | null {
    return this._job;
  }

  get cancelling(): boolean {
    return this._job?.status === 'analyzing' && this._job.id === this.cancelled;
  }

  get hasApplyProject(): boolean {
    return this._hasApplyProject;
  }

  get waiting(): RizinMethod[] {
    return [...this.pending.values()].map(entry => entry.method);
  }

  get changing(): boolean {
    return [...this.pending.values()].some(entry => !entry.asks);
  }

  get busySince(): number | null {
    return this.pending.size ? this.answeredAt : null;
  }

  get allNotices(): RizinNotice[] {
    return [...this.notices];
  }

  async open(file: RizinFile, config?: RizinInstanceConfig, restoreProjectData?: Uint8Array): Promise<void> {
    if (file.data) checkFileSize(file.data instanceof Uint8Array ? file.data.length : file.data.size);
    this.temporary = !config?.contextId && config?.enableCache === false;
    this.file = file;
    this.notices = [];
    this.lastStderr = '';
    this.projectId = config?.contextId;
    if (keptMarks(this.projectId)) this.sendMarks();
    const result = await this.send<'open'>({ id: ++this.nextId, method: 'open', file, config: config?.contextId ? { ...config, page: pageLock() } : config, restoreProjectData });
    this.noteAnalysis(result.analysis);
    this.commandCatalog = result.commandCatalog;
  }

  describeTarget(question: TargetQuestion) {
    return this.send<'describeTarget'>({ id: ++this.nextId, method: 'describeTarget', question });
  }

  async proposeTargets() {
    return (await this.send<'proposeTargets'>({ id: ++this.nextId, method: 'proposeTargets' })).proposals;
  }

  checkPlugin(name: string, data: Uint8Array) {
    return this.send<'checkPlugin'>({ id: ++this.nextId, method: 'checkPlugin', name, data });
  }

  async listProcessors() {
    return (await this.send<'listProcessors'>({ id: ++this.nextId, method: 'listProcessors' })).processors;
  }

  describeProcessor(arch: string) {
    return this.send<'describeProcessor'>({ id: ++this.nextId, method: 'describeProcessor', arch });
  }

  flags(space: string, change?: FlagEdit) {
    return this.send<'flags'>({ id: ++this.nextId, method: 'flags', space, change });
  }

  readRecords(table: Table) {
    return this.send<'readRecords'>({ id: ++this.nextId, method: 'readRecords', table });
  }

  settings() {
    return this.send<'settings'>({ id: ++this.nextId, method: 'settings' });
  }

  editSetting(name: string, value: string) {
    return this.send<'editSetting'>({ id: ++this.nextId, method: 'editSetting', name, value });
  }

  editAnnotation(edit: AnnotationEdit) {
    return this.send<'editAnnotation'>({ id: ++this.nextId, method: 'editAnnotation', edit });
  }

  async executeCommand(command: string): Promise<string> {
    return requireComplete(await this.executeCommandDetailed(command));
  }

  // typed commands are recorded for `_` and `_s`.
  executeCommandDetailed(command: string, maxOutputBytes?: number, typed?: boolean) {
    return this.send<'executeCommand'>({ id: ++this.nextId, method: 'executeCommand', command, maxOutputBytes, typed });
  }

  async seek(to: Address): Promise<void> {
    const address = requireAddress(to);
    if (address === this.getCurrentAddress()) return;
    const id = ++this.nextId;
    this.going = { id, address };
    this.stateCallbacks.forEach(cb => cb());
    try {
      await this.send<'seek'>({ id, method: 'seek', address });
    } finally {
      if (this.going?.id === id) {
        this.going = null;
        this.stateCallbacks.forEach(cb => cb());
      }
    }
  }

  reloadReport(name: ReportName, scan?: StringScan) {
    return this.send<'reloadReport'>({ id: ++this.nextId, method: 'reloadReport', name, scan });
  }

  searchRecords(search: RecordSearch, signal?: AbortSignal) {
    return this.cancellable(signal, id => this.send<'searchRecords'>({ id, method: 'searchRecords', search }));
  }

  searchMapped(search: MappedSearch, signal?: AbortSignal) {
    return this.cancellable(signal, id => this.send<'searchMapped'>({ id, method: 'searchMapped', search }));
  }

  analysisSnapshot(functions?: Address[]) {
    return this.send<'analysisSnapshot'>({ id: ++this.nextId, method: 'analysisSnapshot', functions });
  }

  exportedProject() {
    return this.send<'exportedProject'>({ id: ++this.nextId, method: 'exportedProject' });
  }

  async findings(bookmarks: { address: Address; name: string }[]) {
    return (await this.send<'findings'>({ id: ++this.nextId, method: 'findings', bookmarks })).rows;
  }

  async describeInstruction(address: Address) {
    return (await this.send<'describeInstruction'>({ id: ++this.nextId, method: 'describeInstruction', address })).info;
  }

  // changes registers and memory, so run it on a copy.
  async evaluate(start: import('../../../mcp/src/instructionState').StartState) {
    return (await this.send<'evaluate'>({ id: ++this.nextId, method: 'evaluate', start })).result;
  }

  async describeFunction(address: Address) {
    return (await this.send<'describeFunction'>({ id: ++this.nextId, method: 'describeFunction', address })).info;
  }

  async describeAddress(address: Address) {
    return (await this.send<'describeAddress'>({ id: ++this.nextId, method: 'describeAddress', address })).info;
  }

  async readComment(address: Address) {
    return (await this.send<'readComment'>({ id: ++this.nextId, method: 'readComment', address })).text;
  }

  async describeDecodeOverrides(address: Address) {
    return (await this.send<'describeDecodeOverrides'>({ id: ++this.nextId, method: 'describeDecodeOverrides', address })).info;
  }

  async editInstruction(address: Address, edit: InstructionEdit) {
    return (await this.send<'editInstruction'>({ id: ++this.nextId, method: 'editInstruction', address, edit })).result;
  }

  async editFunction(address: Address, edit: FunctionEdit) {
    return (await this.send<'editFunction'>({ id: ++this.nextId, method: 'editFunction', address, edit })).result;
  }

  async inspectType(category: TypeCategory, name: string, address?: Address) {
    return (await this.send<'inspectType'>({ id: ++this.nextId, method: 'inspectType', category, name, address })).info;
  }

  async editType(edit: TypeEdit) {
    return (await this.send<'editType'>({ id: ++this.nextId, method: 'editType', edit })).result;
  }

  async editTypedAddress(address: Address, edit: TypedAddressEdit) {
    return (await this.send<'editTypedAddress'>({ id: ++this.nextId, method: 'editTypedAddress', address, edit })).result;
  }

  async getFunctionDetails(address: Address, linear = false, graph = false): Promise<FunctionDetailCacheEntry> {
    const result = await this.send<'getFunctionDetails'>({ id: ++this.nextId, method: 'getFunctionDetails', address, linear, graph });
    return result.detail;
  }

  async getAutocomplete(input: string, cursorPos: number, maxResults: number): Promise<RizinAutocompleteResult | null> {
    const result = await this.send<'getAutocomplete'>({
      id: ++this.nextId,
      method: 'getAutocomplete',
      input,
      cursorPos,
      maxResults,
    });
    return result.result;
  }

  async readMemory(address: Address, size: number): Promise<Uint8Array> {
    const result = await this.send<'readMemory'>({ id: ++this.nextId, method: 'readMemory', address, size });
    return result.bytes;
  }

  async getXrefs(address: Address, scope: XrefScope = 'auto'): Promise<XrefsResult> {
    const result = await this.send<'getXrefs'>({ id: ++this.nextId, method: 'getXrefs', address, scope });
    return result.xrefs;
  }

  async getCallGraph(address: Address, mode: CallGraphMode = 'neighborhood', expanded: Address[] = []): Promise<CallGraphResult> {
    const result = await this.send<'getCallGraph'>({ id: ++this.nextId, method: 'getCallGraph', address, mode, expanded });
    return result.graph;
  }

  getDecompilation(address: Address, engine?: DecompilerChoice) {
    return this.send<'getDecompilation'>({ id: ++this.nextId, method: 'getDecompilation', address, engine });
  }

  async exportProject(format: import('./projectBundle').ProjectFormat = 'bundle', attached = false, fileHash?: string): Promise<Uint8Array | Blob> {
    return (await this.packProject(format, attached, fileHash)).data;
  }

  // lost: what the format can't hold. fromText: the file was intel hex, s-records or ti-txt.
  packProject(format: import('./projectBundle').ProjectFormat, attached = false, fileHash?: string, fromText = false) {
    return this.send<'exportProject'>({ id: ++this.nextId, method: 'exportProject', format, attached, fileHash, fromText });
  }

  async projectFiles(change?: FilesChange) {
    return (await this.send<'projectFiles'>({ id: ++this.nextId, method: 'projectFiles', change })).files;
  }

  ownWork(bookmarks?: RzwebContext['bookmarks']) {
    return this.send<'ownWork'>({ id: ++this.nextId, method: 'ownWork', bookmarks });
  }

  async fileMaps(change?: MapEdit) {
    return (await this.send<'fileMaps'>({ id: ++this.nextId, method: 'fileMaps', change })).maps;
  }

  async projectFile(hash: string) {
    return (await this.send<'projectFile'>({ id: ++this.nextId, method: 'projectFile', hash })).data;
  }

  async importProject(data: Uint8Array, revisionId?: string): Promise<void> {
    const result = await this.send<'importProject'>({ id: ++this.nextId, method: 'importProject', data, revisionId });
    this.noteAnalysis(result.analysis);
    this.commandCatalog = result.commandCatalog;
  }

  exportForAnalysis() {
    return this.send<'exportForAnalysis'>({ id: ++this.nextId, method: 'exportForAnalysis' });
  }

  async takeAnalysis(data: Uint8Array, depth: number, wanted: number): Promise<void> {
    const result = await this.send<'takeAnalysis'>({ id: ++this.nextId, method: 'takeAnalysis', data, depth, wanted });
    this.noteAnalysis(result.analysis);
    this.commandCatalog = result.commandCatalog;
  }

  async setWriteMode(enable: boolean): Promise<boolean> {
    const result = await this.send<'setWriteMode'>({ id: ++this.nextId, method: 'setWriteMode', enable });
    return result.writeMode;
  }

  mappedPage(address: string) {
    return this.send<'mappedPage'>({id: ++this.nextId, method: 'mappedPage', address});
  }

  async readFileSlice(offset: number, length: number): Promise<Uint8Array> {
    const result = await this.send<'readFileSlice'>({ id: ++this.nextId, method: 'readFileSlice', offset, length });
    return result.bytes;
  }

  readCompared(offset: number, length: number) {
    return this.send<'readFileSlice'>({ id: ++this.nextId, method: 'readFileSlice', offset, length, compared: true });
  }

  async searchFileBytes(needle: Uint8Array, caseInsensitive: boolean): Promise<number[]> {
    return (await this.searchPage(needle, caseInsensitive)).matches;
  }

  searchPage(needle: Uint8Array, caseInsensitive: boolean, options?: SearchOptions, signal?: AbortSignal, progress?: (done: number) => void) {
    return this.cancellable(signal, id => {
      if (progress) this.searching.set(id, progress);
      return this.send<'searchFileBytes'>({ id, method: 'searchFileBytes', needle, caseInsensitive, options }).finally(() => this.searching.delete(id));
    });
  }

  private async cancellable<R>(signal: AbortSignal | undefined, search: (id: number) => Promise<R>) {
    signal?.throwIfAborted();
    const id = ++this.nextId;
    const cancel = () => {
      this.control({ control: 'cancelSearch', id });
      if (id === this.running) this.stop(id);
    };
    signal?.addEventListener('abort', cancel);
    try {
      return await search(id);
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
  }

  compareRevision(comparison: import('./changes').Comparison = {}) {
    return this.send<'compareRevision'>({ id: ++this.nextId, method: 'compareRevision', comparison });
  }

  imageSize = 0;
  loadBase: string | null = null;
  ownBase: string | null = null;

  resizeFile(size: number, fill: number) {
    return this.send<'resizeFile'>({ id: ++this.nextId, method: 'resizeFile', size, fill });
  }

  spliceFile(offset: number, removed: number, size: number, pattern: Uint8Array) {
    return this.send<'spliceFile'>({ id: ++this.nextId, method: 'spliceFile', offset, removed, size, pattern });
  }

  async dataMarks() {
    return (await this.send<'dataMarks'>({ id: ++this.nextId, method: 'dataMarks' })).marks;
  }

  replayEdit(direction: 'undo' | 'redo') {
    return this.send<'replayEdit'>({ id: ++this.nextId, method: 'replayEdit', direction });
  }

  async resetImage(): Promise<void> {
    await this.send<'resetImage'>({ id: ++this.nextId, method: 'resetImage' });
  }

  async patchFile(offset: number, hex: string): Promise<{ ok: boolean; error?: string }> {
    return this.send<'patchFile'>({ id: ++this.nextId, method: 'patchFile', offset, hex });
  }

  async exportBinary(text?: TextLayout, part?: FilePart): Promise<{ data: Blob; name: string }> {
    return this.send<'exportBinary'>({ id: ++this.nextId, method: 'exportBinary', text, part });
  }

  async applySignatures(path: string) {
    return (await this.send<'applySignatures'>({ id: ++this.nextId, method: 'applySignatures', path })).receipt;
  }

  async loadRegisters(path: string) {
    return (await this.send<'loadRegisters'>({ id: ++this.nextId, method: 'loadRegisters', path })).receipt;
  }

  async searchRules(path: string) {
    return (await this.send<'searchRules'>({ id: ++this.nextId, method: 'searchRules', path })).receipt;
  }

  formatSources() {
    return this.send<'formatSources'>({ id: ++this.nextId, method: 'formatSources' });
  }

  async readFormats(own: DataFile[], query: FormatQuery, maps?: MapChanges) {
    return (await this.send<'readFormats'>({ id: ++this.nextId, method: 'readFormats', own, query, maps })).formats;
  }

  hashFile(name?: string) {
    return this.send<'hashFile'>({ id: ++this.nextId, method: 'hashFile', name });
  }

  checksums(range?: ChecksumRange, algorithms?: string[]) {
    return this.send<'checksums'>({ id: ++this.nextId, method: 'checksums', range, algorithms });
  }

  async calculate(text: string, expression: string | undefined, address: Address) {
    return (await this.send<'calculate'>({ id: ++this.nextId, method: 'calculate', text, expression, address })).found;
  }

  async copyProject() {
    return this.send<'copyProject'>({ id: ++this.nextId, method: 'copyProject' });
  }

  async exportRange(offset: number, length: number): Promise<Blob> {
    return (await this.send<'exportRange'>({ id: ++this.nextId, method: 'exportRange', offset, length })).data;
  }

  matchDebugFile(data: Uint8Array) {
    return this.send<'matchDebugFile'>({ id: ++this.nextId, method: 'matchDebugFile', data });
  }

  async debugNote() {
    return (await this.send<'debugNote'>({ id: ++this.nextId, method: 'debugNote' })).note;
  }

  async debugQuery() {
    return (await this.send<'debugQuery'>({ id: ++this.nextId, method: 'debugQuery' })).query;
  }

  runScript(source: string, language: ScriptLanguage) {
    return this.send<'runScript'>({ id: ++this.nextId, method: 'runScript', source, language });
  }

  scriptCall(name: ApiName, args: unknown[]) {
    return this.send<'scriptCall'>({ id: ++this.nextId, method: 'scriptCall', name, args });
  }

  async undoScript(): Promise<void> {
    await this.send<'undoScript'>({ id: ++this.nextId, method: 'undoScript' });
  }

  async startAnalysis(plan?: AnalysisPlan): Promise<AnalysisJob | null> {
    const result = await this.send<'startAnalysis'>({ id: ++this.nextId, method: 'startAnalysis', plan });
    this._job = result.job;
    return result.job;
  }

  async cancelAnalysis(): Promise<AnalysisJob | null> {
    if (this._job?.status !== 'analyzing') return this._job;
    this.cancelled = this._job.id;
    if (!this.stop()) this.changed();
    const result = await this.send<'cancelAnalysis'>({ id: ++this.nextId, method: 'cancelAnalysis', jobId: this._job.id });
    this._job = result.job;
    return result.job;
  }

  async listFunctions(offset = 0, limit = 100, query?: string): Promise<Paginated<FunctionSummary>> {
    return this.send<'listFunctions'>({ id: ++this.nextId, method: 'listFunctions', offset, limit, query });
  }

  async listStrings(offset = 0, limit = 100, contains?: string): Promise<Paginated<{ addr: Address | null; string: string; length?: number; guess?: true }>> {
    return this.send<'listStrings'>({ id: ++this.nextId, method: 'listStrings', offset, limit, contains });
  }

  async functionBriefing(address: Address): Promise<FunctionBriefing> {
    const result = await this.send<'functionBriefing'>({ id: ++this.nextId, method: 'functionBriefing', address });
    return result.briefing;
  }

  async forkLive<T extends RizinFile>(file: T, name: string) {
    if (this.file !== file) throw new Error('The selected project is no longer active.');
    const { context } = await this.send<'forkLive'>({ id: ++this.nextId, method: 'forkLive', name });
    const { projectId } = this;
    this.projectId = context.id;
    this.storedIssue = null;
    if (projectId) setKeptMarks(projectId);
    const next = { ...file, id: context.id, name: context.name, artifactHash: context.artifactHash, projectData: undefined };
    this.file = next;
    return next;
  }

  async listTools(): Promise<ListedTool[]> {
    const { tools } = await this.send<'listTools'>({ id: ++this.nextId, method: 'listTools', script: await loadToolScript() });
    for (const { name, effect } of tools) if (effect === 'reads') this.readingTools.add(name);
    return tools;
  }

  async callTool(name: string, args: Record<string, unknown> = {}, signal?: AbortSignal): Promise<ToolAnswer> {
    const script = await loadToolScript();
    return this.untilStopped(signal, id => {
      const request = { id, script, name, args, atOnce: atOnce.includes(name) };
      return this.readingTools.has(name) ? this.send<'readTool'>({ ...request, method: 'readTool' }) : this.send<'callTool'>({ ...request, method: 'callTool' });
    });
  }

  async changeTool(name: string, args: Record<string, unknown>, { question, dry }: { question: string; dry?: boolean }, signal?: AbortSignal): Promise<Changed> {
    const script = await loadToolScript();
    return this.untilStopped(signal, id => this.send<'changeTool'>({ id, script, name, args, question, dry, method: 'changeTool' }));
  }

  private async untilStopped<Result>(signal: AbortSignal | undefined, send: (id: number) => Promise<Result>): Promise<Result> {
    signal?.throwIfAborted();
    const id = ++this.nextId;
    const cancel = () => { if (!this.stop(id)) this.control({ control: 'cancelSearch', id }); };
    signal?.addEventListener('abort', cancel);
    try {
      return await send(id);
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
  }

  async flush(): Promise<boolean> {
    const result = await this.send<'flush'>({ id: ++this.nextId, method: 'flush' });
    return await this.saveKept() && result.ok;
  }

  async checkpoint(): Promise<boolean> {
    const result = await this.send<'checkpoint'>({ id: ++this.nextId, method: 'checkpoint' });
    return await this.saveKept() && result.ok;
  }

  // retries saves that had no room.
  private async saveKept(): Promise<boolean> {
    const { projectId: id } = this;
    if (id && keptMarks(id)) await keepMarks(id);
    return !keptMarks(id);
  }

  getCommandCatalog(): Record<string, RizinCommandHelpEntry> {
    return this.commandCatalog;
  }

  getLastStderr(): string {
    return this.lastStderr;
  }

  getCurrentAddress(): string {
    return this.going?.address ?? this.currentAddress;
  }

  onWithdrawn(callback: () => void): () => void {
    this.withdrawCallbacks.push(callback);
    return () => {
      this.withdrawCallbacks = this.withdrawCallbacks.filter(cb => cb !== callback);
    };
  }

  onNotice(callback: (notice: RizinNotice) => void): () => void {
    this.noticeCallbacks.push(callback);
    return () => {
      this.noticeCallbacks = this.noticeCallbacks.filter(cb => cb !== callback);
    };
  }

  renew() {
    this.revision = ++revisions;
    this.analysisCallbacks.forEach(cb => cb());
  }

  onAnalysisChanged(callback: () => void): () => void {
    this.analysisCallbacks.push(callback);
    return () => {
      this.analysisCallbacks = this.analysisCallbacks.filter(cb => cb !== callback);
    };
  }

  onStateChanged(callback: () => void): () => void {
    this.stateCallbacks.push(callback);
    return () => {
      this.stateCallbacks = this.stateCallbacks.filter(cb => cb !== callback);
    };
  }

  onJob(callback: (job: AnalysisJob) => void): () => void {
    this.jobCallbacks.push(callback);
    return () => {
      this.jobCallbacks = this.jobCallbacks.filter(cb => cb !== callback);
    };
  }

  // the engine moved itself. a later page seek wins.
  onSeek(callback: (address: string) => void): () => void {
    this.seekCallbacks.push(callback);
    return () => {
      this.seekCallbacks = this.seekCallbacks.filter(cb => cb !== callback);
    };
  }

  discard(reason?: Error) {
    if (!this.temporary && this.file) throw new Error('Close saved contexts with close().');
    this.dispose(reason);
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    if (this.disposed) return Promise.resolve();
    // a blocked worker never reads the queued close, so time out.
    const timer = setTimeout(() => this.dispose(new Error('The engine did not close in time')), 15000);
    this.closing = this.send<'close'>({ id: ++this.nextId, method: 'close' })
      .then(() => undefined)
      .finally(() => {
        clearTimeout(timer);
        this.dispose();
      });
    return this.closing;
  }

  private send<M extends RizinMethod>(request: Extract<RizinRequest, { method: M }>): Answer<RizinResultMap[M]> {
    const asked: RizinRequest = request;
    const answer = new Promise<RizinResultMap[M]>((resolve, reject) => {
      if (this.closed) throw new Error('The engine was closed');
      if (!this.pending.size) this.answeredAt = performance.now();
      this.pending.set(request.id, {
        method: request.method,
        asks: asksOnly(asked),
        listing: asked.method === 'getDecompilation' ? { address: asked.address, engine: asked.engine ?? 'auto' } : undefined,
        atOnce: request.method === 'cancelAnalysis' || 'atOnce' in request && !!request.atOnce,
        resolve: value => resolve(value as RizinResultMap[M]),
        reject,
      });
      try {
        this.worker.postMessage(request);
      } catch (error) {
        this.pending.delete(request.id);
        reject(error);
      }
    });
    return Object.assign(answer, { id: request.id });
  }

  private handleMessage(message: RizinOutbound): void {
    if ('rows' in message) {
      this.lists.add(message);
      return;
    }
    const data = this.lists.join(message);
    if (data.trace) this.log.add('id' in data ? this.pending.get(data.id)?.method ?? null : null, data.trace);
    if ('event' in data) {
      this.handleEvent(data);
      return;
    }
    const entry = this.pending.get(data.id);
    if (!entry) return;
    this.pending.delete(data.id);
    entry.aside?.abort();
    if (!entry.atOnce) this.answeredAt = performance.now();
    if (data.ok) {
      // so whoever awaits the answer sees the new state.
      try {
        // a closed engine's position is not the project's.
        if (entry.method !== 'close') this.applyState(data.state);
        if (entry.listing && entry.waited !== undefined) this.startAgain(entry.listing.address, entry.listing.engine);
        entry.resolve(data.result);
      } catch (error) {
        entry.reject(error instanceof Error ? error : new Error(String(error)));
      }
    } else {
      noteFailure(entry.method, data.error);
      entry.reject(Object.assign(new Error(data.error), { code: data.errorInfo?.code }));
    }
    if (entry.reading) this.changed();
  }

  private async readAside(request: number, ask: Aside) {
    const { signal } = this.pending.get(request)!.aside ??= new AbortController();
    const { readAside } = await import('./aside');
    return readAside(ask, signal);
  }

  private noteAnalysis(sent: SentAnalysis | null): void {
    this.analysisData = sent && { ...sent, strings: sent.strings ?? this.analysisData?.strings ?? [] };
  }

  private handleEvent(event: RizinWorkerEvent): void {
    switch (event.event) {
      case 'progress':
        if (event.message) this.workerFailed(Object.assign(new Error(event.message), { code: event.code }), event.command);
        break;
      case 'persistence':
        if (event.issue && event.issue.kind !== this.engineSave.issue?.kind) noteFailure('save-' + event.issue.kind, event.issue.message);
        this.engineSave = event;
        if (this.head !== event.head) this.storedIssue = null;
        this.head = event.head;
        this.changed();
        break;
      case 'notice':
        this.notices = [...this.notices, event.notice];
        if (event.notice.severity !== 'info') noteFailure(event.notice.code, event.notice.message);
        this.noticeCallbacks.forEach(cb => cb(event.notice));
        break;
      case 'withdrawn':
        this.notices = this.notices.filter(({ id }) => id !== event.notice);
        this.withdrawCallbacks.forEach(cb => cb());
        break;
      case 'catalog':
        this.commandCatalog = event.commandCatalog;
        this.changed();
        break;
      case 'searched':
        this.searching.get(event.request)?.(event.done);
        break;
      case 'ended': {
        const request = this.pending.get(this.running!);
        if (request) request.ended = true;
        break;
      }
      case 'analysisChanged':
        this.noteAnalysis(event.analysis);
        this.applyState(event.state);
        this.renew();
        break;
      case 'reading': {
        const { running } = this;
        if (running === undefined) break;
        const { done, total, engine } = event;
        const request = this.pending.get(running)!;
        if (!total && !request.reading) break;
        request.reading = total ? { done, total, engine } : undefined;
        this.changed();
        break;
      }
      case 'aside': {
        const { asked: id, request, ask } = event;
        void this.readAside(request, ask).then(
          result => this.control({ control: 'aside', id, result }),
          (error: Error & { code?: ErrorCode }) => this.control({ control: 'aside', id, error: error.message, code: error.code }));
        break;
      }
      case 'job':
        this._job = event.job;
        this.jobCallbacks.forEach(cb => cb(event.job));
        this.changed();
        break;
      default:
        break;
    }
  }

  private applyState(state: RizinStateSnapshot): void {
    const moved = !this.going && state.currentAddress !== this.currentAddress;
    if (this.head !== (state.head ?? null)) this.storedIssue = null;
    this.head = state.head ?? null;
    this.fileHash = state.fileHash;
    this.engineSave = { issue: state.saveIssue ?? null, pending: state.pendingSave ?? false };
    this.currentAddress = state.currentAddress;
    this.imageSize = state.imageSize;
    if (state.imageRevision !== this.imageRevision) this.hits = [];
    this.imageRevision = state.imageRevision;
    this.loadBase = state.loadBase;
    this.ownBase = state.ownBase;
    this._cacheHit = state.cacheHit;
    this.analysisState = state.analysisState;
    this.analyzed = state.analyzed;
    this.notices = state.notices;
    this.lastStderr = state.lastStderr;
    this._writeMode = state.writeMode;
    this.edits = state.edits;
    this.canUndoScript = state.canUndoScript;
    this.undoQuestion = state.undoQuestion;
    this._isDirty = state.isDirty;
    this._changes = { bytes: state.changedBytes, analysis: state.changedAnalysis, download: state.pendingDownload };
    this._job = state.job;
    this._hasApplyProject = state.hasApplyProject;
    this.hasHeaderImport = state.hasHeaderImport ?? false;
    this.changed();
    if (moved) this.seekCallbacks.forEach(cb => cb(this.currentAddress));
  }

  private fail = (event: Event): void => {
    const message = 'message' in event ? String(event.message) : 'The engine stopped: ' + event.type;
    this.workerFailed(new Error(message));
  };

  private workerFailed(error: Error, command?: string) {
    if (this.disposed) return;
    const request = this.pending.get(this.running!);
    this.endedBy = decompilerOf(command);
    if (request && this.endedBy && request.method === 'executeCommand') request.asks = true;
    this.lost = hasUnsavedWork({ pendingSave: this.pendingSave, saveIssue: this.saveIssue, job: this.job, changing: this.changing });
    if (this.endedBy) {
      const { engine, address } = this.endedBy;
      // automatic choice may pick the same decompiler again, but never retdec.
      this.halt({ listing: request?.listing ?? (address ? { address: addressValue(address)!, engine: engine === 'pdz' ? engine : 'auto' } : undefined) }, engine, error.message);
    }
    noteFailure('worker', error);
    this.failure = error;
    const callbacks = [...this.stateCallbacks];
    this.dispose(error);
    callbacks.forEach(cb => cb());
  }

  // only after the person chose to discard, as close() saves.
  abandon() {
    const request = this.pending.get(this.running!);
    if (request && request.waited === undefined) this.halt(request);
    this.dispose(new Error('The engine was closed.'));
  }

  private dispose(reason = new Error('The engine was closed')): void {
    if (this.disposed) return;
    this.disposed = true;
    this.life.abort();
    this.worker.removeEventListener('error', this.fail);
    this.worker.removeEventListener('messageerror', this.fail);
    this.worker.removeEventListener('message', this.listener);
    void endWorker(this.worker);
    this.pending.forEach(entry => {
      entry.aside?.abort();
      entry.reject(reason);
    });
    this.file = null;
    this.analysisData = null;
    this.lists = new ListReceiver();
    this.commandCatalog = {};
    this.temporary = false;
    this.pending.clear();
    this.noticeCallbacks = [];
    this.withdrawCallbacks = [];
    this.analysisCallbacks = [];
    this.stateCallbacks = [];
    this.jobCallbacks = [];
    this.seekCallbacks = [];
    this.log.clear();
  }
}
