import { expect, it } from 'vitest';
import { formatField, textBlocks } from '../format';

it('writes every address of a report in hexadecimal, however wide', () => {
  expect(formatField('vaddr', '18446603336221200384')).toBe('0xffff800000001000');
  expect(formatField('vaddr', 4096)).toBe('0x0000000000001000');
  expect(formatField('sym_va', 4096, 32)).toBe('0x00001000');
  expect(formatField('haddr', '18446744073709551615')).toBe('—');
  expect(formatField('size', 2048)).toBe('2 KiB (2048)');
  expect(formatField('name', '4096')).toBe('4096');
  expect(formatField('flags', ['a', 'b'])).toBe('a, b');
  expect(formatField('pf', [{ value: 1 }])).toBe('1 items');
  expect(formatField('sha1', { hex: '0c9d482b' })).toBe('0c9d482b');
  expect(formatField('place', { name: 'a', vaddr: 4096 })).toBe('name: a, vaddr: 0x0000000000001000');
});

it('cuts text after a number of lines without losing any of it', () => {
  expect(textBlocks('a\nb\n\nc', 2)).toEqual(['a\nb\n', '\nc']);
  expect(textBlocks('a\nb\n', 2)).toEqual(['a\nb\n']);
  expect(textBlocks('a', 2)).toEqual(['a']);
  expect(textBlocks('', 2)).toEqual([]);
  const long = 'x\n'.repeat(100001);
  expect(textBlocks(long, 500)).toHaveLength(201);
  expect(textBlocks(long, 500).join('')).toBe(long);
});
