import { expect, test } from 'vitest';
import { runNow } from '@/lib/idle';
import type { RzFunction, RzSection, RzString } from '@/types/rizin';
import { byteNames, namesIn } from '../names';

const parts = {
  sections: [{ name: '.text', paddr: 0x40, size: 0x100 }, { name: '.bss', paddr: 0x140, size: 0 }] as RzSection[],
  functions: [{ name: 'sym.imp.puts', offset: 0x1080 }, { name: 'main', offset: 0x1040 }, { name: 'elsewhere', offset: 0x9000 }] as RzFunction[],
  strings: [{ paddr: 0x90, string: 'two\nlines' }, { paddr: 0x91, string: 'x'.repeat(200) }] as RzString[],
  bookmarks: [{ name: 'start', address: '0x1040' }],
  // the file is mapped at 0x1000.
  offsetOf: (address: number | string) => Number(address) < 0x2000 ? Number(address) - 0x1000 : null,
};

test('everything stands where it begins in the file, sections first', () => {
  const names = namesIn(runNow(byteNames(parts)), 0, 0x1000);
  expect(names.slice(0, 5)).toEqual([
    { at: 0x40, kind: 'section', name: '.text' },
    { at: 0x40, kind: 'function', name: 'main' },
    { at: 0x40, kind: 'bookmark', name: 'start' },
    { at: 0x80, kind: 'library', name: 'sym.imp.puts' },
    { at: 0x90, kind: 'string', name: 'two\\nlines' },
  ]);
  expect(names[5].name).toHaveLength(80);
  expect(names).toHaveLength(6);
});

test('a row has the names that begin in it', () => {
  const names = runNow(byteNames(parts));
  const found = (from: number, to: number) => namesIn(names, from, to).map(({ at }) => at);
  expect(found(0, 0x40)).toEqual([]);
  expect(found(0x40, 0x50)).toEqual([0x40, 0x40, 0x40]);
  expect(found(0x41, 0x90)).toEqual([0x80]);
  expect(found(0x90, 0x1000)).toEqual([0x90, 0x91]);
  expect(namesIn(new Map(), 0, 100)).toEqual([]);
});

test('names of a large program come in turns and are cleaned when they are shown', () => {
  const strings = Array.from({ length: 5000 }, (_, i) => ({ paddr: 5000 - i, string: i ? 'text ' + i : '\u202eevil' })) as RzString[];
  const work = byteNames({ ...parts, sections: [], functions: [], bookmarks: [], strings });
  let turns = 0;
  let step = work.next();
  for (; !step.done; step = work.next()) turns++;
  expect(turns).toBeGreaterThan(5);
  expect(namesIn(step.value, 1020, 1030).map(({ at }) => at)).toEqual([1020, 1021, 1022, 1023, 1024, 1025, 1026, 1027, 1028, 1029]);
  expect(namesIn(step.value, 5000, 5001)[0].name).toBe('\\u{202e}evil');
});
