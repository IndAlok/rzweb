import { describe, expect, it } from 'vitest';
import agc from '../__fixtures__/agc-hello.json';
import agf from '../__fixtures__/agf-hello.json';
import aflj from '../__fixtures__/aflj-mini.json';
import { buildCallGraphFromAgc, buildCallGraphFromFunctions, buildCfgElements, cutGraph, graphSelection, nameCallTargets, withOutsideCalls, withSwitchDefaults, withUnresolvedJumps } from '../graphs';
import { OutputTooLarge } from '../../../../mcp/src/command';
import { chooseGraph, graphShare } from '../graphIndex';

describe('graph parsers', () => {
  it('builds a CFG from official agf json', () => {
    const graph = buildCfgElements(agf);
    expect(graph.source).toBe('agf');
    expect(graph.nodes.map((n) => n.id)).toEqual(['0', '1', '2']);
    expect(graph.edges).toEqual([
      { source: '0', target: '1' },
      { source: '0', target: '2' },
      { source: '2', target: '1' },
    ]);
    expect(graph.truncated).toBe(false);
  });

  it('truncates oversized CFGs', () => {
    const huge = {
      nodes: Array.from({ length: 250 }, (_, i) => ({ id: i, title: `b${i}`, offset: i * 16, out_nodes: [] })),
    };
    const graph = buildCfgElements(huge, 200);
    expect(graph.nodes).toHaveLength(200);
    expect(graph.truncated).toBe(true);
    expect(graph.totals).toEqual({ nodes: 250, edges: 0 });
  });

  it('builds a call graph from official agc json', () => {
    const graph = buildCallGraphFromAgc(agc);
    expect(graph.source).toBe('agc');
    expect(graph.nodes).toHaveLength(2);
    expect(graph.edges).toEqual([{ source: '0', target: '1', type: 'call' }]);
  });

  it('builds a neighborhood call graph from aflj without agC', () => {
    const graph = buildCallGraphFromFunctions(aflj, 4198400, { mode: 'neighborhood' });
    expect(graph.source).toBe('aflj');
    expect(graph.nodes.map((n) => n.label).sort()).toEqual(['entry0', 'main', 'sym.imp.puts']);
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        { source: '4198304', target: '4198400', type: 'call', site: 4198304 },
        { source: '4198400', target: '4198600', type: 'call', site: 4198416 },
      ])
    );
  });

  it('caps a global call graph instead of dumping every node', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({
      offset: 0x1000 + i * 0x20,
      name: `fcn_${i}`,
      size: 16,
      callrefs: i < 399 ? [{ addr: 0x1000 + (i + 1) * 0x20, type: 'CALL', at: 0x1000 + i * 0x20 }] : [],
      codexrefs: i > 0 ? [{ addr: 0x1000 + (i - 1) * 0x20, type: 'CALL', at: 0x1000 + (i - 1) * 0x20 }] : [],
    }));
    const graph = buildCallGraphFromFunctions(many, 0x1000, { mode: 'global', nodeCap: 250 });
    expect(graph.nodes.length).toBeLessThanOrEqual(250);
    expect(graph.truncated).toBe(true);
    expect(graph.totals).toEqual({ nodes: 400, edges: 399 });
    const few = buildCallGraphFromFunctions(many, 0x1000, { mode: 'global', edgeCap: 10 });
    expect([few.nodes.length, few.edges.length, few.truncated, few.totals.edges]).toEqual([250, 10, true, 399]);
  });

  it('names the cases of a switch and draws no loop on a returning block', () => {
    const agf = { nodes: [
      { id: 0, offset: 0x10, out_nodes: [1, 2] }, { id: 1, offset: 0x50, out_nodes: [1] },
      { id: 2, offset: 0x20, out_nodes: [3, 4, 1] }, { id: 3, offset: 0x30, out_nodes: [3] }, { id: 4, offset: 0x40, out_nodes: [4] },
    ] };
    const cases = [[0x30, 0], [0x40, 1], [0x40, 2], [0x40, 2], [0x50, 3]].map(([jump, value]) => ({ addr: jump, jump, value }));
    const blocks = withSwitchDefaults(command => command === '%v case.default.0x28' ? '0x50\n' : '0x0\n', [
      { addr: 0x10, size: 9, jump: 0x50, fail: 0x20 }, { addr: 0x20, size: 18, switch_op: { addr: 0x28, cases } },
      { addr: 0x30, size: 1 }, { addr: 0x40, size: 1 }, { addr: 0x50, size: 1 },
    ]);
    expect(buildCfgElements(agf, 200, blocks).edges).toEqual([
      { source: '0', target: '1', type: 'jump' }, { source: '0', target: '2', type: 'fail' },
      { source: '2', target: '3', type: 'switch', label: 'case 0' },
      { source: '2', target: '4', type: 'switch', label: 'case 1, 2' },
      { source: '2', target: '1', type: 'switch', label: 'case 3, default' },
    ]);
  });
});

