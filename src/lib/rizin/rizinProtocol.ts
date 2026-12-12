import type { CutLists, ListPart } from './longLists';
import type { Trace } from './engineLog';
import type { RecordSearch, SearchResult } from '../../../mcp/src/workspaceSearch';
import type { MappedSearch } from '../../../mcp/src/mappedSearch';
import type { FunctionEvidence, UnreadFunction } from '../../../mcp/src/functionComparison';
import type { AnalysisSnapshot } from '../../../mcp/src/semanticComparison';
import type { TypeCategory, TypeEdit, TypeReceipt, inspectType } from '../../../mcp/src/typeWorkspace';
import type { TypedAddressEdit, TypedAddressReceipt } from '../../../mcp/src/typedAddress';
import type { describeAddress } from '../../../mcp/src/locationPath';
import type { FunctionEdit, InstructionEdit, editFunction, editInstruction, describeDecodeOverrides, describeFunction, describeInstruction } from '../../../mcp/src/analysisInspection';
import type { AnalysisPlan, Runs } from '../../../mcp/src/passes';
import type { Processor, ProcessorOptions, TargetFacts } from '../../../mcp/src/targetFacts';
import type { Proposal } from '../../../mcp/src/raw/propose';
import type { XrefsResult, XrefScope } from './xrefs';
import type { Address, CallGraphMode } from './analysisModel';
import type { BasicBlock, GraphElements, GraphNode, GraphEdge } from './graphs';
import type { CommandHelp } from '../../../mcp/src/commandHelp';
import type { DataMark } from '../../../mcp/src/dataMarks';
import type { FlagEdit, FlagPage } from '../../../mcp/src/flags';
import type { TextLayout } from '../../../mcp/src/containers/hexText';
import type { Table } from '../../../mcp/src/records';
import type { RuntimeManifest } from '../../../mcp/src/runtimeManifest';
import type { EngineSetting, SettingReceipt } from '../../../mcp/src/settings';
import type { AnnotationEdit, AnnotationReceipt } from '../../../mcp/src/annotation';
import type { StringScan } from '../../../mcp/src/stringScan';
import type { DecompilerChoice, FunctionListing } from '../../../mcp/src/decompiler';
import type { SearchOptions } from './fileSearch';
import type { ApiName, ScriptLanguage, ScriptResult } from './scriptApi';
import type { DebugIdentity } from '../../../mcp/src/debugMatch';
import type { DebugQuery } from '../../../mcp/src/symbolServers';
import type { EditDirection } from '../../../mcp/src/editHistory';
import type { ComparedFile, Comparison, ImageDiff } from './changes';
import type { OwnWork, Start } from '../../../mcp/src/ownWork';
import type { ProjectFile } from '../../../mcp/src/projectFiles';
import type { MapChanges, MapEdit, OpenMap } from '../../../mcp/src/fileMaps';
import type { DataFile } from '../../../mcp/src/referenceData';
import type { SignatureReceipt } from '../../../mcp/src/signatures';
import type { RegisterReceipt } from '../../../mcp/src/svd';
import type { SearchReceipt } from '../../../mcp/src/yara';
import type { FormatQuery, readFormats } from '../../../mcp/src/formatDescriptions';
import type { Calculation } from '../../../mcp/src/calculator';
import type { ChecksumRange, checksumAlgorithms, checksums } from '../../../mcp/src/checksum';
import type { FilesChange, ListedFile } from './sessionFiles';
import type { ErrorCode } from '../../../mcp/src/toolError';
import type { ToolAnswer } from '../../../mcp/src/reply';
import type { Aside, AsideResult, Changed, ListedTool, ToolScript } from './toolHost';
import type { FilePart } from '../../../mcp/src/fileBytes';
import type { KeptMarks } from './keptMarks';
import type { AnalysisJob, FunctionBriefing, FunctionSummary, Paginated, RzwebContext, StoredArtifact } from '../context/types';

export interface RizinFile {
  target?: import('../../../mcp/src/target').RawTarget;
  loadBase?: string;
  options?: import('../../../mcp/src/startOptions').OpenedWith;
  ending?: string;
  name: string;
  data?: Uint8Array | Blob;
  picked?: Blob;
  tab?: object;
  start?: Start & { attached: StoredArtifact[] };
}

