import {
  functionAt,
  functionBounds,
  functionNames,
  ownerNames,
  addressValue,
  requireAddress,
  type Address,
  type FunctionLike,
  type XrefSource,
  XREF_SITE_LIMIT,
} from './analysisModel.js';
import { visibleMapping } from './location.js';
import { storedEnds } from './mappedPage.js';
import { parseNativeJson, reportsAt } from './nativeJson.js';

export type XrefScope = 'auto' | 'function' | 'instruction';

export interface XrefEntry {
  addr: Address;
  from?: Address;
  to?: Address;
  type: string;
  name?: string;
  opcode?: string;
  // the instruction was left out because there are too many.
  unread?: true;
}

export interface XrefsResult {
  to: XrefEntry[];
  from: XrefEntry[];
  source: XrefSource;
  scope?: Exclude<XrefScope, 'auto'>;
  address?: Address;
  error?: string;
}

function xrefName(rec: Record<string, unknown>): string | undefined {
  return [rec.fcn_name, rec.refname, rec.name, rec.flag, rec.realname].find(
    (v): v is string => typeof v === 'string' && v.length > 0
  );
}

export function parseXrefRecord(item: unknown): XrefEntry | null {
  if (!item || typeof item !== 'object') return null;
  const rec = item as Record<string, unknown>;
  const from = addressValue(rec.from ?? rec.at);
  const to = addressValue(rec.to ?? rec.ref);
  const fallback = addressValue(rec.addr);
  if (from == null && to == null && fallback == null) return null;
  const type = typeof rec.type === 'string' ? rec.type : '';
  const opcode = typeof rec.opcode === 'string' ? rec.opcode : undefined;
  return {
    addr: (fallback ?? to ?? from)!,
    from: from ?? undefined,
    to: to ?? undefined,
    type,
    name: xrefName(rec),
    opcode,
  };
}

export function parseXrefList(value: unknown): XrefEntry[] {
  if (!Array.isArray(value)) return [];
  const out: XrefEntry[] = [];
  for (const item of value) {
    const parsed = parseXrefRecord(item);
    if (parsed) out.push(parsed);
  }
  return out;
}

function inRange(addr: Address | undefined, start: bigint, end: bigint): boolean {
  return addr != null && BigInt(addr) >= start && BigInt(addr) < end;
}

export function xrefsFromFunctionRecord(fn: FunctionLike, address: Address): XrefsResult | null {
  const bounds = functionBounds(fn);
  if (!bounds) return null;

  const to: XrefEntry[] = [];
  const from: XrefEntry[] = [];

  for (const ref of fn.codexrefs ?? []) {
    const source = addressValue(ref.from ?? ref.addr) ?? addressValue(ref.at);
    if (source == null) continue;
    to.push({
      addr: source,
      from: source,
      to: addressValue(ref.to) ?? address,
      type: typeof ref.type === 'string' ? ref.type : 'CODE',
    });
  }

  for (const ref of fn.dataxrefs ?? []) {
    const source = addressValue(typeof ref === 'object' ? ref.from ?? ref.addr : ref);
    if (source == null) continue;
    to.push({ addr: source, from: source, to: typeof ref === 'object' ? addressValue(ref.to) ?? address : address, type: 'DATA' });
  }

  for (const ref of fn.callrefs ?? []) {
    const target = addressValue(ref.to ?? ref.addr);
    if (target == null) continue;
    const site = addressValue(ref.from ?? ref.at) ?? undefined;
    from.push({
      addr: target,
      from: site,
      to: target,
      type: typeof ref.type === 'string' ? ref.type : 'CALL',
    });
  }

  for (const ref of fn.datarefs ?? []) {
    const target = addressValue(typeof ref === 'object' ? ref.to ?? ref.addr : ref);
    if (target == null) continue;
    from.push({ addr: target, from: typeof ref === 'object' ? addressValue(ref.from ?? ref.at) ?? undefined : undefined, to: target, type: 'DATA' });
  }

  if (to.length === 0 && from.length === 0) return null;
  return { to, from, source: 'aflj' };
}

export function assembleFunctionXrefs(
  value: unknown,
  address: Address,
  fn?: FunctionLike
): XrefsResult {
  const bounds = fn ? functionBounds(fn) : null;
  const start = bounds?.start ?? BigInt(address);
  const end = bounds?.end ?? start + 1n;
  const to: XrefEntry[] = [];
  const from: XrefEntry[] = [];

  for (const item of parseXrefList(value)) {
    const incoming = item.to != null && (item.to === address || inRange(item.to, start, end));
    const outgoing = item.from != null && (item.from === address || inRange(item.from, start, end));
    if (incoming && !outgoing) {
      to.push({ ...item, addr: item.from ?? item.addr });
    } else if (outgoing) {
      from.push({ ...item, addr: item.to ?? item.addr });
    } else if (item.to != null && item.to !== address) {
      from.push({ ...item, addr: item.to });
    } else if (item.from != null) {
      to.push({ ...item, addr: item.from });
    }
  }

  return { to, from, source: 'afx' };
}

