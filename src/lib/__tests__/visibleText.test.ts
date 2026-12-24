import { expect, it } from 'vitest';
import { visibleParts, visibleText } from '../visibleText';

it.each([
  ['line\nbreak\ttab\r\0nul', String.raw`line\nbreak\ttab\r\0nul`],
  ['\x1b[31mred\x07', String.raw`\x1b[31mred\x07`],
  ['\u202eabc\u202c', String.raw`\u202eabc\u202c`],
  ['\ud800 half', String.raw`\ud800 half`],
  ['\u{e0061}', String.raw`\u{e0061}`],
  ['   ', String.raw`\x20\x20\x20`],
])('writes what nobody would see as an escape', (text, shown) => {
  expect(visibleText(text)).toBe(shown);
});

it.each(['', 'two words', '漢字 العربية', '\u{1f600}', 'e\u0301', '<b>&amp;', String.raw`C:\new`])('leaves %j as it is', text => {
  expect(visibleText(text)).toBe(text);
});

it('tells the escapes from the text', () => {
  expect(visibleParts('a\x1b\x1bb')).toEqual(['a', String.raw`\x1b\x1b`, 'b']);
});
