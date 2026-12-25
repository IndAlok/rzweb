import { expect, it } from 'vitest';
import type { RzFunction, RzSection, RzString } from '@/types/rizin';
import { fileLinks } from '../../../mcp/src/fileLinks';
import { bandParts, bandProfile, blockReader, columnsOf, KINDS, nearest, paintBand, shifted, zoomed, type BandKind, type BandParts } from '../band';
import { runNow } from '../idle';

interface Part { from: number; to: number; kind: BandKind }
const packed = (parts: Part[]): BandParts => ({
  from: Float64Array.from(parts, part => part.from), to: Float64Array.from(parts, part => part.to),
  kinds: Uint8Array.from(parts, part => KINDS.indexOf(part.kind)),
});
const unpacked = ({ from, to, kinds }: BandParts) => Array.from(kinds, (kind, i): Part => ({ from: from[i], to: to[i], kind: KINDS[kind] }));

const maps = [
  { map: 2, fd: 3, delta: 0x1000, from: 0x401000, to: 0x4013ff, perm: 'r-x', name: 'fmap.text' },
  { map: 1, fd: 3, delta: 0x1400, from: 0x402000, to: 0x4021ff, perm: 'r--', name: 'fmap.rodata' },
];
const links = fileLinks(maps, [{ fd: 3, uri: 'a', size: 0x2000 }], 0x2000);
const section = (name: string, paddr: number, size: number, vaddr: number, perm: string) =>
  ({ name, paddr, size, vsize: size, vaddr, perm, type: '', flags: [] }) as RzSection;
const sections = [section('.text', 0x1000, 0x400, 0x401000, '-r-x'), section('.rodata', 0x1400, 0x200, 0x402000, '-r--'),
  section('.comment', 0x1600, 0x100, 0, '----'), section('.bss', 0x1700, 0x800, 0x403000, '-rw-')];
const fn = (name: string, offset: number | string, size: number, realsz = size) => ({ name, offset, size, realsz }) as RzFunction;

it('says what each part of the file holds', () => {
  const parts = unpacked(runNow(bandParts({
    sections, imageSize: 0x2000, offsetOf: links.offsetOf,
    functions: [fn('main', 0x401100, 0x80), fn('sym.imp.puts', '0x401200', 16), fn('split', 0x401300, 0x400, 0x20), fn('elsewhere', 0x500000, 16)],
    strings: [{ paddr: 0x1410, size: 32 }, { paddr: 0x9000, size: 4 }] as RzString[],
  })));
  expect(parts).toEqual([
    { from: 0, to: 0x2000, kind: 'meta' },
    { from: 0x1000, to: 0x1400, kind: 'code' },
    { from: 0x1400, to: 0x1600, kind: 'data' },
    // it has no place in memory, like headers and debug information.
    { from: 0x1600, to: 0x1700, kind: 'meta' },
    { from: 0x1410, to: 0x1430, kind: 'text' },
    { from: 0x1100, to: 0x1180, kind: 'function' },
    { from: 0x1200, to: 0x1210, kind: 'library' },
    // its second part is somewhere else.
    { from: 0x1300, to: 0x1320, kind: 'function' },
  ]);
});

it('gives each column the most telling thing in it', () => {
  const kinds = (parts: Part[], from: number, to: number, columns: number) => [...paintBand(packed(parts), from, to, columns)].map(kind => KINDS[kind]);
  const parts: Part[] = [{ from: 0, to: 100, kind: 'meta' }, { from: 20, to: 80, kind: 'code' }, { from: 30, to: 40, kind: 'function' }, { from: 41, to: 42, kind: 'function' }];
  expect(kinds(parts, 0, 100, 10)).toEqual(['meta', 'meta', 'code', 'function', 'code', 'code', 'code', 'code', 'meta', 'meta']);
  // many small functions in a column count together.
  const small = Array.from({ length: 5 }, (_, i): Part => ({ from: 50 + i * 2, to: 51 + i * 2, kind: 'function' }));
  expect(kinds([...parts, ...small], 0, 100, 10)[5]).toBe('function');
  // a part that is wider than the view, and one outside of it.
  expect(kinds(parts, 32, 36, 4)).toEqual(['function', 'function', 'function', 'function']);
  expect(kinds([], 0, 10, 2)).toEqual(['none', 'none']);
  // a file with fewer bytes than columns.
  expect(kinds([{ from: 0, to: 2, kind: 'data' }, { from: 2, to: 3, kind: 'function' }], 0, 3, 6)).toEqual(['data', 'data', 'data', 'data', 'function', 'function']);
});

