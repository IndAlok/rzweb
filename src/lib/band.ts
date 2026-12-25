import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import type { RzFunction, RzSection, RzString } from '@/types/rizin';
import type { Work } from './idle';

// from nothing known to the most telling.
export const KINDS = ['none', 'meta', 'data', 'code', 'text', 'library', 'function'] as const;
export type BandKind = (typeof KINDS)[number];

// the colour of each kind and how strong it is. code without a function stays grey until the analysis finds one.
export const FILLS: readonly [string, number][] = [['--edge', 0.25], ['--edge', 0.5], ['--fill-data', 1], ['--edge', 0.35], ['--fill-text', 1], ['--fill-lib', 1], ['--fill-func', 1]];

// ranges of file offsets. kinds are indices into KINDS.
export interface BandParts { from: Float64Array; to: Float64Array; kinds: Uint8Array }

export interface BandView { from: number; to: number }

interface Contents {
  sections: readonly RzSection[];
  functions: readonly RzFunction[];
  strings: readonly RzString[];
  imageSize: number;
  offsetOf: (address: Address) => number | null;
}

const [META, DATA, CODE, TEXT, LIBRARY, FUNCTION] = [1, 2, 3, 4, 5, 6];

const BATCH = 1024;

// later parts lie on top of earlier ones. a program can have some hundred thousand.
export function* bandParts({ sections, functions, strings, imageSize, offsetOf }: Contents): Work<BandParts> {
  const most = 1 + sections.length + functions.length + strings.length;
  const [starts, ends, kinds] = [new Float64Array(most), new Float64Array(most), new Uint8Array(most)];
  let count = 0;
  const add = (from: number | null, size: number, kind: number) => {
    if (from === null || !(from >= 0 && from < imageSize && size > 0)) return;
    starts[count] = from;
    ends[count] = Math.min(imageSize, from + size);
    kinds[count++] = kind;
  };
  add(0, imageSize, META);
  for (const { paddr, size, vaddr, perm } of sections) {
    const mapped = addressValue(vaddr);
    // rizin shows some of a file's sections only for their place in memory.
    if (mapped === null || (mapped !== 0 && offsetOf(vaddr) !== paddr)) continue;
    add(paddr, size, mapped === 0 && !/[rwx]/.test(perm) ? META : perm.includes('x') ? CODE : DATA);
  }
  for (const { paddr, size } of strings) {
    add(paddr, size, TEXT);
    if (count % BATCH === 0) yield;
  }
  // a function with parts elsewhere is as long as its bytes, not as the way between them.
  for (const { offset, name, size, realsz } of functions) {
    add(offsetOf(offset), Math.min(size, realsz || size), /(^|\.)imp\./.test(name) ? LIBRARY : FUNCTION);
    if (count % BATCH === 0) yield;
  }
  return { from: starts.subarray(0, count), to: ends.subarray(0, count), kinds: kinds.subarray(0, count) };
}

// how much of a column a named thing has to fill to give it its colour.
const ENOUGH = 0.2;

// the kind of each column, as an index into KINDS.
export function paintBand(parts: BandParts, from: number, to: number, columns: number): Uint8Array {
  const painted = new Uint8Array(columns);
  const scale = columns / (to - from);
  const covers = KINDS.map(() => new Float32Array(columns));
  for (let i = 0; i < parts.kinds.length; i++) {
    const start = Math.max(0, (parts.from[i] - from) * scale);
    const end = Math.min(columns, (parts.to[i] - from) * scale);
    if (end <= start) continue;
    const kind = parts.kinds[i];
    const cover = covers[kind];
    const [first, last] = [Math.floor(start), Math.ceil(end) - 1];
    // the ground lies below everything, so the one that came last shows.
    if (kind < TEXT) for (let x = first; x <= last; x++) { if (Math.min(end, x + 1) - Math.max(start, x) >= 0.5) painted[x] = kind; }
    else if (first === last) cover[first] += end - start;
    else {
      cover[first] += first + 1 - start;
      cover[last] += end - last;
      for (let x = first + 1; x < last; x++) cover[x]++;
    }
  }
  for (let x = 0; x < columns; x++) {
    let most = ENOUGH;
    for (let kind = TEXT; kind < KINDS.length; kind++) {
      if (covers[kind][x] >= most) { painted[x] = kind; most = covers[kind][x]; }
    }
  }
  return painted;
}

