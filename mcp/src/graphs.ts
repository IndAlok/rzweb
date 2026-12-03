import {
  CALL_GRAPH_EDGE_CAP,
  CALL_GRAPH_NODE_CAP,
  CFG_BLOCK_CAP,
  findFunctionAt,
  functionBounds,
  formatFnLabel,
  parseAddressValue,
  addressValue,
  requireAddress,
  toNumber,
  type Address,
  type CallGraphMode,
  type CallGraphSource,
  type FunctionLike,
} from './analysisModel.js';
import { address64 } from './location.js';
import { flagsAt } from './flags.js';
import { OutputTooLarge, stripAnsi } from './command.js';
import { parseNativeJson, reportsAt } from './nativeJson.js';
import { highlightColors, type HighlightColor } from './annotation.js';

export interface GraphNode {
  id: string;
  label: string;
  original?: string;
  body?: string;
  offset?: Address;
  size?: number;
  expandable?: boolean;
  external?: boolean;
  // a call target that is no function: an import entry, data, or unowned code.
  kind?: 'import' | 'data' | 'code';
  highlight?: HighlightColor;
}

export interface GraphEdge {
  source: string;
  target: string;
  label?: string;
  site?: Address;
  type?: 'jump' | 'fail' | 'call' | 'switch';
}

export interface GraphElements {
  nodes: GraphNode[];
  edges: GraphEdge[];
  truncated: boolean;
  // totals of the whole graph when only part is shown. functions is set when some nodes are none,
  // jumps counts jump edges between functions.
  totals: { nodes: number; edges: number; functions?: number; jumps?: number };
  source: CallGraphSource | 'agf';
  // computed jumps rizin did not follow, so blocks can be missing.
  unresolved?: Address[];
  // calls and jumps from code outside any function. they are not graph edges.
  outside?: { from: Address; to: Address; type?: 'jump' }[];
  uncounted?: string;
}

export function emptyGraph(source: GraphElements['source'] = 'empty'): GraphElements {
  return { nodes: [], edges: [], truncated: false, totals: { nodes: 0, edges: 0 }, source };
}

// agf gives the body and edges by graph id, afbj the address ranges and branch kinds.
export interface BasicBlock {
  addr?: Address;
  size?: number;
  jump?: Address;
  fail?: Address;
  switch_op?: { addr?: Address; cases?: { jump?: Address; value?: number | string }[]; default?: Address };
  unresolved?: Address;
}

export function blockExits(block: BasicBlock) {
  const exits: { target: Address; type: 'jump' | 'fail' | 'switch'; label?: string }[] = [];
  for (const type of ['jump', 'fail'] as const) {
    const target = addressValue(block[type]);
    if (target != null) exits.push({ target, type });
  }
  const cases = new Map<Address, (number | string)[]>();
  for (const { jump, value } of block.switch_op?.cases ?? []) {
    const target = addressValue(jump);
    if (target != null && value != null) cases.set(target, [...cases.get(target) ?? [], value]);
  }
  for (const [target, values] of cases) {
    const label = 'case ' + [...new Set(values)].join(', ');
    exits.push({ target, type: 'switch', label: target === block.switch_op?.default ? label + ', default' : label });
  }
  return exits;
}

// rizin leaves the default target only in a flag.
export function withSwitchDefaults(run: (command: string) => string, blocks: BasicBlock[]): BasicBlock[] {
  return blocks.map(block => {
    const { switch_op } = block;
    const at = address64(switch_op?.addr);
    // an unknown flag reads as zero.
    const target = at && addressValue(run('%v case.default.' + at).trim());
    return target ? { ...block, switch_op: { ...switch_op, default: target } } : block;
  });
}

interface Step {
  offset: Address;
  type?: string;
  opcode?: string;
  ptr?: Address;
}

// loongarch calls a register jump a call, riscv and mips r6 call their return a jump.
function computedJump({ type = '', opcode = '' }: Step): boolean {
  if (/^ret\b|\bra$/.test(opcode)) return false;
  return /^(?:u|r|i|ir|m)c?jmp$/.test(type) || (type === 'rcall' && /^(?:jr|jirl zero,) /.test(opcode));
}

