import { afterEach, expect, it, vi } from 'vitest';
import type { TargetFacts } from '../../../mcp/src/targetFacts';
import { codeSize, memoryNote } from '../deviceMemory';

const MiB = 2 ** 20;
const device = (deviceMemory?: number, touch = false) => {
  vi.stubGlobal('navigator', { deviceMemory });
  vi.stubGlobal('matchMedia', () => ({ matches: touch }));
};
const program = { size: 12.7 * MiB, code: 10.2 * MiB, depth: 2 };
afterEach(() => vi.unstubAllGlobals());

it('warns where a program with its analysis takes more than half of the memory', () => {
  device(2);
  expect(memoryNote(program)).toBe('This needs about 1.2 GiB of memory, and this device has 2 GiB. The browser may close the page. You can choose a smaller analysis depth, or use a computer with more memory.');
  expect(memoryNote({ ...program, depth: 1 })).toBeNull();
  expect(memoryNote({ size: 16384, code: 4096, depth: 3 })).toBeNull();
  device(4);
  expect(memoryNote(program)).toBeNull();
});

it('counts the files that are open already', () => {
  device(4);
  expect(memoryNote(program, [program, program])).toMatch(/^With the other open files, this needs about 2\.\d GiB of memory, and this device has 4 GiB\. .* You can close another file, or choose/);
});

it('takes a phone for a small device where the browser says nothing, and a computer for a large one', () => {
  const large = { size: 30 * MiB, code: 15 * MiB, depth: 2 };
  device(undefined, true);
  expect(memoryNote(large)).toContain('which can be too much for a phone or tablet');
  device();
  expect(memoryNote(large)).toBeNull();
});

it('knows what the engine can hold on any device', () => {
  device(32);
  expect(memoryNote({ size: 60 * MiB, code: 30 * MiB, depth: 2 })).toMatch(/^Rizin can use 2 GiB of memory in a browser, and this analysis may need more\./);
  expect(memoryNote({ size: 60 * MiB, code: 30 * MiB, depth: 1 })).toBeNull();
  // the bytes of a large file stay on the disk.
  expect(memoryNote({ size: 5000 * MiB, code: 0, depth: 0 })).toBeNull();
});

it('counts the parts that can run', () => {
  const maps = [['0x1000', '0x1fff', 'r--'], ['0x2000', '0x2fff', 'r-x'], ['0xffffffff80000000', '0xffffffff800001ff', 'rwx']]
    .map(([from, to, permissions]) => ({ from, to, permissions, name: '' }));
  expect(codeSize(100000, { maps } as unknown as TargetFacts)).toBe(0x1200);
  expect(codeSize(1000, { maps } as unknown as TargetFacts)).toBe(1000);
  expect(codeSize(1000)).toBe(500);
});