export interface TargetQuestion {
  data?: Uint8Array | Blob;
  target?: import('../../../mcp/src/target').RawTarget;
  loadBase?: string;
  options?: import('../../../mcp/src/startOptions').OpenedWith;
}

export interface RizinInstanceConfig {
  ioCache?: boolean;
  analysisDepth?: number;
  // output settings only, ignored by saved analyses.
  extraArgs?: string[];
  noAnalysis?: boolean;
  writeMode?: boolean;
  maxOutputBytes?: number;
  enableCache?: boolean;
  contextId?: string;
  page?: string;
  deferAnalysis?: boolean;
}

export interface FunctionDetailCacheEntry {
  disasm?: unknown;
  graph?: unknown;
  blocks?: BasicBlock[];
  report?: string;
  previous?: string | null;
  next?: string | null;
  message?: string;
  updatedAt: number;
}

export interface ReportState {
  status: 'ready' | 'loading' | 'partial' | 'stale' | 'unavailable';
  message?: string;
  command?: string;
  // only for strings not read with default settings.
  scan?: StringScan;
}

export type ReportName = 'functions' | 'strings' | 'imports' | 'exports' | 'sections';

export interface AnalysisData {
  reports?: Partial<Record<ReportName, ReportState>>;
  functions: unknown[];
  strings: unknown[];
  imports: unknown[];
  exports: unknown[];
  sections: unknown[];
  info: unknown;
  functionDetails: Record<string, FunctionDetailCacheEntry>;
}

// omitted strings keep the last ones, as large lists stall the page.
export type SentAnalysis = Omit<AnalysisData, 'strings'> & Partial<Pick<AnalysisData, 'strings'>>;

export interface RizinNotice {
  id: string;
  severity: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  detail?: string;
}

export interface RizinAutocompleteResult {
  start: number;
  end: number;
  endString: string;
  options: string[];
}

export type RizinCommandHelpEntry = CommandHelp;

export type { CallGraphMode, XrefSource } from './analysisModel';
export type { XrefEntry, XrefsResult, XrefScope } from './xrefs';

export type CallGraphNode = GraphNode;
export type CallGraphEdge = GraphEdge;
export type CallGraphResult = GraphElements;

export interface LoadedBytes {
  received: number;
  total?: number;
}

export type RizinLoadPhase =
  | 'initializing'
  | 'downloading'
  | 'processing'
  | 'ready'
  | 'error';

export interface SaveIssue {
  kind: 'conflict' | 'missing' | 'quota' | 'storage';
  message: string;
}

export interface FilePosition {
  done: number;
  total: number;
  engine?: boolean;
}

export interface RizinStateSnapshot {
  saveIssue?: SaveIssue | null;
  pendingSave?: boolean;
  head?: string | null;
  currentAddress: string;
  isOpen: boolean;
  isAnalysisComplete: boolean;
  // 'partial': results predate a byte edit or come from another engine build.
  analysisState: 'new' | 'partial' | 'complete';
  analyzed: { depth: number; wanted: number; runs: Runs };
  fileHash: string;
  cacheHit: boolean;
  notices: RizinNotice[];
  lastStderr: string;
  fileName: string | null;
  loadBase: string | null;
  ownBase: string | null;
  imageSize: number;
  imageRevision: number;
  writeMode: boolean;
  edits: Record<EditDirection, boolean>;
  canUndoScript: boolean;
  undoQuestion?: string;
  isDirty: boolean;
  changedBytes: boolean;
  changedAnalysis: boolean;
  pendingDownload: boolean;
  job: AnalysisJob | null;
  hasApplyProject: boolean;
  hasHeaderImport?: boolean;
}

// maps check the rows' file places.
export interface RecordTable {
  items: unknown[];
  maps: unknown[];
}

interface ToolCall {
  id: number;
  script: ToolScript;
  name: string;
  args: Record<string, unknown>;
  atOnce?: boolean;
}

export type ToolRequest = { method: 'readTool' } & ToolCall | { method: 'callTool' } & ToolCall
  | { method: 'changeTool'; question: string; dry?: boolean } & ToolCall;