it('measures how full the bytes are without reading a whole long file', () => {
  const size = 1 << 20;
  let asked = 0;
  const read = (at: number, length: number) => {
    asked += length;
    return Uint8Array.from({ length }, (_, i) => at + i < size / 2 ? 0 : (Math.imul(at + i + 1, 2654435761) >>> 24));
  };
  const profile = runNow(bandProfile(read, { from: 0, to: size }, 64));
  expect(profile).toHaveLength(64);
  expect(profile.slice(0, 32).every(value => value === 0)).toBe(true);
  expect(profile.slice(32).every(value => value > 0.8)).toBe(true);
  expect(asked).toBeLessThan(64 * 1024);
  // text lies between zeros and compressed bytes.
  const text = new TextEncoder().encode('the quick brown fox jumps over the lazy dog. '.repeat(20));
  const [value] = runNow(bandProfile((at, length) => text.subarray(at, at + length), { from: 0, to: text.length }, 1));
  expect(value).toBeGreaterThan(0.4);
  expect(value).toBeLessThan(0.8);
  expect(runNow(bandProfile((at, length) => Uint8Array.of(0, 255, 0).subarray(at, at + length), { from: 0, to: 3 }, 6))).toHaveLength(6);
});

it('takes places that lie close together out of one part of the file', () => {
  const file = Uint8Array.from({ length: 5 << 20 }, (_, i) => i >> 12);
  const parts: number[] = [];
  const load = (from: number, to: number) => {
    parts.push(from);
    return file.slice(from, to);
  };
  const step = file.length / 1280;
  const read = blockReader(load, step);
  for (let x = 0; x < 1280; x++) expect(read(Math.floor(x * step), 256)[0]).toBe(file[Math.floor(x * step)]);
  expect(parts).toHaveLength(2);
  // far apart, each place is read alone.
  parts.length = 0;
  const alone = blockReader(load, 1 << 20);
  expect([0, 1 << 20, 4 << 20].map(at => alone(at, 32).length)).toEqual([32, 32, 32]);
  expect(parts).toEqual([0, 1 << 20, 4 << 20]);
});

it('zooms around the pointer and stays inside the file', () => {
  expect(zoomed({ from: 0, to: 1000 }, 500, 0.5, 1000, 10)).toEqual({ from: 250, to: 750 });
  expect(zoomed({ from: 250, to: 750 }, 250, 0.5, 1000, 10)).toEqual({ from: 250, to: 500 });
  // out again, never past the ends.
  expect(zoomed({ from: 0, to: 500 }, 0, 4, 1000, 10)).toEqual({ from: 0, to: 1000 });
  expect(zoomed({ from: 900, to: 1000 }, 950, 2, 1000, 10)).toEqual({ from: 800, to: 1000 });
  expect(zoomed({ from: 0, to: 12 }, 6, 0.1, 1000, 10)).toEqual({ from: 1, to: 11 });
  expect(zoomed({ from: 0, to: 4 }, 2, 0.5, 4, 10)).toEqual({ from: 0, to: 4 });
});

it('keeps the picture of the bytes while the ones of another view are read', () => {
  const values = Float32Array.of(0, 0.25, 0.5, 0.75);
  expect([...shifted(values, { from: 0, to: 400 }, { from: 100, to: 300 }, 4)]).toEqual([0.25, 0.25, 0.5, 0.5]);
  // nothing is known beyond the ends.
  expect([...shifted(values, { from: 100, to: 300 }, { from: 0, to: 400 }, 4)]).toEqual([0.5, 0.25, 0.75, 0.5]);
  // a wider window, and the same view.
  expect([...shifted(values, { from: 0, to: 400 }, { from: 0, to: 400 }, 8)]).toEqual([0, 0, 0.25, 0.25, 0.5, 0.5, 0.75, 0.75]);
  expect(shifted(values, { from: 0, to: 400 }, { from: 0, to: 400 }, 4)).toEqual(values);
});

it('marks places once for each pixel, and finds the one next to a pointer', () => {
  expect(columnsOf([10, 11, 500, 2000, 0], { from: 0, to: 1000 }, 100)).toEqual([1, 50, 0]);
  expect([nearest([10, 40], 14, 5), nearest([10, 40], 26, 5), nearest([10, 16], 14, 5), nearest([], 1, 5)]).toEqual([10, null, 16, null]);
});
