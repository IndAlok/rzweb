import type { SavedQuery } from '../../../mcp/src/workspaceSearch';
import type { Address } from '../../../mcp/src/location';
export type ContextJobStatus = 'idle' | 'analyzing' | 'failed';

export type RevisionReason = 'open' | 'analysis' | 'edits' | 'manual' | 'restore' | 'park';

export type DecompilerEngine = 'pdg' | 'pdd' | 'pdc' | 'pseudo' | '';

export interface AnalysisJob {
  id: string;
  contextId: string;
  phase: string;
  progress: number;
  message: string;
  status: ContextJobStatus;
}

export interface RzwebContext {
  target?: import('../../../mcp/src/target').RawTarget;
  // where a recognised file is loaded instead of at its own base.
  loadBase?: string;
  options?: import('../../../mcp/src/startOptions').OpenedWith;
  // of the file's name, for programName. a new name does not change it.
  ending?: string;
  pinned?: boolean;
  archived?: boolean;
  notes?: string;
  tags?: string[];
  searches?: SavedQuery[];
  bookmarks?: { address: number | string; name: string }[];
  // how the text was written that the file came from.
  text?: import('../../../mcp/src/containers/hexText').TextLayout;
  seek?: string;
  // the edited file that was last downloaded.
  downloadedHash?: string;
  id: string;
  name: string;
  artifactHash: string;
  // the hash of the real original when the file was edited before import and came without it.
  editedFrom?: string;
  origin?: import('../../../mcp/src/projectBundle').ProjectOrigin;
  // the files beside the program, until the first revision lists them.
  files?: import('../../../mcp/src/projectFiles').ProjectFile[];
  // notes of the project that this one was started from, until the first revision.
  work?: import('../../../mcp/src/ownWork').OwnWork;
  fileSize: number;
  currentRevisionId: string | null;
  job: ContextJobStatus;
  analysisJobId?: string;
  // the stage that runs, or why the job failed.
  jobDetail?: string;
  analysisDepth: number;
  createdAt: number;
  updatedAt: number;
}

export interface ContextRevision {
  identity?: import('../../../mcp/src/revision').RevisionIdentity;
  pinned?: boolean;
  id: string;
  contextId: string;
  parentId: string | null;
  reason: RevisionReason;
  // what was edited since the revision before.
  change?: string;
  createdAt: number;
  rzdb: Uint8Array;
  image?: import('../../../mcp/src/fileBytes').FileBytes;
  // the image the way it is stored.
  stored?: import('../../../mcp/src/revisionImage').StoredImage;
  editHistory?: import('../../../mcp/src/editHistory').EditSnapshot;
  analysisKey?: string;
  achievedDepth?: number;
}

export interface StoredArtifact {
  hash: string;
  // a large file stays on the disk.
  data: Uint8Array | Blob;
  fileName: string;
  fileSize: number;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
}

export interface FunctionSummary {
  addr: Address;
  address: string;
  name: string;
  // the name in the file, when rizin's has lost signs of it.
  original?: string;
  size: number;
  nbb: number;
}

export interface FunctionBriefing {
  summary: FunctionSummary;
  prototype?: string;
  vars?: unknown;
  xrefs: {
    to: Array<{ addr: Address; type: string; name?: string }>;
    from: Array<{ addr: Address; type: string; name?: string }>;
  };
  strings: Array<{ addr: Address; string: string }>;
  decompile?: { code: string; engine: DecompilerEngine };
}

export interface StructuredError {
  code: string;
  message: string;
  detail?: string;
}

export interface ListQuery {
  offset?: number;
  limit?: number;
  query?: string;
  contains?: string;
}
