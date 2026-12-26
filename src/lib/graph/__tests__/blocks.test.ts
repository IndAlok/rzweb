import { describe, expect, it } from 'vitest';
import type { BlockText } from '@/lib/rizin/flowGraph';
import type { GraphElements } from '@/lib/rizin/graphs';
import { readListing } from '@/lib/rizin/listing';
import { blocksOf, rowText, type BlockOptions } from '../blocks';

const [push, compare, jump, call, print, ret] = readListing({
  updatedAt: 0,
  disasm: {
    ops: [
      { offset: 0x1000, size: 1, disasm: 'push rbp', type: 'push' },
      { offset: 0x1001, size: 3, disasm: 'cmp edi, 0x70', type: 'cmp' },
      { offset: 0x1004, size: 2, disasm: 'jnz 0x1010', type: 'cjmp', jump: 0x1010, fail: 0x1006 },
      { offset: 0x1006, size: 5, disasm: 'call sym.check', type: 'call', jump: 0x2000 },
      { offset: 0x100b, size: 5, disasm: 'call sym.imp.puts', type: 'call', jump: 0x3000 },
      { offset: 0x1010, size: 1, disasm: 'ret', type: 'ret' },
    ],
  },
}).lines;
const names = new Map([[0x1000, 'sym.start'], [0x2000, 'sym.check'], [0x3000, 'sym.imp.puts']]);
const options: BlockOptions = { calls: false, text: true, addresses: true, known: { names, strings: new Map() } };
const graph = (nodes: GraphElements['nodes'], edges: GraphElements['edges'] = []): GraphElements =>
  ({ nodes, edges, source: 'agf', truncated: false, totals: { nodes: nodes.length, edges: edges.length } });
const node = (id: string, offset?: number, more = {}) => ({ id, label: id, offset, ...more });
const block = (text: Partial<BlockText>, change: Partial<BlockOptions> = {}, more = {}) =>
  blocksOf(graph([node('a', 0x1000, more)]), new Map([['a', { labels: [], rows: [], ...text }]]), { ...options, ...change })[0];

describe('the text of a block', () => {
  it('stands in columns with a remark behind it', () => {
    const { rows, address, name, width } = block({ rows: [{ line: push, remarks: [] }, { line: compare, remarks: ['arg1', "'p'"] }, { line: jump, remarks: [] }] });
    expect(rows.map(rowText)).toEqual(['1000  push   rbp', "1001  cmp    edi, 0x70  ; arg1, 'p'", '1004  jnz    0x1010']);
    expect([address, name]).toEqual(['1000', 'sym.start']);
    expect(width).toBeGreaterThanOrEqual(rowText(rows[1]).length);
    expect(rows[2].runs().map(({ hue }) => hue)).toEqual(['ink-3', 'flow', 'data']);
  });

  it('has the name in the file behind one that has lost signs, in its head and behind a call', () => {
    const known = { ...options.known, originals: new Map([[0x2000, 'größe']]) };
    const { rows, name, width } = block({ rows: [{ line: call, remarks: ['twice'] }], labels: ['here'] }, { known }, { original: '計算' });
    expect(name).toBe('sym.start “計算”, here');
    expect(rows.map(rowText)).toEqual(['1006  call   sym.check  ; twice, “größe”']);
    expect(width).toBeGreaterThanOrEqual(rowText(rows[0]).length);
    const [called] = blocksOf(graph([node('sym.', 0x1000, { original: '計算' })]), new Map(), { ...options, calls: true });
    expect([called.name, called.width]).toEqual(['sym. “計算”', 11]);
  });

  it('can do without addresses, and without all of its rows', () => {
    const rows = [{ line: push, remarks: [] }];
    expect(block({ rows }, { addresses: false }).rows.map(rowText)).toEqual(['push   rbp']);
    expect(block({ rows }, { text: false }).rows).toEqual([]);
  });

  it('is cut when it is too long, also in a name', () => {
    const { rows, width } = block({ rows: [{ line: push, remarks: ['x'.repeat(300)] }, { text: '; ' + 'y'.repeat(300) }] });
    expect(rows.map(row => rowText(row).length)).toEqual([80, 80]);
    expect(rows.every(row => rowText(row).endsWith('…'))).toBe(true);
    expect(width).toBe(80);
    const long = blocksOf(graph([node('a', 0x1000)]), new Map(), { ...options, known: { names: new Map([[0x1000, 'n'.repeat(300)]]), strings: new Map() } })[0];
    expect(long.name).toHaveLength(48);
  });

  it('has escapes for characters that nobody would see', () => {
    const { rows, width } = block({ rows: [{ line: push, remarks: ['a\nb\u0007'] }, { text: '; a\tb\u202e' }] });
    expect(rows.map(rowText)).toEqual(['1000  push   rbp  ; a\\nb\\x07', '; a b\\u202e']);
    expect(width).toBeGreaterThanOrEqual(rowText(rows[0]).length);
  });

  it('gives a wide letter two places, so nothing stands on top of it or leaves the block', () => {
    const { rows, width } = block({ rows: [{ line: push, remarks: ['漢字', 'arg1'] }] });
    expect(rowText(rows[0])).toBe('1000  push   rbp  ; 漢字, arg1');
    expect(rows[0].runs().slice(-3).map(({ at }) => at)).toEqual([20, 24, 26]);
    expect(width).toBeGreaterThanOrEqual(30);
    const long = block({ rows: [{ line: push, remarks: ['漢'.repeat(60)] }] });
    expect(rowText(long.rows[0])).toBe('1000  push   rbp  ; ' + '漢'.repeat(29) + '…');
    const named = blocksOf(graph([node('漢'.repeat(9))]), new Map(), { ...options, calls: true })[0];
    expect(named.width).toBe(18);
  });
});

