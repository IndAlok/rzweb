import { expect, it } from 'vitest';
import { visibleText } from '@/lib/visibleText';
import type { RzDisasmLine, RzFunction } from '@/types/rizin';
import type { SourceLine } from '../../../../mcp/src/sourceLines';
import type { Address } from '../analysisModel';
import { columnsFor, factsOf, fitting, holdsNote, lineAt, listingRows, mnemonicOf, MOST_LINES, referenceGroups, signatureOf, widestText } from '../listingRows';

const line = (offset: Address, more: Partial<RzDisasmLine> = {}): RzDisasmLine =>
  ({ offset, size: 1, disasm: 'nop', bytes: '90', type: 'nop', refs: [], xrefs: [], flags: [], ...more });
const fn = (offset: Address, more: Partial<RzFunction> = {}) =>
  ({ offset, name: 'sym.f' + offset, size: 40, realsz: 30, nbbs: 2, signature: `sym.f${offset}();`, ...more }) as RzFunction;
const known = (...functions: RzFunction[]) => new Map(functions.map(item => [item.offset, item]));

it('gives a function, its signature, its labels and the references rows of their own', () => {
  const lines = [
    line(16, { fn: 16, flags: ['sym.f16', 'entry0'], xrefs: [{ addr: 99, type: 'CALL' }] }),
    line(17, { fn: 16 }),
    line(18, { fn: 16, xrefs: [{ addr: 17, type: 'CODE' }] }),
    line(19, { fn: null }),
    line(20, { fn: 32 }),
    line(32, { fn: 32, flags: ['sym.f32'] }),
  ];
  const rows = listingRows(lines, known(fn(16, { signature: 'int sym.f16(int64_t arg1);' }), fn(32)));
  expect([...rows.above]).toEqual([
    [0, {
      head: { address: 16, name: 'sym.f16', continues: false, facts: '30 bytes, 2 blocks, called from 1 place' },
      signature: 'int sym.f16(int64_t arg1)', labels: ['entry0'], from: [{ addr: 99, type: 'CALL' }],
    }],
    [2, { from: [{ addr: 17, type: 'CODE' }] }],
    [3, { gap: true, head: { address: null, name: '', continues: false, facts: '' } }],
    [4, { gap: true, head: { address: 32, name: 'sym.f32', continues: true, facts: '' } }],
    [5, { labels: ['sym.f32'] }],
  ]);
  expect([...rows.lead]).toEqual([4, 0, 1, 2, 2, 1]);
  expect([...rows.starts]).toEqual([0, 5, 6, 8, 11, 14, 16]);
  expect(Array.from({ length: 17 }, (_, row) => lineAt(rows, row))).toEqual([0, 0, 0, 0, 0, 1, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5]);
});

it('names the source line above the instruction where it changes', () => {
  const lines = [line(16, { fn: 16 }), line(17, { fn: 16 }), line(18, { fn: 16, flags: ['again'] }), line(18, { fn: 16 }), line(19, { fn: 16 })];
  const at = (row: number) => ({ file: '/build/src/main\u202ec', line: row });
  const starts = new Map<Address, SourceLine>([[16, at(3)], [17, at(3)], [18, at(4)], [19, at(4)]]);
  const rows = listingRows(lines, known(fn(16)), { starts, name: path => path.slice(7) });
  expect(rows.above.get(0)).toMatchObject({ source: { text: visibleText('src/main\u202ec:3'), at: at(3) } });
  expect(rows.above.get(2)).toEqual({ labels: ['again'], source: { text: visibleText('src/main\u202ec:4'), at: at(4) } });
  expect([...rows.lead]).toEqual([2, 0, 2, 0, 0]);
  expect([...rows.starts]).toEqual([0, 3, 4, 7, 8, 9]);
  expect(listingRows(lines, known(fn(16)), { starts: undefined, name: path => path })).toEqual(listingRows(lines, known(fn(16))));
});

it('shows a function without a name by its address', () => {
  const { above } = listingRows([line(16, { fn: 16 }), line(17, { fn: 40 })], known(fn(16, { name: '' })));
  expect([above.get(0)!.head!.name, above.get(1)!.head!.name]).toEqual(['0x10', '0x28']);
  expect(listingRows([], known())).toEqual({ starts: new Uint32Array(1), lead: new Uint8Array(0), above: new Map() });
});

it('counts the lines of comments and structures, up to a limit', () => {
  const { starts } = listingRows([
    line(1, { comment: 'one\ntwo\nthree' }), line(2, { comment: '' }), line(3, { type: 'data', disasm: '(struct)\na\nb\nc', comment: 'one' }),
    line(4, { comment: '\n'.repeat(8000) }),
  ], known());
  expect([...starts]).toEqual([0, 3, 4, 8, 8 + MOST_LINES]);
});

it('says how large a function is and leaves out what rizin does not know', () => {
  const calls = Array.from({ length: 1234 }, (_, addr) => ({ addr, type: 'CALL' }));
  expect(factsOf(fn(1, { realsz: 1, nbbs: 1 }), [...calls, { addr: 7, type: 'CODE' }, { addr: 8, type: 'DATA' }])).toBe('1 byte, 1 block, called from 1,234 places');
  expect(factsOf(fn(1, { realsz: 0, nbbs: 0 }), [])).toBe('40 bytes');
  expect(signatureOf(fn(1))).toBe('');
  expect(signatureOf(fn(1, { signature: 'void main(void);\n' }))).toBe('void main(void)');
  expect(signatureOf(fn(1, { signature: undefined }))).toBe('');
});