export type RizinRequest =
  | { id: number; method: 'open'; file: RizinFile; config?: RizinInstanceConfig; restoreProjectData?: Uint8Array }
  | { id: number; method: 'describeTarget'; question: TargetQuestion }
  | { id: number; method: 'proposeTargets' }
  | { id: number; method: 'checkPlugin'; name: string; data: Uint8Array }
  | { id: number; method: 'listProcessors' }
  | { id: number; method: 'describeProcessor'; arch: string }
  | { id: number; method: 'flags'; space: string; change?: FlagEdit }
  | { id: number; method: 'readRecords'; table: Table }
  | { id: number; method: 'settings' }
  | { id: number; method: 'editSetting'; name: string; value: string }
  | { id: number; method: 'editAnnotation'; edit: AnnotationEdit }
  | { id: number; method: 'executeCommand'; command: string; maxOutputBytes?: number; typed?: boolean }
  | { id: number; method: 'seek'; address: Address }
  | { id: number; method: 'reloadReport'; name: ReportName; scan?: StringScan }
  | { id: number; method: 'searchRecords'; search: RecordSearch }
  | { id: number; method: 'searchMapped'; search: MappedSearch }
  | { id: number; method: 'analysisSnapshot'; functions?: Address[] }
  | { id: number; method: 'exportedProject' }
  | { id: number; method: 'findings'; bookmarks: { address: Address; name: string }[] }
  | { id: number; method: 'describeInstruction'; address: Address }
  | { id: number; method: 'evaluate'; start: import('../../../mcp/src/instructionState').StartState }
  | { id: number; method: 'describeFunction'; address: Address }
  | { id: number; method: 'describeAddress'; address: Address }
  | { id: number; method: 'readComment'; address: Address }
  | { id: number; method: 'describeDecodeOverrides'; address: Address }
  | { id: number; method: 'editInstruction'; address: Address; edit: InstructionEdit }
  | { id: number; method: 'editFunction'; address: Address; edit: FunctionEdit }
  | { id: number; method: 'inspectType'; category: TypeCategory; name: string; address?: Address }
  | { id: number; method: 'editType'; edit: TypeEdit }
  | { id: number; method: 'editTypedAddress'; address: Address; edit: TypedAddressEdit }
  | { id: number; method: 'getFunctionDetails'; address: Address; linear?: boolean; graph?: boolean }
  | { id: number; method: 'getAutocomplete'; input: string; cursorPos: number; maxResults: number }
  | { id: number; method: 'readMemory'; address: Address; size: number }
  | { id: number; method: 'getXrefs'; address: Address; scope?: XrefScope }
  | { id: number; method: 'getCallGraph'; address: Address; mode: CallGraphMode; expanded?: Address[] }
  | { id: number; method: 'getDecompilation'; address: Address; engine?: DecompilerChoice }
  | { id: number; method: 'exportProject'; format?: import('./projectBundle').ProjectFormat; attached?: boolean; fileHash?: string; fromText?: boolean }
  | { id: number; method: 'projectFiles'; change?: FilesChange }
  | { id: number; method: 'projectFile'; hash: string }
  | { id: number; method: 'applySignatures'; path: string }
  | { id: number; method: 'loadRegisters'; path: string }
  | { id: number; method: 'searchRules'; path: string }
  | { id: number; method: 'formatSources' }
  | { id: number; method: 'readFormats'; own: DataFile[]; query: FormatQuery; maps?: MapChanges }
  | { id: number; method: 'hashFile'; name?: string }
  | { id: number; method: 'checksums'; range?: ChecksumRange; algorithms?: string[] }
  | { id: number; method: 'calculate'; text: string; expression?: string; address: Address }
  | { id: number; method: 'fileMaps'; change?: MapEdit }
  | { id: number; method: 'ownWork'; bookmarks: RzwebContext['bookmarks'] }
  | { id: number; method: 'importProject'; data: Uint8Array; revisionId?: string }
  | { id: number; method: 'setWriteMode'; enable: boolean }
  | { id: number; method: 'mappedPage'; address: string }
  | { id: number; method: 'readFileSlice'; offset: number; length: number; compared?: boolean }
  | { id: number; method: 'searchFileBytes'; needle: Uint8Array; caseInsensitive: boolean; options?: SearchOptions }
  | { id: number; method: 'compareRevision'; comparison: Comparison }
  | { id: number; method: 'resizeFile'; size: number; fill: number }
  | { id: number; method: 'spliceFile'; offset: number; removed: number; size: number; pattern: Uint8Array }
  | { id: number; method: 'dataMarks' }
  | { id: number; method: 'replayEdit'; direction: EditDirection }
  | { id: number; method: 'resetImage' }
  | { id: number; method: 'patchFile'; offset: number; hex: string }
  | { id: number; method: 'exportBinary'; text?: TextLayout; part?: FilePart }
  | { id: number; method: 'exportRange'; offset: number; length: number }
  | { id: number; method: 'copyProject' }
  | { id: number; method: 'exportForAnalysis' }
  | { id: number; method: 'takeAnalysis'; data: Uint8Array; depth: number; wanted: number }
  | { id: number; method: 'matchDebugFile'; data: Uint8Array }
  | { id: number; method: 'debugNote' }
  | { id: number; method: 'debugQuery' }
  | { id: number; method: 'runScript'; source: string; language: ScriptLanguage }
  | { id: number; method: 'scriptCall'; name: ApiName; args: unknown[] }
  | { id: number; method: 'undoScript' }
  | { id: number; method: 'startAnalysis'; plan?: AnalysisPlan }
  | { id: number; method: 'cancelAnalysis'; jobId: string }
  | { id: number; method: 'listFunctions'; offset?: number; limit?: number; query?: string }
  | { id: number; method: 'listStrings'; offset?: number; limit?: number; contains?: string }
  | { id: number; method: 'functionBriefing'; address: Address }
  | { id: number; method: 'forkLive'; name: string }
  | { id: number; method: 'listTools'; script: ToolScript }
  | ToolRequest
  | { id: number; method: 'flush' }
  | { id: number; method: 'checkpoint' }
  | { id: number; method: 'close' };

