import type { SavedQuery } from '../../../mcp/src/workspaceSearch';
import type { Address } from '../../../mcp/src/location';
export type ContextJobStatus = 'idle' | 'analyzing' | 'failed';

export type RevisionReason = 'open' | 'analysis' | 'edits' | 'manual' | 'restore' | 'park';

export type DecompilerEngine = 'pdg' | 'pdd' | 'pdz' | 'pseudo' | '';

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
  loadBase?: string;
  options?: import('../../../mcp/src/startOptions').OpenedWith;
  ending?: string;
  pinned?: boolean;
  archived?: boolean;
  notes?: string;
  tags?: string[];
  searches?: SavedQuery[];
  bookmarks?: { address: number | string; name: string }[];
  text?: import('../../../mcp/src/containers/hexText').TextLayout;
  seek?: string;
  downloadedHash?: string;
  id: string;
  name: string;
  artifactHash: string;
  editedFrom?: string;
  origin?: import('../../../mcp/src/projectBundle').ProjectOrigin;
  files?: import('../../../mcp/src/projectFiles').ProjectFile[];
  work?: import('../../../mcp/src/ownWork').OwnWork;
  fileSize: number;
  currentRevisionId: string | null;
  job: ContextJobStatus;
  analysisJobId?: string;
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
  change?: string;
  createdAt: number;
  rzdb: Uint8Array;
  image?: import('../../../mcp/src/fileBytes').FileBytes;
  stored?: import('../../../mcp/src/revisionImage').StoredImage;
  editHistory?: import('../../../mcp/src/editHistory').EditSnapshot;
  analysisKey?: string;
  achievedDepth?: number;
}

export interface StoredArtifact {
  hash: string;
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