it('marks jump targets outside the function', () => {
  const blocks = [{ addr: 0x10, size: 4, jump: 0x90, fail: 0x14 }, { addr: 0x14, size: 2, jump: 0xa0 }];
  const agf = { nodes: [{ id: 0, offset: 0x10, out_nodes: [2, 1] }, { id: 1, offset: 0x14, out_nodes: [1] }, { id: 2, offset: 0x90, out_nodes: [2] }] };
  const { nodes, edges, totals } = buildCfgElements(agf, undefined, blocks);
  expect(nodes.map(node => [node.id, node.offset, node.external])).toEqual([
    ['0', 0x10, undefined], ['1', 0x14, undefined], ['2', 0x90, true], ['0xa0', 0xa0, true]]);
  expect(edges.map(edge => [edge.source, edge.target, edge.type])).toEqual([
    ['0', '2', 'jump'], ['0', '1', 'fail'], ['1', '0xa0', 'jump']]);
  expect(totals).toEqual({ nodes: 4, edges: 3 });
});

it('preserves disconnected components in global mode and resolves 0.9.1 call sites', () => {
  const functions = [
    { offset: 0, size: 16, callrefs: [{ from: 8, to: 20, type: 'CALL' }] },
    { offset: 20, size: 4, codexrefs: [{ from: 8, to: 20, type: 'CALL' }] },
    { offset: 30, size: 4 },
  ];
  const global = buildCallGraphFromFunctions(functions, 20, { mode: 'global' });
  expect(global.nodes.map(node => node.offset).sort()).toEqual([0, 20, 30]);
  expect(global.edges).toEqual([{ source: '0', target: '20', type: 'call', site: 8 }]);
  expect(buildCallGraphFromFunctions(functions, 20).nodes).toHaveLength(2);
});

it('separates block ids from colliding offsets and labels only explicit branches', () => {
  const graph = buildCfgElements({ nodes: [
    { id: 0, offset: 1, out_nodes: [2, 1], jump: 4, fail: 8 },
    { id: 1, offset: 4, out_nodes: [1] },
    { id: 2, offset: 8 },
    { id: 3, title: '0x00000012' },
  ] });
  expect(graph.nodes[3].offset).toBe(18);
  expect(graph.edges).toEqual([
    { source: '0', target: '1', type: 'jump' },
    { source: '0', target: '2', type: 'fail' },
    { source: '1', target: '1' },
  ]);
});