const SAMPLE = 256;
const AT_ONCE = 64;
const LOG = Float32Array.from({ length: SAMPLE + 1 }, (_, n) => n ? n * Math.log2(n) : 0);

// 0 for zeros, 1 for bytes without any order. the entropy of a sample.
function fullness(bytes: Uint8Array, counts: Uint16Array): number {
  counts.fill(0);
  for (const byte of bytes) counts[byte]++;
  if (!bytes.length || counts[0] === bytes.length) return 0;
  let sum = 0;
  for (const count of counts) sum += LOG[count];
  const bits = Math.log2(bytes.length) - sum / bytes.length;
  // a short sample cannot reach eight bits.
  return Math.min(1, bits / Math.min(7.2, Math.log2(bytes.length) || 1));
}

export const reader = (bytes: Uint8Array | Blob) => bytes instanceof Uint8Array
  ? async (at: number, length: number) => bytes.subarray(at, at + length)
  : async (at: number, length: number) => new Uint8Array(await bytes.slice(at, at + length).arrayBuffer());

// how long the page waits for the values at most, in milliseconds.
const TURN = 4;

// one value for each column. long files are sampled.
export async function bandProfile(
  read: (at: number, length: number) => Promise<Uint8Array>, from: number, to: number, columns: number, signal?: AbortSignal,
): Promise<Float32Array> {
  const values = new Float32Array(columns);
  const counts = new Uint16Array(256);
  const step = (to - from) / columns;
  let started = performance.now();
  for (let done = 0; done < columns; done += AT_ONCE) {
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, columns - done) }, async (_, i) => {
      const at = Math.floor(from + (done + i) * step);
      // a few bytes say little, so narrow columns look at their neighbours too.
      const length = Math.min(SAMPLE, Math.max(32, Math.ceil(step)), to - at);
      values[done + i] = fullness(await read(at, length), counts);
    }));
    if (performance.now() - started > TURN) {
      await new Promise(resolve => setTimeout(resolve));
      started = performance.now();
    }
    if (signal?.aborted) throw new DOMException('Nobody waits any more.', 'AbortError');
  }
  return values;
}

// the values of another view until its own are there. what was outside of it stays unknown.
export function shifted(values: Float32Array, from: BandView, to: BandView): Float32Array {
  const [columns, scale] = [values.length, (to.to - to.from) / (from.to - from.from)];
  const start = ((to.from - from.from) / (from.to - from.from)) * columns;
  return values.map((_, x) => values[Math.floor(start + (x + 0.5) * scale)] ?? 0.5);
}

// what is marked below the band, as columns. one for each pixel is enough.
export function columnsOf(offsets: readonly number[], { from, to }: BandView, width: number): number[] {
  const columns = new Set<number>();
  for (const offset of offsets) if (offset >= from && offset < to) columns.add(Math.round(((offset - from) / (to - from)) * width));
  return [...columns];
}

// the marked place next to the pointer. a pixel of a large file is some thousand bytes wide.
export function nearest(offsets: readonly number[], at: number, reach: number): number | null {
  let best: number | null = null;
  for (const offset of offsets) if (Math.abs(offset - at) <= (best === null ? reach : Math.abs(best - at))) best = offset;
  return best;
}

// a view of the file that is factor times as long, with the byte under the pointer where it was.
export function zoomed({ from, to }: BandView, at: number, factor: number, size: number, least: number): BandView {
  const length = Math.min(size, Math.max(Math.min(least, size), Math.round((to - from) * factor)));
  const share = to > from ? (at - from) / (to - from) : 0;
  const start = Math.round(Math.min(size - length, Math.max(0, at - share * length)));
  return { from: start, to: start + length };
}
