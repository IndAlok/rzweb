import type { FormatQuery } from '../../../mcp/src/formatDescriptions';
import { withReadOnlyFile } from './compareProject';
import type { RizinInstance } from './RizinInstance';

// without a name it lists the formats. an engine of its own reads them, because rizin adds their types to the project.
export async function readFormat(rizin: RizinInstance, query: FormatQuery, signal: AbortSignal) {
  const { file, own, maps } = await rizin.formatSources();
  return withReadOnlyFile(file, copy => copy.readFormats(own, query, maps), signal);
}