it('expands neighbors on demand without implying a missing focus or a false cap', () => {
  const functions = [
    { offset: 0, size: 3, callrefs: [{ from: 1, to: 5 }] },
    { offset: 5, size: 3, callrefs: [{ from: 5, to: 10 }, { from: 6, to: 10 }] },
    { offset: 10, size: 1, callrefs: [{ from: 10, to: 10 }] },
  ];
  const first = buildCallGraphFromFunctions(functions, 0, { nodeCap: 2, edgeCap: 1 });
  expect(first.truncated).toBe(false);
  expect(first.nodes.map(node => node.offset)).toEqual([0, 5]);
  expect(first.nodes[1].expandable).toBe(true);
  const full = buildCallGraphFromFunctions(functions, 0, { expanded: ['0x5'], nodeCap: 3, edgeCap: 4 });
  expect(full.truncated).toBe(false);
  expect(full.edges.map(edge => edge.site)).toEqual([1, 5, 6, 10]);
  expect(buildCallGraphFromFunctions(functions, 0, { expanded: [5], nodeCap: 2 }).truncated).toBe(true);
  expect(buildCallGraphFromFunctions(functions, 0, { mode: 'global', edgeCap: 3 }).truncated).toBe(true);
  expect(buildCallGraphFromFunctions(functions, 4).nodes).toEqual([]);
  expect(buildCallGraphFromAgc(agc, { edgeCap: 1 }).truncated).toBe(false);
  expect(buildCallGraphFromAgc(agc, { edgeCap: 0 }).edges).toHaveLength(0);
});

it('matches wide block boundaries and labels native branches independently of adjacency order', () => {
  const start = '18446603336221200384';
  const next = '18446603336221200385';
  const last = '18446603336221200389';
  const graph = buildCfgElements({ nodes: [
    { id: 0, offset: start, out_nodes: [2, 1] },
    { id: 1, offset: next },
    { id: 2, offset: last },
  ] }, 3, [
    { addr: start, size: 1, jump: next, fail: last },
    { addr: next, size: 2 },
    { addr: last, size: 1 },
  ]);
  expect(graph.edges).toEqual([
    { source: '0', target: '1', type: 'jump' },
    { source: '0', target: '2', type: 'fail' },
  ]);
  expect(graphSelection(graph.nodes, '0xffff800000001002')?.id).toBe('1');
  expect(graphSelection(graph.nodes, '0xffff800000001003')).toBeUndefined();
  expect(graphSelection(graph.nodes, Number(start))).toBeUndefined();
});

it('cuts a large function around the selected block', () => {
  const blocks = Array.from({ length: 639 }, (_, i) => ({ addr: i * 16, size: 16, jump: i < 638 ? (i + 1) * 16 : undefined }));
  const graph = buildCfgElements({ nodes: blocks }, Infinity, blocks);
  expect([graph.nodes.length, graph.edges.length, graph.truncated]).toEqual([639, 638, false]);
  const last = graphSelection(graph.nodes, 638 * 16 + 4)!;
  const drawn = cutGraph(graph, 200, last.id);
  expect(drawn.nodes.map(node => node.offset)).toEqual(blocks.slice(439).map(block => block.addr));
  expect([drawn.edges.length, drawn.truncated]).toEqual([199, true]);
  expect(graphShare(drawn, 'cfg')).toBe('Showing 200 of 639 blocks and 199 of 638 edges');
  expect(graphShare(graph, 'cfg')).toBe('639 blocks, 638 edges');
  expect(graphShare({ ...graph, nodes: [{ ...graph.nodes[0], external: true }, ...graph.nodes.slice(1)] }, 'cfg')).toBe('638 blocks, 638 edges');
  expect(buildCfgElements({ nodes: blocks }, 3, blocks, 100 * 16).nodes.map(node => node.offset)).toEqual([99 * 16, 100 * 16, 101 * 16]);
});

