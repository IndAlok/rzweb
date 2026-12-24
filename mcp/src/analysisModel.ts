import { address64, addressValue, requireAddress, type Address } from './location.js';
import { reportsAt } from './nativeJson.js';
export { addAddress, addressValue, requireAddress, type Address } from './location.js';
// Shared helpers for Rizin JSON (aflj / axt / axf / ag*). Kept free of the
// WASM session so parsers can be unit-tested against fixtures.

export const CALL_GRAPH_NODE_CAP = 250;
export const CALL_GRAPH_EDGE_CAP = 400;
export const CFG_BLOCK_CAP = 200;
// the most reference sites whose instruction is read for one answer.
export const XREF_SITE_LIMIT = 2000;

export type XrefSource = 'aflj' | 'afx' | 'instruction' | 'empty';
export type CallGraphMode = 'neighborhood' | 'callers' | 'callees' | 'global';
export type CallGraphSource = 'aflj' | 'agc' | 'agC' | 'empty';

interface Reference {
  from?: Address;
  to?: Address;
  type?: string;
  addr?: Address;
  at?: Address;
}

export interface FunctionLike {
  offset?: Address;
  name?: string;
  size?: number;
  minbound?: Address;
  maxbound?: Address;
  callrefs?: Reference[];
  datarefs?: Array<Address | Reference>;
  codexrefs?: Reference[];
  dataxrefs?: Array<Address | Reference>;
  regvars?: unknown[];
  stackvars?: unknown[];
  signature?: string;
  nbbs?: number;
}

export function toNumber(value: unknown): number | null {
  if (typeof value === 'string' && /^(?:0x[0-9a-f]+|[0-9]+)$/i.test(value)) value = Number(value);
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function parseAddressValue(value: unknown): Address | undefined {
  if (typeof value !== 'string') return addressValue(value) ?? undefined;
  return addressValue(value.match(/\b0x[0-9a-f]+\b/i)?.[0] ?? value) ?? undefined;
}

export function functionBounds(fn: FunctionLike) {
  const first = addressValue(fn.offset) ?? addressValue(fn.minbound);
  if (first == null) return null;
  const start = BigInt(first);
  const upper = addressValue(fn.maxbound);
  const end = upper != null && BigInt(upper) > start ? BigInt(upper) :
    start + BigInt(Math.max(toNumber(fn.size) ?? 0, 1));
  return { start, end };
}

// the innermost range around an address. only the engine knows which blocks are really a function's.
export function findFunctionAt<T extends FunctionLike>(address: Address, functions: T[]): T | undefined {
  const value = addressValue(address);
  if (value == null) return undefined;
  const at = BigInt(value);
  let found: T | undefined;
  let start = -1n;
  for (const fn of functions) {
    const bounds = functionBounds(fn);
    if (!bounds || at < bounds.start || at >= bounds.end || bounds.start <= start) continue;
    found = fn;
    start = bounds.start;
  }
  return found;
}

// the function whose block holds an address. a function can own blocks before its entry
// or behind the next function.
export function functionAt(read: (command: string) => unknown, address: Address): FunctionLike | undefined {
  const at = requireAddress(address);
  const rows = read('afij @ ' + at);
  if (!Array.isArray(rows)) throw new Error('Invalid function report for ' + at + '.');
  return rows.find(row => address64(row?.offset) === at) ?? rows[0];
}

export function functionVariables<T>(fn: { regvars?: T[]; stackvars?: T[] }): T[] {
  return [...(fn.regvars ?? []), ...(fn.stackvars ?? [])];
}

// the name of each function by its start.
export function functionNames(run: (command: string) => string) {
  return new Map([...run('aflq').matchAll(/^(0x[0-9a-f]+) (.+)$/gm)].map(([, start, name]) => [requireAddress(start), name]));
}

// finds the start of the function that owns an address, from the blocks of all functions.
function blockOwners(run: (command: string) => string, starts: string[]) {
  const blocks: Array<{ start: bigint; end: bigint; owner: string }> = [];
  reportsAt(run, 'afbj', starts).forEach((list, index) => {
    for (const { addr, size } of list) {
      const start = BigInt(requireAddress(addr));
      blocks.push({ start, end: start + BigInt(Number(size)), owner: starts[index] });
    }
  });
  blocks.sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
  // blocks can overlap. this is the highest end of all blocks up to each one.
  const reach: bigint[] = [];
  for (const { end } of blocks) reach.push(reach.length && reach[reach.length - 1] > end ? reach[reach.length - 1] : end);
  return (address: string) => {
    const at = BigInt(address);
    let low = 0;
    let high = blocks.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (blocks[middle].start <= at) low = middle + 1;
      else high = middle;
    }
    for (let i = low - 1; i >= 0 && reach[i] > at; i--) if (blocks[i].end > at) return blocks[i].owner;
    return undefined;
  };
}

// names of the functions that own these addresses, given the names by function start.
export function ownerNames(run: (command: string) => string, names: Map<string, string>, addresses: string[]) {
  const found = new Map<string, string>();
  const inside: string[] = [];
  const add = (address: string, owner?: string) => {
    const name = owner && names.get(owner);
    if (name) found.set(address, name);
    return Boolean(name);
  };
  for (const address of new Set(addresses)) if (!add(address, address)) inside.push(address);
  // for many addresses it is faster to read every block than to ask for each one.
  if (inside.length > 3 * names.size) {
    const ownerAt = blockOwners(run, [...names.keys()]);
    for (const address of inside) add(address, ownerAt(address));
    return found;
  }
  for (let i = 0; i < inside.length; i += 10_000) {
    const part = inside.slice(i, i + 10_000);
    const each = (expression: string) => run('%v ' + expression + ' @@= ' + part.join(' ')).split('\n');
    const starts = each('$FB');
    // outside of functions $FB and $FS are both 0.
    const sizes = names.has('0x0') ? each('$FS') : [];
    part.forEach((address, index) => { if (sizes[index] !== '0x0') add(address, starts[index]); });
  }
  return found;
}

export function formatFnLabel(fn: FunctionLike | undefined, address: Address): string {
  return fn?.name || requireAddress(address);
}