// rizin resolves a jump through an import slot to the import.
export function withUnresolvedJumps(run: (command: string) => string, blocks: BasicBlock[]): BasicBlock[] {
  // a loongarch block continues past such a jump, to the next branch.
  const goesOn = run('e asm.arch').trim() === 'loongarch';
  const ends = blocks.filter(block => block.addr != null && block.size && (goesOn || !blockExits(block).length));
  const jumps = reportsAt(run, 'pDj', ends.map(({ addr, size }) => requireAddress(addr) + ' ' + size), true)
    .map(steps => (steps as unknown as Step[]).find(computedJump));
  const slots = jumps.filter(jump => jump?.ptr != null);
  const imports = new Set(flagsAt(run, slots.map(jump => requireAddress(jump!.ptr)))
    .flatMap((flags, i) => flags.some(({ name }) => /^(?:reloc|sym\.imp)\./.test(String(name))) ? [slots[i]] : []));
  const found = new Map(ends.map((block, i) => [block, jumps[i]]));
  return blocks.map(block => {
    const jump = found.get(block);
    return jump && !imports.has(jump) ? { ...block, unresolved: jump.offset } : block;
  });
}

interface RawGraphBlock extends BasicBlock {
  id?: number | string;
  offset?: Address;
  vaddr?: number | string;
  title?: string;
  name?: string;
  body?: string;
  ops?: Array<{ disasm?: string; opcode?: string }>;
  out_nodes?: Array<number | string>;
}

interface RawGraphContainer {
  nodes?: RawGraphBlock[];
  blocks?: RawGraphBlock[];
  graph?: { nodes?: RawGraphBlock[]; blocks?: RawGraphBlock[] };
}

function extractBlocks(graph: unknown): RawGraphBlock[] {
  if (Array.isArray(graph)) {
    const arr = graph as RawGraphBlock[];
    const looksLikeBlocks =
      arr.length > 0 &&
      arr.every(
        (node) =>
          !!node &&
          typeof node === 'object' &&
          ('offset' in node || 'id' in node || 'jump' in node || 'fail' in node || Array.isArray(node.ops) || Array.isArray(node.out_nodes))
      );
    if (looksLikeBlocks) return arr;
    if (arr.length > 0) {
      const first = arr[0] as RawGraphContainer;
      return first?.blocks ?? first?.nodes ?? [];
    }
    return [];
  }
  if (graph && typeof graph === 'object') {
    const container = graph as RawGraphContainer;
    return container.nodes ?? container.blocks ?? container.graph?.nodes ?? container.graph?.blocks ?? [];
  }
  return [];
}

const background = new RegExp(`${String.fromCharCode(27)}\\[4([1-6])m`);

// rizin puts a colour behind a highlighted instruction. the block takes the first, a sign marks each.
function blockText(styled: string): Pick<GraphNode, 'body' | 'highlight'> {
  let highlight: HighlightColor | undefined;
  const lines = styled.split('\n').map(line => {
    const color = highlightColors[Number(background.exec(line)?.[1]) - 1];
    highlight ??= color;
    return (color ? '▸ ' : '') + stripAnsi(line);
  });
  return { body: lines.join('\n'), highlight };
}