it('names the computed jumps that rizin did not follow', () => {
  const steps: Record<string, object[]> = {
    '0x20 4': [{ offset: 0x20, type: 'mov' }, { offset: 0x22, type: 'rjmp' }],
    '0x30 8': [{ offset: 0x30, type: 'ujmp' }, { offset: 0x34, type: 'nop' }],
    '0x40 6': [{ offset: 0x40, type: 'irjmp', ptr: 0x4000 }],
    '0x50 6': [{ offset: 0x50, type: 'irjmp', ptr: 0x5000 }],
    '0x60 1': [{ offset: 0x60, type: 'ret' }],
  };
  const flags: Record<string, object[]> = { '0x4000': [{ name: 'reloc.puts' }], '0x5000': [{ name: 'obj.handler' }] };
  const run = (command: string) => {
    if (command === 'fslj') return '[]';
    if (command === 'e asm.arch') return 'x86\n';
    const [, report, places] = /^(pDj|fl\.j) @@@?= (.*)$/.exec(command)!;
    const asked = report === 'pDj' ? places.match(/\S+ \S+/g)! : places.split(' ');
    return asked.map(place => JSON.stringify((report === 'pDj' ? steps : flags)[place])).join('\n');
  };
  const blocks = withUnresolvedJumps(run, [{ addr: 0x10, size: 4, jump: 0x20 }, { addr: 0x20, size: 4 }, { addr: 0x30, size: 8 },
    { addr: 0x40, size: 6 }, { addr: 0x50, size: 6 }, { addr: 0x60, size: 1 }]);
  expect(blocks.map(block => block.unresolved)).toEqual([undefined, 0x22, 0x30, undefined, 0x50, undefined]);
  expect(buildCfgElements({ nodes: blocks }, 2, blocks).unresolved).toEqual([0x22, 0x30, 0x50]);
  expect(buildCfgElements({ nodes: blocks.slice(5) }, 2, blocks.slice(5)).unresolved).toBeUndefined();
});

it('finds the jump through a register that rizin takes for a call, and takes no return for one', () => {
  const steps: Record<string, object[]> = {
    '0x10 12': [{ offset: 0x10, type: 'rcall', opcode: 'jirl ra, t0, 0' }, { offset: 0x14, type: 'rcall', opcode: 'jr a1' }, { offset: 0x18, type: 'jmp', opcode: 'b 0x40' }],
    '0x20 8': [{ offset: 0x20, type: 'rcall', opcode: 'jirl zero, t8, 0x10' }, { offset: 0x24, type: 'ret', opcode: 'ret' }],
    '0x30 4': [{ offset: 0x30, type: 'rjmp', opcode: 'ret' }],
    '0x40 4': [{ offset: 0x40, type: 'rjmp', opcode: 'jrc ra' }],
    '0x50 4': [{ offset: 0x50, type: 'rjmp', opcode: 'jr a1' }],
  };
  const unresolved = (arch: string) => withUnresolvedJumps(command => command === 'e asm.arch' ? arch + '\n' : command === 'fslj' ? '[]'
    : command.replace(/^pDj @@@?= /, '').match(/\S+ \S+/g)!.map(place => JSON.stringify(steps[place])).join('\n'),
  [{ addr: 0x10, size: 12, jump: 0x40 }, { addr: 0x20, size: 8 }, { addr: 0x30, size: 4 }, { addr: 0x40, size: 4 }, { addr: 0x50, size: 4 }])
    .map(block => block.unresolved);
  expect(unresolved('loongarch')).toEqual([0x14, 0x20, undefined, undefined, 0x50]);
  expect(unresolved('riscv')).toEqual([undefined, 0x20, undefined, undefined, 0x50]);
});

