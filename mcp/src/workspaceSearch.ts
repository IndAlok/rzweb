import { ToolError } from './toolError.js';
import { functionAt, functionNames, ownerNames } from './analysisModel.js';
import { decodeComments } from './annotation.js';
import { OutputTooLarge } from './command.js';
import { addressValue, compareAddresses, requireAddress, type Address } from './location.js';
import type { ByteQuery } from './fileSearch.js';
import { readFlags } from './flags.js';
import type { MappedSearch } from './mappedSearch.js';
import { parseNativeJson } from './nativeJson.js';
import { coveredIn, hasPlace, offsetsIn, parseRecords, placeStrings } from './records.js';
import { namedStrings } from './namedStrings.js';
import { markGuesses } from './stringGuesses.js';
import { automaticScanBytes, readScan, standardScan } from './stringScan.js';
import type { RawTarget } from './target.js';

export const recordDomains = {
  functions: 'aflj',
  symbols: 'isj',
  strings: 'izzj',
  comments: 'CClj',
  references: 'axlj',
  instructions: 'pdfj',
} as const;

export type RecordDomain = keyof typeof recordDomains;

export interface RecordSearch {
  domain: RecordDomain;
  query: string;
  caseSensitive?: boolean;
  exact?: boolean;
  functionAddress?: Address;
  start?: Address;
  end?: Address;
  reverse?: boolean;
  whole?: boolean;
  page?: number;
  pageSize?: number;
  pages?: number;
  continueFrom?: string;
}

export type WorkspaceQuery =
  | { mode: 'records'; search: RecordSearch }
  | { mode: 'bytes'; pattern: ByteQuery; start?: number; end?: number; reverse?: boolean; alignment?: number }
  | ({ mode: 'mapped' } & Omit<MappedSearch, 'page' | 'pages'>);

export interface SavedQuery {
  name: string;
  query: WorkspaceQuery;
}

export interface SearchHit {
  label: string;
  kind: string;
  source: string;
  address: string | null;
  destination?: string;
  offset?: number;
  covered?: string;
  function?: string;
  // probably code or a table read as text.
  guess?: true;
}

export interface SearchResult {
  total: number;
  page: number;
  pageSize: number;
  hits: SearchHit[];
  state: 'complete' | 'partial' | 'not-analyzed';
  message?: string;
  next?: string;
  // a function with too long a listing ends the answer.
  functions?: { searched: number; total: number; unread?: string };
}

type Run = (command: string) => string;
export interface RecordContext {
  target?: RawTarget;
  cancelled?: () => boolean;
  analyzed?: boolean;
  imageSize?: number;
  // the bytes changed after rizin read the headers.
  headersOutdated?: boolean;
  // so a large file is not rescanned for every search.
  strings?: { command: string; rows?: unknown[]; stale?: string };
}

const text = (value: unknown) => typeof value === 'string' ? value : '';
const exact = (value: unknown) => {
  const at = addressValue(value);
  return at == null ? null : requireAddress(at);
};

export const recordPageSize = 2000;

const region = /^(?:section|segment)\./;

function locationNames(run: Run, references: Array<Record<string, unknown>>) {
  const flags = new Map<string, string[]>();
  for (const { name, offset } of readFlags(run).flags) {
    const at = exact(offset);
    if (at) flags.set(at, [...(flags.get(at) ?? []), name]);
  }
  const ends = references.flatMap(row => [exact(row?.from), exact(row?.to)]).filter(at => at != null);
  const owners = ownerNames(run, functionNames(run), ends);
  return (address?: string | null) => {
    if (!address) return [];
    const owner = owners.get(address);
    const here = flags.get(address) ?? [];
    // section and segment names say less than others at the same address.
    return [...(owner ? [owner] : []), ...here.filter(name => !region.test(name)), ...here.filter(name => region.test(name))];
  };
}

export function recordFilter({ query, caseSensitive, exact: whole, start, end }: RecordSearch) {
  const needle = query.trim();
  if (!needle) throw new ToolError('invalid-argument', 'Enter text or an exact address.');
  const from = start == null ? 0n : BigInt(requireAddress(start));
  const to = end == null ? 1n << 64n : BigInt(requireAddress(end));
  if (from >= to) throw new ToolError('invalid-argument', 'End address must follow start address.');
  const everywhere = start == null && end == null;
  const address = exact(needle);
  const fold = (value: string) => caseSensitive ? value : value.toLowerCase();
  const words = fold(needle);
  return {
    inRange: (at: string | null) => everywhere || (at != null && BigInt(at) >= from && BigInt(at) < to),
    overlaps: (first: bigint, last: bigint) => first < to && last > from,
    equals: (value: string) => fold(value) === words,
    matches: (hit: Pick<SearchHit, 'address' | 'destination'>, texts: string[]) =>
      (address != null && (hit.address === address || hit.destination === address)) ||
      texts.some(value => whole ? fold(value) === words : fold(value).includes(words)),
  };
}

export type RecordFilter = ReturnType<typeof recordFilter>;

export function instructionHits(run: Run, address: string, filter: RecordFilter): SearchHit[] {
  const source = recordDomains.instructions + ' @ ' + address;
  const data = parseNativeJson(run(source));
  if (!Array.isArray(data?.ops) || exact(data.addr) !== address) throw new Error('Rizin did not return the instructions at ' + address + '.');
  return (data.ops as Record<string, unknown>[]).map(row => ({
    label: text(row.disasm) || text(row.opcode), kind: text(row.type) || 'instructions', source,
    address: exact(row.offset), destination: exact(row.jump) ?? undefined,
  })).filter(hit => filter.inRange(hit.address) && filter.matches(hit, [hit.label]));
}

