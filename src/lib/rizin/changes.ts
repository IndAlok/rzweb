import type { ExportedProject } from '../../../mcp/src/exportManifest';

export * from '../../../mcp/src/changes';

export interface Comparison {
  projectId?: string;
  revisionId?: string;
  page?: number;
  whole?: boolean;
  named?: boolean;
}

export type ComparedFile = Pick<ExportedProject, 'name' | 'revision' | 'sha256' | 'changedBlocks' | 'size'>;
