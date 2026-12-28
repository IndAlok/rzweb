import { ToolError } from './toolError.js';

export type Address = number | string;

// cjk input methods type full-width ascii.
export const halfWidth = (text: string) => text.replace(/[\uff01-\uff5e]/g, sign => String.fromCharCode(sign.charCodeAt(0) - 0xfee0)).replace(/\u3000/g, ' ');

const digits = /^(?:0x[0-9a-f]{1,16}|[0-9]{1,20})$/i;

export function address64(value: unknown): string | null {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) return null;
  } else {
    if (typeof value !== 'string') return null;
    if (!digits.test(value)) value = halfWidth(value);
    if (!digits.test(value as string)) return null;
  }
  const n = BigInt(value as string | number);
  return n <= 0xffffffffffffffffn ? '0x' + n.toString(16) : null;
}

export function compareAddresses(a: string | null, b: string | null) {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const difference = BigInt(a) - BigInt(b);
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

export function location(value: unknown) {
  const address = address64(value);
  if (!address) throw new Error('Missing or invalid native address');
  const n = BigInt(address);
  return { addr: n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : n.toString(), address };
}


// UT64_MAX marks a missing address, zero is valid.
export function addressValue(input: unknown): Address | null {
  if (typeof input === 'number') return Number.isSafeInteger(input) && input >= 0 ? input : null;
  const address = address64(input);
  if (!address || address === '0xffffffffffffffff') return null;
  const n = BigInt(address);
  return n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : String(n);
}

export function requireAddress(input: unknown) {
  const value = address64(input);
  if (!value && typeof input === 'string' && input.trim()) throw new Error(`"${input.slice(0, 40)}" is not an address such as 0x1000.`);
  if (!value) throw new Error('Missing or invalid native address.');
  if (value === '0xffffffffffffffff') throw new ToolError('invalid-argument', 'Missing or invalid native address. Rizin uses 0xffffffffffffffff for no address.');
  return value;
}

export function addAddress(input: unknown, delta: number) {
  const base = addressValue(input);
  if (base == null || !Number.isSafeInteger(delta)) return null;
  return addressValue(String(BigInt(base) + BigInt(delta)));
}

export interface Mapping {
  from: string;
  to: string;
  name: string;
  perm: string;
  fd: number;
  delta: string | null;
}

export function mappingOf(row: Record<string, unknown> | null | undefined): Mapping | null {
  const from = address64(row?.from);
  const to = address64(row?.to);
  if (!row || !from || !to || BigInt(from) >= BigInt(to)) return null;
  return { from, to, name: String(row.name ?? ''), perm: String(row.perm ?? ''), fd: Number(row.fd), delta: address64(row.delta) };
}

// rizin lists maps bottom up and reads from the top one.
export function visibleMapping(rows: unknown[], input: Address) {
  const at = BigInt(requireAddress(input));
  let map: Mapping | null = null;
  let start = 0n;
  let end = 0n;
  for (const row of rows as Array<Record<string, unknown>>) {
    const candidate = mappingOf(row);
    if (!candidate) continue;
    const first = BigInt(candidate.from);
    const last = BigInt(candidate.to);
    if (at >= first && at < last) {
      map = candidate;
      start = first;
      end = last;
    } else if (map) {
      if (last <= at && last > start) start = last;
      if (first > at && first < end) end = first;
    }
  }
  return map && { map, start, end };
}

export interface Span {
  map: Mapping;
  height: number;
  start: bigint;
  end: bigint;
}

export interface Stretch {
  start: bigint;
  end: bigint;
}

export function stretchFrom(ranges: readonly Stretch[], at: bigint) {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle].end <= at) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function stretchAt<Range extends Stretch>(ranges: readonly Range[], at: bigint): Range | undefined {
  const found = ranges[stretchFrom(ranges, at)];
  return found?.start <= at ? found : undefined;
}

export function topmost<Range extends Stretch>(ranges: readonly Range[]): (Stretch & { top: Range })[] {
  const edges = Array.from(new Set(ranges.flatMap(({ start, end }) => [start, end]))).sort((a, b) => (a < b ? -1 : 1));
  const places = new Map(edges.map((edge, i) => [edge, i]));
  const tops: (Range | undefined)[] = edges.map(() => undefined);
  // links from each edge to the next uncovered one.
  const next = edges.map((_, i) => i);
  const free = (from: number) => {
    let i = from;
    while (next[i] !== i) i = next[i] = next[next[i]];
    return i;
  };
  for (let height = ranges.length - 1; height >= 0; height--) {
    const range = ranges[height];
    const end = places.get(range.end)!;
    for (let i = free(places.get(range.start)!); i < end; i = free(i)) {
      tops[i] = range;
      next[i] = i + 1;
    }
  }
  return tops.flatMap((top, i) => top ? [{ top, start: edges[i], end: edges[i + 1] }] : []);
}

export function visibleSpans(rows: unknown[]): Span[] {
  const maps = (rows as Array<Record<string, unknown>>).flatMap((row, height) => {
    const map = mappingOf(row);
    return map ? [{ map, height, start: BigInt(map.from), end: BigInt(map.to) }] : [];
  });
  return topmost(maps).map(({ top: { map, height }, start, end }) => ({ map, height, start, end }));
}

export function isMapped(rows: unknown[], first: Address, bytes: number, permission: 'r' | 'w' | 'x') {
  const end = BigInt(first) + BigInt(bytes);
  if (end > 0xffffffffffffffffn) return false;
  for (let at = BigInt(first); at < end;) {
    const found = visibleMapping(rows, String(at));
    if (!found?.map.perm.includes(permission)) return false;
    at = found.end;
  }
  return true;
}

export function requireMapped(rows: unknown[], first: Address, bytes: number, permission: 'r' | 'x') {
  if (!isMapped(rows, first, bytes, permission)) {
    throw new ToolError('invalid-argument', 'The range must fit inside ' + (permission === 'x' ? 'executable' : 'readable') + ' mappings.');
  }
}
