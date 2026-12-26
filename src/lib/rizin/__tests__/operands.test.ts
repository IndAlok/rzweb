import { expect, it } from 'vitest';
import type { RzDisasmLine, RzString } from '@/types/rizin';
import { lineText, quoted, stringsByAddress, type Known } from '../operands';

const line = (disasm: string, more: Partial<RzDisasmLine> = {}): RzDisasmLine =>
  ({ offset: 0x1000, size: 4, disasm, bytes: '', type: 'mov', refs: [], xrefs: [], flags: [], ...more });
const nothing: Known = { names: new Map(), strings: new Map() };
// the text with every hue and target written behind its part.
const shown = (item: RzDisasmLine, known = nothing) => {
  const { mnemonic, operands, notes, more } = lineText(item, known);
  const write = (tokens: typeof operands) => tokens.map(({ text, hue, to, kind }) =>
    hue || to !== undefined ? `<${text}|${[hue, to !== undefined && `${kind} ${to}`].filter(Boolean).join(' ')}>` : text).join('');
  return [write([mnemonic]), write(operands), write(notes), more].filter(Boolean).join(' / ');
};

it('gives numbers, sizes and signs their hues and leaves registers alone', () => {
  expect(shown(line('mov qword [rdi + 0x30], 0'))).toBe('mov / <qword |ink-3><[|ink-2>rdi <+ |ink-2><0x30|data><], |ink-2><0|data>');
  expect(shown(line('ldrsw x1, [x0, 8]!'))).toBe('ldrsw / x1<, [|ink-2>x0<, |ink-2><8|data><]!|ink-2>');
  expect(shown(line('stp x29, x30, [sp, -0x20]!'))).toContain('<, -|ink-2><0x20|data>');
  expect(shown(line('add.w r3, r3, #16'))).toBe('add.w / r3<, |ink-2>r3<, |ink-2><#16|data>');
  expect(shown(line('movq $0x10, %rax'))).toBe('movq / <$0x10|data><, |ink-2>%rax');
  expect(shown(line('lw $t9, 0x18($gp)'))).toBe('lw / $t9<, |ink-2><0x18|data><(|ink-2>$gp<)|ink-2>');
  expect(shown(line('ld1 {v0.16b}, [x1]'))).toBe('ld1 / <{|ink-2>v0.16b<}, [|ink-2>x1<]|ink-2>');
  expect(shown(line('mov eax, dword [var_18h]'))).toBe('mov / eax<, |ink-2><dword |ink-3><[|ink-2>var_18h<]|ink-2>');
  expect(shown(line('nop'))).toBe('nop');
});

it('follows the target of a jump and of a call', () => {
  expect(shown(line('jz 0xc878', { type: 'cjmp', jump: 0xc878, fail: 0x1004 }))).toBe('<jz|flow> / <0xc878|data jump 51320>');
  const names = new Map([[0x1139, 'sym.inc'], [0x1030, 'sym.imp.puts']]);
  expect(shown(line('call sym.inc', { type: 'call', jump: 0x1139 }), { ...nothing, names })).toBe('<call|flow> / <sym.inc|func call 4409>');
  expect(shown(line('call sym.imp.puts', { type: 'call', jump: 0x1030 }), { ...nothing, names })).toBe('<call|flow> / <sym.imp.puts|lib call 4144>');
  // without the list of functions the name alone says it.
  expect(shown(line('call sym.inc', { type: 'call', jump: 0x1139 }))).toBe('<call|flow> / <sym.inc|func call 4409>');
  expect(shown(line('ret', { type: 'ret' }))).toBe('<ret|flow>');
  expect(shown(line('notrack jmp rax', { type: 'rjmp' }))).toBe('<notrack jmp|flow> / rax');
});

it('takes the names of functions as they are', () => {
  const name = 'method.std::vector<int, a b>.push_back(int&&)';
  expect(shown(line(`call ${name}`, { type: 'call', jump: 0x20 }), { ...nothing, names: new Map([[0x20, name]]) }))
    .toBe(`<call|flow> / <${name}|func call 32>`);
  // a name inside of another one is not it.
  expect(shown(line('call sym.inc2', { type: 'call', jump: 0x20 }), { ...nothing, names: new Map([[0x20, 'sym.inc']]) }))
    .toBe('<call|flow> / <sym.inc2|func call 32>');
});

it('says the name in the file behind one that has lost signs, once for each function', () => {
  const known = { ...nothing, names: new Map([[0x20, 'sym.'], [0x30, 'sym.a_b']]), originals: new Map([[0x20, '計算\u202e'], [0x30, 'a b']]) };
  expect(shown(line('call sym.', { type: 'call', jump: 0x20, refs: [{ addr: 0x20, type: 'CALL' }] }), known)).toBe('<call|flow> / <sym.|func call 32> / “計算\\u202e”');
  expect(shown(line('lea rax, sym.a_b', { refs: [{ addr: 0x30, type: 'DATA' }, { addr: 0x20, type: 'DATA' }] }), known)).toContain(' / “a b”  “計算\\u202e”  ');
});

