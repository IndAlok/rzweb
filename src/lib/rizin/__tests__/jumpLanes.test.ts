import { expect, it } from 'vitest';
import type { RzDisasmLine } from '@/types/rizin';
import { firstFrom, jumpLanes, LANES } from '../jumpLanes';

// line i is at address i. a number behind it is its jump, ? makes it a conditional one.
function listing(count: number, jumps: Record<number, number | string | number[]>) {
  return Array.from({ length: count }, (_, offset) => {
    const to = jumps[offset];
    const conditional = typeof to === 'string';
    return {
      offset, size: 1, type: to === undefined ? 'mov' : Array.isArray(to) ? 'rjmp' : conditional ? 'cjmp' : 'jmp',
      jump: to === undefined || Array.isArray(to) ? undefined : parseInt(String(to)), fail: conditional ? offset + 1 : undefined,
      refs: Array.isArray(to) ? to.map(addr => ({ addr, type: 'CODE' })) : [], xrefs: [], flags: [], bytes: '', disasm: '',
    };
  }) as RzDisasmLine[];
}
const placed = (lines: RzDisasmLine[]) => jumpLanes(lines).lanes.flatMap((groups, lane) => groups.map(({ top, bottom }) => [lane, top, bottom]));

it('puts the shortest jump next to the code and those around it further out', () => {
  expect(placed(listing(20, { 0: '19?', 2: '12?', 4: '8?', 13: 15 }))).toEqual([[0, 4, 8], [0, 13, 15], [1, 2, 12], [2, 0, 19]]);
  expect(placed(listing(5, {}))).toEqual([]);
});

it('draws all jumps to a place along one line', () => {
  const { lanes, at } = jumpLanes(listing(20, { 1: '10?', 3: 10, 5: '10?', 18: '10?' }));
  const [group] = lanes[0];
  expect(lanes.flat()).toEqual([group]);
  expect(group).toMatchObject({ hub: 10, fans: false, top: 1, bottom: 18, solid: [3, 10] });
  expect(group.ends).toEqual([
    { line: 1, conditional: true }, { line: 3, conditional: false }, { line: 5, conditional: true }, { line: 18, conditional: true },
  ]);
  expect([...at.keys()].sort((a, b) => a - b)).toEqual([1, 3, 5, 10, 18]);
  expect(at.get(10)).toEqual([group]);
});

it('fans a switch out from its jump', () => {
  const { lanes } = jumpLanes(listing(20, { 8: [15, 2, 12, 15, 400] }));
  expect(lanes[0]).toEqual([{
    hub: 8, fans: true, top: 2, bottom: 15, solid: [2, 15], lane: 0,
    ends: [2, 12, 15].map(line => ({ line, conditional: false })),
  }]);
});

it('leaves out calls and jumps to other places', () => {
  const lines = listing(10, { 1: 5, 2: 40 });
  lines[1].type = 'call';
  expect(placed(lines)).toEqual([]);
  // a jump to itself is one.
  expect(placed(listing(3, { 1: 1 }))).toEqual([[0, 1, 1]]);
});

it('runs out of lanes and still knows the jump', () => {
  const crossing = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i, 20 + i]));
  const { lanes, at } = jumpLanes(listing(40, crossing));
  expect(lanes.map(groups => groups.length)).toEqual(Array(LANES).fill(1));
  expect(Array.from({ length: 10 }, (_, i) => at.get(i)![0].lane)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, undefined, undefined]);
  expect(at.get(29)![0]).toMatchObject({ hub: 29, top: 9, bottom: 29 });
});

it('never lets two jumps share a part of a lane', () => {
  // the same numbers every time.
  let seed = 7;
  const random = (below: number) => (seed = seed * 48271 % 2147483647) % below;
  const jumps = Object.fromEntries(Array.from({ length: 300 }, () => [random(1000), random(2) ? random(1000) : random(1000) + '?']));
  const lines = listing(1000, jumps);
  const { lanes, at } = jumpLanes(lines);
  for (const groups of lanes) groups.slice(1).forEach((group, i) => expect(group.top).toBeGreaterThan(groups[i].bottom));
  // a lane further in was always taken by a jump that is no longer.
  lanes.forEach((groups, lane) => {
    for (const { top, bottom } of groups) for (const inner of lanes.slice(0, lane))
      expect(inner.some(other => other.top <= bottom && other.bottom >= top && other.bottom - other.top <= bottom - top)).toBe(true);
  });
  for (const [line, groups] of at) for (const group of groups)
    expect(group.hub === line || group.ends.some(end => end.line === line)).toBe(true);
  for (const at of [0, 1, 400, 999, 2000]) expect(firstFrom(lanes[0], at)).toBe(lanes[0].filter(({ bottom }) => bottom < at).length);
});

it('places the jumps of a very long function at once', () => {
  const jumps = Object.fromEntries(Array.from({ length: 20_000 }, (_, i) => [i * 5, i % 3 ? i * 5 + 7 + '?' : Math.max(0, i * 5 - 90 - i % 400)]));
  const lines = listing(100_000, jumps);
  jumpLanes(lines);
  const began = process.cpuUsage();
  const { at } = jumpLanes(lines);
  const { user } = process.cpuUsage(began);
  expect(at.size).toBeGreaterThan(20_000);
  // in microseconds, and far above what it takes.
  expect(user).toBeLessThan(3_000_000);
});
