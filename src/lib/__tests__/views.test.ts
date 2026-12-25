import { expect, test } from 'vitest';
import { firstView, VIEWS, viewsOf } from '../views';

const known = { overview: { core: { format: 'elf64' }, bin: { arch: 'x86' } } };
const unknown = { overview: { core: { format: 'any' } } };

test('a file opens with its code, and with its bytes when rizin knows no format', () => {
  expect(firstView('file', known, false)).toBe('disasm');
  expect(firstView('file', unknown, false)).toBe('hex');
  expect(firstView('file', null, false)).toBe('hex');
});

test('raw bytes with a processor are code', () => {
  expect(firstView('file', unknown, true)).toBe('disasm');
});

test('a view from the settings goes first', () => {
  for (const { id } of VIEWS) expect(firstView(id, known, false)).toBe(id);
  // from an older or a damaged store.
  expect(firstView('gone' as never, known, false)).toBe('disasm');
});

test('an engine without a decompiler says so in the name of the view', () => {
  expect(viewsOf(true).find(({ id }) => id === 'decompiler')).toMatchObject({ title: 'Decompiler', alias: 'Pseudo-disassembly' });
  expect(viewsOf(false).find(({ id }) => id === 'decompiler')).toMatchObject({ title: 'Pseudo-disassembly', alias: 'Decompiler' });
});