export type RizinMethod = RizinRequest['method'];

export interface RizinResultMap {
  open: {
    analysis: SentAnalysis | null;
    commandCatalog: Record<string, RizinCommandHelpEntry>;
  };
  describeTarget: TargetFacts;
  checkPlugin: { reason: string };
  proposeTargets: { proposals: Proposal[] };
  listProcessors: { processors: Processor[] };
  describeProcessor: ProcessorOptions;
  flags: FlagPage;
  readRecords: RecordTable;
  settings: EngineSetting[];
  editSetting: SettingReceipt;
  editAnnotation: AnnotationReceipt;
  executeCommand: import('../../../mcp/src/command').TimedCommand;
  seek: Record<string, never>;
  reloadReport: ReportState;
  searchRecords: SearchResult;
  searchMapped: SearchResult;
  analysisSnapshot: {
    analysis?: AnalysisSnapshot; functions?: (FunctionEvidence | UnreadFunction)[];
    runtime?: string; depth: number; head: string | null; imageHash: string;
  };
  exportedProject: import('../../../mcp/src/exportManifest').ExportedProject;
  findings: { rows: import('../../../mcp/src/report').Finding[] };
  describeInstruction: { info: ReturnType<typeof describeInstruction> };
  evaluate: { result: import('../../../mcp/src/instructionState').EvaluatedCode };
  describeFunction: { info: (NonNullable<ReturnType<typeof describeFunction>> & { original?: string }) | null };
  describeAddress: { info: ReturnType<typeof describeAddress> };
  readComment: { text: string };
  editFunction: { result: Awaited<ReturnType<typeof editFunction>> };
  describeDecodeOverrides: { info: ReturnType<typeof describeDecodeOverrides> };
  editInstruction: { result: Awaited<ReturnType<typeof editInstruction>> };
  inspectType: { info: ReturnType<typeof inspectType> };
  editType: { result: TypeReceipt };
  editTypedAddress: { result: TypedAddressReceipt };
  getFunctionDetails: { detail: FunctionDetailCacheEntry };
  getAutocomplete: { result: RizinAutocompleteResult | null };
  readMemory: { bytes: Uint8Array };
  getXrefs: { xrefs: XrefsResult };
  getCallGraph: { graph: CallGraphResult };
  getDecompilation: FunctionListing;
  exportProject: { data: Uint8Array | Blob; lost?: string[]; inRizin?: import('../../../mcp/src/foreignProject').OpenInRizin };
  projectFiles: { files: ListedFile[] };
  projectFile: { data: Uint8Array | Blob | null };
  fileMaps: { maps: OpenMap[] };
  ownWork: { files: ProjectFile[]; work: OwnWork };
  importProject: {
    analysis: SentAnalysis | null;
    commandCatalog: Record<string, RizinCommandHelpEntry>;
  };
  setWriteMode: { writeMode: boolean };
  mappedPage: import('./mappedPage').MappedPage;
  readFileSlice: { bytes: Uint8Array; before?: Uint8Array };
  searchFileBytes: { matches: number[]; count: number };
  compareRevision: ImageDiff & { size: number; baseline?: ComparedFile; current?: ComparedFile };
  resizeFile: { size: number };
  spliceFile: Record<string, never>;
  dataMarks: { marks: DataMark[] };
  replayEdit: { offset: number };
  resetImage: Record<string, never>;
  patchFile: { ok: boolean; error?: string };
  exportBinary: { data: Blob; name: string };
  exportRange: { data: Blob };
  copyProject: { file: RizinFile; project: Uint8Array };
  applySignatures: { receipt: SignatureReceipt };
  loadRegisters: { receipt: RegisterReceipt };
  searchRules: { receipt: SearchReceipt };
  formatSources: { file: RizinFile; own: DataFile[]; maps?: MapChanges };
  readFormats: { formats: ReturnType<typeof readFormats> };
  calculate: { found: Calculation };
  hashFile: { names?: string[]; hash?: { name: string; value: string } };
  checksums: { known: ReturnType<typeof checksumAlgorithms>; found?: ReturnType<typeof checksums> };
  exportForAnalysis: { data: Blob; runtimeKey?: string };
  takeAnalysis: RizinResultMap['importProject'];
  matchDebugFile: { identity: DebugIdentity; data: Uint8Array };
  debugNote: { note: string | null };
  debugQuery: { query: DebugQuery };
  runScript: ScriptResult;
  scriptCall: { value: unknown };
  undoScript: Record<string, never>;
  startAnalysis: { job: AnalysisJob | null };
  cancelAnalysis: { job: AnalysisJob | null };
  listFunctions: Paginated<FunctionSummary>;
  listStrings: Paginated<{ addr: Address | null; string: string; length?: number; guess?: true }>;
  functionBriefing: { briefing: FunctionBriefing };
  forkLive: { context: RzwebContext };
  listTools: { tools: ListedTool[] };
  readTool: ToolAnswer;
  callTool: ToolAnswer;
  changeTool: Changed;
  flush: { ok: boolean };
  checkpoint: { ok: boolean };
  close: Record<string, never>;
}

