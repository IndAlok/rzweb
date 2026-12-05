import type { ByteQuery } from './fileSearch.js';
import { address64, type Address } from './location.js';
import { validQuery, type Workspace } from './projectExtras.js';
import { ToolError } from './toolError.js';
import type { RecordDomain, SavedQuery, WorkspaceQuery } from './workspaceSearch.js';

type Marks = Pick<Workspace, 'bookmarks' | 'searches'>;
type Bookmark = NonNullable<Marks['bookmarks']>[number];

export function placeBookmark(bookmarks: Bookmark[] = [], input: Address, name: string | null): Bookmark[] {
  const exact = address64(input);
  if (!exact || exact === '0xffffffffffffffff') throw new ToolError('invalid-argument', 'Invalid bookmark address.');
  const others = bookmarks.filter(mark => address64(mark.address) !== exact);
  return name ? [...others, { name, address: Number.isSafeInteger(Number(exact)) ? Number(exact) : exact }] : others;
}

export function keepSearch(searches: SavedQuery[] = [], name: string, query: WorkspaceQuery | null): SavedQuery[] {
  const clean = name.trim();
  if (!clean || clean.length > 80) throw new ToolError('invalid-argument', 'Use a name of up to 80 characters.');
  const others = searches.filter(item => item.name !== clean);
  if (!query) return others;
  // an unreadable place would keep the project from opening.
  if (!validQuery(query)) throw new ToolError('invalid-argument', 'A search cannot be kept with this place. Offsets in a file go up to 0x1fffffffffffff, addresses up to 0xfffffffffffffffe.');
  if (others.length >= 50) throw new ToolError('invalid-argument', 'Remove a saved search before adding another.');
  return [...others, { name: clean, query }];
}

export interface MarkChanges {
  bookmarks?: { address: Address; name: string | null }[];
  searches?: { name: string; query: WorkspaceQuery | null }[];
}

export const changeMarks = ({ bookmarks, searches }: Marks, changes: MarkChanges): Marks => ({
  bookmarks: changes.bookmarks?.reduce((marks, { address, name }) => placeBookmark(marks, address, name), bookmarks ?? []) ?? bookmarks,
  searches: changes.searches?.reduce((kept, { name, query }) => keepSearch(kept, name, query), searches ?? []) ?? searches,
});

export interface RecordArguments {
  domain: RecordDomain; query: string; case_sensitive?: boolean; exact?: boolean; reverse?: boolean;
  function_address?: string; start?: string; end?: string; whole_file?: boolean;
}
export interface FileArguments {
  query: string; kind: ByteQuery['kind']; space?: 'file' | 'mapped'; encoding?: ByteQuery['encoding']; fold_ascii?: boolean;
  int_width?: ByteQuery['intWidth']; float_width?: ByteQuery['floatWidth']; big_endian?: boolean;
  start?: string | number; end?: string | number; alignment?: number; reverse?: boolean;
}
export type SearchCall = { tool: 'search_records'; arguments: RecordArguments } | { tool: 'search_file'; arguments: FileArguments };

const hex = (address?: string) => address && (/^0x/i.test(address) ? address : '0x' + address);
const place = (value?: string | number) => typeof value === 'string' ? hex(value) : value;

export function onlyWith(met: boolean, args: Record<string, unknown>, where: string) {
  const [unused] = met ? [] : Object.keys(args).filter(name => args[name] !== undefined && args[name] !== false);
  if (unused) throw new ToolError('invalid-argument', `Leave ${unused} out, it only works ${where}.`);
}

export function recordSearch({ domain, query, case_sensitive, exact, reverse, function_address, start, end, whole_file }: RecordArguments) {
  onlyWith(domain === 'instructions', { function_address }, 'for instructions');
  onlyWith(domain === 'strings', { whole_file }, 'for strings');
  return { domain, query, caseSensitive: case_sensitive, exact, reverse, whole: whole_file, functionAddress: hex(function_address), start: hex(start), end: hex(end) };
}

export function byteQuery({ query, kind, encoding, fold_ascii, int_width, float_width, big_endian }: FileArguments): ByteQuery {
  onlyWith(kind === 'string' || kind === 'regex', { encoding, fold_ascii }, 'with the kinds string and regex');
  onlyWith(kind === 'int', { int_width }, 'with the kind int');
  onlyWith(kind === 'float', { float_width }, 'with the kind float');
  onlyWith(kind === 'int' || kind === 'float', { big_endian }, 'with the kinds int and float');
  return { text: query, kind, encoding, caseInsensitive: fold_ascii, intWidth: int_width, floatWidth: float_width, bigEndian: big_endian };
}

export function queryOf(call: SearchCall): WorkspaceQuery {
  if (call.tool === 'search_records') return { mode: 'records', search: recordSearch(call.arguments) };
  const { space, start, end, alignment, reverse } = call.arguments;
  const pattern = byteQuery(call.arguments);
  if (space === 'mapped') return { mode: 'mapped', pattern, start: place(start), end: place(end), alignment, reverse };
  if (pattern.kind === 'regex') throw new ToolError('invalid-argument', 'An expression searches mapped memory. Set space to mapped.');
  const offset = (value?: string | number) => value === undefined ? undefined : Number(place(value));
  return { mode: 'bytes', pattern, start: offset(start), end: offset(end), alignment, reverse };
}

export function callOf(query: WorkspaceQuery): SearchCall {
  const at = (value?: Address) => value === undefined ? undefined : address64(value)!;
  if (query.mode === 'records') {
    const { domain, query: text, caseSensitive, exact, reverse, whole, functionAddress, start, end } = query.search;
    return { tool: 'search_records', arguments: {
      domain, query: text, case_sensitive: caseSensitive || undefined, exact: exact || undefined, reverse: reverse || undefined, whole_file: domain === 'strings' && whole || undefined,
      function_address: domain === 'instructions' ? at(functionAddress) : undefined, start: at(start), end: at(end),
    } };
  }
  const { mode, pattern: { text, kind, encoding, caseInsensitive, intWidth, floatWidth, bigEndian }, alignment, reverse } = query;
  const of = <Value>(kinds: ByteQuery['kind'][], value: Value) => kinds.includes(kind) ? value : undefined;
  return { tool: 'search_file', arguments: {
    query: text, kind, space: mode === 'mapped' ? 'mapped' : 'file', encoding: of(['string', 'regex'], encoding), fold_ascii: of(['string', 'regex'], caseInsensitive || undefined),
    int_width: of(['int'], intWidth), float_width: of(['float'], floatWidth), big_endian: of(['int', 'float'], bigEndian || undefined),
    start: at(query.start), end: at(query.end), alignment: alignment === 1 ? undefined : alignment, reverse: reverse || undefined,
  } };
}
