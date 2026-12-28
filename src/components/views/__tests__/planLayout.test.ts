import { describe, expect, it } from 'vitest';
import { floorPlan, planParts, spread } from '../planLayout';

const elf = [
  { name: '', size: 0, vsize: 0, perm: '----', paddr: 0, vaddr: '18446744073709551615', type: 'NULL' },
  { name: '.plt', size: 0x100, vsize: 0x100, perm: '-r-x', paddr: 0x1000, vaddr: 0x401000, type: 'PROGBITS' },
  { name: '.text', size: 0x1f00, vsize: 0x1f00, perm: '-r-x', paddr: 0x1100, vaddr: 0x401100, type: 'PROGBITS' },
  { name: '.tbss', size: 0, vsize: 0x40, perm: '-rw-', paddr: 0x3000, vaddr: 0x404000, type: 'NOBITS', flags: ['write', 'alloc', 'tls'] },
  { name: '.data', size: 0x800, vsize: 0x800, perm: '-rw-', paddr: 0x3000, vaddr: 0x404000, type: 'PROGBITS' },
  { name: '.bss', size: 0, vsize: 0x100, perm: '-rw-', paddr: 0x3800, vaddr: 0x404800, type: 'NOBITS' },
  { name: '.comment', size: 0x100, vsize: 0x100, perm: '----', paddr: 0x3800, vaddr: '18446744073709551615', type: 'PROGBITS' },
];
const SIZE = 0x4000;
const side = (parts: ReturnType<typeof planParts>, { blocks }: { blocks: { part: number; from: number; to: number }[] }) =>
  Object.fromEntries(blocks.map(({ part, from, to }) => [parts[part].name, [from, to]]));

describe('planParts', () => {
  const parts = planParts(elf, SIZE);
  const named = (name: string) => parts.find(part => part.name === name)!;

  it('leaves out what has no bytes anywhere', () => {
    expect(parts.map(({ name }) => name)).toEqual(['.plt', '.text', '.data', '.bss', '.comment']);
  });
  it('tells code, library calls and data apart, and what is not loaded', () => {
    expect(parts.map(({ kind }) => kind)).toEqual(['library', 'code', 'data', 'data', 'none']);
    expect(named('.text').perm).toBe('r-x');
  });
  it('draws a covered part where it would be, but opens its place in the file', () => {
    const under = planParts([{ name: '.first', size: 0xc0, vsize: 0xc0, perm: '-r-x', paddr: 0x300, vaddr: null, covered: '0x500000' }, { name: '.second', size: 0x80, vsize: 0x80, perm: '-r-x', paddr: 0x400, vaddr: 0x500000 }], SIZE);
    expect(under[0]).toMatchObject({ address: null, covered: '0x500000', memory: 0xc0, offset: 0x300, kind: 'code' });
    const { base, memory } = floorPlan(under, SIZE, 16);
    expect([base, memory.blocks.map(({ part, from }) => [part, from])]).toEqual(['0x500000', [[0, 0], [1, 0]]]);
  });
  it('knows which side a part has no place on', () => {
    expect(named('.bss')).toMatchObject({ offset: null, file: 0, memory: 0x100, address: '0x404800' });
    expect(named('.comment')).toMatchObject({ address: null, memory: 0, offset: 0x3800, file: 0x100 });
  });
  it('ends a part with the file', () => {
    expect(planParts([{ name: 'cut', size: 0x1000, paddr: SIZE - 0x10, vaddr: 0 }], SIZE)[0].file).toBe(0x10);
  });
});