export type RizinResult = RizinResultMap[RizinMethod];

export type RizinResponse =
  | { id: number; ok: true; result: RizinResult; state: RizinStateSnapshot }
  | { id: number; ok: false; error: string; errorInfo?: { code: ErrorCode; message: string; detail?: string } };

// verified and compiled, so another worker starts without loading.
export interface LoadedRuntime {
  script: Blob;
  module: WebAssembly.Module;
  manifest: RuntimeManifest;
}

export type RizinWorkerEvent =
  | { event: 'ready' }
  | { event: 'runtime'; runtime: LoadedRuntime }
  // message: why it failed, command: what ran.
  | { event: 'progress'; phase: RizinLoadPhase; loaded?: LoadedBytes; message?: string; code?: ErrorCode; command?: string }
  | { event: 'persistence'; issue: SaveIssue | null; head: string | null; pending: boolean }
  | { event: 'notice'; notice: RizinNotice }
  | { event: 'withdrawn'; notice: RizinNotice['id'] }
  | { event: 'catalog'; commandCatalog: Record<string, RizinCommandHelpEntry> }
  | { event: 'ended' }
  | { event: 'searched'; request: number; done: number }
  | { event: 'analysisChanged'; analysis: SentAnalysis | null; state: RizinStateSnapshot }
  | { event: 'job'; job: AnalysisJob }
  | { event: 'aside'; asked: number; request: number; ask: Aside }
  | ({ event: 'reading' } & FilePosition);

// one flag slot per request: the page writes id to stop, the worker -id on start.
// the message reaches scripts that only wait.
export type RizinControl = { control: 'init'; runtime?: LoadedRuntime; stored?: boolean } | { control: 'cancelSearch'; id: number }
  | { control: 'marks'; id: string; kept?: KeptMarks } | { control: 'stopFlag'; flag: Int32Array } | { control: 'stop'; id: number }
  | { control: 'aside'; id: number; result: AsideResult } | { control: 'aside'; id: number; error: string; code?: ErrorCode };

export type RizinInbound = RizinRequest | RizinControl;
export type RizinOutbound = ((RizinResponse | RizinWorkerEvent) & { trace?: Trace } & CutLists) | ListPart;
