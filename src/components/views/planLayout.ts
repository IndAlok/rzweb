import { fileOffset, tableAddress } from '@/lib/rizin/tableData';

export type PartKind = 'code' | 'library' | 'data' | 'none';

export interface PlanPart {
  name: string;
  perm: string;
  kind: PartKind;
  address: string | null;
  covered?: string;
  memory: number;
  offset: number | null;
  file: number;
}

export interface PlanBlock { part: number; from: number; hollow: number; to: number; lane: number; lanes: number }
export interface PlanCut { from: number; to: number; bytes: number; start: number; empty: boolean }
export interface PlanSide { blocks: PlanBlock[]; cuts: PlanCut[]; bytes: number; empty: number; end: number }
export interface PlanRow { part?: number; cut?: PlanCut; side?: 'memory' | 'file'; at: number }
export interface Overlap { parts: [number, number]; bytes: number; side: 'memory' | 'file' }

export interface FloorPlan {
  height: number;
  base: string | null;
  memory: PlanSide;
  file: PlanSide;
  rows: PlanRow[];
  unnamed: number;
  overlaps: Overlap[];
  overlapping: number;
}

interface Source { name?: unknown; perm?: unknown; vaddr?: unknown; paddr?: unknown; size?: unknown; vsize?: unknown; type?: unknown; flags?: unknown; covered?: unknown }

const amount = (value: unknown) => {
  const count = Number(value);
  return count > 0 && Number.isFinite(count) ? count : 0;
};
// rizin prefixes a fourth flag for shared memory.
export const rightsOf = (perm: string) => perm.replace(/^-(?=...$)/, '');
const calls = /^\.?(?:plt|iplt)\b|__(?:auth_)?stubs?\b|__stub_helper/;

export function planParts(rows: readonly unknown[], fileSize: number): PlanPart[] {
  return (rows as Source[]).flatMap(({ name, perm, vaddr, paddr, size, vsize, type, flags, covered }) => {
    const rights = rightsOf(String(perm ?? ''));
    const zeros = /nobits/i.test(String(type));
    const offset = zeros || !amount(size) ? null : fileOffset(paddr, fileSize);
    const under = tableAddress(covered);
    const at = under ?? tableAddress(vaddr);
    // tls initial values have an address, but each thread gets its own copy.
    const own = zeros && Array.isArray(flags) && flags.includes('tls');
    const part: PlanPart = {
      name: String(name ?? ''), perm: rights, address: under ? null : at, ...(under && { covered: under }), offset,
      memory: at === null || own ? 0 : amount(vsize ?? size), file: offset === null ? 0 : Math.min(amount(size), fileSize - offset),
      kind: at === null ? 'none' : calls.test(String(name)) ? 'library' : rights.includes('x') ? 'code' : 'data',
    };
    return part.memory || part.file ? [part] : [];
  });
}

interface Range { part: number; from: number; filled: number; to: number; lane: number; lanes: number }
interface Stretch { from: number; to: number; empty: boolean }

const CUT = 16;
// gaps longer than 1/SHARE of all bytes are cut, unless there are too many.
const SHARE = 8;
const CUTS = 12;

function stretches(ranges: Range[], end: number, each: (from: number, to: number, state: 'full' | 'taken' | 'empty') => void) {
  let [at, since, filled, taken] = [0, 0, 0, 0];
  let state: Parameters<typeof each>[2] = 'empty';
  const reach = (to: number, next: typeof state) => {
    if (to <= at) return;
    if (next !== state) {
      if (at > since) each(since, at, state);
      since = at;
      state = next;
    }
    at = to;
  };
  const upTo = (next: number) => {
    reach(Math.min(filled, next), 'full');
    reach(Math.min(taken, next), 'taken');
    reach(next, 'empty');
  };
  for (const range of ranges) {
    upTo(range.from);
    filled = Math.max(filled, range.filled);
    taken = Math.max(taken, range.to);
  }
  upTo(end);
  if (at > since) each(since, at, state);
}