it('follows data by its name, its address or the only name in the line', () => {
  const ref = (addr: number) => ({ refs: [{ addr, type: 'DATA' }] });
  expect(shown(line('lea rdi, data.00001bf8', ref(0x1bf8)))).toBe('lea / rdi<, |ink-2><data.00001bf8|data DATA 7160>');
  expect(shown(line('lea rdi, [obj.names]', ref(0x404020)))).toBe('lea / rdi<, [|ink-2><obj.names|data DATA 4210720><]|ink-2>');
  expect(shown(line('call qword [reloc.puts]', { type: 'ucall', ...ref(0x3fd0) }))).toBe('<call|flow> / <qword |ink-3><[|ink-2><reloc.puts|ext DATA 16336><]|ink-2>');
  expect(shown(line('mov rax, qword [rbx]', ref(0x404020)))).toBe('mov / rax<, |ink-2><qword |ink-3><[|ink-2>rbx<]|ink-2> / <0x404020|DATA 4210720>');
  // one that jumps or goes on, where the name only says the first.
  expect(shown(line('jz case.default.0x20', { type: 'cjmp', jump: 0x30, fail: 0x1004 }))).toBe('<jz|flow> / <case.default.0x20|func jump 48>');
  // two names could be either.
  const two = line('add obj.a, obj.b', { refs: [{ addr: 1, type: 'DATA' }, { addr: 2, type: 'DATA' }] });
  expect(shown(two)).toBe('add / <obj.a|data><, |ink-2><obj.b|data> / <0x1|DATA 1>, <0x2|DATA 2>');
});

it('adds the string behind a reference and the character of a comparison', () => {
  const strings = stringsByAddress([{ vaddr: 0x2004, string: 'say "hi"\n' }, { string: 'without an address' }] as RzString[]);
  expect(shown(line('lea rdi, str.say_hi', { refs: [{ addr: 0x2004, type: 'DATA' }] }), { ...nothing, strings }))
    .toBe('lea / rdi<, |ink-2><str.say_hi|text DATA 8196> / <"say \\"hi\\"\\n"|text>');
  expect(shown(line('cmp byte [rdx], 0x31', { type: 'cmp' }))).toMatch(/ \/ <'1'\|text>$/);
  for (const other of ['cmp ecx, 0x7', 'cmp ecx, 0x7f', 'cmp ecx, 0x3131', 'cmp ecx, eax']) expect(lineText(line(other, { type: 'cmp' }), nothing).notes).toEqual([]);
  expect(quoted('x'.repeat(65))).toBe(`"${'x'.repeat(64)}…"`);
});

it('names where a jump goes on when that is not the next line', () => {
  expect(shown(line('jz 0x20', { type: 'cjmp', jump: 0x20, fail: 0x30 }))).toBe('<jz|flow> / <0x20|data jump 32> / else <0x30|fail 48>');
  const targets = [0x20, 0x30, 0x40, 0x50, 0x60, 0x70].map(addr => ({ addr, type: 'CODE' }));
  expect(shown(line('jmp rax', { type: 'rjmp', refs: targets })))
    .toBe('<jmp|flow> / rax / to <0x20|CODE 32>, <0x30|CODE 48>, <0x40|CODE 64>, <0x50|CODE 80> / 2');
});

it('reads data as rizin prints it', () => {
  const data = { type: 'data' };
  expect(shown(line('.string "a;\\" b" ; len=6', data))).toBe('<.string|ink-2> / <"a;\\" b"|text>< ; len=6|ink-3>');
  expect(shown(line('.dword 0x0000002a', data))).toBe('<.dword|ink-2> / <0x0000002a|data>');
  // a structure has a line for every member and no name in front.
  const text = '(struct pad padded)\n0x00404084 : at.x = 3\n0x00404088 : at.y = -4';
  const { mnemonic, operands } = lineText(line(text, data), nothing);
  expect([mnemonic.text, operands.map(token => token.text).join('')]).toEqual(['', text]);
  // the words of a dump mean nothing.
  const dump = 'hex length=1633 delta=0\n0x00001c4f  0028 ed01 0008  "main a';
  expect(lineText(line(dump, data), nothing).operands).toEqual([{ text: dump }]);
});

it('follows a pointer in data to what is behind it', () => {
  const pointer = line('.qword 0x0000000000402012 ; str.north', { type: 'data', refs: [{ addr: 0x402012, type: 'DATA' }] });
  expect(shown(pointer, { ...nothing, strings: new Map([[0x402012, 'north']]) }))
    .toBe('<.qword|ink-2> / <0x0000000000402012|data DATA 4202514> <; |ink-2><str.north|text> / <"north"|text>');
});

it('keeps the text of a hostile file on its line', () => {
  const { operands } = lineText(line('mov \u202ex\r\t<b>&\u0007'), nothing);
  expect(operands.map(token => token.text).join('')).toBe(String.raw`\u202ex\r <b>&\x07`);
  expect(lineText(line(''), nothing)).toEqual({ mnemonic: { text: '', hue: undefined }, operands: [], notes: [], more: 0 });
});

it('reads a line once', () => {
  const item = line('mov eax, 1');
  expect(lineText(item, nothing)).toBe(lineText(item, nothing));
  expect(lineText(item, { ...nothing })).not.toBe(lineText(item, nothing));
});