it('counts the calls in code outside of every function', () => {
  const functions = [
    { offset: 0x10, minbound: 0x10, maxbound: 0x40, callrefs: [{ from: 0x12, to: 0x50, type: 'CALL' }] },
    { offset: 0x50, minbound: 0x50, maxbound: 0x60 },
  ];
  const references = [[0x12, 0x50, 'CALL'], [0x30, 0x50, 'CALL'], [0x90, 0x10, 'CALL'], [0x92, 0x50, 'CODE'], [0x94, 0x58, 'CODE']].map(([from, to, type]) => ({ from, to, type }));
  const found = (mode: 'neighborhood' | 'callers' | 'callees' | 'global', focus: number) =>
    withOutsideCalls(buildCallGraphFromFunctions(functions, focus, { mode }), functions, () => JSON.stringify(references), { mode, open: [focus] })
      .outside?.map(({ from }) => from);
  expect([found('global', 0), found('callers', 0x50), found('callees', 0x50), found('callees', 0x10), found('callers', 0x10), found('neighborhood', 0x10)])
    .toEqual([[0x30, 0x90, 0x92], [0x30, 0x92], undefined, [0x30], [0x90], [0x30, 0x90]]);
  const graph = buildCallGraphFromFunctions(functions, 0x10);
  const large = withOutsideCalls(graph, functions, () => { throw new OutputTooLarge('Too long.'); }, { open: [0x10] });
  expect([large.nodes.length, large.uncounted]).toEqual([2, expect.stringContaining('were not looked for')]);
});

it('shows a jump from one function to the start of another as a jump', () => {
  const ref = (from: number, to: number, type: string) => ({ from, to, type });
  const functions = [
    { offset: 0x100, minbound: 0xf0, maxbound: 0x140, callrefs: [ref(0x102, 0x200, 'CALL'), ref(0x104, 0x200, 'CODE'), ref(0x106, 0x120, 'CODE'), ref(0x108, 0xf4, 'CODE'),
      ref(0x10a, 0x100, 'CODE'), ref(0x10c, 0x208, 'CODE'), ref(0x10e, 0x4000, 'CODE')] },
    { offset: 0x200, minbound: 0x200, maxbound: 0x210 },
    { offset: 0x300, minbound: 0x300, maxbound: 0x308, name: 'sym.imp.puts', callrefs: [ref(0x300, 0x4000, 'CODE')] },
  ];
  const graph = buildCallGraphFromFunctions(functions, 0x100, { mode: 'global' });
  expect(graph.edges.map(edge => [edge.site, edge.target, edge.type])).toEqual([[0x102, '512', 'call'], [0x104, '512', 'jump'], [0x10e, '16384', 'jump']]);
  expect(graph.totals).toEqual({ nodes: 4, edges: 3, functions: 3, jumps: 2 });
  expect(graphShare(graph, 'call')).toBe('3 functions, 1 other place, 1 call, 2 jumps');
  expect(graphShare({ ...graph, nodes: graph.nodes.slice(0, 2), edges: graph.edges.slice(0, 2) }, 'call'))
    .toBe('Showing 2 of 3 functions and 1 of 1 call, 1 of 2 jumps');
  expect(buildCallGraphFromFunctions(functions, 0x200, { mode: 'callers' }).edges.map(edge => edge.type)).toEqual(['call', 'jump']);
});

it('limits a neighborhood to callers or callees', () => {
  const call = (from: number, to: number) => ({ from, to, type: 'CALL' });
  const functions = [
    { offset: 10, callrefs: [call(11, 20)] }, { offset: 20, callrefs: [call(21, 30)] },
    { offset: 30, callrefs: [call(31, 40), call(32, 50)] }, { offset: 40 }, { offset: 50, callrefs: [call(51, 60)] }, { offset: 60 },
  ];
  const at = (mode: 'neighborhood' | 'callers' | 'callees', expanded: number[] = []) =>
    buildCallGraphFromFunctions(functions, 30, { mode, expanded }).nodes.map(node => [node.offset, node.expandable]);
  expect(at('callers')).toEqual([[30, false], [20, true]]);
  expect(at('callers', [20])).toEqual([[30, false], [20, false], [10, false]]);
  expect(at('callees')).toEqual([[30, false], [40, false], [50, true]]);
  expect(at('callees', [50]).map(([offset]) => offset)).toEqual([30, 40, 50, 60]);
  expect(at('neighborhood').map(([offset]) => offset)).toEqual([30, 40, 50, 20]);
});