describe('floorPlan', () => {
  const parts = planParts(elf, SIZE);
  const plan = floorPlan(parts, SIZE, 16);

  it('draws both sides in one scale', () => {
    const [memory, file] = [side(parts, plan.memory), side(parts, plan.file)];
    const height = ([from, to]: number[]) => to - from;
    expect(height(memory['.text'])).toBeCloseTo(height(file['.text']));
    expect(height(memory['.text'])).toBeCloseTo(height(memory['.plt']) * 0x1f);
    expect(plan.base).toBe('0x401000');
    expect(Math.max(plan.memory.end, plan.file.end)).toBeLessThanOrEqual(plan.height + 0.001);
  });
  it('cuts a long gap and says how long it is', () => {
    expect(plan.memory.cuts).toEqual([expect.objectContaining({ bytes: 0x1000, empty: true })]);
    const rows = plan.rows.map(({ part, side }) => side ?? parts[part!].name);
    expect(rows).toEqual(['file', '.plt', '.text', 'memory', '.data', '.bss', '.comment', 'file']);
  });
  it('lists what is not loaded where it is in the file', () => {
    const mixed = planParts([
      { name: 'code', size: 0x100, paddr: 0x100, vaddr: 0x1000 }, { name: 'notes', size: 0x80, paddr: 0x200, vaddr: -1 }, { name: 'data', size: 0x100, paddr: 0x280, vaddr: 0x1200 },
      { name: 'zeros', size: 0, vsize: 0x40, perm: 'rw-', paddr: 0, vaddr: 0x1300, type: 'NOBITS' }, { name: 'names', size: 0x80, paddr: 0x380, vaddr: -1 },
    ], 0x400);
    const { rows } = floorPlan(mixed, 0x400, 16);
    expect(rows.flatMap(({ part }) => part === undefined ? [] : mixed[part].name)).toEqual(['code', 'notes', 'data', 'zeros', 'names']);
  });
  it('counts the bytes that no part has', () => {
    expect(plan.file.empty).toBe(0x1000 + SIZE - 0x3900);
  });
  it('puts overlapping parts side by side', () => {
    const twice = planParts([
      { name: 'a', size: 0x100, paddr: 0, vaddr: 0x1000 }, { name: 'b', size: 0x100, paddr: 0x100, vaddr: 0x10c0 }, { name: 'c', size: 0x100, paddr: 0x200, vaddr: 0x2000 },
    ], 0x300);
    const { memory, overlaps, overlapping } = floorPlan(twice, 0x300, 16);
    expect(memory.blocks.map(({ lane, lanes }) => [lane, lanes])).toEqual([[0, 2], [1, 2], [0, 1]]);
    expect(overlaps).toEqual([{ parts: [0, 1], bytes: 0x40, side: 'memory' }]);
    expect(overlapping).toBe(1);
  });
  it('keeps addresses at the end of the address space apart', () => {
    const high = planParts([{ name: 'low', size: 16, paddr: 0, vaddr: 0x1000 }, { name: 'high', size: 16, paddr: 16, vaddr: '18446744073699065856' }], 32);
    const { memory } = floorPlan(high, 32, 16);
    expect(memory.cuts).toHaveLength(1);
    expect(memory.blocks[1].from).toBeGreaterThan(memory.blocks[0].to);
    // a js number cannot hold these addresses.
    const near = planParts([{ name: 'a', size: 16, paddr: 0, vaddr: '18446744073699065857' }, { name: 'b', size: 16, paddr: 16, vaddr: '18446744073699065873' }], 32);
    expect(floorPlan(near, 32, 16)).toMatchObject({ base: '0xffffffffff600001', memory: { bytes: 32, empty: 0 }, overlaps: [] });
  });
  it('names the largest of many parts and draws no more than the pixels can show', () => {
    const many = planParts(Array.from({ length: 5000 }, (_, i) => ({ name: 's' + i, size: i % 7 + 1, paddr: i * 8, vaddr: 0x1000 })), 40_000);
    const { rows, unnamed, memory, file, overlaps, overlapping } = floorPlan(many, 40_000, 16);
    expect(rows.flatMap(({ part }) => part === undefined ? [] : many[part].memory)).toEqual(Array(40).fill(7));
    expect(unnamed).toBe(4960);
    expect(memory.blocks.length + file.blocks.length).toBeLessThan(1500);
    expect(overlapping).toBeGreaterThan(1000);
    expect(overlaps).toHaveLength(20);
  });
  it('cuts only the longest of many gaps', () => {
    const far = planParts(Array.from({ length: 3000 }, (_, i) => ({ name: 's' + i, size: 16, paddr: i * 16, vaddr: 0x100000 * (i + (i > 1500 ? 9 : 0)) })), 48_000);
    const { rows, height, memory } = floorPlan(far, 48_000, 16);
    expect(memory.cuts).toHaveLength(12);
    expect(memory.cuts.some(({ bytes }) => bytes === 0x100000 * 10 - 16)).toBe(true);
    expect(memory.empty).toBe(3008 * 0x100000 + 16 - 48_000);
    expect([rows.length, height]).toEqual([52, 832]);
    expect(memory.end).toBeCloseTo(height);
  });
  it('has a drawing for a file without a single byte in memory, and for none at all', () => {
    expect(floorPlan(planParts([{ name: 'note', size: 8, paddr: 0, vaddr: -1 }], 8), 8, 16)).toMatchObject({ base: null, memory: { blocks: [], bytes: 0 } });
    expect(floorPlan([], 0, 16)).toMatchObject({ rows: [], unnamed: 0, memory: { end: 0 }, file: { end: 0 } });
  });
});

describe('spread', () => {
  it('leaves room for every line and moves those in the way as little as possible', () => {
    expect(spread([10, 50, 90], 16, 200)).toEqual([10, 50, 90]);
    expect(spread([50, 50, 50], 16, 200)).toEqual([34, 50, 66]);
    expect(spread([0, 0, 199], 16, 200)).toEqual([8, 24, 192]);
  });
});
