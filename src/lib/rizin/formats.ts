import type { FormatQuery } from '../../../mcp/src/formatDescriptions';
import { withReadOnlyFile } from './compareProject';
import type { RizinInstance } from './RizinInstance';

// a separate engine, as rizin adds format types to the project. no name lists formats.
export async function readFormat(rizin: RizinInstance, query: FormatQuery, signal: AbortSignal) {
  const { file, own, maps } = await rizin.formatSources();
  return withReadOnlyFile(file, copy => copy.readFormats(own, query, maps), signal);
}
