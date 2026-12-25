import { expect, test } from 'vitest';
import { hexOf, parseOffset, pastedHex, rangeText, visibleCharacters } from '../text';

test('hex is taken from code, dumps and other tools', () => {
  for (const text of ['7f454c46', '7F 45 4C 46', '0x7f, 0x45, 0x4c, 0x46', '\\x7f\\x45\\x4c\\x46', '{ 0x7f, 0x45,\n 0x4c, 0x46 };', '7f-45-4c-46'])
    expect(hexOf(pastedHex(text)!)).toBe('7f454c46');
  for (const text of ['', '  ', '7f4', 'hello', '7f 45 zz']) expect(pastedHex(text)).toBeNull();
});

test('an offset is a number in the file or a step from here', () => {
  const at = (text: string) => parseOffset(text, 0x100, 0x1000);
  expect(['0x40', '64', '40h', '+0x10', '-16', ' 0xFFF ', '０ｘ４０'].map(at)).toEqual([64, 64, 64, 0x110, 0xf0, 0xfff, 64]);
  expect(['', 'main', '0x1000', '-0x101', '+0xf00', '1.5', 'ff'].map(at)).toEqual([null, null, null, null, null, null, null]);
});

test('characters without a shape are written out', () => {
  expect(visibleCharacters('a\tb\u202ec\u200b')).toBe('a\\tb\\u{202e}c\\u{200b}');
});

test('a range names its first and its last byte', () => {
  expect([rangeText(0x40, 0x41), rangeText(0x40, 0x42), rangeText(0, 4096)]).toEqual(['0x40', '0x40 to 0x41, 2 bytes', '0x0 to 0xfff, 4,096 bytes']);
});
