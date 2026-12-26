import type { CommandFiles } from '../../../mcp/src/commandFiles';
import type { CommandReport } from '../../../mcp/src/command';
import type { DebugIdentity } from '../../../mcp/src/debugMatch';
import type { CompanionRecords } from '../../../mcp/src/elfCompanion';
import type { FormatQuery, readFormats } from '../../../mcp/src/formatDescriptions';
import type { EvaluatedCode, StartState } from '../../../mcp/src/instructionState';
import type { LibraryExports } from '../../../mcp/src/libraries';
import type { ToolAnswer } from '../../../mcp/src/reply';
import type { AnalysisRecord } from '../../../mcp/src/analysisRecord';
import type { EditSnapshot } from '../../../mcp/src/editHistory';
import type { FileBytes } from '../../../mcp/src/fileBytes';
import type { MapChanges } from '../../../mcp/src/fileMaps';
import type { ProjectFile } from '../../../mcp/src/projectFiles';
import type { DataFile } from '../../../mcp/src/referenceData';
import type { SettingScope } from '../../../mcp/src/settings';
import type { RevisionReason } from '../context/types';
import type { RizinModule } from './RizinLoader';
import type { RizinFile, SaveIssue } from './rizinProtocol';
import type * as library from './contextStore';

// they answer while another tool runs.
export const atOnce = ['analysis_cancel', 'analysis_status'];

export interface ToolScript {
  path: string;
  // missing in the dev server, where the script has parts that it loads itself.
  file?: Blob;
}

export interface ListedTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; openWorldHint: boolean };
  // raw runs any command of rizin.
  effect: 'reads' | 'changes' | 'raw';
}

export interface Change {
  // the line that the history gets.
  text: string;
  // the lines that differ. missing when there is nothing to compare.
  before?: string;
  after?: string;
}

// without a change nothing was changed, and the answer says why.
export interface Changed {
  answer?: ToolAnswer;
  change?: Change;
}

export interface TabTools {
  readonly list: ListedTool[];
  call(name: string, args: Record<string, unknown>, call: { requestId: number; signal: AbortSignal }): Promise<ToolAnswer>;
  // with dry it tells what would change, and nothing stays.
  change(name: string, args: Record<string, unknown>, call: { requestId: number; signal: AbortSignal; dry?: boolean }): Promise<Changed>;
}

// what a second engine reads in the file.
export interface Aside {
  file: RizinFile;
  project?: Uint8Array;
  start?: StartState;
  format?: { own: DataFile[]; query: FormatQuery; maps?: MapChanges };
  exports?: boolean;
  debug?: DebugIdentity;
}

export interface AsideResult {
  evaluated?: EvaluatedCode;
  format?: ReturnType<typeof readFormats>;
  exports?: LibraryExports;
  debug?: CompanionRecords['reports'];
}

export type StartTabTools = (host: ToolHost, place: { aside(ask: Aside, signal?: AbortSignal): Promise<AsideResult>; canStop: boolean }) => TabTools;

export interface CommitDetails {
  changes?: string[];
  depth?: number;
  restoredFrom?: string;
  // the byte edits of the restored revision.
  edits?: EditSnapshot;
  jobId?: string;
}

// what the tools use of the open tab.
export interface ToolHost {
  readonly library: Pick<typeof library, 'getContext' | 'updateContext' | 'getArtifact' | 'hasArtifact' | 'listRevisionMeta' | 'getRevision' | 'pinRevision'
    | 'readWorkspace' | 'readLog' | 'rememberDebugCompanion'>;
  // of the saved project. a private tab has none.
  readonly contextId?: string;
  readonly head: string | null;
  readonly file: RizinFile;
  readonly hash: string;
  readonly original: FileBytes;
  readonly image: FileBytes;
  readonly edits?: EditSnapshot;
  readonly depth: number;
  readonly analysisDepth: number;
  readonly loadBase?: string;
  readonly ownBase?: string;
  readonly runtimeKey?: string;
  readonly runtime: Pick<RizinModule, 'manifest' | 'profile' | 'hasHeaderImport'>;
  readonly settingScope: SettingScope;
  readonly pdb?: string;
  readonly saveIssue: SaveIssue | null;
  readonly commandFiles: CommandFiles;
  record: AnalysisRecord;
  analysisKey(): Promise<string | undefined>;
  stopRequested(): boolean;
  run(command: string, call: 'command' | 'query', limit: number): CommandReport & { log: string; interrupted: boolean };
  catalog(): Record<string, unknown>;
  save(): Uint8Array | null;
  // the page reads what belongs to the project again.
  changed(): void;
  followBase(): void;
  // turns the colors of the terminal off or on again.
  readPlain(on: boolean): void;
  // waits until earlier edits are saved, so that the next revision is only about this one.
  settle(): Promise<void>;
  editBytes(command: string): CommandReport & { log: string; interrupted: boolean };
  // the program with another state of the project, or without any.
  open(project: Uint8Array, image: FileBytes, loadBase?: string, edits?: EditSnapshot): void;
  openFresh(files: ProjectFile[]): void;
  showMaps(maps?: MapChanges): void;
  withFiles<Result>(files: readonly DataFile[], use: (folder: string) => Result): Result;
  readFile(hash: string): Promise<Uint8Array | undefined>;
  // saves the state of the core and shows it in the page.
  commit(reason: RevisionReason, details: CommitDetails): Promise<void>;
  job(id: string, status: 'idle' | 'analyzing' | 'failed' | 'interrupted', depth?: number, stage?: string): Promise<boolean>;
}