it('takes the width of the columns from the first page of the code', () => {
  const show = { address: true, bytes: true, phone: false };
  const short = [line(0x1139, { bytes: '55', disasm: 'push rbp' })];
  expect(columnsFor(short, 200, show)).toEqual({ address: 10, bytes: 10, mnemonic: 8, arrows: true });
  const wide = [line('18446603336221200384', { bytes: '48c7473000000000', disasm: 'vpbroadcastb ymm0, xmm1' })];
  expect(columnsFor(wide, 200, show)).toEqual({ address: 18, bytes: 18, mnemonic: 13, arrows: true });
  // the rest of a long function moves nothing.
  const page = Array.from({ length: 64 }, (_, i) => line(i));
  expect(columnsFor([...page, ...wide], 200, show)).toEqual(columnsFor(page, 200, show));
  expect(columnsFor([line(1, { type: 'data', bytes: '00'.repeat(64), disasm: '.string "x"' })], 200, show).bytes).toBe(10);
  expect(columnsFor([line(1, { disasm: 'lock cmpxchg dword [rax], ecx' })], 200, show).mnemonic).toBe(8);
});

it('drops the bytes first, then the arrows', () => {
  const lines = [line(1, { bytes: '4889e54889' })];
  const show = { address: true, bytes: true, phone: false };
  const seen: string[] = [];
  for (let room = 120; room > 0; room--) {
    const { bytes, arrows } = columnsFor(lines, room, show);
    const now = [bytes && 'bytes', arrows && 'arrows'].filter(Boolean).join(' ');
    if (seen[seen.length - 1] !== now) seen.push(now);
  }
  expect(seen).toEqual(['bytes arrows', 'arrows', '']);
  expect(columnsFor(lines, 200, { ...show, bytes: false })).toMatchObject({ bytes: 0, arrows: true });
  expect(columnsFor(lines, 200, { ...show, address: false }).address).toBe(0);
  // a phone has no bytes and no arrows, and eight digits at most.
  expect(columnsFor([line('18446603336221200384')], 48, { ...show, phone: true })).toEqual({ address: 10, bytes: 0, mnemonic: 8, arrows: false });
});

it('shows a note as long as it says something', () => {
  // a short one whole, of a long one the start.
  expect([holdsNote(5, 5), holdsNote(4, 5)]).toEqual([true, false]);
  expect([holdsNote(12, 300), holdsNote(11, 300)]).toEqual([true, false]);
});

it('finds the widest text behind the mnemonics', () => {
  const lines = [line(1, { disasm: 'ret' }), line(2, { disasm: 'lea rdi, [0x10]', refs: [{ addr: 16, type: 'DATA' }], comment: 'a note\nof two lines, the second is longer' })];
  expect(widestText([], null)).toBe(0);
  expect(widestText(lines, null)).toBe(' rdi, [0x10]'.length);
  const strings = new Map([[16, 'x'.repeat(500)]]);
  expect(widestText(lines, strings)).toBe(' rdi, [0x10]'.length + 'of two lines, the second is longer'.length + 4 + 70);
  expect(widestText([line(1, { disasm: '.string "' + 'x'.repeat(900) })], null)).toBe(240);
  expect(widestText([line(1, { disasm: '(struct p)\n0x10 : p.x = 3' })], null)).toBeGreaterThanOrEqual('0x10 : p.x = 3'.length - 7);
});

it('keeps the prefix of an instruction with its name', () => {
  expect(['notrack jmp rax', 'rep movsq qword [rdi], qword [rsi]', 'repne scasb', 'lock xadd', 'ret', 'replace x', '', 'bnd'].map(mnemonicOf))
    .toEqual(['notrack jmp', 'rep movsq', 'repne scasb', 'lock xadd', 'ret', 'replace', '', 'bnd']);
});

it('shows as many references as fit and counts the rest', () => {
  expect(fitting(['0x1139', '0x1145'], 14)).toBe(2);
  expect(fitting(['0x1139', '0x1145'], 13)).toBe(1);
  const four = ['0x1139', '0x1145', '0x1150', '0x1157'];
  expect([30, 29, 25, 24].map(room => fitting(four, room))).toEqual([4, 2, 2, 1]);
  expect(fitting(['a very long name'], 4)).toBe(1);
  expect(fitting([], 4)).toBe(0);
  const references = [{ addr: 1, type: 'DATA' }, { addr: 2, type: 'CODE' }, { addr: 3, type: 'CALL' }, { addr: 4, type: 'CODE' }];
  expect(referenceGroups(references, 80)).toEqual({ more: 0, groups: [
    { words: 'from', references: [references[1], references[3]] },
    { words: 'called from', references: [references[2]] },
    { words: 'used at', references: [references[0]] },
  ] });
  expect(referenceGroups(references, 26)).toEqual({ more: 2, groups: [{ words: 'from', references: [references[1], references[3]] }] });
  expect(referenceGroups(references, 1)).toEqual({ more: 3, groups: [{ words: 'from', references: [references[1]] }] });
});

it('lays out a very long function at once', () => {
  const lines = Array.from({ length: 100_000 }, (_, i) => line(i, { fn: 0, disasm: 'mov rax, qword [rbp - 0x10]', xrefs: i % 5 ? [] : [{ addr: i, type: 'CODE' }] }));
  listingRows(lines, known(fn(0)));
  const began = process.cpuUsage();
  const rows = listingRows(lines, known(fn(0)));
  const { user } = process.cpuUsage(began);
  expect(rows.starts[100_000]).toBe(120_001);
  // in microseconds, and far above what it takes.
  expect(user).toBeLessThan(3_000_000);
});