it('keeps the functions nearest to the focus when the whole program is cut', () => {
  const functions = Array.from({ length: 400 }, (_, i) => (
    { offset: i, callrefs: i % 100 < 99 ? [{ from: i, to: i + 1, type: 'CALL' }] : [] }));
  const graph = buildCallGraphFromFunctions(functions, 350, { mode: 'global', nodeCap: 5 });
  expect(graph.nodes.map(node => node.offset).sort()).toEqual([348, 349, 350, 351, 352]);
  expect(graphShare(graph, 'call')).toBe('Showing 5 of 400 functions and 4 of 396 calls');
});

it('shows a component, the matches of a text or the path between two blocks', () => {
  const blocks = [[0x10, 0x20, 0x30], [0x20, 0x40], [0x30, 0x40], [0x40], [0x50, 0x60], [0x60]]
    .map(([addr, jump, fail]) => ({ addr, size: 4, jump, fail, ops: [{ disasm: addr === 0x30 ? 'call puts' : 'nop' }] }));
  const graph = buildCfgElements({ nodes: blocks }, Infinity, blocks);
  const shown = (choice: { group?: string; query?: string; start?: number; end?: number }) => {
    const { part } = chooseGraph(graph, { group: '', query: '', ...choice });
    return [part.nodes.map(node => node.offset), part.edges.length, part.totals.nodes];
  };
  expect(shown({})).toEqual([[0x10, 0x20, 0x30, 0x40, 0x50, 0x60], 5, 6]);
  expect(shown({ group: '1' })).toEqual([[0x50, 0x60], 1, 6]);
  expect(shown({ query: ' PUTS' })).toEqual([[0x30], 0, 6]);
  expect(shown({ query: 'nothing' })).toEqual([[], 0, 6]);
  expect(shown({ start: 0x10, end: 0x40, query: 'puts' })).toEqual([[0x10, 0x20, 0x40], 2, 6]);
  expect(shown({ start: 0x10 })[0]).toHaveLength(6);
  expect(chooseGraph(graph, { group: '', query: '', start: 0x10, end: 0x50 })).toMatchObject({ path: [], to: { offset: 0x50 } });
  expect(chooseGraph(graph, { group: '', query: '', start: 0x90, end: 0x10 }).from).toBeUndefined();
});

it('counts only functions, and says what the other called places are', () => {
  const call = (from: number, to: number) => ({ from, to, type: 'CALL' });
  const graph = buildCallGraphFromFunctions([
    { offset: 0x1000, name: 'entry0', size: 32, callrefs: [call(0x1004, 0x3fd8), call(0x1008, 0x4100), call(0x100c, 0x1800), call(0x1010, 0x1100)] },
    { offset: 0x1100, name: 'main', size: 16 },
  ], 0, { mode: 'global' });
  const flags: Record<string, string[]> = { '0x3fd8': ['reloc.__libc_start_main', 'section..got'], '0x4100': ['section..data'], '0x1800': [] };
  const run = (command: string) => command === 'omlj' ? JSON.stringify([{ from: 0x1000, to: 0x1fff, perm: 'r-x' }, { from: 0x3000, to: 0x4fff, perm: 'rw-' }])
    : command.startsWith('fl.j') ? command.split('@@=')[1].trim().split(' ').map(at => JSON.stringify(flags[at].map(name => ({ name })))).join('\n') : '[]';
  const named = nameCallTargets(graph, run);
  expect(Object.fromEntries(named.nodes.map(({ label, kind }) => [label, kind]))).toEqual({
    entry0: undefined, main: undefined, 'reloc.__libc_start_main': 'import', 'section..data': 'data', '0x1800': 'code',
  });
  expect(graphShare(named, 'call')).toBe('2 functions, 1 import, 2 other places, 4 calls');
  expect(graphShare({ ...named, nodes: named.nodes.slice(0, 1), edges: [] }, 'call')).toBe('Showing 1 of 2 functions and 0 of 4 calls');
});
