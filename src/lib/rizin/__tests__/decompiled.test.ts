import { expect, it } from 'vitest';
import { codeTokens, functionWords, labelLines, markFound, wordsOf, type CodeNames } from '../decompiled';

const names = new Map([[0x1139, 'sym.inc'], [0x1030, 'sym.imp.puts'], [0x3300, 'fcn.00003300'], [0x1200, 'dbg.Shape::area']]);
const lines = ['int main () {', '  if (x > 0x10) goto label_1;', '  label_1:', '  default:', '}'];
const c: CodeNames = { ...functionWords(names), labels: labelLines(lines), places: new Set([0x1139, 0x1150]), assembly: false };
const shown = (text: string, known = c) => codeTokens(text, known).map(({ text: piece, hue, to, line }) =>
  hue || to !== undefined ? `<${piece}|${[hue, to ?? (line !== undefined && 'line ' + line)].filter(Boolean).join(' ')}>` : piece).join('');

it('gives words, numbers, texts and comments their hues', () => {
  expect(shown('  return x + 42; // "why" 7')).toBe('  <return|ink-2> x + <42|data>; <// "why" 7|ink-3>');
  expect(shown("if (c == 'a' && *s == \"a;\\\"b\") {")).toBe('<if|ink-2> (c == <\'a\'|text> && *s == <"a;\\"b"|text>) {');
  expect(shown('/* all of it')).toBe('</* all of it|ink-3>');
  // a sign that opens nothing.
  expect(shown("it's 1.5")).toBe("it's <1.5|data>");
  expect(shown('x2 = 0x10zz')).toBe('x2 = 0x10zz');
});

it('leads to functions, labels and places', () => {
  expect(shown('  inc (3);')).toBe('  <inc|func 4409> (<3|data>);');
  expect(shown('fcn_00003300 (a); puts(b);')).toBe('<fcn_00003300|func 13056> (a); <puts|func 4144>(b);');
  expect(shown('Shape_area (this)')).toBe('<Shape_area|func 4608> (this)');
  // a variable of the same name.
  expect(shown('inc = 3;')).toBe('inc = <3|data>;');
  expect(shown('sym.imp.puts')).toBe('<sym.imp.puts|lib 4144>');
  expect(shown('goto label_1;')).toBe('<goto|ink-2> <label_1|func line 2>;');
  expect(shown('goto loc_0x1150; y = 0x1151;')).toBe('<goto|ink-2> <loc_0x1150|func 4432>; y = <0x1151|data>;');
  expect(shown('__asm ("jz 0x1150"); x = "0x1151";')).toBe('__asm (<"jz |text><0x1150|data 4432><"|text>); x = <"0x1151"|text>;');
  // the name of a place that has none.
  expect(shown('x = data.00001bf8 + data_1c00; loc.00001150')).toBe('x = <data.00001bf8|data 7160> + <data_1c00|data 7168>; <loc.00001150|func 4432>');
  expect(shown('goto case.default.0x1150;')).toBe('<goto|ink-2> case.default.0x1150;');
  expect(labelLines(lines)).toEqual(new Map([['label_1', 2]]));
});

it('reads a semicolon in assembly as a comment', () => {
  const assembly = { ...c, assembly: true };
  expect(shown("var = byte [rdx] - 0x31   ; '1' ; arg3", assembly)).toBe("var = byte [rdx] - <0x31|data>   <; |ink-3><'1'|text>< ; arg3|ink-3>");
  expect(shown('jz 0x1150 ; 0x1150', assembly)).toBe('jz <0x1150|data 4432> <; |ink-3><0x1150|data 4432>');
  expect(shown('rdx = qword rip+0xd832 ; 0x1a260', assembly)).toBe('rdx = qword rip+<0xd832|data> <; |ink-3><0x1a260|ink-3 107104>');
  expect(shown('xmm1 = qword [0x1ed08] ; [0x1ed0c:8]=0x1a2e0', assembly)).toBe('xmm1 = qword [<0x1ed08|data>] <; [|ink-3><0x1ed0c|ink-3 126220><:8]=0x1a2e0|ink-3>');
  // the number of the instruction again.
  expect(shown('eax = 0x0c ; 0xc', assembly)).toBe('eax = <0x0c|data> <; 0xc|ink-3>');
  expect(shown('return;')).toBe('<return|ink-2>;');
});

it('names what a line can rename: no comments, texts, numbers and places', () => {
  const words = (text: string, how = c) => wordsOf(codeTokens(text, how));
  expect(words('int32_t var_ch = arg1 + var_ch; // var_10h')).toEqual(['int32_t', 'var_ch', 'arg1']);
  expect(words('puts ("var_ch"); goto label; 0x1139')).not.toContain('var_ch');
  expect(words('dword [var_ch] = edi ; var_10h', { ...c, assembly: true })).toEqual(['dword', 'var_ch', 'edi']);
  expect(words('/* var_ch */')).toEqual([]);
});

it('marks what was searched, also over several parts', () => {
  const marks = (text: string, term: string) => markFound(codeTokens(text, c), term).map(({ text: piece, found }) => found ? `[${piece}]` : piece).join('|');
  expect(marks('return RETURNED;', 'return')).toBe('[return]| |[RETURN]|ED;');
  expect(marks('x = 42;', '= 4')).toBe('x |[= ]|[4]|2|;');
  expect(marks('x = 42;', 'y')).toBe('x = |42|;');
  expect(marks('x = 42;', '')).toBe('x = |42|;');
  // the parts keep where they lead.
  expect(markFound(codeTokens('inc (3)', c), 'n')).toMatchObject([{ text: 'i', to: 0x1139 }, { text: 'n', to: 0x1139, found: true }, { text: 'c', to: 0x1139 }, {}, {}, {}]);
});

it('takes hostile text apart in a moment', () => {
  const start = performance.now();
  for (const text of ['"'.repeat(20000), "'".repeat(20000), '/*'.repeat(10000), 'a.'.repeat(10000), '\\'.repeat(20000), ';' + ' 0x1'.repeat(20000)]) {
    expect(codeTokens(text, c).map(({ text: piece }) => piece).join('')).toBe(text);
  }
  expect(performance.now() - start).toBeLessThan(2000);
});
