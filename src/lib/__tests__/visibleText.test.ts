import { expect, it } from 'vitest';
import { turnsLine, visibleLine, visibleLines, visibleParts, visibleText } from '../visibleText';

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

it('takes the tabs of a line for space, and leaves an empty one empty', () => {
  expect([visibleLine('mov\teax, \x07'), visibleLine(' \t '), visibleLine('')]).toEqual([String.raw`mov eax, \x07`, '', '']);
});

it('keeps the lines of a message', () => {
  expect(visibleLines('one\r\n\ntwo \u202e')).toBe('one\n\ntwo ' + String.raw`\u202e`);
});

it.each([['\u05e9\u05dc\u05d5\u05dd', true], ['\u0627\u0628', true], ['\u{1e900}', true], ['caf\u00e9 \u6f22 \u{1f600}', false]])('knows whether %j is read from right to left', (text, turned) => {
  expect(turnsLine(text)).toBe(turned);
});