function axis(ranges: Range[], end: number) {
  const bytes = { full: 0, taken: 0, empty: 0 };
  stretches(ranges, end, (from, to, state) => { bytes[state] += to - from; });
  const long: Stretch[] = [];
  stretches(ranges, end, (from, to, state) => {
    if (state !== 'full' && to - from > bytes.full / SHARE) long.push({ from, to, empty: state === 'empty' });
  });
  const cuts = long.length <= CUTS ? long : long.sort((a, b) => b.to - b.from - a.to + a.from).slice(0, CUTS).sort((a, b) => a.from - b.from);
  return { cuts, end, empty: bytes.empty, drawn: cuts.reduce((rest, { from, to }) => rest - to + from, end) };
}

function draw({ cuts, end, empty }: ReturnType<typeof axis>, ranges: Range[], scale: number, named: Set<number>): PlanSide {
  let [y, at] = [0, 0];
  const drawn = cuts.map(({ from, to, empty }): PlanCut => {
    const start = y + (from - at) * scale;
    y = start + CUT;
    at = to;
    return { from: start, to: y, bytes: to - from, start: from, empty };
  });
  const place = (value: number) => {
    let i = cuts.length - 1;
    while (i >= 0 && cuts[i].from > value) i--;
    if (i < 0) return value * scale;
    const { from, to } = cuts[i];
    return value < to ? drawn[i].from + (value - from) * CUT / (to - from) : drawn[i].to + (value - to) * scale;
  };
  const blocks: PlanBlock[] = [];
  const pixels = new Set<number>();
  for (const { part, from, filled, to, lane, lanes } of ranges) {
    const [top, bottom] = [place(from), place(to)];
    if (!named.has(part) && bottom - top < 1) {
      // one sub-pixel part per pixel is enough.
      const pixel = Math.round(top) * LANES + lane;
      if (pixels.has(pixel)) continue;
      pixels.add(pixel);
    }
    blocks.push({ part, from: top, hollow: place(filled), to: bottom, lane, lanes });
  }
  return { blocks, cuts: drawn, empty, end: place(end), bytes: end };
}

const LANES = 4;

// overlapping ranges go side by side.
function giveLanes(ranges: Range[]) {
  let first = 0;
  const ends: number[] = [];
  const close = (next: number) => {
    for (; first < next; first++) ranges[first].lanes = ends.length;
    ends.length = 0;
  };
  ranges.forEach((range, i) => {
    if (ends.every(end => end <= range.from)) close(i);
    const free = ends.findIndex(end => end <= range.from);
    range.lane = free < 0 ? Math.min(ends.length, LANES - 1) : free;
    ends[range.lane] = Math.max(ends[range.lane] ?? 0, range.to);
  });
  close(ranges.length);
}

// a file can put thousands of parts at one address.
const SOME = 20;
const OPEN = 100;

function overlapsOf(ranges: Range[], side: Overlap['side'], found: Overlap[]) {
  let [count, open] = [0, [] as Range[]];
  for (const range of ranges) {
    open = open.filter(({ to }) => to > range.from);
    count += open.length;
    for (const other of open) if (found.length < SOME) found.push({ parts: [other.part, range.part], bytes: Math.min(other.to, range.to) - range.from, side });
    if (open.length < OPEN) open.push(range);
  }
  return count;
}

// places labels near their targets with the least movement.
export function spread(wanted: readonly number[], room: number, height: number): number[] {
  const groups: { sum: number; count: number }[] = [];
  wanted.forEach((at, i) => {
    groups.push({ sum: at - i * room, count: 1 });
    while (groups.length > 1) {
      const [before, last] = groups.slice(-2);
      if (before.sum / before.count <= last.sum / last.count) break;
      groups.splice(-2, 2, { sum: before.sum + last.sum, count: before.count + last.count });
    }
  });
  const most = Math.max(room / 2, height - (wanted.length - 0.5) * room);
  return groups.flatMap(({ sum, count }) => Array.from({ length: count }, () => Math.max(room / 2, Math.min(most, sum / count)))).map((at, i) => at + i * room);
}