describe('the head of a block', () => {
  it('names the cases of a switch that lead to it', () => {
    const [, second] = blocksOf(graph([node('a', 0x1000), node('b', 0x1010)], [
      { source: 'a', target: 'b', type: 'switch', label: 'case 1' }, { source: 'a', target: 'b', type: 'switch', label: 'case 2' },
    ]), new Map([['b', { labels: ['case 1', 'sym.end'], rows: [{ line: ret, remarks: [] }] }]]), options);
    expect(second.name).toBe('case 1, case 2, sym.end');
  });

  it('has the name when there is no address', () => {
    expect(blocksOf(graph([node('nowhere')]), new Map(), options)[0]).toMatchObject({ address: 'nowhere', name: '' });
  });
});

describe('the colour of a block from afar', () => {
  const hueOf = (rows: BlockText['rows'], edges: GraphElements['edges'] = [{ source: 'b', target: 'a' }], strings = new Map<number, string>()) =>
    blocksOf(graph([node('a', 0x1000), node('b', 0x1010)], edges), new Map([['b', { labels: [], rows }]]), { ...options, known: { names, strings } })[1].hue;
  it('says whether it calls, uses a library or leaves the function', () => {
    expect(hueOf([{ line: print, remarks: [] }])).toBe('lib');
    expect(hueOf([{ line: print, remarks: [] }, { line: call, remarks: [] }])).toBe('func');
    expect(hueOf([{ line: push, remarks: [] }])).toBeUndefined();
    expect(hueOf([{ line: ret, remarks: [] }], [])).toBe('flow');
  });

  it('marks a block outside of the function', () => {
    const out = block({}, {}, { external: true });
    expect(out.hue).toBe('ext');
    expect(out.rows.map(rowText)).toEqual(['outside the function']);
  });
});

it('gives a graph of calls one line for each function', () => {
  const blocks = blocksOf(graph([node('sym.main', 0x1000, { expandable: true }), node('sym.imp.puts', 0x3000), node('', 0x4000)]), new Map(), { ...options, calls: true });
  expect(blocks.map(({ name, hue, rows, address }) => [name, hue, rows.length, address])).toEqual([['sym.main +', 'func', 0, ''], ['sym.imp.puts', 'lib', 0, ''], ['<unnamed>', 'func', 0, '']]);
});