export function inOrder(hits: SearchHit[], reverse?: boolean) {
  hits.sort((a, b) => compareAddresses(a.address, b.address));
  return reverse ? hits.reverse() : hits;
}

export const needsAnalysis = {
  state: 'not-analyzed', message: 'This file is not analyzed yet, so its functions and references are not known. Analyze it first.',
} as const;

function readRows(run: Run, command: string, domain: RecordDomain) {
  let rows;
  try {
    rows = parseNativeJson(run(command));
  } catch (error) {
    if (domain !== 'strings' || !(error instanceof OutputTooLarge)) throw error;
    throw new ToolError('too-large', 'This file has too many strings to list. Search its bytes for the text instead.');
  }
  if (!Array.isArray(rows)) throw new Error('Rizin did not return complete ' + domain + ' records.');
  return rows;
}

export function searchRecords(run: Run, search: RecordSearch, context: RecordContext = {}): SearchResult & { query: RecordSearch; command: string } {
  const { target, cancelled = () => false, analyzed, imageSize = 0 } = context;
  const { domain, page = 0, pageSize = recordPageSize, pages = 1, reverse } = search;
  if (!Object.prototype.hasOwnProperty.call(recordDomains, domain) || !Number.isSafeInteger(page) || page < 0 || !Number.isSafeInteger(pages) || pages < 1 ||
      !Number.isInteger(pageSize) || pageSize < 1 || pageSize > recordPageSize ||
      typeof search.query !== 'string' || search.query.length > 4096) {
    throw new ToolError('invalid-argument', 'Invalid record search.');
  }
  const filter = recordFilter(search);
  const answer = (command: string, hits: SearchHit[], limits: Pick<SearchResult, 'state' | 'message'> = { state: 'complete' }) => ({
    query: search, command, total: hits.length, page, pageSize, hits: hits.slice(page * pageSize, (page + pages) * pageSize), ...limits,
  });
  const unknown = () => !analyzed && Number(run('aflc')) === 0;
  if (domain === 'instructions') {
    const at = requireAddress(search.functionAddress);
    const fn = functionAt(report => parseNativeJson(run(report)), at);
    const command = recordDomains[domain] + ' @ ' + requireAddress(fn?.offset ?? at);
    if (fn) return answer(command, inOrder(instructionHits(run, requireAddress(fn.offset), filter), reverse));
    if (unknown()) return answer(command, [], needsAnalysis);
    throw new ToolError('not-found', 'No function contains this address.');
  }

  const large = domain === 'strings' && !search.whole && imageSize > automaticScanBytes;
  const { command, rows, stale }: NonNullable<RecordContext['strings']> =
    large ? context.strings ?? { command: 'izj' } : { command: recordDomains[domain] };
  const list = rows ?? readRows(run, command, domain);
  const namesAt = domain === 'references' ? locationNames(run, list) : () => [];
  const maps = domain === 'symbols' || domain === 'strings' ? parseRecords('omlj', run('omlj')) : undefined;
  const offsetIn = domain === 'symbols' ? offsetsIn(maps!, Infinity, !!target) : undefined;
  const coveredAt = maps && coveredIn(maps, !!target);
  const hits: SearchHit[] = [];
  const found = domain !== 'strings' || rows ? placeStrings(list, target) : markGuesses(target || command === 'izj' ? placeStrings(list, target) : namedStrings(run, list, context.headersOutdated), readScan(run).encoding !== standardScan.encoding);
  let seen = 0;

  for (const row of domain === 'comments' ? decodeComments(list) : domain === 'strings' ? found : list) {
    if (++seen % 4096 === 0 && cancelled()) throw new Error('Search cancelled');
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('A native search record is malformed.');
    let label = '';
    let address: string | null;
    let destination: string | undefined;
    let texts: string[] = [];
    const placed = domain !== 'symbols' || hasPlace(row, 'isj');
    switch (domain) {
      case 'references': {
        address = exact(row.from);
        destination = exact(row.to) ?? undefined;
        const from = namesAt(address);
        const to = namesAt(destination);
        label = (from[0] ?? address) + ' -> ' + (to[0] ?? destination);
        texts = [...from, ...to];
        if (from.length && to.length) texts.push(label);
        break;
      }
      case 'strings':
        label = text(row.string);
        address = exact(row.vaddr);
        break;
      case 'comments':
        label = text(row.name) || text(row.comment);
        address = exact(row.offset);
        break;
      default:
        label = text(row.name) || text(row.realname);
        address = placed ? exact(row.offset ?? row.vaddr) : null;
    }
    const listed = placed && typeof row.paddr === 'number' && Number.isSafeInteger(row.paddr) && row.paddr >= 0 ? row.paddr : undefined;
    const covered = listed === undefined ? null : coveredAt?.(address, listed);
    if (covered) address = null;
    if (!filter.inRange(address)) continue;
    const kind = text(row.type) || domain;
    if (domain !== 'references') texts = [label, text(row.realname), text(row.demname), text(row.signature)];
    const hit: SearchHit = { label, kind, source: command, address, destination, ...(covered && { covered }), ...(row.guess && { guess: true }) };
    if (!filter.matches(hit, texts) && (domain !== 'references' || !filter.equals(kind))) continue;
    hits.push({ ...hit, offset: listed === undefined || !offsetIn || covered ? listed : offsetIn('isj', address, listed) ?? undefined });
  }
  if ((domain === 'functions' || domain === 'references') && unknown()) return answer(command, inOrder(hits, reverse), needsAnalysis);
  const message = stale ?? (/\bizj$/.test(command) ? 'Only strings in data sections were searched.' : undefined);
  return answer(command, inOrder(hits, reverse), message ? { state: 'partial', message } : undefined);
}