interface Line extends PlanRow {
  start: number;
  offset: number | null;
}

// names in memory order. file-only parts follow their file neighbour.
function linesOf({ memory, file }: Record<'memory' | 'file', PlanSide>, parts: readonly PlanPart[], named: Set<number>, base: bigint | null) {
  const [inMemory, inFile] = [memory, file].map(({ blocks }) => new Map(blocks.filter(({ part }) => named.has(part)).map(({ part, from, to }) => [part, (from + to) / 2])));
  const loaded: Line[] = memory.cuts.filter(({ empty }) => empty).map(cut => ({ cut, side: 'memory', start: cut.start, offset: null, at: (cut.from + cut.to) / 2 }));
  const others: Line[] = file.cuts.filter(({ empty }) => empty).map(cut => ({ cut, side: 'file', start: cut.start, offset: cut.start, at: (cut.from + cut.to) / 2 }));
  for (const part of named) {
    const { address, covered, offset } = parts[part];
    const [here, there] = [inMemory.get(part), inFile.get(part)];
    if (here !== undefined) loaded.push({ part, start: Number(BigInt((address ?? covered)!) - base!), offset, at: there === undefined ? here : (here + there) / 2 });
    else if (there !== undefined) others.push({ part, start: offset!, offset, at: there });
  }
  const lines = loaded.sort((a, b) => a.start - b.start);
  for (const line of others.sort((a, b) => a.start - b.start)) {
    let at = lines.length;
    while (at > 0 && (lines[at - 1].offset ?? Infinity) >= line.start) at--;
    // byteless parts stay with the part before.
    while (lines[at]?.offset === null) at++;
    lines.splice(at, 0, line);
  }
  return lines;
}

const LEAST = 200;

export function floorPlan(parts: readonly PlanPart[], fileSize: number, room: number, most = 40): FloorPlan {
  const starts = parts.map(({ address, covered, memory }) => { const at = address ?? covered; return at && memory ? BigInt(at) : null; });
  const base = starts.reduce((least, at) => at !== null && (least === null || at < least) ? at : least, null);
  const memory: Range[] = [];
  const file: Range[] = [];
  parts.forEach(({ memory: size, offset, file: bytes }, part) => {
    const start = starts[part];
    if (start !== null) {
      const from = Number(start - base!);
      memory.push({ part, from, filled: from + Math.min(size, bytes), to: from + size, lane: 0, lanes: 1 });
    }
    if (offset !== null && bytes) file.push({ part, from: offset, filled: offset + bytes, to: offset + bytes, lane: 0, lanes: 1 });
  });
  for (const ranges of [memory, file]) {
    ranges.sort((a, b) => a.from - b.from || b.to - a.to);
    giveLanes(ranges);
  }
  const [inMemory, inFile] = [axis(memory, memory.reduce((most, { to }) => Math.max(most, to), 0)), axis(file, fileSize)];

  const size = (i: number) => Math.max(parts[i].memory, parts[i].file);
  const all = parts.map((_, i) => i);
  const named = new Set(all.length > most ? all.sort((a, b) => size(b) - size(a)).slice(0, most) : all);
  const height = Math.max(LEAST, (named.size + inMemory.cuts.length + inFile.cuts.length) * room);
  const scaled = ({ drawn, cuts }: typeof inFile) => drawn ? (height - cuts.length * CUT) / drawn : height;
  const scale = Math.min(scaled(inMemory), scaled(inFile));
  const sides = { memory: draw(inMemory, memory, scale, named), file: draw(inFile, file, scale, named) };

  const lines = linesOf(sides, parts, named, base);
  const places = spread(lines.map(({ at }) => at), room, height);
  const overlaps: Overlap[] = [];
  const overlapping = overlapsOf(memory, 'memory', overlaps) + overlapsOf(file, 'file', overlaps);
  return {
    height, base: base === null ? null : '0x' + base.toString(16), ...sides, rows: lines.map(({ part, cut, side }, i) => ({ part, cut, side, at: places[i] })),
    unnamed: parts.length - named.size, overlaps, overlapping,
  };
}