export function buildCfgElements(graph: unknown, cap = CFG_BLOCK_CAP, details: BasicBlock[] = [], start?: Address): GraphElements {
  const all = extractBlocks(graph);
  if (!all.length) return emptyGraph('agf');

  const byAddress = new Map<Address, BasicBlock>();
  for (const block of details) {
    const offset = addressValue(block?.addr);
    if (offset != null) byAddress.set(offset, block);
  }
  const offsetToId = new Map<Address, string>();
  const nodes = all.map((node, idx): GraphNode => {
    const nodeId = String(node.id ?? node.offset ?? idx);
    const nodeOffset = parseAddressValue(node.offset ?? node.addr ?? node.vaddr ?? node.title ?? node.body);
    if (nodeOffset != null) {
      offsetToId.set(nodeOffset, nodeId);
    }
    return {
      id: nodeId,
      label: node.title ?? node.name ?? (nodeOffset == null ? `Block ${nodeId}` : requireAddress(nodeOffset)),
      ...blockText(node.body ?? node.ops?.map((op) => op.disasm ?? op.opcode ?? '').join('\n') ?? ''),
      offset: nodeOffset,
      size: toNumber((nodeOffset == null ? undefined : byAddress.get(nodeOffset)?.size) ?? node.size) ?? undefined,
      external: (byAddress.size > 0 && nodeOffset != null && !byAddress.has(nodeOffset)) || undefined,
    };
  });

  const edges: GraphEdge[] = [];
  const usesIds = all.some(node => node.id != null);
  const known = new Set(nodes.map(node => node.id));
  all.forEach((node, index) => {
    const { id: source, offset, external } = nodes[index];
    const seen = new Set<string>();
    const basic = offset == null ? undefined : byAddress.get(offset);
    for (const { target: address, ...edge } of blockExits(basic ?? node)) {
      let target = offsetToId.get(address);
      if (target == null) {
        if (!byAddress.size) continue;
        target = requireAddress(address);
        offsetToId.set(address, target);
        nodes.push({ id: target, label: target, body: '', offset: address, external: true });
      }
      edges.push({ source, target, ...edge });
      seen.add(target);
    }
    // agf gives a block without successors an edge to itself.
    if (basic || external) return;
    // agf edge order says nothing about the branch.
    for (const raw of node.out_nodes ?? []) {
      const target = usesIds ? String(raw) : offsetToId.get(addressValue(raw) ?? -1);
      if (target == null || !known.has(target) || seen.has(target)) continue;
      edges.push({ source, target });
      seen.add(target);
    }
  });

  const unresolved = details.flatMap(block => block?.unresolved ?? []);
  const whole: GraphElements = { nodes, edges, truncated: false, totals: { nodes: nodes.length, edges: edges.length }, source: 'agf',
    ...(unresolved.length && { unresolved }) };
  return cutGraph(whole, cap, graphSelection(nodes, start)?.id);
}

export function partOfGraph(graph: GraphElements, ids: Set<string>): GraphElements {
  return {
    ...graph, nodes: graph.nodes.filter(node => ids.has(node.id)),
    edges: graph.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)),
  };
}

export function cutGraph(graph: GraphElements, cap: number, start?: string): GraphElements {
  if (graph.nodes.length <= cap) return graph;
  const beside = new Map(graph.nodes.map(node => [node.id, [] as string[]]));
  for (const { source, target } of graph.edges) {
    beside.get(source)?.push(target);
    beside.get(target)?.push(source);
  }
  const near = new Set(start == null ? [] : [start]);
  for (const id of near) for (const next of beside.get(id) ?? []) near.add(next);
  for (const id of beside.keys()) near.add(id);
  return { ...partOfGraph(graph, new Set([...near].slice(0, cap))), truncated: true };
}

export function buildCallGraphFromAgc(
  data: unknown,
  caps: { nodeCap?: number; edgeCap?: number } = {}
): GraphElements {
  const nodeCap = caps.nodeCap ?? CALL_GRAPH_NODE_CAP;
  const edgeCap = caps.edgeCap ?? CALL_GRAPH_EDGE_CAP;
  let blocks: RawGraphBlock[] = [];
  if (Array.isArray(data)) {
    const first = data[0] as { nodes?: RawGraphBlock[] } | undefined;
    blocks = Array.isArray(first?.nodes) ? first.nodes! : (data as RawGraphBlock[]);
  } else if (data && typeof data === 'object') {
    blocks = (data as { nodes?: RawGraphBlock[] }).nodes ?? [];
  }

  if (!blocks.length) return emptyGraph('agc');

  const allowed = new Set(blocks.map((n, i) => String(n.id ?? n.offset ?? i)));
  const nodes = blocks.map((n, i) => {
    const id = String(n.id ?? n.offset ?? i);
    const offset = parseAddressValue(n.offset ?? n.addr ?? n.vaddr);
    return { id, label: n.title ?? n.name ?? (offset == null ? 'Block ' + id : requireAddress(offset)), offset };
  });

  const edges: GraphEdge[] = [];
  for (const [index, n] of blocks.entries()) {
    const source = nodes[index].id;
    for (const target of Array.isArray(n.out_nodes) ? n.out_nodes : []) {
      if (allowed.has(String(target))) edges.push({ source, target: String(target), type: 'call' });
    }
  }

  const totals = { nodes: nodes.length, edges: edges.length };
  const graph = cutGraph({ nodes, edges, truncated: false, totals, source: 'agc' }, nodeCap);
  return limitEdges(graph, edgeCap);
}

function limitEdges(graph: GraphElements, cap: number): GraphElements {
  return graph.edges.length > cap ? { ...graph, edges: graph.edges.slice(0, cap), truncated: true } : graph;
}

