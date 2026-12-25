import { expect, it } from 'vitest';
import { blockText, readFlowGraph } from '../flowGraph';
import { readListing } from '../listing';

const ops = [
  { offset: 0x1000, size: 1, disasm: 'push rbp', type: 'push' },
  { offset: 0x1001, size: 3, disasm: 'cmp edi, 0x70', type: 'cmp' },
  { offset: 0x1004, size: 2, disasm: 'jnz 0x1010', type: 'cjmp', jump: 0x1010, fail: 0x1006 },
  { offset: 0x1010, size: 1, disasm: 'ret', type: 'ret' },
];
const all = readListing({ disasm: { ops }, updatedAt: 0 }).lines;
const lines = new Map(all.map(line => [line.offset, line]));
const [push, compare, jump, ret] = all;

it('gives every instruction of a block its address and the remarks above it', () => {
  const body = '  ; CALL XREF from main @ 0x900\n  ;-- sym.check:\nsym.check(int64_t arg1);\n; arg int64_t arg1 @ rdi\npush rbp\n; arg1\n; \'p\'\ncmp edi, 0x70\n;-- switch\njnz 0x1010\n';
  expect(blockText(body, [push, compare, jump], lines)).toEqual({
    labels: ['sym.check'],
    rows: [
      { text: '; CALL XREF from main @ 0x900' },
      { text: 'sym.check(int64_t arg1);' },
      { text: '; arg int64_t arg1 @ rdi' },
      { line: push, remarks: [] },
      { line: compare, remarks: ['arg1', "'p'"] },
      { line: jump, remarks: ['switch'] },
    ],
  });
});

it('leaves out the jumps that are edges of the graph', () => {
  const body = '; CODE XREFS from sym.check @ 0x1001, 0x1004\n; CODE XREF from sym.other @ 0x5000\n; DATA XREF from sym.check @ 0x1001\n;-- case 5:; from 0x1004\nret\n';
  expect(blockText(body, [ret], lines)).toEqual({
    labels: ['case 5'],
    rows: [{ text: '; CODE XREF from sym.other @ 0x5000' }, { text: '; DATA XREF from sym.check @ 0x1001' }, { line: ret, remarks: [] }],
  });
});

it('shows the text alone when it holds other instructions than the listing', () => {
  expect(blockText('push rbp\n▸ ret\n', [push, compare, jump], lines)).toEqual({ labels: [], rows: [{ text: 'push rbp' }, { text: 'ret' }] });
  expect(blockText('push rbp\n; the end\n', [], lines)).toEqual({ labels: [], rows: [{ text: 'push rbp' }, { text: '; the end' }] });
  expect(blockText('', [], lines)).toEqual({ labels: [], rows: [] });
});

it('keeps a remark that no instruction follows', () => {
  expect(blockText('ret\n; not reached\n', [ret], lines).rows).toEqual([{ line: ret, remarks: [] }, { text: '; not reached' }]);
});

it('takes the instructions of each block from the listing of the function', () => {
  const graph = readFlowGraph({
    updatedAt: 0, disasm: { ops },
    graph: { nodes: [{ id: 0, offset: 0x1000, body: 'push rbp\ncmp edi, 0x70\njnz 0x1010\n' }, { id: 1, offset: 0x1010, body: 'ret\n' }] },
    blocks: [{ addr: 0x1000, size: 6, jump: 0x1010, fail: 0x1006 }, { addr: 0x1010, size: 1 }],
  });
  const starts = (id: string) => graph.texts.get(id)?.rows.map(({ line }) => line?.offset);
  expect(starts('0')).toEqual([0x1000, 0x1001, 0x1004]);
  expect(starts('1')).toEqual([0x1010]);
  // the jump out of the function has a block without text.
  expect(graph.nodes.at(-1)).toMatchObject({ offset: 0x1006, external: true });
  expect(starts(graph.nodes.at(-1)!.id)).toEqual([]);
});

it('reads addresses above 2^53', () => {
  const at = '18446744073709486080';
  const graph = readFlowGraph({
    updatedAt: 0, disasm: { ops: [{ offset: at, size: 1, disasm: 'ret', type: 'ret' }] },
    graph: { nodes: [{ id: 0, offset: at, body: 'ret\n' }] }, blocks: [{ addr: at, size: 1 }],
  });
  expect(graph.texts.get('0')?.rows[0].line?.disasm).toBe('ret');
});
