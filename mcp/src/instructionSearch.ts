import { ToolError } from './toolError.js';
import { functionNames } from './analysisModel.js';
import { OutputTooLarge } from './command.js';
import { stopper } from './fileSearch.js';
import type { Address } from './location.js';
import { parseNativeJson } from './nativeJson.js';
import {
  inOrder, instructionHits, needsAnalysis, recordFilter, recordPageSize, searchRecords,
  type RecordContext, type RecordSearch, type SearchHit, type SearchResult,
} from './workspaceSearch.js';

interface Walk extends RecordContext {
  // the time for one answer. the function at hand is finished.
  milliseconds: number;
  progress?: (done: number, total: number) => Promise<void>;
}

// the instructions of all functions, one function after the other. an answer that ends early says where the next one starts.
async function searchFunctions(run: (command: string) => string, search: RecordSearch, walk: Walk): Promise<SearchResult> {
  const { pageSize: limit = recordPageSize, reverse, continueFrom } = search;
  const { milliseconds, progress, analyzed, cancelled = () => false } = walk;
  if (search.page) {
    throw new ToolError('invalid-argument', 'A search over all functions has no pages. Leave page out, and pass the next of a partial answer as continue_from.');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > recordPageSize) {
    throw new ToolError('invalid-argument', 'Invalid record search.');
  }
  const filter = recordFilter(search);
  const functions = [...functionNames(run)];
  if (reverse) functions.reverse();
  const [from, skipped] = (continueFrom ?? '').split('+');
  const first = continueFrom == null ? 0 : functions.findIndex(([address]) => address === from);
  if (first < 0) throw new ToolError('invalid-argument', 'No function starts at ' + from + ' any more. Search again from the beginning.');

  const rest = stopper(cancelled);
  const started = performance.now();
  let told = started;
  const hits: SearchHit[] = [];
  let next: string | undefined;
  let unread: string | undefined;
  let index = first;
  for (; index < functions.length && !unread; index++) {
    const [address, name] = functions[index];
    if (hits.length === limit || (index > first && performance.now() - started > milliseconds)) break;
    await rest();
    if (progress && performance.now() - told > 500) {
      told = performance.now();
      await progress(index, functions.length);
    }
    // a function made by hand can have no blocks, and then rizin has no listing for it.
    const blocks = parseNativeJson(run('afbj @ ' + address)) as { addr: Address; size: number }[];
    if (!blocks.some(({ addr, size }) => filter.overlaps(BigInt(addr), BigInt(addr) + BigInt(size)))) continue;
    let found: SearchHit[] = [];
    try {
      found = inOrder(instructionHits(run, address, filter), reverse);
    } catch (error) {
      if (!(error instanceof OutputTooLarge)) throw error;
      unread = name;
    }
    const skip = index === first ? Number(skipped ?? 0) : 0;
    const room = skip + limit - hits.length;
    for (const hit of found.slice(skip, room)) hits.push({ ...hit, function: name });
    if (found.length > room) {
      next = address + '+' + room;
      break;
    }
  }
  next ??= functions[index]?.[0];
  const answer = { total: hits.length, page: 0, pageSize: limit, hits, functions: { searched: index, total: functions.length, unread }, next };
  if (unread) return { ...answer, state: 'partial', message: `The listing of ${unread} is too long, so it was not searched.` };
  if (next) return { ...answer, state: 'partial', message: `Searched ${index} of ${functions.length} functions.` };
  return { ...answer, ...(functions.length || analyzed ? { state: 'complete' as const } : needsAnalysis) };
}

export async function findRecords(run: (command: string) => string, search: RecordSearch, walk: Walk): Promise<SearchResult> {
  return search.domain === 'instructions' && search.functionAddress == null
    ? searchFunctions(run, search, walk) : searchRecords(run, search, walk);
}