function functionIndex(functions: FunctionLike[]): Map<Address, FunctionLike> {
  const map = new Map<Address, FunctionLike>();
  for (const fn of functions) {
    const offset = addressValue(fn.offset);
    if (offset != null) map.set(offset, fn);
  }
  return map;
}

const imported = /^(?:reloc|sym\.imp|loc\.imp|imp)\./;

interface Exit {
  target: Address;
  site?: Address;
  type: 'call' | 'jump';
}

function exitsOf(fn: FunctionLike): Exit[] {
  const exits: Exit[] = [];
  for (const ref of fn.callrefs ?? []) {
    const type = !ref.type || ref.type.toUpperCase().includes('CALL') ? 'call' : ref.type === 'CODE' ? 'jump' : null;
    const target = addressValue(ref.to ?? ref.addr);
    if (type && target != null) exits.push({ target, site: addressValue(ref.from ?? ref.at) ?? undefined, type });
  }
  return exits;
}

export const outgoingCalls = (fn: FunctionLike) => exitsOf(fn).filter(({ type }) => type === 'call');

function insideOf(functions: FunctionLike[]) {
  const ranges: { start: bigint; end: bigint }[] = [];
  const bounds = functions.flatMap(fn => {
    const own = functionBounds(fn);
    const first = BigInt(addressValue(fn.minbound) ?? own?.start ?? 0);
    return own ? [{ start: first < own.start ? first : own.start, end: own.end }] : [];
  });
  for (const next of bounds.sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0)) {
    const last = ranges[ranges.length - 1];
    if (!last || next.start >= last.end) ranges.push({ ...next });
    else if (next.end > last.end) last.end = next.end;
  }
  return (address: Address) => {
    const at = BigInt(address);
    let [low, high] = [0, ranges.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (ranges[middle].end > at) high = middle; else low = middle + 1;
    }
    return low < ranges.length && at >= ranges[low].start;
  };
}

export function buildCallGraphFromFunctions(
  functions: FunctionLike[],
  focusAddress: Address,
  options: { mode?: CallGraphMode; nodeCap?: number; edgeCap?: number; expanded?: Address[] } = {}
): GraphElements {
  const { mode = 'neighborhood', nodeCap = CALL_GRAPH_NODE_CAP, edgeCap = CALL_GRAPH_EDGE_CAP } = options;
  const global = mode === 'global';
  const byOffset = functionIndex(functions);
  const focus = addressValue(findFunctionAt(focusAddress, functions)?.offset);
  if (!byOffset.size || (!global && focus == null)) return emptyGraph();

  const incoming = new Map<Address, Set<Address>>();
  const outgoing = new Map<Address, Exit[]>();
  const inside = insideOf(functions);
  for (const [caller, fn] of byOffset) {
    // an import entry only jumps to its slot, which is the same import.
    const calls = exitsOf(fn).filter(({ target, type }) => type === 'call' ||
      (target !== caller && (byOffset.has(target) || (!inside(target) && !imported.test(fn.name ?? '')))));
    outgoing.set(caller, calls);
    for (const { target } of calls) {
      const callers = incoming.get(target) ?? new Set<Address>();
      callers.add(caller);
      incoming.set(target, callers);
    }
  }
  const beside = (offset: Address) => [
    ...(mode === 'callers' ? [] : outgoing.get(offset) ?? []).map(call => call.target),
    ...(mode === 'callees' ? [] : incoming.get(offset) ?? []),
  ];

  const selected = new Set<Address>(focus != null ? [focus] : []);
  const expanded = new Set((options.expanded ?? []).map(addressValue));
  const open = (offset: Address) => global || offset === focus || expanded.has(offset);
  const grow = () => {
    for (const offset of selected) if (open(offset)) for (const next of beside(offset)) selected.add(next);
  };
  grow();
  if (global) {
    for (const offset of byOffset.keys()) selected.add(offset);
    grow();
  }

  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const shown = new Set([...selected].slice(0, nodeCap));
  for (const offset of selected) {
    const fn = byOffset.get(offset);
    const calls = outgoing.get(offset) ?? [];
    const expandable = !open(offset) && beside(offset).some(next => !shown.has(next));
    nodes.push({
      id: String(offset), label: formatFnLabel(fn, offset), offset, expandable,
      size: toNumber(fn?.size) ?? undefined, ...fn ? {} : { kind: 'code' },
    });
    for (const { target, site, type } of calls) {
      if (selected.has(target)) edges.push({ source: String(offset), target: String(target), type, site });
    }
  }
  const known = nodes.filter(({ kind }) => !kind).length;
  const jumps = edges.filter(({ type }) => type === 'jump').length;
  const totals = { nodes: nodes.length, edges: edges.length, ...known < nodes.length && { functions: known }, ...jumps && { jumps } };
  return limitEdges(cutGraph({ nodes, edges, truncated: false, totals, source: 'aflj' }, nodeCap), edgeCap);
}

