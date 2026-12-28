import { visibleMapping, visibleSpans, type Address } from '../../../mcp/src/location';
import type { FunctionLike } from './analysisModel';

// rizin starts macos objects at a file offset where memory is empty.
// null when the start is fine. maps are omlj rows.
export function codeInstead(start: Address, maps: unknown[], functions: FunctionLike[]): Address | null {
  if (visibleMapping(maps, start)) return null;
  const mapped = ({ offset }: FunctionLike) => offset !== undefined && visibleMapping(maps, offset) !== null;
  const code = functions.find(fn => fn.name === 'main' && mapped(fn)) ?? functions.find(mapped);
  if (code) return code.offset!;
  const spans = visibleSpans(maps);
  return (spans.find(({ map }) => map.perm.includes('x')) ?? spans[0])?.map.from ?? null;
}
