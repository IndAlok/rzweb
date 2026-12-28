import { CommandTrace } from './engineLog';
import { allMarks } from '../../../mcp/src/dataMarks';
import { needsAnalysis, type RecordSearch } from '../../../mcp/src/workspaceSearch';
import { findRecords } from '../../../mcp/src/instructionSearch';
import { checkLibrary } from '../../../mcp/src/libraries';
import { searchMapped, type MappedSearch } from '../../../mcp/src/mappedSearch';
import { baseOf, commandOf, isStringTable, placeRelocations, readTable, listBytes, selectFunctions, type Table } from '../../../mcp/src/records';
import { captureFunctions } from '../../../mcp/src/functionComparison';
import { captureAnalysis } from '../../../mcp/src/semanticComparison';
import { exportedProject, type ExportedProject } from '../../../mcp/src/exportManifest';
import { readFindings } from '../../../mcp/src/report';
import { missingDatabases, editTypes, inspectType, type TypeCategory, type TypeEdit } from '../../../mcp/src/typeWorkspace';
import { alsoRemoved, requireRange, stillRemoved, takeStep, watchRemovals } from '../../../mcp/src/analysisRun';
import { countAnalysis } from '../../../mcp/src/functionBlocks';
import { emptyRecord, hasWork, readRecord, replaceRecord, takeRecord, writeRecord } from '../../../mcp/src/analysisRecord';
import { roleOf, withFiles } from '../../../mcp/src/attachedFiles';
import { readReferenceData, type DataFile } from '../../../mcp/src/referenceData';
import { appliesSignatures, ghidraNames, pluginFile, retdecNames, signatureBits, signatureNames, startedPlugins, startsKeystone, type EngineData } from './engineData';
import { applySignatures } from '../../../mcp/src/signatures';
import { loadRegisters } from '../../../mcp/src/svd';
import { isRuleFile, rulesIn, searchedWith, searchRules } from '../../../mcp/src/yara';
import { attachedFormats, readFormats, stagedFormats, type FormatQuery } from '../../../mcp/src/formatDescriptions';
import { calculate } from '../../../mcp/src/calculator';
import { checksumAlgorithms, checksums, type ChecksumRange } from '../../../mcp/src/checksum';
import { fileHash, hashNames, largeFileHashes } from '../../../mcp/src/fileHashes';
import { placeWork, takeWork } from '../../../mcp/src/ownWork';
import { addFiles, afterWork, debugFile, projectPath, removeFile, type ProjectFile } from '../../../mcp/src/projectFiles';
import { debugNote, matchDebugFile } from '../../../mcp/src/debugMatch';
import { debugQuery } from '../../../mcp/src/symbolServers';
import { currentRecords } from '../../../mcp/src/elfCompanion';
import { CommandFiles, missingFilesText } from '../../../mcp/src/commandFiles';
import { SessionFiles, type FilesChange, type NewFile } from './sessionFiles';
import { editMaps, knownMaps, lostText, mapChanges, readMaps, restoreMaps, type MapChanges, type MapEdit, type OpenMap } from '../../../mcp/src/fileMaps';
import { readCatalog } from '../../../mcp/src/commandHelp';
import { commandAdvice } from '../../../mcp/src/commandAdvice';
import { prepareSetting, readSettings, refusedSetting, settingValues, textListing, wrongSetting } from '../../../mcp/src/settings';
import { countText, lacksNames, planSteps, stepsText, type AnalysisPlan, type Step, type StepId } from '../../../mcp/src/passes';
import { endingOf, programName } from '../../../mcp/src/names';
import { putPlugins, refusal, type PluginFile } from '../../../mcp/src/ownPlugins';
import { dropChangedVariables, editTypedAddress, type TypedAddressEdit } from '../../../mcp/src/typedAddress';
import { describeDecodeOverrides, describeFunction, describeInstruction, editFunction, editInstruction, referencedStrings, type FunctionEdit, type InstructionEdit } from '../../../mcp/src/analysisInspection';
import { evaluateInstructions, type StartState } from '../../../mcp/src/instructionState';
import { describeAddress } from '../../../mcp/src/locationPath';
import { originalsReader } from '../../../mcp/src/originalName';
import { editFlags, readFlags, type FlagEdit } from '../../../mcp/src/flags';
import { prepareAnnotation, type AnnotationEdit } from '../../../mcp/src/annotation';
import { functionListing, listingEngines, type DecompilerChoice } from '../../../mcp/src/decompiler';
import { formatSize } from '../utils/format';
import { completionLine, scalarBoundary } from './terminalText';
import { commandBridge, commandEffect, holdDecoder, onlyComments, OutputTooLarge, requireComplete, saysUnloaded, statements, textWindow, withReason, writesBytes, writesLocked, type CheckedCommand, type CommandEffect, type TimedCommand } from '../../../mcp/src/command';
import { address64, instructionPage, mappedPage, readableMapping, withMarkedData, type OpenFile } from './mappedPage';
import { analysisKey as keyOf, analysisStages, depthAfter, reusableDepth, stages } from '../../../mcp/src/stages';
import { isSignature, signatureSet, unreadFile, unreadNotices, type Unread } from '../../../mcp/src/unread';
import { configureTarget, checkNewTarget, rawBridge, type MapRaw, validateTarget, type OpenRaw, type OpenWith } from '../../../mcp/src/target';
import { openStarted } from '../../../mcp/src/startOptions';
import { scanBytes, stopper, type SearchOptions } from './fileSearch';
import { spliced } from './splice';
import type { ApiName, ScriptLanguage, ScriptResult } from './scriptApi';
import { lockedText, raiseLimit, reasonOf, ScriptRunner, typedCalls } from './scripts';
import { readElfNotes } from '../../../mcp/src/elfNotes';
import { EditHistory, type EditDirection, type EditSnapshot } from '../../../mcp/src/editHistory';
import { EngineFile } from '../../../mcp/src/engineFile';
import { checkFileSize, FileBytes, fileGone, sameBytes, wholeFileBytes, type FilePart } from '../../../mcp/src/fileBytes';
import { hashFields, imageHash, isLarge, packImage } from '../../../mcp/src/revisionImage';
import { joinParts, openBytes, toBlob } from './blobSource';
import { compareImages, DIFF_PAGE, everyChange } from './changes';
import { parseNativeJson } from './nativeJson';
import type { RizinModule } from './RizinLoader';
import {
  computeFileHash,
  getCachedAnalysis,
  setCachedAnalysis,
  type CachedAnalysis,
} from './analysisCache';
import type {
  AnalysisData,
  ReportName,
  ReportState,
  CallGraphMode,
  CallGraphResult,
  FunctionDetailCacheEntry,
  RizinAutocompleteResult,
  RizinCommandHelpEntry,
  RizinFile,
  RizinInstanceConfig,
  RizinNotice,
  RizinStateSnapshot,
  SaveIssue,
  SentAnalysis,
  RizinWorkerEvent,
  TargetQuestion,
  XrefScope,
  XrefsResult,
} from './rizinProtocol';
import { packProject } from '../../../mcp/src/projectExtras';
import type { ProjectFormat } from './projectBundle';
import { mendSignatures, packEarlier } from '../../../mcp/src/earlierProject';
import { functionAt, addressValue, requireAddress, type Address, type FunctionLike } from './analysisModel';
import { buildCallGraphFromAgc, buildCallGraphFromFunctions, emptyGraph, nameCallTargets, outgoingCalls, withOutsideCalls, withSwitchDefaults, withUnresolvedJumps } from './graphs';
import { emptyXrefs, enrichXrefNames, queryXrefs, readXrefSites } from './xrefs';
import { assembleFunctionBriefing, mapFunctionSummary } from '../context/briefing';
import { filterByQuery, paginate } from '../context/pagination';
import type { AnalysisJob, FunctionBriefing, FunctionSummary, Paginated, RevisionReason, RzwebContext } from '../context/types';
import {
  ProjectConflict, createContext, commitRevision, getContext, getProjectData, getRevision, listRevisionMeta, openOriginal, keepParts, openProject, ProjectRemoved, putArtifact, storeAgain,
  enforceStorageLimit, isSnapshot, recordAnalysisJob, recordAnalysisStage, rememberBase, rememberDownload, rememberSeek, settleJobs,
  toggleBookmark, updateContext,
} from './contextStore';
import * as library from './contextStore';
import type { CommitDetails, ToolHost } from './toolHost';
import { holdJob } from './jobLock';
import { checkProjectFile, fileLayout, forRizin, savedHere } from '../../../mcp/src/foreignProject';
import { takeDatabase } from '../../../mcp/src/rizinDatabase';
import { ToolError } from '../../../mcp/src/toolError';
import { baseRefusal, checkBase, highestBase, openedBase, readBase, saveAtBase } from '../../../mcp/src/loadBase';
import { placeStrings } from '../../../mcp/src/records';
import { writeText, type TextLayout } from '../../../mcp/src/containers/hexText';
import { checkByteOrder, describeProcessor, listProcessors, onlyDecoder, readDamage, readFacts, targetRefusal } from '../../../mcp/src/targetFacts';
import { proposeTargets } from '../../../mcp/src/raw/propose';
import { namedStrings } from '../../../mcp/src/namedStrings';
import { automaticScanBytes, readScan, scanCommand, setScan, standardScan, type StringScan } from '../../../mcp/src/stringScan';
import { markGuesses, type FoundString } from '../../../mcp/src/stringGuesses';
import { editSection, projectBase, projectKey } from '../../../mcp/src/revision';
import {
  analysisChange, annotationChange, bytesChange, commandChange, filesChange, registersChange, rulesChange, signaturesChange, flagChange, functionChange, instructionChange, mapChange, restoreChange, scriptChange,
  settingChange, typeChange, typedAddressChange, workChange,
} from '../../../mcp/src/changeLog';

interface CommandQueueItem {
  command: string;
  maxOutputBytes?: number;
  typed: boolean;
  resolve: (value: TimedCommand) => void;
  reject: (error: Error) => void;
}

interface ActiveOutputCapture {
  maxOutputBytes: number;
  stdoutLength: number;
  truncated: boolean;
  context: 'analysis' | 'metadata' | 'command';
  commandLabel?: string;
}

interface RunCommandOptions {
  maxOutputBytes?: number;
  context?: ActiveOutputCapture['context'];
  commandLabel?: string;
  suppressNotice?: boolean;
  returnFailure?: boolean;
  direct?: boolean;
  raw?: boolean;
}

type RunCommandResult = TimedCommand;

interface DataLoadResult {
  loaded: boolean;
  truncated: boolean;
}

interface RefreshPlan {
  markAnalysisComplete: boolean;
  refreshFunctions: boolean;
  refreshStrings: boolean;
  refreshImports: boolean;
  refreshExports: boolean;
  refreshSections: boolean;
  refreshInfo: boolean;
  sameFunctions?: boolean;
}

interface RuntimeConfig {
  ioCache: boolean;
  analysisDepth: number;
  extraArgs: string[];
  noAnalysis: boolean;
  writeMode: boolean;
  maxOutputBytes: number;
  enableCache: boolean;
  contextId?: string;
  page?: string;
  deferAnalysis: boolean;
}

interface NativeSessionApi {
  mapRaw?: MapRaw;
  openRaw?: OpenRaw;
  openWith?: OpenWith;
  createSession: () => number;
  closeSession: (sessionId: number) => number;
  openFile: (sessionId: number, filePath: string, writeMode: number, ioCache: number) => number;
  command: CheckedCommand;
  query: CheckedCommand;
  getSeek: (sessionId: number) => string;
  saveProject: (sessionId: number, projectPath: string, compress: number) => number;
  loadProject: (sessionId: number, projectPath: string, loadBinIo: number) => number;
  applyProject?: (sessionId: number, projectPath: string) => number;
  getLastError: (sessionId: number) => string;
  autocomplete?: (sessionId: number, input: string, cursorPos: number, maxResults: number) => string;
  getCommandCatalog?: (sessionId: number) => string;
  setWriteMode?: (sessionId: number, enable: number) => number;
  commitChanges?: (sessionId: number) => number;
  fileChanged?: (sessionId: number, offset: number, length: number) => number;
  getFileSize?: (sessionId: number) => number;
  getFileSize64?: (sessionId: number) => string;
}

interface CommandTokenBounds {
  start: number;
  end: number;
  fragment: string;
}

const DEFAULT_MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const LARGE_BINARY_ALERT_BYTES = 1024 * 1024;
const reportCommands: Record<ReportName, [string[], string]> = {
  functions: [['aflj'], 'Functions'], strings: [['izzj', 'izj'], 'Strings'], imports: [['iij'], 'Imports'],
  exports: [['iEj'], 'Exports'], sections: [['iSj'], 'Sections'],
};
const tooLong = (command: string, usual: number) => {
  const limit = listBytes(command, usual) ?? usual;
  return limit === usual ? raiseLimit : ` It is longer than the ${formatSize(limit)} that the page can read at once. In the terminal, a filter such as ${command.slice(0, -1)}~name finds parts of it.`;
};
const headerReports: ReportName[] = ['imports', 'exports', 'sections'];
const fileChanged = 'The file changed after this report was read.';
const namesOld = 'The file changed after its symbols were read. Reload them in the explorer, then search again.';
const PERSIST_THROTTLE_MS = 1500;
// blocks beyond which decompilers may overflow the browser stack.
const LONG_FUNCTION = 500;

interface Moment {
  image: FileBytes;
  imageChanged: boolean;
  depth: number;
  edits?: EditSnapshot;
}

interface SaveOptions {
  restoredFrom?: string;
  job?: StageJob;
  moment?: Moment & { project: Uint8Array | null };
  changes?: string[];
}

interface State extends Moment {
  project: Uint8Array;
  loadBase?: string;
  completed: boolean;
  neverAnalyzed: boolean;
  writeMode: boolean;
  dirty: boolean;
  seek: string;
}

interface ScriptRun {
  effect: CommandEffect;
  before: State | null;
  depth: number;
  writes: boolean;
  stale: Set<'functions' | 'strings'>;
}

export interface StopSignal {
  requested(): boolean;
  clear(): void;
}
const stopped = 'Stopped before it finished.';
const utf8 = (binary: string) => new TextDecoder().decode(Uint8Array.from(binary, char => char.charCodeAt(0)));

// rizin only says it cannot write, resize or move. 0.9 not even that.
const lockedReason = ({ error, stderr }: TimedCommand) =>
  !error || /\bwrite\b|cannot (?:resize|extend)|open for reading only/i.test(error + stderr) ? [error, 'Unlock editing first.'].filter(Boolean).join('\n') : error;

// writes inside macros or substitutions show only in stderr.
const refusedWrite = ({ error, stderr }: TimedCommand, command: string) =>
  writesBytes(command) && Boolean(error || stderr.trim()) || commandEffect(command) === 'file' && /could not write\b|failed to write(?: at|$)|write_at failed|cannot (?:write(?: \d+ bytes|$)|resize|extend)/im.test(error + '\n' + stderr);

interface StageJob {
  id: string;
  continues: boolean;
}
const ESC = String.fromCharCode(27);
// csi sequences. 'm' (colour) ones stay, cursor and clear ones go.
const CSI_RE = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]`, 'g');
// osc sequences, ending in bel or st.
const OSC_RE = new RegExp(`${ESC}\\][^\\u0007]*(?:\\u0007|${ESC}\\\\)`, 'g');
// runs last, as removals can join text into new sequences.
const LONE_ESC_RE = new RegExp(`${ESC}(?!\\[[0-9;]*m)`, 'g');
// tab, newline and colour esc are kept.
const NON_PRINTABLE_RE = /[\p{Cc}]/gu;
const ANSI_STRIP_RE = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]`, 'g');

const ERASE = ESC + '[2J';
// checked on the command only, as file strings can hold the same bytes.
const clears = (source: string) => statements(source).some(part => /^(?:clear|cls)$/.test(part));

const PARSER_DEBUG_RE = /^\s*DEBUG:\s/;

// stops at non hex, such as a truncation note.
function parseHexBytes(text: string): Uint8Array {
  const nibbles = new Uint8Array(text.length);
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 10 || c === 13 || c === 32 || c === 9) continue;
    let value: number;
    if (c >= 48 && c <= 57) value = c - 48;
    else if (c >= 97 && c <= 102) value = c - 87;
    else if (c >= 65 && c <= 70) value = c - 55;
    else break;
    nibbles[count++] = value;
  }
  const byteCount = count >> 1;
  const bytes = new Uint8Array(byteCount);
  for (let i = 0; i < byteCount; i++) {
    bytes[i] = (nibbles[2 * i] << 4) | nibbles[2 * i + 1];
  }
  return bytes;
}

function hasUsableAnalysisData(data: AnalysisData | null): boolean {
  if (!data) return false;
  const hasInfo =
    data.info != null &&
    (typeof data.info !== 'object' ||
      Array.isArray(data.info) ||
      Object.keys(data.info as Record<string, unknown>).length > 0);

  return (
    data.functions.length > 0 ||
    data.strings.length > 0 ||
    data.imports.length > 0 ||
    data.exports.length > 0 ||
    data.sections.length > 0 ||
    hasInfo ||
    Object.keys(data.functionDetails).length > 0
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function extractDisasmOps(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.filter(isRecord);
  }

  if (!isRecord(value)) {
    return [];
  }

  if (Array.isArray(value.ops)) {
    return value.ops.filter(isRecord);
  }

  if (Array.isArray(value.instructions)) {
    return value.instructions.filter(isRecord);
  }

  return [];
}

const UNLISTED = new Set(['callrefs', 'datarefs', 'codexrefs', 'dataxrefs', 'bpvars', 'spvars', 'regvars']);

function listedFunction(row: unknown) {
  const listed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row as object)) if (!UNLISTED.has(key)) listed[key] = value;
  return listed;
}

function hasUsableDisasmPayload(value: unknown): boolean {
  return extractDisasmOps(value).length > 0;
}

function looksLikeGraphBlock(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;

  return (
    'offset' in value ||
    'id' in value ||
    'jump' in value ||
    'fail' in value ||
    Array.isArray(value.ops) ||
    Array.isArray(value.out_nodes)
  );
}

function extractGraphBlocks(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    if (value.every(looksLikeGraphBlock)) {
      return value.filter(looksLikeGraphBlock);
    }

    if (value.length > 0 && isRecord(value[0])) {
      const first = value[0];
      if (Array.isArray(first.blocks)) {
        return first.blocks.filter(looksLikeGraphBlock);
      }
      if (Array.isArray(first.nodes)) {
        return first.nodes.filter(looksLikeGraphBlock);
      }
    }

    return [];
  }

  if (!isRecord(value)) {
    return [];
  }

  if (Array.isArray(value.blocks)) {
    return value.blocks.filter(looksLikeGraphBlock);
  }

  if (Array.isArray(value.nodes)) {
    return value.nodes.filter(looksLikeGraphBlock);
  }

  if (isRecord(value.graph)) {
    return extractGraphBlocks(value.graph);
  }

  return [];
}

function hasUsableGraphPayload(value: unknown): boolean {
  return extractGraphBlocks(value).length > 0;
}

function compareAutocompleteValues(a: string, b: string): number {
  if (a.length !== b.length) {
    return a.length - b.length;
  }
  return a.localeCompare(b);
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_') || 'binary';
}

function readFsBytes(module: RizinModule, path: string): Uint8Array | null {
  try {
    const value = module.FS.readFile(path);
    return value instanceof Uint8Array ? value : new Uint8Array(value as unknown as ArrayLike<number>);
  } catch {
    return null;
  }
}

export class RizinSession {
  private module: RizinModule;
  private emit: (event: RizinWorkerEvent) => void;
  stop: StopSignal = { requested: () => false, clear: () => {} };
  reading: (done: number, total: number, engine?: boolean) => void = () => {};
  engineData?: EngineData;
  // stops reach the running command only, never saves or closing reports.
  private stoppable = false;
  private finishing = false;
  private interrupted = false;
  command?: string;
  private file: RizinFile | null = null;
  private engineFile: EngineFile | null = null;
  private stdoutBuffer: string[] = [];
  private stderrBuffer: string[] = [];
  private _isOpen = false;
  private workDir = '/work';
  private analysisData: AnalysisData | null = null;
  private sentStrings?: unknown[];
  private listed?: { from: unknown[]; rows: unknown[] };
  // for names that lost characters.
  private originals: ReadonlyMap<Address, string> = new Map();
  private readOriginals = this.originalsOfFile();
  private reportsRead: { image: FileBytes | null; source?: string } | null = null;
  private headersOutdated = false;
  private filePath = '';
  private shownPath = '';
  private analysisCompleted = false;
  private _fileHash = '';
  private _cacheHit = false;
  private neverAnalyzed = false;
  private limitReported = false;
  private head: string | null = null;
  private saved: { project: string; image: FileBytes | null; depth: number } | null = null;
  private loadBase?: string;
  private ownBase?: string;
  private highestBase?: string;
  private openedSettings = new Map<string, string>();
  private openedMaps?: OpenMap[];
  private achievedDepth = 0;
  private record = emptyRecord();
  private readonly files: SessionFiles;
  readonly commandFiles: CommandFiles;
  private imageChanged = false;
  private saving: Promise<boolean> = Promise.resolve(false);
  private unsavedJob: AnalysisJob | null = null;
  private notices: RizinNotice[] = [];
  private lastNotice = 0;
  private unread: Unread[] = [];
  private readonly unreadNotes = new Map<string, { id: RizinNotice['id']; files: Set<string> }>();
  private commandQueue: CommandQueueItem[] = [];
  private processing = false;
  private activeOutputCapture: ActiveOutputCapture | null = null;
  private currentAddress = '0x00000000';
  private projectPath = '';
  readonly trace = new CommandTrace();
  private nativeApi: NativeSessionApi | null = null;
  private nativeSessionId: number | null = null;
  private nativeApiChecked = false;
  private writeMode = false;
  private dirty = false;
  private readonly edits = new EditHistory();
  private downloaded: FileBytes | null = null;
  private compared: { image: FileBytes | null; downloaded: FileBytes | null; changed: boolean; pending: boolean; revision: number } | null = null;
  private snapshotKey: string | null = null;
  private sent?: { project: string; image: FileBytes };
  private changes: string[] = [];
  private original: FileBytes | null = null;
  private releaseParts?: () => Promise<void>;
  private fileImage: FileBytes | null = null;
  private commandCatalogCache: Record<string, RizinCommandHelpEntry> | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private slowStageMs = 2000;
  private persistDirty = false;
  private pendingWrites = 0;
  private saveIssue: SaveIssue | null = null;
  private lastCommandStderr = '';
  private currentJob: AnalysisJob | null = null;
  private analysisCancelRequested = false;
  private readonly scripts: ScriptRunner;
  private readonly checkedCalls: ReturnType<typeof typedCalls>;
  private script: ScriptRun | null = null;
  private scriptUndo: { before: State; seek: string; writeMode: boolean; question?: string } | null = null;
  private asked: { question: string; before: State } | null = null;
  private lastQuestion?: string;
  private hasApplyProject = false;
  private runtimeConfig: RuntimeConfig = {
    ioCache: true,
    analysisDepth: 2,
    extraArgs: [],
    noAnalysis: false,
    writeMode: false,
    maxOutputBytes: DEFAULT_MAX_OUTPUT_BYTES,
    enableCache: true,
    deferAnalysis: false,
  };