export function withOutsideCalls(
  graph: GraphElements, functions: FunctionLike[], run: (command: string) => string,
  { mode = 'neighborhood', open }: { mode?: CallGraphMode; open: Address[] },
): GraphElements {
  if (!graph.nodes.length) return graph;
  let references: { from: Address; to: Address; type: string }[];
  try {
    references = parseNativeJson(run('axlj').trim() || '[]') as typeof references;
  } catch (error) {
    if (!(error instanceof OutputTooLarge)) throw error;
    return { ...graph, uncounted: 'Calls and jumps in code outside of functions were not looked for, because the list of all references is larger than the output limit.' };
  }
  const own = new Set(functions.flatMap(exitsOf).map(({ site, target }) => site + ' ' + target));
  const starts = new Set(open.map(addressValue));
  const entries = functionIndex(functions);
  const ranges = functions.filter(fn => starts.has(addressValue(fn.offset)))
    .flatMap(({ minbound, maxbound }) => minbound == null || maxbound == null ? [] : [[BigInt(minbound), BigInt(maxbound)]]);
  const outside = references.flatMap(({ from, to, type }) => {
    const [site, target] = [addressValue(from), addressValue(to)];
    if (site == null || target == null || !(type === 'CALL' || (type === 'CODE' && entries.has(target))) || own.has(site + ' ' + target)) return [];
    const at = BigInt(site);
    const beside = mode === 'global' || (mode !== 'callees' && starts.has(target)) ||
      (mode !== 'callers' && ranges.some(([first, end]) => at >= first && at < end));
    return beside ? [{ from: site, to: target, ...type === 'CODE' && { type: 'jump' as const } }] : [];
  });
  return outside.length ? { ...graph, outside } : graph;
}

// rizin names a place by its newest flag. a section flag only says where it is,
// and in a reopened project it can be the newest.
export function nameCallTargets(graph: GraphElements, run: (command: string) => string): GraphElements {
  const nodes = [...graph.nodes];
  const unnamed = nodes.flatMap((node, i) => node.offset != null && node.label === requireAddress(node.offset) ? i : []);
  flagsAt(run, unnamed.map(i => nodes[i].label)).forEach((flags, i) => {
    const names = flags.map(({ name }) => String(name));
    const name = names.filter(name => !/^(?:section|segment)\./.test(name)).pop() ?? names.pop();
    if (name) nodes[unnamed[i]] = { ...nodes[unnamed[i]], label: name };
  });
  const places = nodes.flatMap((node, i) => node.kind ? i : []);
  if (places.length) {
    const code = (parseNativeJson(run('omlj').trim() || '[]') as { from: Address; to: Address; perm: string }[]).filter(({ perm }) => perm.includes('x'))
      .map(({ from, to }) => [BigInt(from), BigInt(to)]);
    for (const i of places) {
      const at = BigInt(nodes[i].offset!);
      nodes[i] = { ...nodes[i], kind: imported.test(nodes[i].label) ? 'import' : code.some(([from, to]) => at >= from && at <= to) ? 'code' : 'data' };
    }
  }
  return { ...graph, nodes };
}

export function graphSelection(nodes: GraphNode[], current: Address | undefined) {
  const address = addressValue(current);
  if (address == null) return undefined;
  const at = BigInt(address);
  let best: GraphNode | undefined;
  let bestOffset = -1n;
  for (const node of nodes) {
    const offset = addressValue(node.offset);
    if (offset == null) continue;
    const start = BigInt(offset);
    const size = Math.max(1, toNumber(node.size) ?? 0);
    if (start <= at && at < start + BigInt(size) && start > bestOffset) {
      best = node;
      bestOffset = start;
    }
  }
  return best;
}
