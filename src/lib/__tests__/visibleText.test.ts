import { expect, it } from 'vitest';
import { cutText, decidedText, escape, hiddenIn, hiddenSign, placesOf, turnsLine, visibleLine, visibleLines, visibleParts, visibleText } from '../visibleText';

it.each([
  ['line\nbreak\ttab\r\0nul', String.raw`line\nbreak\ttab\r\0nul`],
  ['\x1b[31mred\x07', String.raw`\x1b[31mred\x07`],
  ['\u202eabc\u202c', String.raw`\u202eabc\u202c`],
  ['\ud800 half', String.raw`\ud800 half`],
  ['\u{e0061}', String.raw`\u{e0061}`],
  ['a\ue000\u0378', String.raw`a\ue000\u0378`],
  ['   ', String.raw`\x20\x20\x20`],
])('writes what nobody would see as an escape', (text, shown) => {
  expect(visibleText(text)).toBe(shown);
});

it.each(['', 'two words', '漢字 العربية', '\u{1f600}', 'e\u0301', '<b>&amp;', String.raw`C:\new`])('leaves %j as it is', text => {
  expect(visibleText(text)).toBe(text);
});

it('tells the escapes from the text', () => {
  expect(visibleParts('\u{1f6b2}\0\u{1f6b2}\udeb2')).toEqual(['\u{1f6b2}', String.raw`\0`, '\u{1f6b2}', String.raw`\udeb2`, '']);
  expect(visibleParts('a\x1b\x1bb')).toEqual(['a', String.raw`\x1b\x1b`, 'b']);
});

it('takes the tabs of a line for space, and leaves an empty one empty', () => {
  expect([visibleLine('mov\teax, \x07'), visibleLine(' \t '), visibleLine('')]).toEqual([String.raw`mov eax, \x07`, '', '']);
});

it('keeps the lines of a message', () => {
  expect(visibleLines('one\r\n\ntwo \u202e')).toBe('one\n\ntwo ' + String.raw`\u202e`);
});

it('cuts a text to its places, where a wide letter takes two', () => {
  expect(['mov', '\u6f22\u5b57', 'a\u{1f600}', '\u{1d400}'].map(placesOf)).toEqual([3, 4, 3, 1]);
  expect(cutText('\u6f22\u5b57\u6f22', 6)).toBe('\u6f22\u5b57\u6f22');
  expect([5, 4, 3].map(most => cutText('\u6f22\u5b57\u6f22', most))).toEqual(['\u6f22\u5b57\u2026', '\u6f22\u2026', '\u6f22\u2026']);
});

it.each([['\u05e9\u05dc\u05d5\u05dd', true], ['\u0627\u0628', true], ['\u{1e900}', true], ['caf\u00e9 \u6f22 \u{1f600}', false]])('knows whether %j is read from right to left', (text, turned) => {
  expect(turnsLine(text)).toBe(turned);
});

it('counts the empty lines that would push the end of a question out of sight', () => {
  expect(decidedText('pd 1' + '\n \t'.repeat(200) + '\nwx 90')).toBe('pd 1\n[200 empty lines]\nwx 90');
  expect(decidedText('one\n\n\ntwo')).toBe('one\n\n\ntwo');
});

it('says what a field for text does not show, and where', () => {
  expect(hiddenIn('int main(void);\n\n   \n\treturn;\r\n')).toBe('');
  expect(hiddenIn('gnp\u202eexe.')).toBe('\\u202e');
  expect(hiddenIn('int a;\nint\u200b b\u202e;\n')).toBe('\\u200b \\u202e in line 2');
  expect(hiddenIn('a\u200b\n'.repeat(8))).toMatch(/ in line 5 and in 3 more lines$/);
});

it('an editor shows each hidden sign alone, and leaves tabs and whole pairs as they are', () => {
  const found = Array.from('\t\u{1f600}a\u202e\u200bمرحبا'.matchAll(hiddenSign), ([, sign]) => sign && escape(sign));
  expect(found).toEqual([undefined, '\\u202e', '\\u200b']);
});