  private yield(): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, 0));
  }

  constructor(module: RizinModule, emit: (event: RizinWorkerEvent) => void) {
    this.module = module;
    this.emit = emit;
    this.files = new SessionFiles(module.FS);
    this.commandFiles = new CommandFiles(module.FS, module.plugins?.files);
    this.nativeApi = this.resolveNativeApi();
    this.nativeApiChecked = true;
    this.module.breakRequested = () => {
      this.interrupted ||= this.stoppable && this.stop.requested();
      return this.stoppable && this.interrupted;
    };

    this.module._printHandler = (text: string) => {
      const cleaned = this.cleanText(text);
      if (!cleaned) return;

      let accepted = cleaned;
      const capture = this.activeOutputCapture;

      if (capture) {
        const remaining = Math.max(capture.maxOutputBytes - capture.stdoutLength, 0);
        if (remaining === 0) {
          capture.truncated = true;
          return;
        }
        const window = textWindow(accepted, remaining);
        accepted = window.output;
        capture.truncated ||= window.truncated;
        capture.stdoutLength += window.outputBytes + 1;
      }

      if (!accepted) return;

      this.stdoutBuffer.push(accepted);
    };

    this.module._printErrHandler = (text: string) => {
      const cleaned = this.cleanText(text);
      if (!cleaned) return;
      const filtered = cleaned
        .split('\n')
        .filter(line => !PARSER_DEBUG_RE.test(line))
        .join('\n');
      if (!filtered.trim()) return;
      this.stderrBuffer.push(filtered);
    };

    const report = (command: string) => this.runSessionCommand(command, {
      context: 'command', commandLabel: 'Script', suppressNotice: true, returnFailure: true, raw: true,
    });
    const calls = (edits: 'made' | 'checked') => typedCalls(this, report, this.savedText, list => this.renewList(list), edits);
    this.checkedCalls = calls('checked');
    this.scripts = new ScriptRunner({
      files: module.FS, folder: this.workDir, stop: () => this.stop, interrupted: () => this.interrupted, most: () => this.runtimeConfig.maxOutputBytes,
      run: command => this.runNativeCommand(command, {
        context: 'command', commandLabel: 'Script', suppressNotice: true, returnFailure: true, direct: true,
      }),
      locked: source => this.lockedFor(source),
      refused: source => this.refusedFor(source),
      before: effect => this.beforeScriptStep(effect),
      after: (source, result) => this.afterScriptStep(source, result),
      calls: calls('made'),
      late: error => this.emitNotice({
        severity: 'warning', code: 'script-error', message: 'A script failed after it had ended.',
        detail: error instanceof Error ? error.message : String(error),
      }),
    });
  }

  private cleanText(text: string): string {
    return text
      .replace(OSC_RE, '')
      .replace(CSI_RE, seq => (seq.endsWith('m') ? seq : ''))
      .replace(NON_PRINTABLE_RE, char => ['\n', '\r', '\t', ESC].includes(char) ? char : '')
      .replace(LONE_ESC_RE, '');
  }

  private stripAnsi(text: string): string {
    return text.replace(ANSI_STRIP_RE, '');
  }

  private resolveNativeApi(): NativeSessionApi | null {
    if (this.nativeApiChecked) {
      return this.nativeApi;
    }

    const exported = this.module as RizinModule & Record<string, unknown>;
    if (typeof exported._rzweb_create_session !== 'function') {
      return null;
    }

    try {
      const hasAutocomplete = typeof exported._rzweb_autocomplete === 'function';
      const hasCommandCatalog = typeof exported._rzweb_get_command_catalog === 'function';
      const hasSetWriteMode = typeof exported._rzweb_set_write_mode === 'function';
      const hasCommitChanges = typeof exported._rzweb_commit_changes === 'function';
      const hasFileChanged = typeof exported._rzweb_file_changed === 'function';
      const hasGetFileSize = typeof exported._rzweb_get_file_size === 'function';
      const hasApplyProject = typeof exported._rzweb_apply_project === 'function';
      this.hasApplyProject = hasApplyProject;
      return {
        createSession: this.module.cwrap('rzweb_create_session', 'number', []) as () => number,
        closeSession: this.module.cwrap('rzweb_close_session', 'number', ['number']) as (sessionId: number) => number,
        ...rawBridge(this.module),
        openFile: this.module.cwrap('rzweb_open_file', 'number', ['number', 'string', 'number', 'number']) as (
          sessionId: number,
          filePath: string,
          writeMode: number,
          ioCache: number
        ) => number,
        command: commandBridge(this.module, 'rzweb_cmd_checked', () => this.filePath),
        query: commandBridge(this.module, 'rzweb_query'),
        getSeek: this.module.cwrap('rzweb_get_seek', 'string', ['number']) as (sessionId: number) => string,
        saveProject: this.module.cwrap('rzweb_save_project', 'number', ['number', 'string', 'number']) as (
          sessionId: number,
          projectPath: string,
          compress: number
        ) => number,
        loadProject: this.module.cwrap('rzweb_load_project', 'number', ['number', 'string', 'number']) as (
          sessionId: number,
          projectPath: string,
          loadBinIo: number
        ) => number,
        applyProject: hasApplyProject
          ? this.module.cwrap('rzweb_apply_project', 'number', ['number', 'string']) as (
              sessionId: number,
              projectPath: string
            ) => number
          : undefined,
        getLastError: this.module.cwrap('rzweb_get_last_error', 'string', ['number']) as (sessionId: number) => string,
        autocomplete: hasAutocomplete
          ? this.module.cwrap('rzweb_autocomplete', 'string', ['number', 'string', 'number', 'number']) as (
              sessionId: number,
              input: string,
              cursorPos: number,
              maxResults: number
            ) => string
          : undefined,
        getCommandCatalog: hasCommandCatalog
          ? this.module.cwrap('rzweb_get_command_catalog', 'string', ['number']) as (
              sessionId: number
            ) => string
          : undefined,
        setWriteMode: hasSetWriteMode
          ? this.module.cwrap('rzweb_set_write_mode', 'number', ['number', 'number']) as (
              sessionId: number,
              enable: number
            ) => number
          : undefined,
        commitChanges: hasCommitChanges
          ? this.module.cwrap('rzweb_commit_changes', 'number', ['number']) as (
              sessionId: number
            ) => number
          : undefined,
        fileChanged: hasFileChanged
          ? this.module.cwrap('rzweb_file_changed', 'number', ['number', 'number', 'number']) as (
              sessionId: number,
              offset: number,
              length: number
            ) => number
          : undefined,
        getFileSize: hasGetFileSize
          ? this.module.cwrap('rzweb_get_file_size', 'number', ['number']) as (
              sessionId: number
            ) => number
          : undefined,
        // the 32-bit variant returns 0 above 2 gib.
        getFileSize64: typeof exported._rzweb_get_file_size64 === 'function'
          ? this.module.cwrap('rzweb_get_file_size64', 'string', ['number']) as (
              sessionId: number
            ) => string
          : undefined,
      };
    } catch (error) {
      if (typeof exported._rzweb_abi_version === 'function') throw error;
      return null;
    }
  }

  private hasNativeSession(): boolean {
    return this.nativeSessionId != null && this.nativeApi != null;
  }

  private ensureNativeSession(): boolean {
    if (!this.nativeApiChecked) {
      this.nativeApi = this.resolveNativeApi();
      this.nativeApiChecked = true;
    }

    if (!this.nativeApi) {
      return false;
    }

    if (this.nativeSessionId != null) {
      return true;
    }

    const sessionId = this.nativeApi.createSession();
    if (sessionId <= 0) {
      return false;
    }

    this.nativeSessionId = sessionId;
    return true;
  }

  private tellPlugins(): void {
    const { plugins, ownPlugins } = this.module;
    if (plugins?.problem) this.emitNotice({
      severity: 'warning', code: 'plugins-unread', message: 'Your plugins could not be read, so this file opened without them.', detail: plugins.problem,
    });
    for (const { name } of plugins?.files ?? []) {
      const reason = refusal(name, ownPlugins);
      if (reason) this.emitNotice({ severity: 'warning', code: 'plugin-refused', message: `The plugin ${name} was not loaded.`, detail: reason });
    }
  }

  checking = '';

  checkPlugin(plugin: PluginFile): string {
    this.checking = plugin.name;
    putPlugins(this.module.FS, [plugin]);
    if (!this.ensureNativeSession()) throw new Error('The engine did not start.');
    return refusal(plugin.name, this.module.ownPlugins);
  }

  private getNativeLastError(): string {
    if (!this.nativeApi || this.nativeSessionId == null) return '';
    try {
      return this.nativeApi.getLastError(this.nativeSessionId) ?? '';
    } catch {
      return '';
    }
  }

  private buildStablePaths({ name, ending }: RizinFile, hash: string): void {
    this.shownPath = '-' + sanitizeFileName(programName(name, ending));
    this.filePath = `${this.workDir}/${hash.slice(0, 16)}${this.shownPath}`;
    this.projectPath = `${this.workDir}/${hash}.rzdb`;
  }

  private runNativeCommand(command: string, options: RunCommandOptions = {}): RunCommandResult {
    if (!this.nativeApi || this.nativeSessionId == null) {
      throw new Error('No file is open in the engine.');
    }

    // cleared per command, so view errors never reach the terminal.
    this.stdoutBuffer = [];
    this.stderrBuffer = [];

    const startedAt = Date.now();
    const begun = performance.now();
    let size = 0;
    let failed = true;
    this.interrupted = false;
    this.stoppable = !this.finishing;
    this.command = command;

    try {
      const limit = Math.max(options.maxOutputBytes ?? this.runtimeConfig.maxOutputBytes, 1024);
      const result = this.nativeApi[options.direct ? 'command' : 'query'](this.nativeSessionId, command, limit);
      this.engineFile?.checkReads();
      if (this.interrupted) {
        this.stop.clear();
        result.error = stopped;
      }
      size = result.output.length;
      failed = !!result.error;
      if (result.error && (this.interrupted || !options.suppressNotice) && !options.returnFailure) throw new Error(result.error);
      if (result.truncated && !options.suppressNotice) {
        this.emitNotice({
          severity: 'error',
          code: 'output-truncated',
          message: (options.commandLabel || 'Command output') + ' exceeded ' + formatSize(limit) + '.',
          detail: 'Raise the limit for command output in Settings and open the file again for longer output.',
        });
      }
      const discard = !options.returnFailure && (result.error || result.invalidUtf8 || result.truncated);
      return {
        ...result,
        output: discard ? '' : options.raw ? result.output : this.cleanText(result.output),
        stderr: this.stderrBuffer.join('\n'),
        durationMs: Date.now() - startedAt,
        interrupted: this.interrupted,
      };
    } catch (error) {
      const detail = this.getNativeLastError();
      if (!options.suppressNotice && !this.interrupted) {
        this.emitNotice({
          severity: 'error',
          code: 'native-command-failed',
          message: options.commandLabel || 'Command execution failed.',
          detail: detail || (error instanceof Error ? error.message : String(error)),
        });
      }
      throw error;
    } finally {
      this.stoppable = false;
      this.command = undefined;
      this.trace.add({ command, ms: performance.now() - begun, size, failed });
    }
  }

  private rollBack(project: Uint8Array | null): void {
    if (!this.reopenProject(project)) {
      this._isOpen = false;
      throw new Error('Could not undo the unfinished stage. Reopen the last saved version.');
    }
  }

  private runSessionCommand(command: string, options: RunCommandOptions = {}): RunCommandResult {
    if (this.hasNativeSession()) {
      return this.runNativeCommand(command, options);
    }

    if (!this.filePath) {
      throw new Error('No file is open in the engine.');
    }

    return this.runCommand(command, this.filePath, options);
  }

  private runFunctionDetailCommand(command: string, label: string): RunCommandResult {
    const needsBootstrapAnalysis = !this.hasNativeSession();
    const finalCommand = needsBootstrapAnalysis
      ? `${this.getConfiguredAnalysisCommand()};${command}`
      : command;

    return this.runSessionCommand(finalCommand, {
      context: 'command',
      commandLabel: label,
      suppressNotice: true,
    });
  }

  private openDescriptor(api: NativeSessionApi, id: number, writeMode: boolean) {
    const opened = this.openFileIn(api, id, writeMode);
    if (opened) {
      this.openedMaps = knownMaps(this.mapCommand);
      this.headersOutdated = false;
      this.readOriginals = this.originalsOfFile();
    }
    return opened;
  }

  private openFileIn(api: NativeSessionApi, id: number, writeMode: boolean) {
    const target = this.file?.target;
    const cache = Number(this.runtimeConfig.ioCache);
    this.ownBase = this.highestBase = undefined;
    const options = this.file?.options;
    if (options) {
      const { openWith } = api;
      if (!openWith) throw new Error('This engine takes no start options. Install a newer one.');
      const way = { target, loadBase: this.loadBase, options };
      this.loadBase = undefined;
      Object.assign(this, openStarted({
        files: this.module.FS, run: this.readView,
        open: lines => openWith(id, this.filePath, lines, Number(writeMode), cache) ? undefined : this.getNativeLastError() || 'Rizin could not open this file.',
        refusal: () => target && targetRefusal(this.readView, target),
      }, way));
      if (target) configureTarget(this.readView, id, target, api.mapRaw);
      return 1;
    }
    if (!target) {
      const wanted = this.loadBase;
      this.loadBase = undefined;
      if (!api.openFile(id, this.filePath, Number(writeMode), cache)) return 0;
      this.ownBase = readBase(this.readView);
      // headerless files have no base to move.
      if (!wanted || !this.ownBase || wanted === this.ownBase) return 1;
      this.loadBase = wanted;
      this.highestBase = highestBase(this.readView, this.ownBase);
      return api.openRaw?.(id, this.filePath, '', 0, 0, wanted, cache) && readBase(this.readView) === wanted
        && (!writeMode || api.setWriteMode?.(id, 1));
    }
    if (!api.openRaw) throw new Error('This engine cannot open bytes with a processor of your choice. Install a newer one.');
    const opened = api.openRaw(id, this.filePath, target.arch, target.bits, Number(target.bigEndian), target.base, cache);
    if (opened) configureTarget(this.readView, id, target, api.mapRaw);
    return opened && (!writeMode || api.setWriteMode?.(id, 1));
  }

  private analysisKey() {
    return keyOf(this.module.runtimeKey, this.file?.target, this.loadBase, this.file?.options);
  }

  // `oob` in the terminal moves the file, without reanalysis.
  private followBase(): void {
    if (this.file?.target || !this.ownBase) return;
    const base = openedBase(this.readView, this.filePath);
    if (!base || base === (this.loadBase ?? this.ownBase)) return;
    this.loadBase = base === this.ownBase ? undefined : base;
    this.openedMaps = knownMaps(this.mapCommand);
    this.achievedDepth = 0;
    this.analysisCompleted = false;
  }

  private startNativeFileSession(writeMode = false): boolean {
    if (!this.filePath) {
      return false;
    }

    if (!this.ensureNativeSession() || !this.nativeApi || this.nativeSessionId == null) {
      this.emitNotice({
        severity: 'warning',
        code: 'native-session-unavailable',
        message: 'This engine keeps no file open between commands.',
        detail: 'Listings and graphs work, but each change of the function takes longer.',
      });
      return false;
    }

    this.tellPlugins();
    const opened = this.openDescriptor(this.nativeApi, this.nativeSessionId, writeMode);
    if (!opened && this.file?.target) {
      const said = this.getNativeLastError();
      throw targetRefusal(this.readView, this.file.target) ?? new Error(said || 'Could not map raw input.');
    }
    if (!opened && this.loadBase) throw baseRefusal(this.loadBase, this.highestBase);

    if (!opened) {
      const detail = this.getNativeLastError();
      this.emitNotice({
        severity: 'warning',
        code: 'native-session-open-failed',
        message: 'The engine could not keep this file open between commands. Each command opens it again and takes longer.',
        detail: detail || 'The engine gave no reason.',
      });
      this.nativeApi.closeSession(this.nativeSessionId);
      this.nativeSessionId = null;
      return false;
    }

    this.openedSettings = settingValues(this.settingCommand);
    this.applyDisplayDefaults();
    this.writeMode = writeMode;

    return true;
  }

  // reset on each open. scr.color=3 is truecolor, without scr.utf8 output is ascii.
  // tools read without colour, like the server.
  private plain = false;

  private applyDisplayDefaults(): void {
    this.runNativeCommand(
      'e scr.color=3;e scr.color.args=true;e scr.color.bytes=true;e scr.prompt=false;e scr.utf8=false;e scr.utf8.curvy=false;e log.level=3;e scr.pager=',
      { context: 'metadata', commandLabel: 'Native bootstrap', suppressNotice: true }
    );
    if (this.plain) this.runNativeCommand('e scr.color=0', { context: 'metadata', suppressNotice: true });
  }

  // projects carry their session's io settings.
  private settleProject(writeMode: boolean): void {
    const cache = writeMode && this.runtimeConfig.ioCache;
    this.runNativeCommand('e cfg.debug=false;e io.va=true;e io.cache=' + cache, {
      context: 'metadata', commandLabel: 'Session settings', suppressNotice: true, direct: true,
    });
    this.runNativeCommand(textListing, { context: 'metadata', commandLabel: 'Session settings', suppressNotice: true });
  }

  private restoreNativeProject(projectData: Uint8Array | undefined, writeMode = false, notify = true): boolean {
    if (!projectData || projectData.byteLength === 0 || !this.ensureNativeSession() || !this.projectPath || !this.nativeApi || this.nativeSessionId == null) {
      return false;
    }

    const whole = mendSignatures(projectData, () => this.persistNativeProject());
    try {
      this.module.FS.writeFile(this.projectPath, whole);
    } catch {
      return false;
    }

    const record = readRecord(projectData);
    if (this.nativeApi.applyProject) {
      dropChangedVariables(this.annotationCommand, projectData);
      const applied = this.nativeApi.applyProject(this.nativeSessionId, this.projectPath);
      this.dropProjectFile();
      if (applied) {
        this.record = record;
        this.applyDisplayDefaults();
        this.settleProject(writeMode);
        restoreMaps(this.mapCommand, this.openedMaps, record.maps);
        return true;
      }
      if (notify) this.emitNotice({
        severity: 'warning',
        code: 'apply-project-failed',
        message: 'Could not apply the saved project onto the open binary.',
        detail: this.getNativeLastError() || 'rzweb_apply_project returned failure.',
      });
      return false;
    }

    this.emitNotice({
      severity: 'info',
      code: 'apply-project-unavailable',
      message: 'This engine cannot put a project onto an open file (Poo), so it opens the file again with the project.',
      detail: 'Rebuild rzwasi with rzweb_apply_project and point VITE_WASM_BASE_URL at that dist.',
    });
    const loaded = this.nativeApi.loadProject(this.nativeSessionId, this.projectPath, 1);
    this.dropProjectFile();
    if (loaded) {
      this.record = record;
      this.applyDisplayDefaults();
      this.settleProject(writeMode);
    }
    return !!loaded;
  }

  // without work, it equals the freshly opened program.
  private async resume(project: Uint8Array, notify = true) {
    this.applyDisplayDefaults();
    if (hasWork(project, this.persistNativeProject())) return this.restoreNativeProject(project, false, notify);
    this.record = readRecord(project);
    restoreMaps(this.mapCommand, this.openedMaps, this.record.maps);
    return true;
  }

  private persistNativeProject(): Uint8Array | null {
    if (!this.hasNativeSession() || !this.nativeApi || this.nativeSessionId == null || !this.projectPath) {
      return null;
    }

    this.followBase();
    const { nativeApi: api, nativeSessionId: id, projectPath: path } = this;
    const done = saveAtBase(this.readView, this.loadBase ?? this.ownBase, () => api.saveProject(id, path, 0));
    const project = done ? readFsBytes(this.module, path) : null;
    this.dropProjectFile();
    if (!project) return null;
    const maps = mapChanges(this.mapCommand, this.openedMaps);
    if (maps) this.record.maps = maps.changes;
    if (maps?.lost.length) this.emitNotice({ severity: 'warning', code: 'map-not-kept', message: lostText(maps.lost) });
    return writeRecord(project, this.record);
  }

  // can take twice the program's memory, and is no longer needed.
  private dropProjectFile(): void {
    try {
      this.module.FS.unlink(this.projectPath);
    } catch {
      // there is none.
    }
  }

  private async presentProject() {
    const data = await this.persistNativeProject();
    if (!data?.byteLength) throw new Error(this.getNativeLastError() || 'Rizin did not produce project data for this binary.');
    return data;
  }

  async exportEarlier() {
    const { file, original, fileImage: image, runtimeConfig: { contextId } } = this;
    if (!this._isOpen || !file || !original || !image) throw new Error('Open a binary before saving a Rizin project.');
    const rzdb = await this.presentProject();
    const { context, workspace } = contextId ? await openProject(contextId) : {};
    return packEarlier({
      name: context?.name ?? file.name, rzdb, original, image, target: file.target, loadBase: this.loadBase, startOptions: file.options,
      extras: { ...workspace, debug: currentRecords(workspace?.debug, this.record.files), edits: this.edits.snapshot() },
    });
  }

  async exportForRizin(release?: '0.9', fromText = false) {
    const { file, original, fileImage: image, runtimeConfig: { contextId } } = this;
    if (!this._isOpen || !file || !original || !image) throw new Error('Open a binary before saving a Rizin project.');
    const { origin } = (contextId && (await openProject(contextId)).context) || {};
    return forRizin({
      rzdb: await this.presentProject(), name: file.name, unsaved: image !== original || origin?.kind === 'member', fromText, target: file.target, loadBase: this.loadBase, startOptions: file.options,
    }, release);
  }

  async exportProject(format: 'raw'): Promise<Uint8Array>;
  async exportProject(format?: ProjectFormat, attached?: boolean, fileHash?: string): Promise<Uint8Array | Blob>;
  // the page hashes large private files without blocking the engine.
  async exportProject(format: ProjectFormat = 'bundle', attached = false, fileHash = this._fileHash): Promise<Uint8Array | Blob> {
    const { file, original, fileImage: image } = this;
    if (!this._isOpen || !file || !original || !image) {
      throw new Error('Open a binary before saving a Rizin project.');
    }
    if (format === 'legacy') return (await this.exportEarlier()).data;
    if (format === 'raw' || format === 'raw-0.9') return (await this.exportForRizin(format === 'raw' ? undefined : '0.9')).rzdb;
    const data = await this.presentProject();
    const contextId = this.runtimeConfig.contextId;
    const { context, workspace = {} } = contextId ? await openProject(contextId) : {};
    const name = context?.name ?? file.name;
    const { files } = this.record;
    this._fileHash = fileHash;
    const withFile = format !== 'without-file';
    return joinParts(await packProject({
      name, rzdb: data, original, image,
      metadata: {
        target: file.target,
        options: file.options,
        analysisKey: await this.analysisKey(),
        runtime: import.meta.env.VITE_RIZIN_VERSION || 'unknown',
        runtimeKey: this.module.runtimeKey,
        originalHash: fileHash,
        editedFrom: context?.editedFrom,
        origin: context?.origin,
        ending: file.ending,
        achievedDepth: this.achievedDepth,
        analysisDepth: this.runtimeConfig.analysisDepth,
      },
      extras: {
        ...workspace, debug: currentRecords(workspace.debug, files), edits: this.edits.snapshot(),
        attached: attached && withFile ? await this.files.collect(files) : [],
      },
    }, withFile));
  }

  get runtimeKey() {
    return this.module.runtimeKey;
  }

  async exportForAnalysis(): Promise<Blob> {
    const { file, original, fileImage: image } = this;
    if (!this._isOpen || !file || !original || !image) throw new Error('Open a binary before analyzing it.');
    if (!this.runtimeConfig.contextId) throw new Error('Only a saved project can take over the result.');
    const rzdb = this.persistNativeProject();
    if (!rzdb?.length) throw new Error(this.getNativeLastError() || 'Rizin did not produce project data for this binary.');
    const debug = debugFile(this.record.files);
    const unnamed = ['/core/config', '/core/file'].reduce((project, section) => editSection(project, section, text =>
      text.split(this.shownPath).join('-program')), rzdb);
    const files = debug ? [{ ...debug, path: 'debug' }] : [];
    const parts = await packProject({
      name: 'program', original, image, rzdb: replaceRecord(unnamed, { ...this.record, files }),
      metadata: {
        target: file.target, options: file.options, analysisKey: await this.analysisKey(), runtime: 'page', runtimeKey: this.module.runtimeKey,
        originalHash: this._fileHash, ending: file.ending ?? endingOf(file.name), achievedDepth: this.achievedDepth, analysisDepth: this.runtimeConfig.analysisDepth,
      },
      extras: { edits: this.edits.snapshot(), attached: debug ? await this.files.collect([debug]) : [] },
    });
    this.sent = { project: await projectKey(rzdb), image };
    return joinParts(parts);
  }

  async takeAnalysis(project: Uint8Array, depth: number, wanted: number): Promise<void> {
    const { sent } = this;
    const now = this.persistNativeProject();
    if (!sent || sent.image !== this.fileImage || !now || await projectKey(now) !== sent.project) {
      throw new Error('The project was changed since it was sent, so the result does not fit any more. Nothing was replaced.');
    }
    const { analysisDepth } = this.runtimeConfig;
    this.runtimeConfig.analysisDepth = wanted;
    try {
      await this.importProject(project, undefined, depth);
    } catch (error) {
      this.runtimeConfig.analysisDepth = analysisDepth;
      throw error;
    }
    this.sent = undefined;
    await updateContext(this.runtimeConfig.contextId!, { analysisDepth: wanted });
  }

  async importProject(project: Uint8Array, revisionId?: string, depth?: number): Promise<void> {
    const load = () => this.loadProject(project, revisionId, depth);
    await (revisionId || depth ? load() : takeDatabase(load));
  }

  private async loadProject(projectData: Uint8Array, revisionId?: string, depth?: number): Promise<void> {
    if (!projectData || projectData.byteLength === 0) {
      throw new Error('The selected project file is empty.');
    }

    // a bare .rzdb names its file by path, so it must be open.
    if (!this._isOpen || !this.file) {
      throw new Error('Open the matching binary first, then load this raw Rizin project, or load a project saved from RzWeb.');
    }

    const revision = revisionId ? await getRevision(revisionId, this.original) : undefined;
    if (revisionId && (!revision || revision.contextId !== this.runtimeConfig.contextId)) {
      throw new Error('This snapshot belongs to another project.');
    }
    const ownProject = !revision && savedHere(projectData, this._fileHash);
    const image = revision ? revision.image ?? this.original : this.fileImage;
    const api = this.nativeApi;
    if (!image || !api?.applyProject || this.nativeSessionId == null || !this.runtimeConfig.contextId) {
      throw new Error('This project cannot be restored here. It is not saved, or the engine is too old.');
    }
    // plugins share state across cores: save before reset, count the new state only after commit.
    if (!await this.flush().catch(() => false)) {
      if (this.persistDirty) this.schedulePersist();
      throw new Error('Save or export your changes before restoring.');
    }
    const { analysisData, nativeSessionId } = this;
    const previous = this.state();
    if (!previous) {
      if (this.persistDirty) this.schedulePersist();
      throw new Error('The present state could not be saved first, so nothing was restored.');
    }
    try {
      const project = revision?.rzdb ?? projectData;
      const record = revision ? readRecord(project) : depth ? { ...readRecord(project), files: this.record.files } : takeRecord(project, this.record);
      const { files } = record;
      await this.files.prepare(files, this.original!, this.filePath);
      this.stageImage(image);
      this.files.stage(files);
      this.loadBase = projectBase(project);
      const opened = this.openDescriptor(api, nativeSessionId, false);
      const layout = opened && !revision && !ownProject ? fileLayout(this.readView) : null;
      if (!opened || !await this.resume(project, false)) {
        throw new ToolError('damaged-project', this.getNativeLastError() || 'Rizin could not load this project.');
      }
      this.record = record;
      if (layout) {
        checkProjectFile(this.readView, layout);
        this.emitNotice({
          severity: 'warning', code: 'project-unverified', message: 'Cannot confirm that this project belongs to the open file.',
          detail: 'It stores no file hash. Check a known function before you keep working.',
        });
      }
      this.writeMode = false;
      this.fileImage = image;
      this.edits.restore(depth ? previous.edits : revision?.editHistory, image);
      this.imageChanged = revision ? !!revision.image : previous.imageChanged;
      this.achievedDepth = depth ?? reusableDepth(await this.analysisKey(), revision);
      if (depth) this.neverAnalyzed = false;
      this.analysisCompleted = this.achievedDepth >= this.runtimeConfig.analysisDepth;
      this.analysisData = { functions: [], strings: [], imports: [], exports: [], sections: [], info: null, functionDetails: {} };
      // keep the position for older revisions. project files bring their own.
      if (revision || depth) this.runNativeCommand('s ' + previous.seek);
      this.refreshCurrentAddress();
      await this.refreshAnalysisData({
        markAnalysisComplete: this.analysisCompleted, refreshFunctions: true, refreshStrings: true,
        refreshImports: true, refreshExports: true, refreshSections: true, refreshInfo: true,
      }, false);
      this.note(revision ? restoreChange(revision) : depth ? 'Analyzed on the online server' : 'Rizin project loaded from a file');
      if (!await this.persistCurrentAnalysis(depth ? 'analysis' : 'restore', { restoredFrom: revision?.id })) throw new Error('Could not save the restored project.');
      this.keepSeek();
      this.dirty = false;
      this.persistDirty = false;
    } catch (error) {
      this.changes = [];
      this.analysisData = analysisData;
      this.returnTo(previous);
      if (this.persistDirty) this.schedulePersist();
      throw error;
    }
    this.emitAnalysisChanged();
  }

  setWriteMode(enable: boolean): boolean {
    if (!this._isOpen || !this.file) {
      throw new Error('Open a file before you unlock editing.');
    }
    if (!this.hasNativeSession() || !this.nativeApi || this.nativeSessionId == null) {
      throw new Error('This engine cannot change bytes. Install a newer one.');
    }

    if (enable && !this.keepsBytes) {
      throw new Error('This engine loses changed bytes when a project is opened again. Install a newer one to edit them.');
    }

    if (this.nativeApi.setWriteMode) {
      if (!this.nativeApi.setWriteMode(this.nativeSessionId, enable ? 1 : 0)) {
        throw new Error(this.getNativeLastError() || 'The engine did not change between reading and writing.');
      }
    } else {
      this.runNativeCommand(enable ? 'oo+' : 'oo', {
        context: 'metadata',
        commandLabel: 'Toggle write mode',
        suppressNotice: true, direct: true,
      });
    }

    this.applyDisplayDefaults();
    this.writeMode = enable;
    this.refreshCurrentAddress();
    return this.writeMode;
  }

  // raw file access: the hex view edits physical offsets, mapped or not, like hxd.

  private readView = (cmd: string) => {
    const result = this.runSessionCommand(cmd, {
      context: 'metadata', commandLabel: cmd, suppressNotice: true, returnFailure: true, maxOutputBytes: listBytes(cmd, this.runtimeConfig.maxOutputBytes),
    });
    // an empty pdj on a short map may be retried by byte count.
    if (cmd.startsWith('pdj ') && !result.output && !result.interrupted && !result.truncated && !result.invalidUtf8) return '';
    return requireComplete(result);
  };

  private readPlain = (cmd: string) => this.stripAnsi(this.readView(cmd));

  // the app's own reads ignore the user's output limit.
  private mapCommand = (command: string) => requireComplete(this.runSessionCommand(command, {
    context: 'metadata', commandLabel: command, suppressNotice: true, returnFailure: true, raw: true, maxOutputBytes: DEFAULT_MAX_OUTPUT_BYTES,
  }));

  mappedPage(address: string) {
    if (!this.hasNativeSession()) throw new Error('No file is open in the engine.');
    return mappedPage(address, this.readPlain, Boolean(this.file?.target));
  }

  readFileSlice(offset: number, length: number): Uint8Array {
    if (!this.fileImage || offset < 0) return new Uint8Array(0);
    return this.fileImage.slice(offset, offset + length);
  }

  readCompared(offset: number, length: number): { bytes: Uint8Array; before?: Uint8Array } {
    const bytes = this.readFileSlice(offset, length);
    if (!this.original || this.original === this.fileImage) return { bytes };
    const before = this.original.slice(offset, offset + length);
    return sameBytes(bytes, before) ? { bytes } : { bytes, before };
  }

  searchFileBytes(needle: Uint8Array, caseInsensitive: boolean, options?: SearchOptions, cancelled?: () => boolean, progress?: (done: number) => void) {
    if (!this.fileImage) throw new Error('No file open.');
    return scanBytes(this.fileImage, needle, caseInsensitive, options, cancelled, (done, total) => {
      this.reading(done, total);
      progress?.(done);
    });
  }

  patchFile(offset: number, hex: string): { ok: boolean; error?: string } {
    if (!this.writeMode) return { ok: false, error: 'Unlock editing first.' };
    if (!Number.isSafeInteger(offset)) return { ok: false, error: 'Invalid offset.' };
    const clean = hex.replace(/\s/g, '');
    if (!/^[0-9a-f]+$/i.test(clean) || clean.length % 2 !== 0) {
      return { ok: false, error: 'Enter an even number of hex digits.' };
    }
    const image = this.fileImage;
    if (!image) return { ok: false, error: 'No binary is open.' };
    const bytes = new Uint8Array(clean.length / 2);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    if (offset < 0 || offset + bytes.length > image.size) {
      return { ok: false, error: 'Patch is out of range.' };
    }
    if (sameBytes(image.slice(offset, offset + bytes.length), bytes)) return { ok: true };
    const before = this.moment();
    this.recordEdit(before, this.showChange(image.copy().write(offset, bytes), offset, bytes.length));
    this.markEdited();
    return { ok: true };
  }

  private moment(): Moment {
    return {
      image: this.fileImage!, imageChanged: this.imageChanged, depth: this.achievedDepth, edits: this.edits.snapshot(),
    };
  }

  private state(): State | null {
    const project = this.persistNativeProject();
    return project?.length && this.fileImage ? {
      ...this.moment(), project, loadBase: this.loadBase, completed: this.analysisCompleted, neverAnalyzed: this.neverAnalyzed,
      writeMode: this.writeMode, dirty: this.dirty, seek: this.currentAddress,
    } : null;
  }

  private returnTo({ project, image, depth, edits, completed, seek, ...rest }: State): void {
    Object.assign(this, rest, { fileImage: image, achievedDepth: depth, analysisCompleted: completed });
    this.edits.restore(edits, image);
    this.stageImage(image);
    if (!this.reopenProject(project, seek)) {
      this._isOpen = false;
      throw new Error('Could not go back to the project as it was. Reopen the last saved version.');
    }
    this.followSeek();
  }

  private recordEdit(before: Moment, after: FileBytes): boolean {
    const result = this.edits.record(before.image, after);
    if (result === 'dropped') this.keepMoment(before);
    return result !== 'same';
  }

  // undo cannot cross this edit, so history must.
  private keepMoment(before: Moment): void {
    const note = (outcome: string, detail?: string) => this.emitNotice({
      severity: 'warning', code: 'undo-limit', message: 'This change is too large to undo' + outcome, detail,
    });
    if (!this.runtimeConfig.contextId) {
      note('.');
      return;
    }
    void this.persistCurrentAnalysis('manual', {
      moment: { ...before, project: this.persistNativeProject() }, changes: this.changes.splice(0),
    })
      .catch(() => false)
      .then(saved => saved
        ? note('. The state before it is in the project history.', 'Snapshot of ' + new Date().toLocaleTimeString())
        : note(', and the state before it could not be saved.'));
  }

  async refreshResizedImage() {
    await this.refreshAnalysisData({
      markAnalysisComplete: false, refreshFunctions: true, refreshStrings: true,
      refreshImports: true, refreshExports: true, refreshSections: true, refreshInfo: true,
    });
  }

  resizeFile(size: number, fill = 0) {
    const image = this.fileImage;
    if (!image || !this.writeMode) throw new Error('Unlock editing first.');
    if (!Number.isSafeInteger(size) || size < 1) throw new Error('Enter a size of at least one byte.');
    if (!Number.isInteger(fill) || fill < 0 || fill > 255) throw new Error('Invalid fill byte.');
    if (size === image.size) return;
    // filled blocks take memory, and each later edit copies their list.
    if (fill && size - image.size > 2 ** 34) throw new Error('A file can grow by up to 16 GiB at once with this fill byte. With 00 it can grow by more.');
    const before = this.moment();
    const next = image.copy().resize(size, fill);
    this.replaceImage(next);
    this.recordEdit(before, next);
  }

  spliceFile(offset: number, removed: number, size: number, pattern: Uint8Array) {
    const image = this.fileImage;
    if (!image || !this.writeMode) throw new Error('Unlock editing first.');
    const next = spliced(image, offset, removed, size, pattern);
    const before = this.moment();
    if (next.size === image.size) {
      if (this.recordEdit(before, this.showChange(next, offset, size))) this.markEdited();
      return;
    }
    this.replaceImage(next);
    this.recordEdit(before, next);
  }

  resetImage() {
    const { fileImage: image, original } = this;
    if (!this.writeMode || !image || !original) throw new Error('Unlock editing first.');
    const span = image.span(original);
    if (!span) return;
    const before = this.moment();
    if (image.size === original.size) this.showChange(original, span[0], span[1] - span[0]);
    else this.replaceImage(original);
    if (this.recordEdit(before, original)) this.markEdited();
  }

  // loader and map see a new size only after reopening. the original survives a failure.
  private replaceImage(next: FileBytes) {
    const api = this.nativeApi;
    const id = this.nativeSessionId;
    const previous = this.fileImage;
    const { getFileSize, getFileSize64 } = api ?? {};
    if (!previous || !api?.applyProject || !getFileSize || id == null) {
      throw new Error('This engine cannot open a file again after its size changed. Install a newer one.');
    }
    const opened = () => getFileSize64 ? Number(getFileSize64(id)) : getFileSize(id);
    if (this.file?.target) validateTarget(this.file.target, next.size);
    const backup = this.persistNativeProject();
    if (!backup?.length) throw new Error('Could not save state before resize.');
    const reopen = (bytes: FileBytes) => {
      this.stageImage(bytes);
      if (!this.openDescriptor(api, id, this.writeMode) || !this.restoreNativeProject(backup, this.writeMode)
          || opened() !== bytes.size) throw new Error('Rizin could not reopen this file size.');
      this.refreshCurrentAddress();
    };
    try {
      reopen(next);
    } catch (error) {
      try {
        reopen(previous);
      } catch {
        this._isOpen = false;
        throw new Error('Resize rollback failed. Reopen the last saved version.');
      }
      throw error;
    }
    this.fileImage = next;
    this.markEdited();
  }

  replayEdit(direction: EditDirection) {
    const image = this.fileImage;
    if (!this.writeMode || !image) throw new Error('Unlock editing first.');
    return this.edits.apply(direction, (offset, bytes, replaced) => {
      if (replaced !== bytes.length) {
        if (offset + replaced !== image.size) throw new Error('Edit no longer matches this file.');
        this.replaceImage(image.copy().resize(offset + bytes.length).write(offset, bytes));
        return;
      }
      this.showChange(image.copy().write(offset, bytes), offset, bytes.length);
      this.markEdited();
    });
  }

  private showChange(next: FileBytes, offset: number, length: number): FileBytes {
    this.stageImage(next);
    this.fileImage = next;
    if (this.nativeSessionId != null) this.nativeApi?.fileChanged?.(this.nativeSessionId, offset, length);
    return next;
  }

  async compareRevision({ revisionId, projectId, page = 0, whole, named }: import('./changes').Comparison = {}) {
    if (named) await this.flush().catch(() => false);
    if (!this.file || !this.original || !this.fileImage) throw new Error('No file open.');
    const current = this.runtimeConfig.contextId;
    if ((projectId || revisionId) && !current) throw new Error('Private workspace has no saved comparisons.');
    const project = projectId ? await getContext(projectId) : undefined;
    if (projectId && !project) throw new Error('The comparison project was removed.');
    const revision = revisionId ? await getRevision(revisionId, projectId ? null : this.original) : null;
    if (revisionId && (!revision || revision.contextId !== (projectId ?? current))) {
      throw new Error('The version to compare with is no longer stored.');
    }
    const baseline = revision?.image ?? (project ? await openOriginal(project.artifactHash) : this.original);
    if (!baseline) throw new Error('Comparison bytes unavailable.');
    const { fileImage: image, file: { name }, head } = this;
    const rest = stopper(this.stopped(), stopped);
    const step = async (at: number) => {
      await rest();
      this.reading(at, image.size);
    };
    const changes = { size: image.size,
      ...await (whole ? everyChange(baseline, image, step) : compareImages(baseline, image, { skip: page * DIFF_PAGE }, step)) };
    if (!named) return changes;
    const before = await imageHash(project?.artifactHash ?? this._fileHash, revision?.stored, revision?.image);
    return { ...changes, baseline: { name: project?.name ?? name, revision: revisionId ?? null, ...hashFields(before), size: baseline.size },
      current: { name, revision: head, ...hashFields(await this.hashOf(image)), size: image.size } };
  }

  private stageImage(bytes: FileBytes): void {
    if (this.engineFile) return this.engineFile.set(bytes);
    this.engineFile = new EngineFile(this.module.FS, this.filePath, bytes);
    this.engineFile.reading = (at, size) => this.reading(at, size);
  }

  // pre session abi engines report byte edits saved and lose them.
  private get keepsBytes(): boolean {
    return '_rzweb_abi_version' in this.module;
  }

  // `oo+` and `e io.cache=true` unlock too.
  private get lock() {
    const files = parseNativeJson(this.readView('olj')) as { uri?: string; writable?: boolean }[];
    const writable = files.some(file => file.uri === this.filePath && file.writable);
    return { writable, unlocked: writable || this.readView('e io.cache').trim() === 'true' };
  }

  private called(source: string, seen = new Set<string>()): string[] {
    const add = (name: string, text: () => string | undefined) => {
      if (seen.has(name)) return [];
      seen.add(name);
      const found = text() ?? '';
      return found ? [found, ...this.called(found, seen)] : [];
    };
    // macros run when called, not defined.
    const body = '((?:[^()\\r\\n]|\\([^()\\r\\n]*\\))*)\\)';
    const direct = [...source.matchAll(new RegExp('\\([^;()\\r\\n]*;' + body + '\\(', 'g'))].flatMap(([, commands]) => [commands, ...this.called(commands, seen)]);
    source = source.replace(new RegExp('(^|[;\\r\\n])[^\\S\\r\\n]*\\(' + body, 'g'), '$1');
    return [...direct,
      ...[...source.matchAll(/\.\(\s*([^\s;()]+)/g)].flatMap(([, name]) => add('(' + name, () =>
        this.readPlain('(').split('\n').find(line => line.startsWith(`(${name};`) || line.startsWith(`(${name} `))?.slice(1, -1).replace(/^[^;]*;/, ''))),
      ...[...source.matchAll(/(?:^|[;\n])[^\S\n]*(\$[\w.]+)(?=\s*(?:$|[;@~|>\n]))/g)].flatMap(([, name]) => add(name, () => {
        const text = this.readPlain('$*').split('\n').find(line => line.startsWith(name + '='))?.slice(name.length + 1);
        return text?.startsWith('base64:') ? utf8(atob(text.slice(7))) : text;
      })),
      ...[...source.matchAll(/(?:^|[;\n])[^\S\n]*\. +([^\s;]+)/g)].flatMap(([, path]) => add('.' + path, () => {
        try {
          const bytes = this.module.FS.readFile(path) as Uint8Array<ArrayBuffer>;
          return bytes.length < 2 ** 20 ? new TextDecoder().decode(bytes) : undefined;
        } catch {
          return undefined;
        }
      })),
    ];
  }

  // decompilers can overflow the stack and end the engine, so save first.
  private async saveForDecompiler(source: string) {
    if (!this.persistDirty) return;
    const functions = (this.analysisData?.functions ?? []) as FunctionLike[];
    const long = [...source.matchAll(/\bpd[gdz]\w*(?:\s*@\s*(0x[0-9a-f]+)\b)?/gi)].some(([, at]) =>
      functions.some(({ offset, nbbs }) => Number(nbbs) > LONG_FUNCTION && (!at || address64(offset) === address64(at))));
    if (long) await this.flush().catch(() => false);
  }

  // fetched up front, to show progress and allow stopping.
  async loadLater(source: string, cancelled = () => false): Promise<void> {
    await this.saveForDecompiler(source);
    const data = this.engineData;
    if (!data?.names.length || !this.hasNativeSession()) return;
    const whole = [source, ...this.called(source)].join('\n');
    const load = async (names: string[]) => {
      await data.load(names.filter(name => data.lacks(name)), () => cancelled() || this.stop.requested(), (done, total) => this.reading(done, total, true));
      this.reading(0, 0);
    };
    const setting = (name: string) => this.readPlain('e ' + name).trim();
    const about = () => {
      // iIj fails on raw bytes.
      const file = (parseNativeJson(this.readView('ij')) as {
        bin?: { bintype?: string; lang?: string; subsys?: string; arch?: string; bits?: number; class?: string };
      }).bin ?? {};
      const { bintype: bin, lang = '', subsys = '' } = file;
      return { bin, file, arch: setting('asm.arch'), bits: setting('asm.bits'), cxx: /^(?:c\+\+|rust)/i.test(lang), driver: /native/i.test(subsys) };
    };
    const plugins = startedPlugins(whole, this.module.manifest?.plugins ?? [], data.names);
    if (data.names.includes('plugins/keystone.wasm')
      && startsKeystone(whole, { arch: setting('asm.arch'), assembler: setting('asm.assembler'), syntax: setting('asm.syntax') })) plugins.push('keystone');
    if (plugins.length) {
      const files = plugins.map(name => pluginFile(name, data.names));
      await load(plugins.includes('retdec') ? [...files, ...retdecNames(data.names, about())] : files);
      if (plugins.includes('ghidra') && !files.some(name => data.failed(name))) await load(this.ghidraFiles(data.names));
    }
    if (!appliesSignatures(whole) || ['flirt.sigdb.load.system', 'analysis.apply.signature'].some(name => setting(name) === 'false')) return;
    const target = about();
    await load(signatureNames(whole, data.names, { ...target, bits: signatureBits(target.arch, target.bits, target.file) }));
  }

  private ghidraFiles(names: string[]): string[] {
    try {
      const folder = this.readPlain('e ghidra.sleighhome').trim();
      const lists = this.module.FS.readdir(folder).filter(name => name.endsWith('.ldefs'))
        .map(name => this.module.FS.readFile(`${folder}/${name}`, { encoding: 'utf8' }) as string);
      return ghidraNames(this.readPlain('e ghidra.lang').trim() || this.readPlain('pdgss').trim(), lists, names);
    } catch {
      return [];
    }
  }

  laterMissing(name: string, error: unknown): void {
    this.unread.push(unreadFile(name, error));
  }

  laterRead(name: string): void {
    for (const [part, { id, files }] of this.unreadNotes) {
      if (!files.delete(name) || files.size) continue;
      this.unreadNotes.delete(part);
      this.withdrawNotice(id);
    }
  }

  tellUnread(): void {
    for (const { part, files, message, detail } of unreadNotices(this.unread.splice(0))) {
      const earlier = this.unreadNotes.get(part);
      const id = this.emitNotice({ severity: 'warning', code: part === signatureSet ? 'signatures-missing' : 'plugin-missing', message, detail });
      if (earlier && earlier.id !== id) this.withdrawNotice(earlier.id);
      this.unreadNotes.set(part, { id, files: new Set(files) });
    }
  }

  private refusedFor(source: string) {
    return this.hasNativeSession() ? wrongSetting(command => this.stripAnsi(this.mapCommand(command)), this.settingScope, source) : undefined;
  }

  // another writable file may be the target.
  private lockedFor(source: string): boolean {
    if (this.writeMode || !this.hasNativeSession() || !this.keepsBytes || ![source, ...this.called(source)].some(writesLocked) || this.lock.unlocked) return false;
    const files = parseNativeJson(this.readView('olj')) as { uri?: string; writable?: boolean }[];
    return !files.some(file => file.writable && !/^(?:null|vfile):/.test(file.uri ?? ''));
  }

  private followLock(): void {
    const { writable, unlocked } = this.lock;
    // `oo` reopens read only, whatever the cache.
    if (this.writeMode && !writable) this.setWriteMode(false);
    else if (unlocked && !(this.writeMode && writable)) this.setWriteMode(true);
    else this.writeMode = unlocked;
  }

  private markEdited(): void {
    this.scriptUndo = null;
    this.dirty = true;
    this.imageChanged = true;
    this.headersOutdated = true;
    this.achievedDepth = 0;
    this.analysisCompleted = false;
    if (this.analysisData) {
      this.analysisData.functionDetails = {};
      // new objects, as only those are sent.
      this.analysisData.reports = Object.fromEntries(Object.entries(this.analysisData.reports ?? {}).map(([name, report]) => [name,
        report.status === 'ready' || report.status === 'partial' ? { ...report, status: 'stale', message: fileChanged } : report]));
    }
    this.schedulePersist();
    this.emitAnalysisChanged();
  }

  private syncWrites(): void {
    const previous = this.fileImage;
    if (!previous || this.nativeSessionId == null || !this.keepsBytes) return;
    this.followLock();
    const failure = this.writeMode && this.commitWrites();
    // other writes may have landed even if locked again.
    this.readBack(previous);
    if (failure) throw new Error(failure);
  }

  private commitWrites(): string | undefined {
    if (!this.nativeApi?.commitChanges) this.runNativeCommand('wci');
    else if (!this.nativeApi.commitChanges(this.nativeSessionId!)) return this.getNativeLastError() || 'The changed bytes were not written.';
  }

  private readBack(previous: FileBytes): void {
    if (!this.engineFile?.written) return;
    const next = this.engineFile.take();
    if (next.size !== previous.size) {
      // restore old bytes first, then validate and reopen as the page does.
      this.stageImage(previous);
      if (!next.size) throw new Error('A file must keep at least one byte.');
      const before = this.moment();
      this.replaceImage(next);
      this.recordEdit(before, next);
      return;
    }
    if (!this.recordEdit(this.moment(), next)) return this.stageImage(previous);
    this.fileImage = next;
    this.markEdited();
  }

  private hashOf(image: FileBytes) {
    return imageHash(this._fileHash, packImage(this._fileHash, this.original!, image), image);
  }

  // a partial export does not count as downloading the edits.
  async exportBinary(text?: TextLayout, part?: FilePart): Promise<{ data: Blob; name: string }> {
    if (!this.file || !this.fileImage) throw new Error('No binary is open.');
    const image = this.fileImage;
    // surfaces a vanished file now, as the browser reads it lazily.
    await image.source.blob?.slice(0, 1).arrayBuffer().catch(() => { throw fileGone(this.file!.name); });
    if (part) return { data: toBlob(image).slice(part.offset, part.offset + part.size), name: this.file.name };
    const contextId = this.runtimeConfig.contextId;
    if (contextId) await rememberDownload(contextId, await this.hashOf(image)).catch(() => false);
    this.downloaded = image;
    const data = text ? new Blob([...writeText(text, this.original!, image)] as BlobPart[], { type: 'text/plain' }) : toBlob(image);
    return { data, name: this.file.name };
  }

  async copyProject(): Promise<{ file: RizinFile; project: Uint8Array }> {
    const project = await this.exportProject('raw');
    return { file: { name: this.file!.name, ending: this.file!.ending, target: this.file!.target, data: toBlob(this.fileImage!) }, project };
  }

  async exportRange(offset: number, length: number) {
    return (await this.exportBinary(undefined, { offset, size: length })).data;
  }

  private get debugged() {
    if (!this.original || this.file?.target) throw new Error('Debug files require a program that was opened with its detected target.');
    return this.original;
  }

  matchDebugFile(data: Uint8Array) {
    return matchDebugFile(this.debugged, data);
  }

  debugQuery() {
    return debugQuery(this.debugged);
  }

  debugNote() {
    return this.original && !this.file?.target ? debugNote(this.original) : null;
  }

  private get imageState() {
    const { fileImage: image, downloaded } = this;
    if (this.compared?.image !== image || this.compared.downloaded !== downloaded) {
      const changed = !!image && !!this.original && !image.same(this.original);
      const revision = (this.compared?.revision ?? 0) + (this.compared?.image === image ? 0 : 1);
      this.compared = { image, downloaded, changed, pending: changed && !(downloaded && image.same(downloaded)), revision };
    }
    return this.compared;
  }

  capabilities() {
    const exported = this.module as RizinModule & Record<string, unknown>;
    const commands = this.getCommandCatalog();
    return {
      ...this.module.profile,
      checkedCommands: typeof exported._rzweb_cmd_checked === 'function',
      wideRawMaps: typeof exported._rzweb_map_raw64 === 'function',
      decompilers: listingEngines(commands),
      commandCount: Object.keys(commands).length,
      achievedDepth: this.script?.depth ?? this.achievedDepth,
      writeMode: this.lock.unlocked,
      maxOutputBytes: this.runtimeConfig.maxOutputBytes,
    };
  }

  async runScriptAndRefresh(source: string, language: ScriptLanguage): Promise<ScriptResult> {
    if (!this.hasNativeSession()) return this.runScript(source, language);
    if (this.persistDirty) {
      if (!await this.flush().catch(() => false)) this.schedulePersist();
      await this.yield();
    }
    const script = this.newScript();
    const removed = watchRemovals(this.readView, source, this.record.removed);
    const { fileImage: image, writeMode } = this;
    await this.placeFiles(source);
    const result = await this.runScript(source, language, script);
    if (result.locked) {
      if (script.before) this.returnTo(script.before);
      this.commandFiles.clear();
      return result;
    }
    this.record.removed = removed();
    await this.takeWrittenFiles(result);
    this.followSeek();
    try {
      this.syncWrites();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      result.error = [result.error, reason].filter(Boolean).join('\n');
    }
    this.countStages(script.depth, this.fileImage !== image && !script.writes);
    await this.refreshAnalysisData(this.refreshPlan(script.effect));
    if (script.effect !== 'none' && await this.keepUndo(source, script.before)) result.changed = true;
    if (!writeMode && this.writeMode) result.unlocked = true;
    return result;
  }

  private newScript(): ScriptRun {
    return { effect: 'none', before: null, depth: this.achievedDepth, writes: false, stale: new Set() };
  }

  async runScript(source: string, language: ScriptLanguage, script = this.newScript()): Promise<ScriptResult> {
    const error = this.scriptIssue();
    if (error) return { output: '', error };
    this.script = script;
    try {
      return await this.scripts.run(source, language);
    } finally {
      this.script = null;
    }
  }

  private scriptIssue() {
    if (!this._isOpen || !this.file) return 'Open a file before you run a script.';
    return this.hasNativeSession() ? null : 'This engine runs no scripts. Install a newer one.';
  }

  endWait() {
    this.scripts.endWait();
  }

  scriptCall(name: ApiName, args: unknown[]): unknown {
    const issue = this.scriptIssue();
    if (issue) throw new Error(issue);
    try {
      return (this.checkedCalls as Partial<Record<ApiName, (...args: unknown[]) => unknown>>)[name]!(...args);
    } catch (error) {
      throw new Error(reasonOf(error));
    }
  }

  private beforeScriptStep(effect: CommandEffect): void {
    const { script } = this;
    if (!script || effect === 'none') return;
    if (script.effect === 'none') script.before = this.state();
    if (script.effect !== 'file') script.effect = effect;
    script.stale.add('functions');
    if (effect === 'file') script.stale.add('strings');
  }

  private afterScriptStep(source: string, result: TimedCommand): void {
    const { script } = this;
    const writes = writesBytes(source);
    if (writes && this.lock.unlocked) result.error = [result.error, this.commitWrites()].filter(Boolean).join('\n') || undefined;
    else if (writes && !this.engineFile?.written) result.error = lockedReason(result);
    if (!script) return;
    script.writes ||= writes;
    if (!result.error) script.depth = depthAfter(script.depth, source, result.stderr);
  }

  private renewList(list: 'functions' | 'strings'): void {
    if (!this.script?.stale.delete(list)) return;
    if (list === 'strings') this.scanStrings();
    else this.loadArrayIntoAnalysis('functions', ...reportCommands.functions);
  }

  private async keepUndo(source: string, before: State | null): Promise<boolean> {
    const after = this.state();
    const same = !!before && before.image === after?.image && await projectKey(before.project) === await projectKey(after.project);
    if (same && before.writeMode === after!.writeMode) return false;
    if (!same) {
      this.note(scriptChange(source));
      this.schedulePersist();
    }
    if (before && after) this.scriptUndo = { before, seek: after.seek, writeMode: after.writeMode };
    return !same;
  }

  async forQuestion<Result>(question: string, run: () => Promise<Result>): Promise<Result> {
    const held = this.scriptUndo?.question === question ? this.scriptUndo.before : question === this.lastQuestion ? null : this.state();
    this.asked = held && { question, before: held };
    this.lastQuestion = question;
    try {
      return await run();
    } finally {
      if (this.scriptUndo?.question !== question && this.asked) this.lastQuestion = undefined;
      this.asked = null;
    }
  }

  async undoScript(): Promise<void> {
    if (!this.scriptUndo) throw new Error('No script changes to undo.');
    await this.flush().catch(() => false);
    const { before, question, ...after } = this.scriptUndo;
    const current = this.state();
    if (!current) throw new Error('Rizin could not save the project, so nothing was undone.');
    // a place or lock the user chose afterwards stays.
    const seek = current.seek === after.seek ? before.seek : current.seek;
    const writeMode = current.writeMode === after.writeMode ? before.writeMode : current.writeMode;
    try {
      this.returnTo({ ...before, seek, writeMode });
    } catch (error) {
      this.returnTo(current);
      throw error;
    }
    this.lastQuestion = undefined;
    this.note(question === undefined ? 'Script changes undone' : 'Changes of the assistant undone');
    await this.refreshAnalysisData(this.refreshPlan('file'));
    this.schedulePersist();
  }

  get isOpen(): boolean {
    return this._isOpen;
  }

  get currentFile(): RizinFile | null {
    return this.file;
  }

  get analysis(): AnalysisData | null {
    return this.analysisData;
  }

  get isAnalysisComplete(): boolean {
    return this.analysisCompleted;
  }

  get fileHash(): string {
    return this._fileHash;
  }

  get cacheHit(): boolean {
    return this._cacheHit;
  }

  getAutocomplete(input: string, cursorPos: number, maxResults: number): RizinAutocompleteResult | null {
    const safeCursorPos = scalarBoundary(input, cursorPos);
    const line = completionLine(input, safeCursorPos);
    const safeMaxResults = Math.max(1, Math.min(maxResults, 100));
    if (line && this.hasNativeSession() && this.nativeApi?.autocomplete && this.nativeSessionId != null) {
      try {
        const raw = this.nativeApi.autocomplete(this.nativeSessionId, input, line.cursorBytes, safeMaxResults);
        const parsed = this.parseJSON(raw);
        if (isRecord(parsed) && Array.isArray(parsed.options)) {
          const options = parsed.options
            .filter((option): option is string => typeof option === 'string' && option.length > 0)
            .slice(0, safeMaxResults);

          const start = line.toIndex(parsed.start);
          const end = line.toIndex(parsed.end);
          if (options.length && start != null && end != null && start <= safeCursorPos && end >= safeCursorPos) {
            return {
              start,
              end,
              endString: typeof parsed.endString === 'string' ? parsed.endString : '',
              options,
            };
          }
        }
      } catch {
        // the list of commands completes it below.
      }
    }

    return this.buildCommandAutocompleteFallback(input, safeCursorPos, safeMaxResults);
  }

  getCommandCatalog(): Record<string, RizinCommandHelpEntry> {
    if (this.commandCatalogCache) {
      return this.commandCatalogCache;
    }

    let catalog = this.loadCommandCatalogFromNative();
    if (!catalog || Object.keys(catalog).length === 0) {
      catalog = this.loadCommandCatalogFromHelpSearch();
    }

    this.commandCatalogCache = catalog ?? {};
    return this.commandCatalogCache;
  }

  get allNotices(): RizinNotice[] {
    return [...this.notices];
  }

  snapshot(): RizinStateSnapshot {
    return {
      currentAddress: this.currentAddress,
      isOpen: this._isOpen,
      saveIssue: this.saveIssue,
      head: this.head,
      isAnalysisComplete: this.analysisCompleted,
      analysisState: this.analysisCompleted && (this.runtimeConfig.analysisDepth || !this.neverAnalyzed) ? 'complete'
        : this.neverAnalyzed ? 'new' : 'partial',
      analyzed: { depth: this.achievedDepth, wanted: this.runtimeConfig.analysisDepth, runs: this.record.runs },
      fileHash: this._fileHash,
      cacheHit: this._cacheHit,
      notices: [...this.notices],
      lastStderr: this.lastCommandStderr,
      fileName: this.file?.name ?? null,
      loadBase: this.loadBase ?? null,
      ownBase: this.ownBase ?? null,
      imageSize: this.imageSize,
      imageRevision: this.imageState.revision,
      writeMode: this.writeMode,
      edits: this.edits.state,
      canUndoScript: !!this.scriptUndo && this.scriptUndo.question === undefined,
      undoQuestion: this.scriptUndo?.question,
      isDirty: this.dirty,
      changedBytes: this.imageState.changed,
      changedAnalysis: !!this.saved && this.saved.project !== this.snapshotKey,
      pendingSave: this.persistDirty || this.pendingWrites > 0,
      pendingDownload: this.imageState.pending,
      job: this.currentJob,
      hasApplyProject: this.hasApplyProject,
      hasHeaderImport: this.module.hasHeaderImport,
    };
  }

  snapshotAnalysis(): SentAnalysis | null {
    const { strings, ...rest } = this.analysisData ?? {};
    const known = strings === this.sentStrings;
    this.sentStrings = strings;
    if (!this.analysisData) return null;
    return { ...rest as Omit<AnalysisData, 'strings'>, functions: this.listedFunctions(), functionDetails: {}, ...!known && { strings } };
  }

  private originalsOfFile() {
    return originalsReader(command => {
      const { value } = this.readJsonValue([command], 'Original names');
      return Array.isArray(value) ? value : [];
    });
  }

  private findOriginals(): void {
    this.listed = undefined;
    this.originals = this.hasNativeSession() ? this.readOriginals(this.analysisData!.functions as FunctionLike[]) : new Map();
  }

  private originalOf(address: unknown) {
    const original = this.originals.get(addressValue(address)!);
    return original === undefined ? {} : { original };
  }

  // without references and variables, which are most of a row. the page asks for those of one function.
  private listedFunctions() {
    const from = this.analysisData!.functions as FunctionLike[];
    if (this.listed?.from !== from) {
      const calls = new Map<Address, number>();
      for (const { target } of from.flatMap(outgoingCalls)) calls.set(target, (calls.get(target) ?? 0) + 1);
      this.listed = { from, rows: from.map(fn => ({ ...listedFunction(fn), ...this.originalOf(fn.offset), calls: calls.get(fn.offset!) ?? 0 })) };
    }
    return this.listed.rows;
  }

  private withdrawNotice(id: RizinNotice['id']): void {
    this.notices = this.notices.filter(notice => notice.id !== id);
    this.emit({ event: 'withdrawn', notice: id });
  }

  private emitNotice(notice: Omit<RizinNotice, 'id'>): RizinNotice['id'] {
    const existing = this.notices.find(
      item =>
        item.code === notice.code &&
        item.message === notice.message &&
        item.detail === notice.detail
    );
    if (existing) return existing.id;

    const fullNotice: RizinNotice = {
      id: `${notice.code}-${++this.lastNotice}`,
      ...notice,
    };
    this.notices = [...this.notices, fullNotice];
    this.emit({ event: 'notice', notice: fullNotice });
    return fullNotice.id;
  }

  private emitAnalysisChanged(): void {
    this.emit({ event: 'analysisChanged', analysis: this.snapshotAnalysis(), state: this.snapshot() });
  }

  private nativeCatalog() {
    return this.parseJSON(this.nativeApi?.getCommandCatalog?.(this.nativeSessionId!) ?? '{}') as Record<string, unknown>;
  }

  private loadCommandCatalogFromNative(): Record<string, RizinCommandHelpEntry> | null {
    if (!this.hasNativeSession() || !this.nativeApi?.getCommandCatalog || this.nativeSessionId == null) {
      return null;
    }

    try {
      const catalog = readCatalog(this.nativeCatalog());
      return Object.keys(catalog).length > 0 ? catalog : null;
    } catch {
      return null;
    }
  }

  private loadCommandCatalogFromHelpSearch(): Record<string, RizinCommandHelpEntry> | null {
    if (!this._isOpen || !this.filePath) {
      return null;
    }

    const result = this.runSessionCommand('?*j', {
      context: 'metadata',
      commandLabel: 'Command catalog',
      maxOutputBytes: Math.max(this.runtimeConfig.maxOutputBytes, 4 * 1024 * 1024),
      suppressNotice: true,
    });
    if (result.truncated) {
      return null;
    }

    const parsed = this.parseJSON(result.output);
    const catalog = readCatalog(parsed);
    return Object.keys(catalog).length > 0 ? catalog : null;
  }

  private getCommandTokenBounds(input: string, cursorPos: number): CommandTokenBounds | null {
    if (!input) {
      return null;
    }

    let segmentStart = 0;
    for (let i = Math.max(0, cursorPos - 1); i >= 0; i--) {
      const char = input[i];
      if (char === ';' || char === '|' || char === '\n' || char === '\r') {
        segmentStart = i + 1;
        break;
      }
    }

    while (segmentStart < input.length && /\s/.test(input[segmentStart] ?? '')) {
      segmentStart++;
    }

    if (segmentStart >= input.length || cursorPos < segmentStart) {
      return null;
    }

    const left = input.slice(segmentStart, cursorPos);
    if (/\s/.test(left)) {
      return null;
    }

    let end = cursorPos;
    while (end < input.length) {
      const char = input[end];
      if (!char || /\s/.test(char) || char === ';' || char === '|' || char === '\n' || char === '\r') {
        break;
      }
      end++;
    }

    return {
      start: segmentStart,
      end,
      fragment: input.slice(segmentStart, cursorPos),
    };
  }

  private buildCommandAutocompleteFallback(
    input: string,
    cursorPos: number,
    maxResults: number
  ): RizinAutocompleteResult | null {
    const bounds = this.getCommandTokenBounds(input, cursorPos);
    if (!bounds || !bounds.fragment) {
      return null;
    }

    const catalog = this.getCommandCatalog();
    const commandNames = Object.keys(catalog);
    if (commandNames.length === 0) {
      return null;
    }

    const query = bounds.fragment.toLowerCase();
    const prefixMatches = commandNames
      .filter(name => name.toLowerCase().startsWith(query))
      .sort(compareAutocompleteValues);
    const substringMatches = commandNames
      .filter(name => !name.toLowerCase().startsWith(query) && name.toLowerCase().includes(query))
      .sort(compareAutocompleteValues);

    const options = [...prefixMatches, ...substringMatches].slice(0, maxResults);
    if (options.length === 0) {
      return null;
    }

    return {
      start: bounds.start,
      end: bounds.end,
      endString: ' ',
      options,
    };
  }

  private buildArgs(command: string, filePath: string): string[] {
    const args = [
      '-e', 'scr.color=3',
      '-e', 'scr.color.args=true',
      '-e', 'scr.color.bytes=true',
      '-e', 'scr.interactive=false',
      '-e', 'scr.prompt=false',
      '-e', 'scr.utf8=false',
      '-e', 'scr.utf8.curvy=false',
      '-e', 'scr.pager=',
      '-e', `io.cache=${this.runtimeConfig.ioCache ? 'true' : 'false'}`,
      ...this.runtimeConfig.extraArgs,
      '-q',
      '-c', command,
      filePath,
    ];

    return args;
  }

  private runCommand(command: string, filePath: string, options: RunCommandOptions = {}): RunCommandResult {
    this.stdoutBuffer = [];
    this.stderrBuffer = [];

    const args = this.buildArgs(command, filePath);
    const maxOutputBytes = Math.max(options.maxOutputBytes ?? this.runtimeConfig.maxOutputBytes, 1024);
    const startedAt = Date.now();

    this.activeOutputCapture = {
      maxOutputBytes,
      stdoutLength: 0,
      truncated: false,
      context: options.context ?? 'command',
      commandLabel: options.commandLabel,
    };

    try {
      this.module.callMain(args);
    } catch {
      // the engine can throw after a command ended. its output counts.
    } finally {
      const capture = this.activeOutputCapture;
      this.activeOutputCapture = null;

      if (capture?.truncated) {
        const limitLabel = formatSize(maxOutputBytes);
        const suffix = `[output truncated at ${limitLabel}]`;
        this.stdoutBuffer.push(suffix);

        if (!options.suppressNotice) {
          const label = options.commandLabel || 'Command output';
          this.emitNotice({
            severity: 'error',
            code: 'output-truncated',
            message: `${label} exceeded ${limitLabel} and was truncated.`,
            detail: 'Raise the limit for command output in Settings and open the file again for longer output.',
          });
        }
      }
    }

    const text = this.stdoutBuffer.join('\n');
    return {
      output: text,
      status: 'unchecked',
      invalidUtf8: false,
      outputBytes: new TextEncoder().encode(text).length,
      stderr: this.stderrBuffer.join('\n'),
      truncated: this.stdoutBuffer.includes(`[output truncated at ${formatSize(maxOutputBytes)}]`),
      durationMs: Date.now() - startedAt,
    };
  }

  private parseJSON(text: string): unknown {
    try {
      return parseNativeJson(this.stripAnsi(text).trim());
    } catch {
      // a partial nested record must never pass as whole.
      return null;
    }
  }

  private updateCurrentAddressFromCommand(command: string): void {
    for (const part of this.splitCommands(command)) {
      const match = part.match(/^s\s+(.+)$/);
      const address = match && address64(match[1].trim());
      if (address) this.currentAddress = address;
    }
  }

  private splitCommands(command: string): string[] {
    return command
      .split(';')
      .map(part => part.trim())
      .filter(Boolean);
  }

  private getFunctionDetailKey(address: Address): string {
    return requireAddress(address);
  }

  private needsSeekRestore(command: string): boolean {
    const parts = this.splitCommands(command);
    if (parts.length === 0) return false;

    const hasExplicitSeek = parts.some(
      part => part === 's' || part.startsWith('s ') || part.includes('@')
    );

    if (hasExplicitSeek) {
      return parts.length === 1 && parts[0] === 's';
    }

    const seekSensitive = [
      'pdf',
      'pd ',
      'pdj',
      'p8',
      'px',
      'agf',
      'agc',
      'vv',
      'af',
      'ao',
    ];

    return parts.some(part => {
      const lower = part.toLowerCase();
      return seekSensitive.some(prefix => lower.startsWith(prefix));
    });
  }

  private resolveAnalysisCommand(depth: number): string {
    return depth >= 3 ? 'aaaa' : depth >= 2 ? 'aaa' : 'aa';
  }

  private getConfiguredAnalysisCommand(): string {
    return this.resolveAnalysisCommand(this.runtimeConfig.analysisDepth);
  }

  private reportSource(): string | undefined {
    try {
      // aaa adds a go program's names and texts to the file lists.
      return ['oblj', 'obl', 'omlj', 'e bin.', 'e str.', 'e search.str.', ...this.isGo() ? ['isq~?'] : []].map(this.readView).join('\n');
    } catch (error) {
      if (error instanceof OutputTooLarge) return undefined;
      throw error;
    }
  }

  private isGo(): boolean {
    return (this.analysisData?.info as { binaryInfo?: { lang?: string } } | null)?.binaryInfo?.lang === 'go';
  }

  private refreshPlan(effect: CommandEffect): RefreshPlan {
    const read = this.reportsRead;
    const reports = (effect === 'file' || effect === 'analysis' && this.isGo()) && !(read?.source !== undefined && read.image === this.fileImage && read.source === this.reportSource());
    return {
      markAnalysisComplete: this.achievedDepth >= this.runtimeConfig.analysisDepth,
      refreshFunctions: effect !== 'none', refreshStrings: reports, refreshImports: reports,
      refreshExports: reports, refreshSections: reports, refreshInfo: reports,
    };
  }

  // builds without persistent sessions reanalyze per command.
  private buildRefreshPlan(command: string): RefreshPlan {
    const parts = this.splitCommands(command);
    const lowerParts = parts.map(part => part.toLowerCase());

    const markAnalysisComplete = this.achievedDepth >= this.runtimeConfig.analysisDepth &&
      lowerParts.some(part => /^a{2,4}$/.test(part));

    const refreshFunctions =
      lowerParts.some(part => /^a{2,4}$/.test(part)) || lowerParts.some(part => /^(af|cc|f[ +.-]|w)/.test(part));
    const refreshStrings = lowerParts.some(part => part.startsWith('iz'));
    const refreshImports = parts.some(part => part.startsWith('ii'));
    const refreshExports = parts.some(part => part.startsWith('iE'));
    const refreshSections = parts.some(part => part.startsWith('iS'));
    const refreshInfo = parts.some(
      part =>
        part === 'i' ||
        part.startsWith('ij') ||
        part.startsWith('iI') ||
        part.startsWith('ie') ||
        part.startsWith('ih') ||
        part.startsWith('iH') ||
        part.startsWith('il') ||
        part.startsWith('iM') ||
        part.startsWith('ir') ||
        part.startsWith('iT') ||
        part.startsWith('iV')
    );

    return {
      markAnalysisComplete,
      refreshFunctions,
      refreshStrings,
      refreshImports,
      refreshExports,
      refreshSections,
      refreshInfo,
    };
  }

  private readJsonValue(commands: string[], label: string): { value: unknown; truncated: boolean; command?: string; reason?: string } {
    let sawTruncation = false;
    let reason: string | undefined;

    for (const command of commands) {
      const result = this.runSessionCommand(command, {
        context: 'metadata',
        commandLabel: label,
        suppressNotice: true,
        maxOutputBytes: listBytes(command, this.runtimeConfig.maxOutputBytes),
      });
      sawTruncation = sawTruncation || result.truncated;
      reason ??= result.error;

      if (result.truncated) continue;
      const parsed = this.parseJSON(result.output);
      if (parsed !== null) {
        return { value: parsed, truncated: sawTruncation, command, reason };
      }
    }

    if (sawTruncation) {
      this.emitNotice({
        severity: 'error',
        code: 'metadata-unavailable',
        message: label + ' could not be fully loaded.',
        detail: tooLong(commands[0], this.runtimeConfig.maxOutputBytes).trim(),
      });
    }

    return { value: null, truncated: sawTruncation, reason };
  }

  private loadArrayIntoAnalysis(
    key: ReportName,
    commands: string[],
    label: string
  ): DataLoadResult {
    if (!this.analysisData) return { loaded: false, truncated: false };

    const { value, truncated, command, reason } = this.file?.target && headerReports.includes(key)
      ? { value: [], truncated: false, command: commands[0], reason: undefined } : this.readJsonValue(commands, label);
    const valid = Array.isArray(value) && value.every(row => row && typeof row === 'object' && !Array.isArray(row));
    const because = reason ? ' ' + reason : '';
    let state: ReportState;
    if (valid) {
      this.analysisData[key] = value;
      if (key === 'functions') this.findOriginals();
      state = command === commands[0] ? this.headersOutdated && headerReports.includes(key) ? { status: 'stale', command, message: fileChanged } : { status: 'ready', command } : {
        status: 'partial', command,
        message: commands[0] + (truncated ? ' was cut.' : ' was unavailable.' + because) + ' Showing ' + command + ' with narrower coverage.' + (truncated ? tooLong(commands[0], this.runtimeConfig.maxOutputBytes) : ''),
      };
    } else {
      const stale = this.analysisData[key].length > 0;
      const why = truncated ? 'The list was cut.' : saysUnloaded(reason) ?? 'Rizin returned no usable ' + label.toLowerCase() + ' report.' + because;
      state = { status: stale ? 'stale' : 'unavailable', command: commands[0],
        message: why + (stale ? ' Showing the last successful result.' : '') + (truncated ? tooLong(commands[0], this.runtimeConfig.maxOutputBytes) : '') };
    }
    this.analysisData.reports = { ...this.analysisData.reports, [key]: state };
    return { loaded: valid, truncated };
  }

  private loadStrings(commands: string[]): DataLoadResult {
    const result = this.loadArrayIntoAnalysis('strings', commands, 'Strings');
    if (!result.loaded || !this.analysisData) return result;
    const rows = placeStrings(this.analysisData.strings as object[], this.file?.target);
    if (!this.hasNativeSession()) {
      this.analysisData.strings = markGuesses(rows);
      return result;
    }
    const scan = readScan(this.readPlain);
    const whole = !this.file?.target && this.analysisData.reports?.strings?.command === 'izzj';
    this.analysisData.strings = markGuesses(whole ? namedStrings(this.readPlain, rows, this.headersOutdated) : rows, scan.encoding !== standardScan.encoding);
    const settings = scanCommand(scan);
    const reports = this.analysisData.reports!;
    if (settings) reports.strings = { ...reports.strings!, command: settings + ';' + reports.strings!.command, scan };
    return result;
  }

  private scanStrings(): DataLoadResult {
    const whole = this.imageSize <= automaticScanBytes;
    const result = this.loadStrings(whole ? ['izzj', 'izj'] : ['izj']);
    const reports = this.analysisData?.reports;
    if (!whole && result.loaded && reports) reports.strings = {
      ...reports.strings!, status: 'partial',
      message: `Only strings in data sections are listed. Reload to scan all ${formatSize(this.imageSize)}.`,
    };
    return result;
  }

  private loadInfoIntoAnalysis(): DataLoadResult {
    if (!this.analysisData) return { loaded: false, truncated: false };

    const before = this.analysisData.info as Record<string, unknown> | null;
    // only new objects are sent to the page again.
    const kept = (key: string, value: unknown) => before && JSON.stringify(before[key]) === JSON.stringify(value) ? before[key] : value;
    const infoRecord = { ...before };

    let loaded = false;
    let truncated = false;

    const sections: Array<{ key: string; commands: string[]; label: string }> = [
      { key: 'overview', commands: ['ij'], label: 'Binary overview' },
      { key: 'binaryInfo', commands: ['iIj'], label: 'Binary info' },
      { key: 'entries', commands: ['iej'], label: 'Entrypoints' },
      { key: 'initFini', commands: ['ieej'], label: 'Init/Fini' },
      { key: 'headerFields', commands: ['ihj'], label: 'Header fields' },
      { key: 'libraries', commands: ['ilj'], label: 'Libraries' },
      { key: 'mainAddress', commands: ['iMj'], label: 'Main address' },
      { key: 'segments', commands: ['iSSj'], label: 'Segments' },
      { key: 'versionInfo', commands: ['iVj'], label: 'Version info' },
      { key: 'relocations', commands: ['irj'], label: 'Relocations' },
      { key: 'maps', commands: ['omlj'], label: 'Mapped ranges' },
      { key: 'files', commands: ['olj'], label: 'Open files' },
    ];

    for (const section of sections) {
      const { value, truncated: sectionTruncated } = this.readJsonValue(section.commands, section.label);
      truncated = truncated || sectionTruncated;

      if (value !== null) {
        infoRecord[section.key] = kept(section.key, value);
        loaded = true;
      }
    }
    infoRecord.notes = kept('notes', this.fileImage && !this.file?.target ? readElfNotes(this.fileImage) : null);
    infoRecord.onlyDecoder = onlyDecoder(this.readPlain);

    if (loaded) {
      if (!before || Object.keys(infoRecord).some(key => infoRecord[key] !== before[key])) this.analysisData.info = infoRecord;
      return { loaded: true, truncated };
    }

    return { loaded: false, truncated };
  }

  private getCachedFunctionDetail(address: Address): FunctionDetailCacheEntry | null {
    if (!this.analysisData) return null;
    const cached = this.analysisData.functionDetails[this.getFunctionDetailKey(address)] ?? null;
    if (!cached) return null;

    return {
      ...cached,
      disasm: hasUsableDisasmPayload(cached.disasm) ? cached.disasm : undefined,
      graph: hasUsableGraphPayload(cached.graph) ? cached.graph : undefined,
    };
  }

  private async persistFunctionDetail(
    address: Address,
    detail: Partial<FunctionDetailCacheEntry>
  ): Promise<FunctionDetailCacheEntry | null> {
    if (!this.analysisData) return null;

    const key = this.getFunctionDetailKey(address);
    const nextDetail: FunctionDetailCacheEntry = {
      ...this.analysisData.functionDetails[key],
      ...detail,
      updatedAt: Date.now(),
    };
    this.analysisData.functionDetails[key] = nextDetail;
    return nextDetail;
  }

  async getFunctionDetails(address: Address, linear = false, withGraph = false): Promise<FunctionDetailCacheEntry> {
    if (addressValue(address) == null) throw new Error('Invalid instruction address.');
    if (linear) {
      const page = instructionPage(address, 64, this.readPlain, this.savedText);
      if (!page) return { disasm: [], updatedAt: Date.now(), message: 'No mapping contains this address.' };
      const { instructions, ...around } = page;
      return { disasm: instructions, updatedAt: Date.now(), ...around };
    }
    const hexAddress = this.getFunctionDetailKey(address);
    const cached = this.getCachedFunctionDetail(address);
    if (cached?.disasm && (!withGraph || cached.graph)) return cached;

    let disasm = cached?.disasm;
    if (!disasm) {
      const listing = this.runFunctionDetailCommand(`pdfj @ ${hexAddress}`, 'Function disassembly');
      if (listing.truncated) {
        const listed = this.parseJSON(this.runFunctionDetailCommand(`pdj 64 @ ${hexAddress}`, 'Disassembly').output);
        const shown = hasUsableDisasmPayload(listed);
        return {
          disasm: shown ? listed : undefined, updatedAt: Date.now(),
          message: `This function's listing is ${formatSize(listing.outputBytes)}, above the ${
            formatSize(this.runtimeConfig.maxOutputBytes)} output limit. ` +
            (shown ? 'Showing its first 64 instructions. ' : '') +
            'Raise the limit for command output in Settings and reopen the binary to see all of it.',
        };
      }
      const listed = this.parseJSON(listing.output) ?? this.parseJSON(
        this.runFunctionDetailCommand(`pdj 64 @ ${hexAddress}`, 'Disassembly').output
      );
      if (hasUsableDisasmPayload(listed)) disasm = withMarkedData(listed, this.readPlain);
    }
    const detail = { ...(disasm !== undefined && { disasm }), ...(withGraph && this.readFunctionGraph(hexAddress)) };
    return (Object.keys(detail).length ? await this.persistFunctionDetail(address, detail) : null)
      ?? { ...detail, updatedAt: Date.now() };
  }

  private readFunctionGraph(address: string) {
    const read = (command: string, label: string) =>
      this.parseJSON(this.runFunctionDetailCommand(`${command} @ ${address}`, label).output);
    const graph = read('agf json', 'Function graph') ?? read('agf json_disasm', 'Function graph');
    if (!hasUsableGraphPayload(graph)) return {};
    const blocks = read('afbj', 'Basic blocks');
    return { graph, blocks: Array.isArray(blocks) ? withUnresolvedJumps(this.readPlain, withSwitchDefaults(this.readPlain, blocks)) : undefined };
  }

  seek(address: Address): void {
    const target = requireAddress(address);
    if (!this.hasNativeSession()) {
      this.currentAddress = target;
      return;
    }
    this.runNativeCommand('s ' + target, { context: 'metadata', commandLabel: 'Seek', suppressNotice: true });
    this.followSeek();
  }

  // view state: part of the project, not its analysis history.
  private followSeek(): void {
    const previous = this.currentAddress;
    this.refreshCurrentAddress();
    if (this.currentAddress !== previous) this.keepSeek();
  }

  private keepSeek(): void {
    const seek = this.currentAddress;
    const { contextId } = this.runtimeConfig;
    if (!contextId) return;
    this.saving = this.saving.catch(() => false).then(saved =>
      seek !== this.currentAddress ? saved : rememberSeek(contextId, seek).then(() => saved, () => saved));
  }

  private refreshCurrentAddress(): void {
    const output = this.hasNativeSession()
      ? this.runNativeCommand('s', {
          context: 'metadata',
          commandLabel: 'Current seek',
          suppressNotice: true,
          maxOutputBytes: 1024,
        }).output
      : this.filePath
        ? this.runCommand('s', this.filePath, {
            context: 'metadata',
            commandLabel: 'Current seek',
            suppressNotice: true,
            maxOutputBytes: 1024,
          }).output
        : '';

    const match = output.trim().match(/^(0x[0-9a-fA-F]+)/);
    if (match) {
      this.currentAddress = match[1];
    }
  }

  private async refreshAnalysisData(plan: RefreshPlan, notify = true): Promise<{ changed: boolean; truncated: boolean }> {
    if (!this.analysisData || !this.filePath) {
      return { changed: false, truncated: false };
    }

    const lists = plan.refreshFunctions || plan.refreshStrings || plan.refreshImports || plan.refreshExports || plan.refreshSections;
    if (notify && lists) this.emit({ event: 'ended' });
    let changed = false;
    let truncated = false;

    if (plan.refreshFunctions) this.analysisData.functionDetails = {};
    if (plan.markAnalysisComplete && !this.analysisCompleted) {
      this.analysisCompleted = true;
      changed = true;
    }

    if (plan.refreshFunctions && !plan.sameFunctions) {
      const functionCommands = this.hasNativeSession()
        ? reportCommands.functions[0]
        : [`${this.getConfiguredAnalysisCommand()};aflj`];
      const result = this.loadArrayIntoAnalysis(
        'functions',
        functionCommands,
        'Functions'
      );
      changed = changed || result.loaded;
      truncated = truncated || result.truncated;
      await this.yield();
    }

    if (plan.refreshStrings) {
      if (this.hasNativeSession()) this.reportsRead = { image: this.fileImage, source: this.reportSource() };
      const result = this.scanStrings();
      changed = changed || result.loaded;
      truncated = truncated || result.truncated;
      await this.yield();
    }

    if (plan.refreshImports) {
      const result = this.loadArrayIntoAnalysis('imports', ['iij'], 'Imports');
      changed = changed || result.loaded;
      truncated = truncated || result.truncated;
      await this.yield();
    }

    if (plan.refreshExports) {
      const result = this.loadArrayIntoAnalysis('exports', ['iEj'], 'Exports');
      changed = changed || result.loaded;
      truncated = truncated || result.truncated;
      await this.yield();
    }

    if (plan.refreshSections) {
      const result = this.loadArrayIntoAnalysis('sections', ['iSj'], 'Sections');
      changed = changed || result.loaded;
      truncated = truncated || result.truncated;
      await this.yield();
    }

    if (plan.refreshInfo) {
      const result = this.loadInfoIntoAnalysis();
      changed = changed || result.loaded;
      truncated = truncated || result.truncated;
    }

    if (notify && (changed || lists)) this.emitAnalysisChanged();

    return { changed, truncated };
  }

  reloadReport(name: ReportName, scan?: StringScan): ReportState {
    if (!this._isOpen || !this.analysisData) throw new Error('No file loaded');
    if (this.headersOutdated && headerReports.includes(name)) {
      if (!this.reopenProject(this.projectText.save())) {
        this._isOpen = false;
        throw new Error('Rizin could not open the changed file. Reopen the last saved version.');
      }
      for (const key of headerReports) this.loadArrayIntoAnalysis(key, ...reportCommands[key]);
      this.loadInfoIntoAnalysis();
      this.emitAnalysisChanged();
      return this.analysisData.reports![name]!;
    }
    const before = scan && setScan(this.readPlain, scan);
    const [commands, label] = reportCommands[name];
    try {
      if (name === 'strings') this.loadStrings(commands);
      else this.loadArrayIntoAnalysis(name, commands, label);
    } catch (error) {
      if (before) setScan(this.readPlain, before);
      throw error;
    }
    if (scan && this.reportsRead) this.reportsRead.source = this.reportSource();
    this.emitAnalysisChanged();
    return this.analysisData.reports![name]!;
  }

  get imageSize(): number {
    return this.fileImage?.size ?? 0;
  }

  private shouldPersistCache(): boolean {
    if (!this.runtimeConfig.enableCache || !this.analysisCompleted) return false;
    if (!this.file || !this._fileHash || !this.analysisData) return false;
    const reports = Object.values(this.analysisData.reports ?? {});
    return reports.every(report => report.status === 'ready' || report.status === 'partial') &&
      hasUsableAnalysisData(this.analysisData);
  }

  private cancelScheduledPersist(): void {
    if (this.persistTimer != null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
  }

  private note(change: string): void {
    this.scriptUndo = null;
    if (this.runtimeConfig.contextId) this.changes.push(change);
  }

  private byteChanges(image: FileBytes): string[] {
    const before = this.saved?.image ?? this.original!;
    const change = image === before ? '' : bytesChange(before, image);
    return change ? [change] : [];
  }

  // batches bursts of commands into one write.
  private schedulePersist(): void {
    if (!this.runtimeConfig.contextId && !this.runtimeConfig.enableCache) return;
    if (!this.persistDirty) {
      this.persistDirty = true;
      this.reportSave(this.saveIssue);
    }
    if (this.persistTimer != null) {
      return;
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      if (!this.persistDirty) return;
      this.persistDirty = false;
      void this.persistCurrentAnalysis('edits').then(saved => {
        if (!saved && this.runtimeConfig.contextId) throw new Error('Could not save edits.');
      }).catch(() => {
        this.persistDirty = true;
        this.reportSave(this.saveIssue);
      });
    }, PERSIST_THROTTLE_MS);
  }

  private persistCurrentAnalysis(reason: RevisionReason = 'edits', options: SaveOptions = {}): Promise<boolean> {
    this.pendingWrites++;
    this.reportSave(this.saveIssue);
    this.saving = this.saving.catch(() => false).then(() => this.saveRevision(reason, options))
      .finally(() => {
        this.pendingWrites--;
        this.reportSave(this.saveIssue);
      });
    return this.saving;
  }

  private reportSave(issue: SaveIssue | null) {
    this.saveIssue = issue;
    this.emit({
      event: 'persistence', issue, head: this.head, pending: this.persistDirty || this.pendingWrites > 0,
    });
  }

  private failedSave(error: unknown) {
    if (error instanceof ProjectConflict) this.reportSave({ kind: 'conflict', message: error.message });
    else if (error instanceof Error && error.name === 'QuotaExceededError') {
      this.reportSave({ kind: 'quota', message: 'The browser has no space for this version.' });
    } else {
      this.reportSave({ kind: 'storage', message: error instanceof Error ? error.message : String(error) });
    }
  }

  private async saveRevision(reason: RevisionReason, options: SaveOptions): Promise<boolean> {
    const changes = options.changes ?? this.changes.splice(0);
    let saved = false;
    try {
      const late = this.unsavedJob;
      saved = await this.writeRevision(reason, { ...late && { job: { id: late.id, continues: false } }, ...options, changes });
      if (saved) {
        this.reportSave(null);
        this.unsavedJob = null;
        if (late) this.emitJob(late);
      } else if (this.runtimeConfig.contextId && !this.saveIssue) {
        this.reportSave({ kind: 'storage', message: 'Rizin could not save the project.' });
      }
      return saved;
    } catch (error) {
      if (this.runtimeConfig.contextId) this.failedSave(error);
      throw error;
    } finally {
      if (!saved) this.changes.unshift(...changes);
    }
  }

  private async writeRevision(reason: RevisionReason, { restoredFrom, job, moment, changes = [] }: SaveOptions): Promise<boolean> {
    if (!this.file || !this._isOpen || (!this.runtimeConfig.contextId && !this.runtimeConfig.enableCache)) return false;
    // edits can land during the awaits, so take one snapshot.
    const { image, imageChanged, depth, edits, project: projectData } = moment
      ?? { project: this.persistNativeProject(), ...this.moment() };
    const contextId = this.runtimeConfig.contextId;
    if (contextId) {
      if (!projectData?.length) return false;
      const project = await projectKey(projectData);
      const unchanged = project === this.saved?.project && image === this.saved.image && depth === this.saved.depth;
      if (unchanged && (reason === 'edits' || reason === 'park')) return true;
      if (unchanged && job) {
        if (!job.continues && !await recordAnalysisJob(contextId, job.id, 'idle')) throw new ProjectConflict();
        return true;
      }
      const attached = this.files.unsaved(readRecord(projectData).files);
      const rev = await commitRevision(contextId, projectData, reason, {
        lasting: true,
        attached,
        expectedHead: this.head,
        analysisJobId: job?.id,
        jobContinues: job?.continues,
        runtimeKey: this.module.runtimeKey,
        derivedFrom: restoredFrom ? { kind: 'restore', contextId, revisionId: restoredFrom } : undefined,
        analysisKey: await this.analysisKey(),
        loadBase: this.loadBase,
        editHistory: edits,
        image: imageChanged ? image : undefined,
        original: this.original!,
        sameImage: image === this.saved?.image,
        achievedDepth: depth,
        changes: restoredFrom ? changes : [...changes, ...this.byteChanges(image)],
      });
      if (!rev) {
        this.reportSave({ kind: 'missing', message: new ProjectRemoved().message });
        return false;
      }
      this.files.saved(attached);
      await openProject(contextId, false);
      this.head = rev.id;
      this.saved = { project, image, depth };
      if (isSnapshot(reason)) this.snapshotKey = project;
      await this.keepStorageLimit();
      return true;
    }

    if (!this.shouldPersistCache() || !this.analysisData) return false;

    const serialized = JSON.stringify(this.analysisData);
    const binaryData = this.original!.whole();
    const cacheEntry: CachedAnalysis = {
      hash: this._fileHash,
      fileName: this.file.name,
      fileSize: binaryData.length,
      timestamp: Date.now(),
      analysisDepth: this.runtimeConfig.analysisDepth,
      analysisKey: await this.analysisKey(),
      dataSize: serialized.length + (projectData?.byteLength ?? 0) + binaryData.length,
      complete: true,
      binaryData,
      projectData: projectData ?? undefined,
      data: this.analysisData,
    };
    await setCachedAnalysis(cacheEntry);
    return false;
  }

  // other windows change projects too. the next save retries.
  private async keepStorageLimit(): Promise<void> {
    const result = await enforceStorageLimit().catch(() => null);
    const excess = result?.excess ?? 0;
    if (this.limitReported || !result || (!result.removed && !excess)) return;
    this.limitReported = true;
    this.emitNotice({
      severity: excess ? 'warning' : 'info',
      code: 'storage-limit',
      message: excess ? `Your projects are ${formatSize(excess)} above the storage limit.` : 'Old autosaves were removed to stay within the storage limit.',
      detail: excess ? 'Nothing else can be removed automatically. Delete projects or raise the limit in Settings.' : undefined,
    });
  }

  async open(file: RizinFile, config?: RizinInstanceConfig, restoreProjectData?: Uint8Array): Promise<void> {
    await this.close();
    const contextId = config?.contextId;
    const { stored, context } = contextId ? await openProject(contextId) : {};
    if (contextId && !stored) throw new Error('This saved project no longer exists.');
    if (context && context.fileSize > wholeFileBytes) this.releaseParts = await keepParts(context.artifactHash, config?.page);
    const original = context ? await openOriginal(context.artifactHash, file.picked) : await openBytes(file.data ?? new Uint8Array());
    if (!original) throw new Error('The original file of this project is no longer stored.');
    checkFileSize(original.size);
    this.file = file;
    this.stdoutBuffer = [];
    this.stderrBuffer = [];
    this.lastCommandStderr = '';
    this._isOpen = false;
    this.head = null;
    this.saved = null;
    this.snapshotKey = null;
    this.changes = [];
    this.downloaded = null;
    this.saveIssue = null;
    this.achievedDepth = 0;
    this.record = emptyRecord();
    this.neverAnalyzed = true;
    this.imageChanged = false;
    this.currentJob = null;
    this.analysisCompleted = false;
    this._cacheHit = false;
    this.currentAddress = '0x00000000';
    this.notices = [];
    this.unreadNotes.clear();
    this.commandCatalogCache = null;
    this.writeMode = false;
    this.dirty = false;
    this.edits.reset();
    this.original = this.fileImage = original;
    this.runtimeConfig = {
      ioCache: config?.ioCache ?? true,
      analysisDepth: config?.analysisDepth ?? 2,
      extraArgs: config?.extraArgs ?? [],
      noAnalysis: config?.noAnalysis ?? false,
      writeMode: config?.writeMode ?? false,
      maxOutputBytes: config?.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES,
      enableCache: config?.enableCache ?? true,
      contextId,
      page: config?.page,
      deferAnalysis: config?.deferAnalysis ?? false,
    };

    this.analysisData = {
      functions: [],
      strings: [],
      imports: [],
      exports: [],
      sections: [],
      info: null,
      functionDetails: {},
    };

    // large files take a minute to hash, so private ones stay unhashed.
    this._fileHash = context?.artifactHash ?? (isLarge(original) ? '' : await computeFileHash(original.whole()));
    const { target, options, ending } = context ?? file;
    this.buildStablePaths({ ...file, ending }, this._fileHash || 'private');
    this.files.library = Boolean(contextId);
    this.runtimeConfig.analysisDepth = config?.analysisDepth ?? context?.analysisDepth ?? 2;
    this.runtimeConfig.noAnalysis = config?.noAnalysis ?? !this.runtimeConfig.analysisDepth;
    const [settled] = context ? await settleJobs([context]) : [];
    const failed = settled?.job === 'failed';
    if (settled && (failed || (settled.job === 'idle' && settled.jobDetail))) {
      // what ended the engine or was stopped must not rerun on every open.
      this.neverAnalyzed = false;
      this.currentJob = {
        id: settled.analysisJobId ?? '', contextId: settled.id, phase: failed ? 'failed' : 'cancelled', progress: 0,
        message: settled.jobDetail ?? 'The last analysis did not finish.', status: failed ? 'failed' : 'idle',
      };
    }
    if (target) {
      validateTarget(target, original.size);
      this.runtimeConfig.enableCache = false;
    }
    this.file = { ...file, target, options, ending };
    this.head = context?.currentRevisionId ?? null;
    const revision = this.head ? await getRevision(this.head, original) : undefined;
    if (this.head && (!revision || revision.contextId !== contextId)) throw new Error('This version of the project is missing.');
    if (revision?.image) {
      if (target) validateTarget(target, revision.image.size);
      this.fileImage = revision.image;
      this.imageChanged = true;
    }
    if (context?.downloadedHash && context.downloadedHash === revision?.identity?.workingHash) this.downloaded = this.fileImage;
    const image = revision?.image ?? original;
    this.stageImage(image);

    this.edits.restore(revision?.editHistory, image);
    const loadBase = context ? context.loadBase : file.loadBase;
    const entry = !contextId && !restoreProjectData && !loadBase && !options && this.runtimeConfig.enableCache
      ? await getCachedAnalysis(this._fileHash, this.runtimeConfig.analysisDepth)
      : null;
    const project = revision?.rzdb ?? restoreProjectData;
    this.loadBase = project?.length ? projectBase(project) : loadBase;
    const start = context ?? file.start;
    this.files.saveLater(file.start?.attached ?? []);
    const files = project?.length ? readRecord(project).files : start?.files ?? [];
    if (!target) await this.files.prepare(files, original, this.filePath);
    this.files.stage(files);
    const nativeSessionReady = this.startNativeFileSession(false);
    if (target && !nativeSessionReady) throw new Error('This engine cannot open bytes with a processor of your choice. Install a newer one.');
    // copies and imports store their database's base, maybe the file's own.
    if (context && nativeSessionReady && context.loadBase !== this.loadBase) await rememberBase(context.id, this.loadBase);
    const key = await this.analysisKey();
    const cached = key && entry?.analysisKey === key ? entry : null;
    if (cached) {
      this.analysisData = {
        ...cached.data,
        functionDetails: cached.data.functionDetails ?? {},
      };
      this._cacheHit = true;
    }

    const restored = project ?? cached?.projectData;
    try {
      if (!restored?.length) {
        const missing = nativeSessionReady && missingDatabases(this.annotationCommand, this.module.FS, this.module.databases);
        if (missing) {
          this.runtimeConfig.enableCache = false;
          this.emitNotice({ severity: 'warning', code: 'missing-types', message: missing });
        }
        this.record = { ...this.record, files, work: start?.work };
      } else if (!nativeSessionReady || !await this.resume(restored)) {
        throw new Error('Project restore failed. The saved version was left unchanged.');
      }
    } catch (error) {
      await this.close();
      throw error;
    }
    this._isOpen = true;
    if (this.runtimeConfig.writeMode && nativeSessionReady) this.setWriteMode(true);
    if (nativeSessionReady && !this.runtimeConfig.analysisDepth) await this.placeWork();
    const damage = nativeSessionReady && !target ? readDamage(this.readPlain) : null;
    if (damage) this.emitNotice({ severity: 'warning', code: 'damaged-file', message: damage });

    const seek = nativeSessionReady && context?.seek ? address64(context.seek) : null;
    if (seek) this.runNativeCommand('s ' + seek);
    this.refreshCurrentAddress();
    if (restored?.length) {
      this.achievedDepth = reusableDepth(key, revision ?? (cached ? {
        analysisKey: cached.analysisKey,
        achievedDepth: cached.analysisDepth,
      } : undefined));
      this.analysisCompleted = this.achievedDepth >= this.runtimeConfig.analysisDepth;
      this._cacheHit = this.analysisCompleted;
      if (revision) {
        this.saved = { project: await projectKey(revision.rzdb), image: this.fileImage, depth: this.achievedDepth };
        const latest = (await listRevisionMeta(revision.contextId)).find(item => isSnapshot(item.reason));
        const base = latest && (latest.id === revision.id ? revision.rzdb : await getProjectData(latest.id));
        this.snapshotKey = base ? await projectKey(base) : null;
      }
      await this.refreshAnalysisData({
        markAnalysisComplete: this.analysisCompleted, refreshFunctions: true, refreshStrings: true,
        refreshImports: true, refreshExports: true, refreshSections: true, refreshInfo: true,
      });
      // auto analysis runs once, never after an edit, stop or failure.
      this.neverAnalyzed &&= !this.achievedDepth && (!revision || revision.reason === 'open') &&
        !this.analysisData?.functions.length;
      return;
    }

    if (cached && !this.hasNativeSession()) {
      this.analysisCompleted = true;
      this.refreshCurrentAddress();
      this.emitAnalysisChanged();
      return;
    }

    if (original.size >= LARGE_BINARY_ALERT_BYTES) {
      this.emitNotice({
        severity: 'warning',
        code: 'large-binary',
        message: `Large binary (${formatSize(original.size)}). The analysis can take a while.`,
        detail: 'What needs Rizin waits until it has finished.',
      });
    }

    if (this.runtimeConfig.noAnalysis || this.runtimeConfig.deferAnalysis) {
      if (this.runtimeConfig.noAnalysis) {
        this.emitNotice({
          severity: 'warning',
          code: 'auto-analysis-disabled',
          message: 'This file was opened without analysis. Functions and graphs show after Analysis, Run analysis.',
        });
      }
      const refreshResult = await this.refreshAnalysisData({
        markAnalysisComplete: false,
        refreshFunctions: false,
        refreshStrings: true,
        refreshImports: true,
        refreshExports: true,
        refreshSections: true,
        refreshInfo: true,
      });
      if (contextId || !refreshResult.truncated) await this.saveOpened('open');
      return;
    }

    let truncated = false;

    if (nativeSessionReady) {
      // rizin refuses analysis for decode only processors. lists explain why.
      const nothing = onlyDecoder(this.readPlain);
      for (const stage of analysisStages(this.runtimeConfig.analysisDepth)) {
        if (nothing) {
          this.achievedDepth = stage.length - 1;
          this.neverAnalyzed = false;
          continue;
        }
        await this.loadLater(stage);
        const started = performance.now();
        const missed = this.unread.length;
        const result = this.runNativeCommand(stage, { context: 'analysis', commandLabel: stage });
        truncated ||= result.truncated;
        if (this.lacksSignatures(missed)) {
          this.record.runs[stage] = { ...countAnalysis(this.annotationCommand), at: Date.now(), milliseconds: Math.round(performance.now() - started), unread: true };
        } else this.achievedDepth = stage.length - 1;
        this.neverAnalyzed = false;
        await this.yield();
      }
      this.analysisCompleted = this.achievedDepth >= this.runtimeConfig.analysisDepth;
    } else {
      const functionsResult = this.loadArrayIntoAnalysis(
        'functions',
        [`${this.getConfiguredAnalysisCommand()};aflj`],
        'Functions'
      );
      truncated = truncated || functionsResult.truncated;
      this.analysisCompleted = true;
      if (!functionsResult.loaded) {
        this.emitNotice({
          severity: 'warning',
          code: 'functions-unavailable',
          message: 'The functions could not be read.',
          detail: 'The file is open. Run analysis again to get its functions.',
        });
      }
      await this.yield();
    }

    const refreshResult = await this.refreshAnalysisData({
      markAnalysisComplete: this.analysisCompleted,
      refreshFunctions: nativeSessionReady,
      refreshStrings: true,
      refreshImports: true,
      refreshExports: true,
      refreshSections: true,
      refreshInfo: true,
    });

    truncated = truncated || refreshResult.truncated;

    if (contextId || !truncated) await this.saveOpened('analysis');
  }

  async describeTarget({ data, target, loadBase, options }: TargetQuestion) {
    const original = data || !this.original ? await openBytes(data ?? new Uint8Array()) : this.original;
    checkFileSize(original.size);
    if (target) checkNewTarget(target, original.size);
    // some formats are known only by extension.
    const name = data instanceof File ? data.name : !data && this.file?.name || 'preview';
    await this.close();
    this.file = { name, target, options };
    this.original = original;
    this.loadBase = loadBase;
    this.buildStablePaths(this.file, 'preview');
    this.stageImage(original);
    if (!this.startNativeFileSession()) throw new Error('This engine cannot describe a file before it is opened.');
    checkBase(loadBase, this.highestBase);
    if (target) checkByteOrder(this.readPlain, target);
    return readFacts(this.readPlain, this.getCommandCatalog(), original, target);
  }

  proposeTargets() {
    const work = proposeTargets(this.original!, this.readPlain);
    for (;;) {
      const step = work.next();
      if (step.done) return step.value;
    }
  }

  // these need any open file, and the form may ask before sending one.
  private async anyFile() {
    if (!this.hasNativeSession()) await this.describeTarget({ data: Uint8Array.of(0) });
    return this.readPlain;
  }

  async listProcessors() {
    return listProcessors(await this.anyFile());
  }

  async describeProcessor(arch: string) {
    return describeProcessor(await this.anyFile(), arch);
  }

  // the workspace already shows save failures. the file is open.
  private async saveOpened(reason: RevisionReason): Promise<void> {
    await this.persistCurrentAnalysis(reason).catch(() => {
      this.persistDirty = true;
      this.reportSave(this.saveIssue);
    });
  }

  async executeCommand(command: string): Promise<string> {
    return requireComplete(await this.executeCommandDetailed(command));
  }

  async executeCommandDetailed(command: string, maxOutputBytes?: number, typed = true): Promise<TimedCommand> {
    if (!this._isOpen || !this.file) throw new Error('No file loaded');
    return new Promise<TimedCommand>((resolve, reject) => {
      this.commandQueue.push({ command, maxOutputBytes, typed, resolve, reject });
      void this.processQueue();
    });
  }

  private async processQueue(): Promise<void> {
    if (this.processing || this.commandQueue.length === 0) return;
    this.processing = true;

    while (this.commandQueue.length > 0) {
      const item = this.commandQueue.shift()!;
      try {
        const originalCmd = item.command.trim();
        const locked = this.lockedFor(originalCmd);
        const refused = locked ? lockedText : this.refusedFor(originalCmd);
        if (refused) {
          item.resolve({ status: 'error', output: '', error: refused, stderr: '', durationMs: 0, outputBytes: 0, truncated: false, invalidUtf8: false, locked: locked || undefined });
          continue;
        }
        let finalCmd = originalCmd;

        if (!this.hasNativeSession() && this.needsSeekRestore(finalCmd)) {
          finalCmd = `s ${this.currentAddress};${finalCmd}`;
        }

        const prefixedAnalysis = !this.hasNativeSession() && this.needsAnalysisPrefix(finalCmd);
        if (prefixedAnalysis) {
          finalCmd = `${this.getConfiguredAnalysisCommand()};${finalCmd}`;
        }

        const restoreDecoder = this.hasNativeSession() ? holdDecoder(this.readView, setting =>
          this.runNativeCommand(setting, { context: 'metadata', commandLabel: 'Decoder', suppressNotice: true, direct: true }), originalCmd) : null;
        const removed = this.hasNativeSession() ? watchRemovals(this.readView, originalCmd, this.record.removed) : null;
        if (this.writeMode && writesBytes(originalCmd)) finalCmd = finalCmd.replace(/;(?=\s*oo[bmn]?\s*(?:$|[;\s]))/g, ';wci;');
        const { missing, note } = await this.placeFiles(originalCmd);
        await this.loadLater(finalCmd);
        const result = this.runSessionCommand(finalCmd, {
          context: 'command',
          commandLabel: 'Command output',
          returnFailure: true, direct: item.typed, raw: true, maxOutputBytes: item.maxOutputBytes,
        });
        const cleared = clears(originalCmd) ? result.output.lastIndexOf(ERASE) : -1;
        if (cleared >= 0) result.clearedAt = this.cleanText(result.output.slice(0, cleared)).length;
        result.output = this.cleanText(result.output);
        restoreDecoder?.();

        // before the refresh runs its own commands.
        this.lastCommandStderr = result.stderr;
        if (statements(originalCmd).some(one => /^L-?\s/.test(one))) {
          this.commandCatalogCache = null;
          this.emit({ event: 'catalog', commandCatalog: this.getCommandCatalog() });
        }

        if (removed) this.record.removed = removed();
        if (this.hasNativeSession()) this.followSeek();
        else this.updateCurrentAddressFromCommand(finalCmd);
        const { fileImage: before, achievedDepth: depth } = this;
        try {
          this.syncWrites();
        } catch (error) {
          result.status = 'error';
          result.error = reasonOf(error);
        }
        const written = this.fileImage !== before;
        if (result.error && !result.stderr.trim()) result.error = refusedSetting(this.readPlain, originalCmd) ?? result.error;
        if (!this.writeMode && !written && refusedWrite(result, originalCmd)) {
          result.error = lockedReason(result);
          result.locked = true;
        }
        if (result.error && missing.length) result.error += '\n' + missingFilesText(missing);
        if (this.hasNativeSession() && !result.interrupted && !result.locked) result.advice = commandAdvice(this.readPlain, originalCmd, result, result.stderr) ?? note;
        await this.takeWrittenFiles(result);
        const effect = written || result.written ? 'file' : commandEffect(originalCmd, result);
        if (!result.error) this.countStages(depthAfter(depth, originalCmd, result.stderr), written && !writesBytes(originalCmd));

        const refreshPlan = this.hasNativeSession() ? this.refreshPlan(effect) : this.buildRefreshPlan(originalCmd);
        if (result.error) {
          refreshPlan.markAnalysisComplete = false;
        } else if (prefixedAnalysis) {
          refreshPlan.markAnalysisComplete = true;
        }
        refreshPlan.sameFunctions = effect === 'analysis' && onlyComments(originalCmd);
        await this.refreshAnalysisData(refreshPlan);
        const changed = this.hasNativeSession() ? effect !== 'none' : refreshPlan.markAnalysisComplete;
        if (changed) {
          this.note(commandChange(originalCmd));
          this.schedulePersist();
        }
        item.resolve(result);
      } catch (e) {
        item.reject(e instanceof Error ? e : new Error(String(e)));
      }
      await this.yield();
    }

    this.processing = false;
  }

  private placeFiles(command: string) {
    return this.commandFiles.place(command, this.record.files, async hash => {
      const data = await this.files.read(hash);
      return data instanceof Uint8Array ? data : undefined;
    });
  }

  // files a command wrote or removed belong to the project.
  private async takeWrittenFiles(result: { error?: string; written?: string[] }) {
    const taken = await this.commandFiles.take(this.record.files, computeFileHash);
    if (!taken) return;
    for (const { file, data } of taken.written) this.files.add(file, data);
    this.record.files = taken.files;
    result.written = taken.written.map(({ file }) => file.path);
    if (taken.refused.length) result.error = [result.error, ...taken.refused].filter(Boolean).join('\n');
  }

  // macro or loop edits may have happened after the stages.
  private countStages(depth: number, hiddenEdit: boolean): void {
    if (hiddenEdit || depth <= this.achievedDepth) return;
    this.achievedDepth = depth;
    this.neverAnalyzed = false;
  }

  private needsAnalysisPrefix(cmd: string): boolean {
    const analysisCommands = ['pdf', 'afl', 'afn', 'agf', 'agc', 'vv', 'ax', 'af', 'pd '];
    const parts = this.splitCommands(cmd);

    return parts.some(part => {
      const lower = part.toLowerCase();
      if (lower.startsWith('s ') || lower === 's' || lower.startsWith('s;')) {
        return false;
      }
      if (lower.startsWith('aa') || lower === 'af' || lower === 'af+') {
        return false;
      }
      return analysisCommands.some(prefix => lower.startsWith(prefix));
    });
  }

  getLastStderr(): string {
    return this.lastCommandStderr;
  }

  getCurrentAddress(): string {
    return this.currentAddress;
  }

  readMemory(address: Address, size: number): Uint8Array {
    const safeSize = Math.max(0, Math.min(Math.floor(size), 1 << 20));
    if (!safeSize || !this._isOpen) {
      return new Uint8Array(0);
    }

    const range = readableMapping(address, this.readView);
    if (!range) return new Uint8Array(0);
    const length = range.remaining < BigInt(safeSize) ? Number(range.remaining) : safeSize;
    const result = this.runSessionCommand('p8 ' + length + ' @ ' + range.address, {
      context: 'metadata', commandLabel: 'Read bytes', suppressNotice: true,
      maxOutputBytes: length * 2 + 64, returnFailure: true,
    });
    return parseHexBytes(requireComplete(result));
  }

  getXrefs(address: Address, scope: XrefScope = 'auto'): XrefsResult {
    if (!this._isOpen) return emptyXrefs('empty', 'No file is open in the engine.');
    const run = (command: string) => requireComplete(this.runSessionCommand(command, {
      context: 'metadata', commandLabel: 'Cross-references', suppressNotice: true, returnFailure: true,
    }));
    const result = queryXrefs(command => this.parseJSON(run(command)), address, scope);
    if (!result.error && !result.to.length && !result.from.length && !this.achievedDepth && Number(run('aflc')) === 0) return { ...result, note: needsAnalysis.message };
    return readXrefSites(enrichXrefNames(result, run), this.readPlain);
  }

  // from the references of aflj, or agcj of one function. agCj has no limit and is never run.
  getCallGraph(address: Address, mode: CallGraphMode, expanded: Address[] = []): CallGraphResult {
    if (!this._isOpen) {
      return emptyGraph();
    }

    const functions = (this.analysisData?.functions ?? []) as FunctionLike[];
    address = functionAt(command => parseNativeJson(this.readView(command)), address)?.offset ?? address;
    const fromAflj = withOutsideCalls(nameCallTargets(buildCallGraphFromFunctions(functions, address, { mode, expanded }), this.readPlain),
      functions, this.readPlain, { mode, open: [address, ...expanded] });
    if (fromAflj.nodes.length > 0 || mode === 'global' || mode === 'callers') {
      return fromAflj;
    }

    const addr = requireAddress(address);
    const raw = this.runSessionCommand(`agc json @ ${addr}`, {
      context: 'metadata',
      commandLabel: 'Function callgraph',
      suppressNotice: true,
      maxOutputBytes: 2 * 1024 * 1024,
    });
    const parsed = buildCallGraphFromAgc(this.parseJSON(raw.output));
    if (raw.truncated) {
      return { ...parsed, truncated: true };
    }
    if (parsed.nodes.length > 0) {
      return parsed;
    }
    return fromAflj;
  }

  dataMarks = () => allMarks(this.annotationCommand);

  private annotationCommand = (command: string) => requireComplete(this.runSessionCommand(command, {
    context: 'command', commandLabel: 'Annotation', suppressNotice: true, returnFailure: true, raw: true, maxOutputBytes: listBytes(command, this.runtimeConfig.maxOutputBytes),
  }));

  // the stop flag also reaches searches between commands.
  private stopped = (cancelled = () => false) => () => {
    const stop = this.stop.requested();
    if (stop) this.stop.clear();
    return stop || cancelled();
  };

  async searchRecords(search: RecordSearch, cancelled = () => false) {
    const { strings = [], reports } = this.analysisData ?? {};
    const { command, status, message } = reports?.strings ?? {};
    const found = await findRecords(this.annotationCommand, search, {
      target: this.file?.target, analyzed: this.achievedDepth > 0, imageSize: this.imageSize, headersOutdated: this.headersOutdated, milliseconds: 1000,
      strings: command && status !== 'unavailable' ? { command, rows: strings, stale: status === 'stale' ? message : undefined } : undefined,
      cancelled: this.stopped(cancelled),
    });
    return search.domain === 'symbols' && this.headersOutdated ? { ...found, state: 'partial' as const, message: namesOld } : found;
  }

  searchMapped(search: MappedSearch, cancelled = () => false) {
    return searchMapped(command => {
      // search marks must be removed, so it cannot be interrupted now.
      this.finishing = true;
      try {
        const result = this.runSessionCommand(command, { commandLabel: 'Search', suppressNotice: true, returnFailure: true });
        return { output: requireComplete(result), log: result.stderr };
      } finally {
        this.finishing = false;
      }
    }, search, Boolean(this.file?.target), { cancelled: this.stopped(cancelled), progress: this.reading, patient: true });
  }

  async analysisSnapshot(functions?: Address[]) {
    if (!this.fileImage) throw new Error('Open a file before requesting analysis evidence.');
    const content = functions ? { functions: captureFunctions(this.annotationCommand, functions) }
      : { analysis: captureAnalysis(this.annotationCommand, this.file?.target) };
    return { ...content, runtime: this.module.runtimeKey, depth: this.achievedDepth, head: this.head,
      imageHash: await this.hashOf(this.fileImage) };
  }

  async exportedProject(): Promise<ExportedProject> {
    const stored = !!this.runtimeConfig.contextId && await this.flush().catch(() => false);
    const { file, fileImage: image, head, module: { profile, runtimeKey: build }, runtimeConfig: { contextId } } = this;
    if (!file || !image) throw new Error('Open a file before exporting its records.');
    const project = exportedProject(this.settingCommand, {
      name: contextId && (await openProject(contextId, false)).context?.name || file.name, size: image.size, hash: await this.hashOf(image), original: this._fileHash, target: file.target, revision: head, dirty: !!contextId && !stored,
      depth: this.achievedDepth, runs: this.record.runs, settings: this.settings(), engine: { version: profile?.version, build },
    });
    const revision = contextId && head ? (await listRevisionMeta(contextId)).find(row => row.id === head) : undefined;
    return { ...project, savedBy: revision?.identity?.runtimeKey };
  }

  async readRecords(table: Table) {
    const read = async (id: Table) => readTable(id, await this.executeCommandDetailed(commandOf(id), listBytes(id, this.runtimeConfig.maxOutputBytes), false), this.file?.target,
      id === 'omlj' ? parseNativeJson(this.readView('olj')) as OpenFile[] : undefined);
    const hashes = table === 'iTj' && this.fileImage && !this.file?.target && largeFileHashes(this.annotationCommand, this.fileImage);
    const items = hashes || await read(table);
    if (isStringTable(table)) return { items: markGuesses(items as FoundString[], readScan(this.readPlain).encoding !== standardScan.encoding), maps: await read('omlj') };
    return { items: table === 'irj' ? placeRelocations(items, baseOf(await read('iIj'))) : items, maps: await read('omlj') };
  }

  findings(bookmarks: { address: Address; name: string }[]) {
    return readFindings(this.annotationCommand, this.persistNativeProject() ?? new Uint8Array(), bookmarks, Boolean(this.file?.target));
  }

  describeInstruction(address: Address) {
    return describeInstruction(this.annotationCommand, address);
  }

  evaluate(start: StartState) {
    return evaluateInstructions(this.annotationCommand, start, this.module.profile?.version);
  }

  describeFunction(address: Address) {
    const facts = describeFunction(this.annotationCommand, address);
    return facts && { ...facts, ...this.originalOf(facts.address) };
  }

  describeAddress(address: Address) {
    const { fn, ...place } = describeAddress(this.readView, address);
    return { ...place, fn: fn && { ...fn, ...this.originalOf(fn.address) } };
  }

  readComment(address: Address) {
    return this.readView('CC. @ ' + requireAddress(address)).replace(/\n$/, '');
  }

  describeDecodeOverrides(address: Address) {
    return describeDecodeOverrides(this.annotationCommand, address);
  }

  editInstruction(address: Address, edit: InstructionEdit) {
    return this.commitAnnotation(() => editInstruction(this.annotationCommand, this.projectText, address, edit),
      receipt => instructionChange(address, edit, receipt), true);
  }

  editFunction(address: Address, edit: FunctionEdit) {
    return this.commitAnnotation(async () => {
      const receipt = await editFunction(this.annotationCommand, this.projectText, address, edit);
      if (edit.kind === 'remove') this.record.removed = alsoRemoved(this.record.removed, address);
      return receipt;
    }, receipt => functionChange(address, edit, receipt), true);
  }

  inspectType(category: TypeCategory, name: string, address?: Address) {
    return inspectType(this.annotationCommand, category, name, address, this.savedText);
  }

  editTypedAddress(address: Address, edit: TypedAddressEdit) {
    return this.commitAnnotation(() => editTypedAddress(this.annotationCommand, this.savedText, address, edit), typedAddressChange);
  }

  editType(edit: TypeEdit) {
    if ('source' in edit && !this.module.hasHeaderImport) {
      throw new Error('This engine cannot check C declarations. Install a newer one to import them.');
    }
    return this.commitAnnotation(() => editTypes(this.annotationCommand, this.projectText, edit, bytes => {
      const path = this.workDir + '/types-' + crypto.randomUUID() + '.h';
      this.module.FS.writeFile(path, bytes);
      try {
        this.annotationCommand('to ' + path);
      } finally {
        this.module.FS.unlink(path);
      }
    }), receipt => typeChange(edit, receipt), true);
  }

  private savedText = () => new TextDecoder().decode(this.persistNativeProject() ?? new Uint8Array());

  private projectText = {
    save: () => {
      const project = this.persistNativeProject();
      if (!project?.length) throw new Error('Rizin could not save the project.');
      return project;
    },
    load: (project: Uint8Array) => {
      if (!this.reopenProject(project)) throw new Error('Could not open the changed project.');
    },
  };

  private reopenProject(project: Uint8Array | null, seek = this.currentAddress) {
    if (project) this.files.stage(readRecord(project).files);
    if (!project || !this.openDescriptor(this.nativeApi!, this.nativeSessionId!, this.writeMode) ||
        !this.restoreNativeProject(project, this.writeMode)) return false;
    this.runNativeCommand('s ' + seek);
    return true;
  }

  async projectFiles(change?: FilesChange) {
    const notes = change && await this.changeFiles(change);
    return (await this.files.list(this.record.files)).map(file => notes?.has(file.path) ? { ...file, note: notes.get(file.path) } : file);
  }

  async fileMaps(change?: MapEdit) {
    if (change) {
      await this.commitAnnotation(() => editMaps(this.mapCommand, change, this.imageSize),
        ({ map }) => mapChange(change, map), 'file');
    }
    return readMaps(this.mapCommand);
  }

  async projectFile(hash: string) {
    return await this.files.read(hash) ?? null;
  }

  private async describeFile({ path, role, data, projectId }: NewFile): Promise<{ file: ProjectFile; note?: string }> {
    const name = projectPath(path);
    if (!name) throw new Error('A file needs a name in the project.');
    const { note, ...found } = role ? { role, note: undefined } : roleOf(name, data, this.original!, this.readPlain, this.file!.target);
    const file: ProjectFile = {
      path: name, ...found, sha256: await computeFileHash(data), size: data.length,
      addedAt: Date.now(), projectId,
    };
    if (file.role === 'debug') this.matchDebugFile(data);
    if (file.role === 'data') {
      const { pack, signatures, device, rules } = await readReferenceData(name, data, this.module.profile?.version);
      file.pack = pack;
      file.device = device;
      if (rules) file.rules = rulesIn(data).length;
      file.signatures = signatures.length;
    }
    this.files.add(file, data);
    return { file, note };
  }

  // the content of reference data that the project lists, checked again.
  private async referenceData({ path, sha256 }: ProjectFile) {
    const data = await this.files.read(sha256);
    if (!(data instanceof Uint8Array)) throw new Error(`The bytes of ${path} are missing. Add the file again.`);
    return readReferenceData(path, data, this.module.profile?.version);
  }

  private listedData(path: string) {
    const file = this.record.files.find(entry => entry.path === path && entry.role !== 'debug');
    if (!file) throw new Error(`This project has no reference data ${path}.`);
    return file;
  }

  // rizin's log says more than the status.
  private logged(command: string, commandLabel: string) {
    return this.reported(command, commandLabel).stderr;
  }

  private reported(command: string, commandLabel: string, tellsStop = false) {
    const result = this.runSessionCommand(command, { context: 'command', commandLabel, suppressNotice: true, returnFailure: true, direct: true });
    if (result.interrupted && !tellsStop || !/^ERROR: /m.test(this.stripAnsi(result.stderr))) requireComplete(result);
    return result;
  }

  async loadRegisters(path: string) {
    const file = this.listedData(path);
    const { registers } = await this.referenceData(file);
    if (!registers) throw new Error(`${path} does not describe registers.`);
    return this.commitAnnotation(() => {
      const receipt = withFiles(this.module.FS, [registers], folder =>
        loadRegisters(this.annotationCommand, command => this.logged(command, 'Registers'), `${folder}/${registers.path}`, path));
      this.record.files = this.record.files.map(entry => entry === file ? { ...file, registers: receipt.registers } : entry);
      return receipt;
    }, receipt => registersChange(path, receipt), true);
  }

  async searchRules(path: string) {
    await this.referenceData(this.listedData(path));
    const files = (await Promise.all(this.record.files.filter(({ role, path }) => role === 'data' && isRuleFile(path)).map(async ({ path, sha256 }) => ({ path, data: await this.files.read(sha256) }))))
      .flatMap(({ path, data }) => data instanceof Uint8Array ? [{ path, data }] : []);
    await this.loadLater('yaral');
    return this.commitAnnotation(() => {
      const receipt = withFiles(this.module.FS, files, folder => searchRules(this.annotationCommand, command => {
        const { output, stderr } = this.reported(command, 'Search with rules', true);
        return { output, log: stderr };
      }, folder, files, path));
      if (receipt.changed) this.record.files = searchedWith(this.record.files, path, receipt);
      return receipt;
    }, receipt => rulesChange(path, receipt), true);
  }

  async applySignatures(path: string) {
    const file = this.listedData(path);
    const data = await this.referenceData(file);
    const logged = (command: string) => this.logged(command, 'Signatures');
    return this.commitAnnotation(() => {
      const receipt = withFiles(this.module.FS, data.signatures, folder => applySignatures(this.annotationCommand, logged, data, folder, Boolean(this.file?.target)));
      const matched = receipt.matches.length;
      if (matched) this.record.files = this.record.files.map(entry => entry === file ? { ...file, matched: (file.matched ?? 0) + matched } : entry);
      return receipt;
    }, receipt => signaturesChange(path, receipt), true);
  }

  // for a separate engine, as rizin adds format types to the project.
  async formatSources(): Promise<{ file: RizinFile; own: DataFile[]; maps?: MapChanges }> {
    const { file, fileImage: image, loadBase, record } = this;
    if (!file || !image) throw new Error('Open a file first.');
    const attached = record.files.filter(({ role }) => role === 'data');
    const own = (await Promise.all(attached.map(async entry => attachedFormats(entry.path, await this.referenceData(entry))))).flat();
    return { file: { name: file.name, ending: file.ending, target: file.target, loadBase, options: file.options, data: toBlob(image) }, own, maps: mapChanges(this.mapCommand, this.openedMaps)?.changes ?? record.maps };
  }

  readFormats(own: DataFile[], query: FormatQuery, maps?: MapChanges) {
    restoreMaps(this.mapCommand, this.openedMaps, maps);
    return withFiles(this.module.FS, stagedFormats(own), folder => readFormats(this.annotationCommand, folder, own, query));
  }

  calculate(text: string, expression: string | undefined, address: Address) {
    // unfinished input often fails, so no notice.
    return calculate(command => {
      const { output, stderr, error } = this.runSessionCommand(command, { context: 'command', suppressNotice: true, returnFailure: true, direct: true });
      return { stdout: output, stderr: stderr || (error ?? '') };
    }, text, expression, address);
  }

  checksums(range?: ChecksumRange, algorithms: readonly string[] = []) {
    return { known: checksumAlgorithms(this.annotationCommand), found: range && checksums(this.annotationCommand, range, algorithms, this.imageSize) };
  }

  hashFile(name?: string) {
    if (!this.fileImage) throw new Error('No file open.');
    return name === undefined ? { names: hashNames(this.annotationCommand) } : { hash: fileHash(this.annotationCommand, this.fileImage, name) };
  }

  ownWork(bookmarks: RzwebContext['bookmarks']) {
    const project = this.persistNativeProject();
    if (!project) throw new Error('Rizin could not save the project.');
    return { files: this.record.files, work: takeWork(this.annotationCommand, project, this.opening, bookmarks, this.record.work) };
  }

  private get opening() {
    return { base: this.loadBase ?? this.ownBase, target: this.file?.target };
  }

  private async placeWork() {
    if (!this.record.work) return;
    const { contextId } = this.runtimeConfig;
    const { placed, waiting } = await placeWork(this.annotationCommand, this.projectText, this.record.work, this.opening,
      contextId ? (address, name) => toggleBookmark(contextId, address, name) : undefined);
    this.record.work = waiting;
    if (placed) this.note(workChange(placed, waiting?.items.length ?? 0));
  }

  addsDebugFile = false;

  private async changeFiles(change: FilesChange): Promise<Map<string, string> | undefined> {
    const { files } = this.record;
    if (!this.file || !this._isOpen) throw new Error('Open a file before changing the files of its project.');
    if ('found' in change) {
      await this.findFile(files, change.found);
      return;
    }
    const described = 'add' in change ? await Promise.all(change.add.map(file => this.describeFile(file))) : [];
    const added = 'link' in change ? [change.link] : described.map(({ file }) => file);
    for (const file of added) if (file.role === 'library') checkLibrary({ id: this.runtimeConfig.contextId, hash: this._fileHash }, file);
    const next = 'remove' in change ? removeFile(files, change.remove) : addFiles(files, added);
    await this.files.prepare(next, this.original!, this.filePath);
    const reopen = debugFile(files)?.sha256 !== debugFile(next)?.sha256;
    await this.commitAnnotation(async () => {
      this.addsDebugFile = reopen && !!added.length;
      const listed = reopen ? await this.relist(next).finally(() => { this.addsDebugFile = false; }) : next;
      this.record.files = listed;
      return {};
    }, () => filesChange({ added, removed: files.find(file => !next.includes(file) && !added.length) }), reopen, true);
    return new Map(described.flatMap(({ file, note }) => note ? [[file.path, note] as const] : []));
  }

  private async findFile(files: ProjectFile[], data: Uint8Array) {
    const hash = await computeFileHash(data);
    const file = files.find(({ sha256 }) => sha256 === hash);
    if (!file) throw new Error('This is another file. None of the missing files has its SHA-256.');
    if (this.files.library) await putArtifact(file.path, data);
    else this.files.add(file, data);
    if (file.role === 'debug') {
      await this.files.prepare(files, this.original!, this.filePath);
      this.projectText.load(this.projectText.save());
    }
    this.emitAnalysisChanged();
  }

  private openFresh(files: ProjectFile[]) {
    this.files.stage(files);
    if (!this.openDescriptor(this.nativeApi!, this.nativeSessionId!, this.writeMode)) throw new Error('Could not open the program with this file.');
    this.applyDisplayDefaults();
  }

  // rizin imports debug names and types only into an untouched program.
  private async relist(next: ProjectFile[]) {
    const { files, runs } = this.record;
    const seek = this.currentAddress;
    this.record = { ...this.record, files: next };
    const project = this.projectText.save();
    const open = (list: ProjectFile[]) => {
      this.openFresh(list);
      restoreMaps(this.mapCommand, this.openedMaps, this.record.maps);
    };
    if (!Object.keys(runs).length) {
      open(files);
      if (!hasWork(project, this.persistNativeProject())) {
        open(next);
        this.runNativeCommand('s ' + seek);
        return next;
      }
    }
    this.projectText.load(project);
    return afterWork(next);
  }

  async flags(space: string, change?: FlagEdit) {
    if (!change) return readFlags(this.annotationCommand, space);
    return this.commitAnnotation(() => editFlags(this.annotationCommand, space, change), () => flagChange(space, change));
  }

  private get settingScope() {
    return { opened: this.openedSettings, raw: Boolean(this.file?.target) };
  }

  // fixed size lists, so the user's output limit does not apply.
  private settingCommand = (command: string) => requireComplete(this.runSessionCommand(command, {
    context: 'metadata', commandLabel: 'Settings', suppressNotice: true, returnFailure: true, raw: true, maxOutputBytes: DEFAULT_MAX_OUTPUT_BYTES,
  }));

  settings() {
    return readSettings(this.settingCommand, this.settingScope);
  }

  async editSetting(name: string, value: string) {
    const apply = prepareSetting(this.settingCommand, this.projectText, this.settingScope, name, value);
    return this.commitAnnotation(() => apply(command => {
      const result = this.runSessionCommand(command, { context: 'command', commandLabel: 'Setting', suppressNotice: true, returnFailure: true, direct: true });
      // rizin 0.10 reports refused values only in the remaining one's message.
      if (result.status !== 'error') requireComplete(result);
      return result.stderr;
    }), settingChange, 'file');
  }

  async editAnnotation(edit: AnnotationEdit) {
    const prepared = prepareAnnotation(this.annotationCommand, edit);
    if (!prepared.receipt.changed) return prepared.receipt;
    return this.commitAnnotation(() => {
      prepared.apply();
      return prepared.receipt;
    }, annotationChange, edit.kind === 'function');
  }

  private async commitAnnotation<T extends object>(
    apply: () => T | Promise<T>, describe: (receipt: T) => string, refresh: boolean | 'file' = false, mustSave = false,
  ): Promise<T> {
    const api = this.nativeApi;
    const id = this.nativeSessionId;
    if (!this._isOpen || !api?.applyProject || id == null || !this.analysisData)
      throw new Error('Names, comments and types cannot be changed now. The file is not open, or the engine is too old.');
    this.cancelScheduledPersist();
    await this.saving.catch(() => false);
    const backup = this.persistNativeProject();
    if (!backup?.length) {
      if (this.persistDirty) this.schedulePersist();
      throw new Error('Could not save rollback data before editing.');
    }
    const previous = this.analysisData;
    const seek = this.currentAddress;
    const changes = [...this.changes];
    let receipt: T;
    try {
      receipt = await apply();
      if (!('changed' in receipt) || receipt.changed) this.note(describe(receipt));
      this.analysisData = { ...previous, functionDetails: {} };
      // oversized lists are reported separately. the edit is still good.
      if (refresh) await this.refreshAnalysisData(this.refreshPlan(refresh === true ? 'analysis' : refresh), false);
      if (this.runtimeConfig.contextId) {
        let refused = false;
        const saved = await this.persistCurrentAnalysis('edits').catch(error => {
          // without room the edit waits, if rizin can still write a copy. file lists need stored files.
          if (mustSave || error instanceof ProjectConflict || !this.persistNativeProject()?.length) throw error;
          return refused = true;
        });
        // a removed project's edits go to a new one.
        const removed = !saved && this.saveIssue?.kind === 'missing';
        if (!saved && !removed) throw new Error('Could not save this edit.');
        this.persistDirty = refused || removed;
      } else if (this.runtimeConfig.enableCache) this.schedulePersist();
    } catch (error) {
      this.analysisData = previous;
      this.changes = changes;
      if (!this.reopenProject(backup, seek)) {
        this._isOpen = false;
        throw new Error('The edit and rollback failed. Reopen the last saved version.');
      }
      if (this.persistDirty) this.schedulePersist();
      throw error;
    }
    this.emitAnalysisChanged();
    return receipt;
  }

  get toolHost(): ToolHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const tab = this;
    const report = (command: string, direct: boolean, maxOutputBytes: number) => {
      const { output, status, error, outputBytes, truncated, invalidUtf8, stderr, interrupted = false } = tab.runSessionCommand(command, {
        context: 'command', suppressNotice: true, returnFailure: true, raw: true, direct, maxOutputBytes,
      });
      return { output: tab.stripAnsi(output), status, error, outputBytes, truncated, invalidUtf8, log: tab.stripAnsi(stderr).slice(0, 65536), interrupted };
    };
    let release: (() => void) | undefined;
    return {
      library,
      get contextId() { return tab.runtimeConfig.contextId; },
      get head() { return tab.head; },
      get file() { return tab.file!; },
      get hash() { return tab._fileHash; },
      get original() { return tab.original!; },
      get image() { return tab.fileImage!; },
      get edits() { return tab.edits.snapshot(); },
      get depth() { return tab.achievedDepth; },
      get analysisDepth() { return tab.runtimeConfig.analysisDepth; },
      get loadBase() { return tab.loadBase; },
      get ownBase() { return tab.ownBase; },
      get runtimeKey() { return tab.module.runtimeKey; },
      get runtime() { return tab.module; },
      commandFiles: tab.commandFiles,
      get settingScope() { return tab.settingScope; },
      get pdb() { return tab.files.pdb; },
      get saveIssue() { return tab.saveIssue; },
      get record() { return tab.record; },
      set record(record) { tab.record = record; },
      get onlyDecoder() { return (tab.analysisData?.info as { onlyDecoder?: string } | null)?.onlyDecoder; },
      get unread() { return tab.unread; },
      set unread(files) { tab.unread = files; },
      analysisKey: () => tab.analysisKey(),
      stopRequested: () => tab.stop.requested(),
      run: (command, call, limit) => report(command, call === 'command', limit),
      catalog: () => tab.nativeCatalog(),
      save: () => tab.persistNativeProject(),
      changed: () => tab.emitAnalysisChanged(),
      followBase: () => tab.followBase(),
      readPlain: on => {
        tab.plain = on;
        tab.applyDisplayDefaults();
      },
      settle: async () => {
        tab.cancelScheduledPersist();
        await tab.saving.catch(() => false);
      },
      changedFile: before => {
        const after = tab.engineFile?.take();
        return !after || before.same(after) ? undefined : after;
      },
      editBytes: command => {
        const locked = !tab.writeMode;
        if (locked) tab.setWriteMode(true);
        try {
          const result = report(command, true, 16 * 1024 * 1024);
          try {
            tab.syncWrites();
          } catch (error) {
            result.error ??= reasonOf(error);
          }
          return result;
        } finally {
          if (locked && tab.writeMode) tab.setWriteMode(false);
        }
      },
      open: (project, image, loadBase, edits) => {
        const state = tab.moment();
        const previous = tab.loadBase;
        Object.assign(tab, { fileImage: image, loadBase, imageChanged: image !== tab.original });
        tab.stageImage(image);
        if (tab.reopenProject(project)) {
          tab.edits.restore(edits, image);
          return;
        }
        Object.assign(tab, { fileImage: state.image, loadBase: previous, imageChanged: state.imageChanged });
        tab._isOpen = false;
        throw new Error('Could not go back to the project as it was. Reopen the last saved version.');
      },
      openFresh: files => tab.openFresh(files),
      showMaps: maps => {
        restoreMaps(tab.mapCommand, tab.openedMaps, maps);
        tab.record.maps = maps;
      },
      withFiles: (files, use) => withFiles(tab.module.FS, files, use),
      readFile: async hash => {
        const data = await tab.files.read(hash);
        return data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
      },
      commit: (reason, details) => tab.commitTool(reason, details),
      job: async (id, status, depth, stage) => {
        const { contextId } = tab.runtimeConfig;
        if (depth) tab.runtimeConfig.analysisDepth = depth;
        if (status === 'analyzing') {
          if (contextId && !release) void holdJob(id, () => new Promise<void>(done => { release = done; }), tab.runtimeConfig.page);
        } else {
          release?.();
          release = undefined;
        }
        const states = { analyzing: 'analyzing', idle: 'idle', failed: 'failed', interrupted: 'failed' } as const;
        tab.emitJob({
          id, contextId: contextId ?? 'anonymous', phase: status === 'idle' ? 'cancelled' : stage ?? status, progress: status === 'idle' ? 100 : 5,
          message: status === 'analyzing' ? `Running ${stage}.` : status === 'idle' ? 'Analysis cancelled between stages' : 'Analysis failed.', status: states[status],
        });
        if (!contextId) return true;
        if (status === 'analyzing' && stage && await recordAnalysisStage(contextId, id, stage)) return true;
        return Boolean(await recordAnalysisJob(contextId, id, states[status], undefined, depth));
      },
    };
  }

  private async commitTool(reason: RevisionReason, { changes = [], depth, restoredFrom, edits, jobId }: CommitDetails) {
    const { contextId } = this.runtimeConfig;
    const before = { changes: [...this.changes], achievedDepth: this.achievedDepth, neverAnalyzed: this.neverAnalyzed, analysisData: this.analysisData };
    this.cancelScheduledPersist();
    try {
      if (depth !== undefined) this.achievedDepth = depth;
      if (depth) this.neverAnalyzed = false;
      if (restoredFrom) this.edits.restore(edits, this.fileImage!);
      const bytes = this.byteChanges(this.fileImage!);
      for (const change of changes) if (!bytes.includes(change)) this.note(change);
      if (this.analysisData) this.analysisData = { ...this.analysisData, functionDetails: {} };
      await this.refreshAnalysisData(this.refreshPlan('file'), false);
      if (contextId) {
        const saved = await this.persistCurrentAnalysis(reason, { restoredFrom, ...jobId && { job: { id: jobId, continues: false } } });
        if (!saved) throw new Error('Could not save this edit.');
        this.persistDirty = false;
      } else if (this.runtimeConfig.enableCache) this.schedulePersist();
    } catch (error) {
      Object.assign(this, before);
      throw error;
    }
    if (jobId) {
      this.emitJob({ id: jobId, contextId: contextId ?? 'anonymous', phase: 'idle', progress: 100, message: this.finishedText, status: 'idle' });
    }
    if (this.asked) this.scriptUndo = { ...this.asked, seek: this.currentAddress, writeMode: this.writeMode };
    this.emitAnalysisChanged();
  }

  getDecompilation(address: number | string, engine: DecompilerChoice = 'auto') {
    return functionListing((command) => {
      // jsdec output changes with terminal colours.
      const result = this.runSessionCommand(command.startsWith('e ') ? command : command + ' @e:scr.color=0', {
        context: 'command', commandLabel: 'Function listing', suppressNotice: true, returnFailure: true,
      });
      if (result.interrupted) throw new ToolError('cancelled', stopped);
      return this.stripAnsi(requireComplete(withReason({ ...result, log: result.stderr })));
    }, this.getCommandCatalog(), address, engine, this.file?.name);
  }

  private lacksSignatures(since: number) { return this.unread.slice(since).some(isSignature); }

  private get finishedText() {
    if (onlyDecoder(this.readPlain)) return 'There was nothing to analyze.';
    return lacksNames(this.achievedDepth, this.runtimeConfig.analysisDepth, this.record.runs)
      ? 'The analysis ended, but names of library functions are missing.' : 'Analysis complete.';
  }

  private emitJob(job: AnalysisJob): void {
    this.currentJob = job;
    this.emit({ event: 'job', job });
  }

  async startAnalysisJob(plan: AnalysisPlan = {}): Promise<AnalysisJob | null> {
    if (!this._isOpen || !this.file) return this.currentJob;
    if (this.currentJob?.status === 'analyzing') return this.currentJob;
    if (!plan.passes && !plan.range) plan = { ...plan, depth: plan.depth ?? (this.runtimeConfig.analysisDepth || 2) };
    const steps = planSteps(plan, this.achievedDepth, this.record.runs, this.runtimeConfig.analysisDepth);
    if (plan.range) requireRange(this.annotationCommand, plan.range);
    this.runtimeConfig.analysisDepth = plan.depth ?? this.runtimeConfig.analysisDepth;
    this.analysisCancelRequested = false;
    this.unsavedJob = null;
    const jobId = crypto.randomUUID();
    this.emitJob({
      id: jobId,
      contextId: this.runtimeConfig.contextId ?? 'anonymous',
      phase: 'analysis',
      progress: 5,
      message: 'Starting analysis',
      status: 'analyzing',
    });
    const run = () => this.runAnalysisJob(jobId, steps, plan);
    return this.runtimeConfig.contextId ? holdJob(jobId, run, this.runtimeConfig.page) : run();
  }

  private async runAnalysisJob(jobId: string, steps: StepId[], { passes, range }: AnalysisPlan): Promise<AnalysisJob> {
    const savedContext = this.runtimeConfig.contextId;
    const contextId = savedContext ?? 'anonymous';
    try {
      if (savedContext && !await recordAnalysisJob(savedContext, jobId, 'analyzing', undefined, this.runtimeConfig.analysisDepth)) {
        this.reportSave({ kind: 'missing', message: new ProjectRemoved().message });
        throw new ProjectRemoved();
      }
      if (!this.hasNativeSession()) throw new Error('No file is open in the engine.');
      this.record.removed = stillRemoved(this.annotationCommand, this.record.removed);
      const start = countAnalysis(this.annotationCommand);
      const finished: Step[] = [];
      let noted = 0;
      let before = this.persistNativeProject();
      let undone = '';
      let failure: unknown;
      for (const [i, id] of steps.entries()) {
        if (this.analysisCancelRequested) break;
        const announce = (what: string) => this.emitJob({
          id: jobId,
          contextId,
          phase: id,
          progress: Math.round(((i + 0.2) / steps.length) * 100),
          message: what + (finished.length ? ` So far ${countText(finished[finished.length - 1].result)}.` : ''),
          status: 'analyzing',
        });
        const loads = (appliesSignatures(id) || id === 'goresym') && this.engineData?.names.length;
        announce(!loads ? `Running ${id}.` : id === 'goresym' ? 'Loading GoReSym.' : `Loading signatures for ${id}.`);
        if (savedContext) await recordAnalysisStage(savedContext, jobId, id);
        if (loads) {
          await this.loadLater(id, () => this.analysisCancelRequested);
          if (this.analysisCancelRequested) {
            undone = id;
            break;
          }
          announce(`Running ${id}.`);
        }
        try {
          const missed = this.unread.length;
          const step = takeStep(this.annotationCommand, id, this.record.removed, range, this.files.pdb);
          if (this.lacksSignatures(missed)) step.result.unread = true;
          if (!range) this.record.runs[id] = step.result;
          finished.push(step);
        } catch (error) {
          // a half stage cannot resume. keep finished ones.
          if (this.interrupted) undone = id;
          else failure = error;
          this.rollBack(before);
          break;
        }
        if (!finished[i].result.unread) this.achievedDepth = Math.max(this.achievedDepth, stages.findIndex(stage => stage === id) + 1);
        this.neverAnalyzed = false;
        if (i + 1 < steps.length) {
          before = this.persistNativeProject();
          // the next stage may never end, so save slow ones.
          if (savedContext && finished[i].result.milliseconds >= this.slowStageMs) {
            this.note(analysisChange(finished.slice(noted), range));
            noted = finished.length;
            await this.persistCurrentAnalysis('analysis', {
              job: { id: jobId, continues: true }, moment: { ...this.moment(), project: before },
            }).catch(() => false);
          }
        }
        await this.yield();
      }
      this.finishing = true;
      if (failure && !finished.length) throw failure;
      if (finished.length) await this.placeWork();

      const complete = finished.length === steps.length;
      this.analysisCompleted &&= this.achievedDepth >= this.runtimeConfig.analysisDepth;
      const cancelled = undone ? `Analysis was stopped. The unfinished ${undone} was undone.` : 'Analysis cancelled between stages';
      await this.refreshAnalysisData(this.refreshPlan('file'));
      const list = this.analysisData?.reports?.functions;
      const done: AnalysisJob = {
        id: jobId,
        contextId,
        phase: complete ? 'idle' : 'cancelled',
        progress: 100,
        message: !complete ? cancelled : [
          (passes || range) && !onlyDecoder(this.readPlain) ? `Finished ${steps.join(', ')}.` : this.finishedText,
          list?.status !== 'ready' && (list?.message ?? 'The function list is unavailable.'),
          finished.length && stepsText(finished, start),
        ].filter(Boolean).join(' '),
        status: 'idle',
      };
      // save first, as the work counts even if the list is too large.
      if (complete || finished.length) {
        if (noted < finished.length) this.note(analysisChange(finished.slice(noted), range));
        const saved = await this.persistCurrentAnalysis('analysis',
          savedContext && !failure ? { job: { id: jobId, continues: false } } : {}).catch(error => {
          if (!savedContext) throw error;
          return false;
        });
        if (savedContext && !saved) {
          this.persistDirty = true;
          if (!failure) this.unsavedJob = done;
          this.reportSave(this.saveIssue);
          throw new Error('Saving the analysis failed. ' + this.saveIssue?.message);
        }
      } else if (savedContext && !await recordAnalysisJob(savedContext, jobId, 'idle', cancelled)) {
        throw new ProjectConflict();
      }
      if (failure) {
        const reason = failure instanceof Error ? failure.message : String(failure);
        throw new Error(`${steps[finished.length]} failed: ${reason.replace(/\.$/, '')}. The results of ${steps[finished.length - 1]} were kept.`);
      }
      this.emitJob(done);
      this.emitAnalysisChanged();
      return done;
    } catch (error) {
      const failed: AnalysisJob = {
        id: jobId,
        contextId,
        phase: 'failed',
        progress: 0,
        message: error instanceof Error ? error.message : String(error),
        status: 'failed',
      };
      this.emitJob(failed);
      if (savedContext && !this.unsavedJob) await recordAnalysisJob(savedContext, jobId, 'failed', failed.message).catch(() => undefined);
      return failed;
    } finally {
      this.finishing = false;
    }
  }

  cancelAnalysisJob(jobId: string): AnalysisJob | null {
    if (this.analysisCancelRequested || this.currentJob?.status !== 'analyzing' || this.currentJob.id !== jobId) return this.currentJob;
    this.analysisCancelRequested = true;
    if (this.currentJob) {
      this.currentJob = {
        ...this.currentJob,
        message: 'Cancelling the analysis…',
      };
      this.emit({ event: 'job', job: this.currentJob });
    }
    return this.currentJob;
  }

  listFunctions(query: { offset?: number; limit?: number; query?: string } = {}): Paginated<FunctionSummary> {
    const functions = (this.analysisData?.functions ?? []) as FunctionLike[];
    const mapped = functions.filter(fn => addressValue(fn.offset) != null).map(fn => ({ ...mapFunctionSummary(fn), ...this.originalOf(fn.offset) }));
    return paginate(selectFunctions(mapped, query.query), query.offset, query.limit, Infinity);
  }

  listStrings(query: { offset?: number; limit?: number; contains?: string } = {}): Paginated<{ addr: Address | null; string: string; length?: number; guess?: true }> {
    const raw = (this.analysisData?.strings ?? []) as Array<{ vaddr?: Address; paddr?: number; string?: string; length?: number; offset?: Address; guess?: true }>;
    const mapped = raw.map((entry) => ({
      addr: addressValue(entry.vaddr ?? entry.offset),
      string: entry.string ?? '',
      length: entry.length,
      ...(entry.guess && { guess: entry.guess }),
    }));
    const filtered = filterByQuery(mapped, query.contains, (item) => item.string);
    return paginate(filtered, query.offset, query.limit, Infinity);
  }

  functionBriefing(address: Address): FunctionBriefing {
    const found = describeFunction(this.annotationCommand, address);
    if (!found) throw new Error('No function at ' + requireAddress(address) + '.');
    const start = addressValue(found.address)!;
    const xrefs = this.getXrefs(start);
    const strings = referencedStrings(this.annotationCommand, found.record, Boolean(this.file?.target));
    const decompile = this.getDecompilation(start);
    return assembleFunctionBriefing({
      fn: found.record,
      xrefs: {
        to: xrefs.to.map((e) => ({ addr: e.from ?? e.addr, type: e.type, name: e.name })),
        from: xrefs.from.map((e) => ({ addr: e.to ?? e.addr, type: e.type, name: e.name })),
      },
      strings: strings.map(({ vaddr, string }) => ({ addr: vaddr, string })),
      prototype: found.signature,
      vars: found.variables,
      decompile: { code: decompile.code, engine: decompile.engine },
    });
  }

  // saves the live core, not another window's head. later saves use the new context once written.
  async forkLive(name: string) {
    const contextId = this.runtimeConfig.contextId;
    const file = this.file;
    if (!contextId || !file || !this._isOpen) throw new Error('Open a saved project before making a copy.');
    if (!name.trim()) throw new Error('Enter a project name.');
    this.cancelScheduledPersist();
    await this.saving.catch(() => false);
    try {
      const rzdb = this.persistNativeProject();
      if (!rzdb?.length) throw new Error('Rizin could not create the project copy.');
      // the source may be gone, but this window has its data.
      const { context, workspace } = await openProject(contextId);
      const attached = await this.files.unstored(this.record.files);
      const analysisKey = await this.analysisKey();
      const copy = await storeAgain(this._fileHash, this.original!, data => createContext({
        ...workspace, editedFrom: context?.editedFrom, origin: { kind: 'fork', name: context?.name ?? file.name }, attached,
        name: name.trim(), ending: file.ending ?? endingOf(file.name), data, hash: this._fileHash, original: this.original!, target: file.target, options: file.options, rzdb,
        source: contextId, seek: this.getCurrentAddress(),
        analysisDepth: this.runtimeConfig.analysisDepth,
        achievedDepth: this.achievedDepth, analysisKey,
        image: this.imageChanged ? this.fileImage! : undefined, loadBase: this.loadBase,
        editHistory: this.edits.snapshot(), runtimeKey: this.module.runtimeKey,
        derivedFrom: this.head ? { kind: 'fork', contextId, revisionId: this.head } : undefined,
        changes: [...this.changes, ...this.byteChanges(this.fileImage!)],
      }));
      this.runtimeConfig.contextId = copy.id;
      this.head = copy.currentRevisionId;
      this.saved = { project: await projectKey(rzdb), image: this.fileImage, depth: this.achievedDepth };
      this.snapshotKey = this.saved.project;
      this.changes = [];
      this.file = { ...file, name: copy.name };
      if (this.currentJob) this.currentJob = { ...this.currentJob, contextId: copy.id };
      this.persistDirty = false;
      this.dirty = false;
      this.reportSave(null);
      if (this.unsavedJob) this.emitJob({ ...this.unsavedJob, contextId: copy.id });
      this.unsavedJob = null;
      return copy;
    } catch (error) {
      if (!this.saveIssue) this.failedSave(error);
      throw error;
    }
  }

  // the browser finishes the last transaction only once this thread yields.
  async settledSaves(): Promise<void> {
    await this.saving.catch(() => false);
    await this.yield();
  }

  async flush(): Promise<boolean> {
    this.cancelScheduledPersist();
    await this.saving.catch(() => false);
    if (!this.persistDirty) return true;
    const saved = await this.persistCurrentAnalysis('park');
    if (saved) {
      this.persistDirty = false;
      this.reportSave(this.saveIssue);
    }
    return saved;
  }

  async checkpoint(): Promise<boolean> {
    this.cancelScheduledPersist();
    try {
      const saved = await this.persistCurrentAnalysis('manual');
      if (saved) {
        this.dirty = false;
        this.persistDirty = false;
      }
      return saved;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    this.cancelScheduledPersist();
    await this.saving.catch(() => false);
    const { releaseParts } = this;
    this.releaseParts = undefined;
    if (this.file) {
      try {
        if (this._isOpen) await this.flush();
      } catch {
        // a failed final save must not block teardown.
      }

      if (this.nativeApi && this.nativeSessionId != null) {
        try {
          this.nativeApi.closeSession(this.nativeSessionId);
        } catch {
          // the engine goes away anyway.
        }
      }

      this._isOpen = false;
      this.persistDirty = false;
      this.writeMode = false;
      this.dirty = false;
      this.original = this.fileImage = this.engineFile = null;
      this.stdoutBuffer = [];
      this.stderrBuffer = [];
      this.lastCommandStderr = '';
      for (const item of this.commandQueue.splice(0)) item.reject(new Error('Session closed'));
      this.processing = false;
      this.activeOutputCapture = null;

      if (this.filePath && this.module?.FS) {
        try {
          this.module.FS.unlink(this.filePath);
        } catch {
          // the file can be gone already.
        }
      }

      this.files.close();
      this.dropProjectFile();
      this.commandFiles.close();

      this.file = null;
      this.analysisData = null;
      this.filePath = '';
      this.projectPath = '';
      this.analysisCompleted = false;
      this._fileHash = '';
      this._cacheHit = false;
      this.notices = [];
      this.unreadNotes.clear();
      this.currentAddress = '0x00000000';
      this.nativeSessionId = null;
      this.commandCatalogCache = null;
    }
    await releaseParts?.().catch(() => undefined);
  }
}