export function assembleInstructionXrefs(
  toJson: unknown,
  fromJson: unknown,
  address: Address
): XrefsResult {
  const to = parseXrefList(toJson).map((item) => ({
    ...item,
    addr: item.from ?? item.addr,
    to: item.to ?? address,
  }));
  const from = parseXrefList(fromJson).map((item) => ({
    ...item,
    addr: item.to ?? item.addr,
    from: item.from ?? address,
  }));
  return { to, from, source: 'instruction' };
}

export function enrichXrefNames(result: XrefsResult, run: (command: string) => string): XrefsResult {
  const at = (entry: XrefEntry) => requireAddress(entry.addr);
  const unnamed = [...result.to, ...result.from].filter((entry) => !entry.name);
  if (!unnamed.length) return result;
  const names = ownerNames(run, functionNames(run), unnamed.map(at));
  const named = (entry: XrefEntry) => ({ ...entry, name: entry.name || names.get(at(entry)) || at(entry) });
  return { ...result, to: result.to.map(named), from: result.from.map(named) };
}

// the instruction at each place that refers to something. data has none.
export function readXrefSites(result: XrefsResult, run: (command: string) => string): XrefsResult {
  const missing = [...result.to, ...result.from].filter((entry) => !entry.opcode && entry.from != null);
  if (!missing.length) return result;
  const maps = parseNativeJson(run('omlj'));
  const storedEnd = storedEnds(run);
  const sites = [...new Set(missing.map((entry) => requireAddress(entry.from)))];
  const code = sites.slice(0, XREF_SITE_LIMIT).flatMap((at) => {
    const found = visibleMapping(maps, at);
    if (!found?.map.perm.includes('x')) return [];
    const left = storedEnd(found) - BigInt(at);
    return left > 0n ? { at, size: left < 32n ? left : 32n } : [];
  });
  const read = reportsAt(run, 'pdj 1', code.map(({ at, size }) => at + ' ' + size), true);
  const opcodes = new Map(code.map(({ at }, i) => [at, String(read[i][0]?.opcode ?? '') || undefined]));
  const late = new Set(sites.slice(XREF_SITE_LIMIT));
  const fill = (entry: XrefEntry): XrefEntry => {
    if (entry.opcode || entry.from == null) return entry;
    const at = requireAddress(entry.from);
    return late.has(at) ? { ...entry, unread: true } : { ...entry, opcode: opcodes.get(at) };
  };
  return { ...result, to: result.to.map(fill), from: result.from.map(fill) };
}

export function emptyXrefs(source: XrefSource = 'empty', error?: string): XrefsResult {
  return { to: [], from: [], source, error };
}

// Resolve a function only when requested. At the first instruction an explicit
// instruction query must still use axtj/axfj, even when aflj has function refs.
export function queryXrefs(
  read: (command: string) => unknown,
  input: Address,
  scope: XrefScope = 'auto'
): XrefsResult {
  const literal = requireAddress(input);
  const at = addressValue(literal)!;
  const fn = scope === 'instruction' ? undefined : functionAt(read, at);
  const start = addressValue(fn?.offset);
  const array = (command: string) => {
    const rows = read(command);
    if (!Array.isArray(rows) || rows.some(row => !parseXrefRecord(row))) {
      throw new Error('Invalid cross-reference report for ' + command);
    }
    return rows;
  };
  if (fn && start != null && (scope === 'function' || at === start)) {
    const result = xrefsFromFunctionRecord(fn, start)
      ?? assembleFunctionXrefs(array('afxj @ ' + requireAddress(start)), start, fn);
    // the record of a function leaves out pointers whose type is not known.
    const known = new Set(result.to.map(({ from, to }) => from + '/' + to));
    const more = assembleInstructionXrefs(array('axtj @ ' + requireAddress(start)), [], start).to
      .filter(({ from, to }) => !known.has(from + '/' + to));
    return { ...result, to: [...result.to, ...more], scope: 'function', address: start };
  }
  if (scope === 'function') return emptyXrefs('empty', 'No analyzed function contains ' + literal + '.');
  const result = assembleInstructionXrefs(array('axtj @ ' + literal), array('axfj @ ' + literal), at);
  return { ...result, scope: 'instruction', address: at };
}
