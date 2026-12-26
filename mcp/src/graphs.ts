import {
  CALL_GRAPH_EDGE_CAP,
  CALL_GRAPH_NODE_CAP,
  CFG_BLOCK_CAP,
  findFunctionAt,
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
  // of a function whose name has lost signs.
  original?: string;
  body?: string;
  offset?: Address;
  size?: number;
  expandable?: boolean;
  // a jump target that does not belong to the function.
  external?: boolean;
  // a called place that is no function: the entry of an import, other data, or code that belongs to none.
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
  // the size of the whole graph when only a part is shown.
  // functions is there when some nodes are none.
  totals: { nodes: number; edges: number; functions?: number };
  source: CallGraphSource | 'agf';
  // jumps to a computed address that rizin did not follow, so that blocks can be missing behind them.
  unresolved?: Address[];
  // calls in code that belongs to no function. they are no edges of the graph.
  outside?: { from: Address; to: Address }[];
  // why outside is missing.
  uncounted?: string;
}

export function emptyGraph(source: GraphElements['source'] = 'empty'): GraphElements {
  return { nodes: [], edges: [], truncated: false, totals: { nodes: 0, edges: 0 }, source };
}

// agf supplies the rendered body and adjacency by graph id. afbj provides
// address ranges and branch kinds independently of that ordering.
export interface BasicBlock {
  addr?: Address;
  size?: number;
  jump?: Address;
  fail?: Address;
  switch_op?: { addr?: Address; cases?: { jump?: Address; value?: number | string }[]; default?: Address };
  // the jump at its end, when rizin does not know where that leads.
  unresolved?: Address;
}

// where execution can continue behind a block. each case target gets one entry.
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
  ptr?: Address;
}

// a jump through the slot of an import leads to that import, and rizin says so.
export function withUnresolvedJumps(run: (command: string) => string, blocks: BasicBlock[]): BasicBlock[] {
  const ends = blocks.filter(block => block.addr != null && block.size && !blockExits(block).length);
  const jumps = reportsAt(run, 'pDj', ends.map(({ addr, size }) => requireAddress(addr) + ' ' + size), true)
    // a delay slot can stand behind the jump.
    .map(steps => (steps as unknown as Step[]).slice(-2).find(({ type = '' }) => /^(?:u|r|i|ir|m)c?jmp$/.test(type)));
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

// rizin puts a colour behind a highlighted instruction. the block takes the first one, and a sign points at each.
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
    // agf lists its edges as ids. their order says nothing about the branch.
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

// some nodes of a graph and the edges between them.
export function partOfGraph(graph: GraphElements, ids: Set<string>): GraphElements {
  return {
    ...graph, nodes: graph.nodes.filter(node => ids.has(node.id)),
    edges: graph.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)),
  };
}

// at most cap nodes: the nearest ones to the start, or the first ones without a start.
export function cutGraph(graph: GraphElements, cap: number, start?: string): GraphElements {
  if (graph.nodes.length <= cap) return graph;
  const beside = new Map(graph.nodes.map(node => [node.id, [] as string[]]));
  for (const { source, target } of graph.edges) {
    beside.get(source)?.push(target);
    beside.get(target)?.push(source);
  }
  const near = new Set(start == null ? [] : [start]);
  // the loop also visits what it adds.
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

interface Call {
  target: Address;
  site?: Address;
}

export function outgoingCalls(fn: FunctionLike): Call[] {
  const calls: Call[] = [];
  for (const ref of fn.callrefs ?? []) {
    if (ref.type && !ref.type.toUpperCase().includes('CALL')) continue;
    const target = addressValue(ref.to ?? ref.addr);
    if (target != null) calls.push({ target, site: addressValue(ref.from ?? ref.at) ?? undefined });
  }
  return calls;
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
  const outgoing = new Map<Address, Call[]>();
  for (const [caller, fn] of byOffset) {
    const calls = outgoingCalls(fn);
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
    // the loop also visits what it adds.
    for (const offset of selected) if (open(offset)) for (const next of beside(offset)) selected.add(next);
  };
  grow();
  if (global) {
    // the focus and what is near it come first, so a cut graph keeps them.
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
    for (const { target, site } of calls) {
      if (selected.has(target)) edges.push({ source: String(offset), target: String(target), type: 'call', site });
    }
  }
  const known = nodes.filter(({ kind }) => !kind).length;
  const totals = { nodes: nodes.length, edges: edges.length, ...known < nodes.length ? { functions: known } : {} };
  return limitEdges(cutGraph({ nodes, edges, truncated: false, totals, source: 'aflj' }, nodeCap), edgeCap);
}

// calls that lead to the open functions of a graph or stand between their blocks, in code that belongs to no function.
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
    return { ...graph, uncounted: 'Calls in code outside of functions were not looked for, because the list of all references is larger than the output limit.' };
  }
  const own = new Set(functions.flatMap(outgoingCalls).map(({ site, target }) => site + ' ' + target));
  const starts = new Set(open.map(addressValue));
  const ranges = functions.filter(fn => starts.has(addressValue(fn.offset)))
    .flatMap(({ minbound, maxbound }) => minbound == null || maxbound == null ? [] : [[BigInt(minbound), BigInt(maxbound)]]);
  const outside = references.flatMap(({ from, to, type }) => {
    const [site, target] = [addressValue(from), addressValue(to)];
    if (type !== 'CALL' || site == null || target == null || own.has(site + ' ' + target)) return [];
    const at = BigInt(site);
    const beside = mode === 'global' || (mode !== 'callees' && starts.has(target)) ||
      (mode !== 'callers' && ranges.some(([first, end]) => at >= first && at < end));
    return beside ? [{ from: site, to: target }] : [];
  });
  return outside.length ? { ...graph, outside } : graph;
}

const imported = /^(?:reloc|sym\.imp|loc\.imp|imp)\./;

// a call can lead to a place without a function, an import for example. rizin names it by its newest flag.
// the flag of a section only says where the place is, and in a project that was opened again it can be the last one.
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

// exact ranges, so that the node before a gap is not highlighted.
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
