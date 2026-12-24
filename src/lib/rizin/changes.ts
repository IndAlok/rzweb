import type { ExportedProject } from '../../../mcp/src/exportManifest';

export * from '../../../mcp/src/changes';

export interface Comparison {
  projectId?: string;
  revisionId?: string;
  page?: number;
  // every range with all its bytes.
  whole?: boolean;
  // saves first, and tells which two files these are.
  named?: boolean;
}

export type ComparedFile = Pick<ExportedProject, 'name' | 'revision' | 'sha256' | 'changedBlocks' | 'size'>;
