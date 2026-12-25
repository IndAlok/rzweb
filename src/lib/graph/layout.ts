import { columnsOf } from './columns';
import { lanesOf } from './lanes';
import { layersOf } from './layers';
import { orderOf } from './order';
import { threadLines } from './thread';

export interface GraphShape {
  // width and height of each block.
  sizes: ArrayLike<number>;
  // source, target and kind of each edge. those of one kind may share a line.
  edges: ArrayLike<number>;
  // the block at the top. without one, blocks that nothing leads to come first.
  entry?: number;
  // blocks beyond this width go on in the next layer.
  wide?: number;
}

export interface GraphLayout {
  width: number;
  height: number;
  // left and top of each block.
  places: Float64Array;
  // the corners of edge i are the pairs from starts[i] to starts[i + 1].
  corners: Float64Array;
  starts: Uint32Array;
}

const BLOCK_GAP = 40;
const PASS_GAP = 12;
const LANE = 8;
// from a block to the first lane, and from the last lane to the next block, where the arrow is.
const ABOVE = 14;
const BELOW = 20;
const PORT = 12;
const PART_GAP = 80;
const WIDE = 5000;

interface Pin { x: number; block: number; want: number }
interface Net { tops: Pin[]; bottoms: Pin[]; lane: number }
// the common line of edges that share an end: a place in every layer between, and a net in every gap that it crosses.
interface Trunk { back: boolean; target: number; first: number; last: number; cells: number[]; nets: Map<number, Net>; ports: Map<number, Pin> }

interface PartLayout { width: number; height: number; places: Float64Array; routes: number[][] }

function layoutPart(sizes: ArrayLike<number>, from: number[], to: number[], kinds: number[], entry: number, wide: number): PartLayout {
  const count = sizes.length / 2;
  const widths = Array.from({ length: count }, (_, i) => sizes[i * 2]);
  const { layer, back } = layersOf({ widths, from, to, entry, wide }, BLOCK_GAP);
  const layers = layer.reduce((most, at) => Math.max(most, at), 0) + 1;

  // edges to one target share a line, or those of one source when it has more of that kind.
  const kindCount = kinds.reduce((most, kind) => Math.max(most, kind), 0) + 1;
  const outs = new Int32Array(count * kindCount);
  const ins = new Int32Array(count * kindCount);
  from.forEach((source, i) => {
    if (back[i]) return;
    outs[source * kindCount + kinds[i]]++;
    ins[to[i] * kindCount + kinds[i]]++;
  });
  const trunks = new Map<number, Trunk>();
  const trunkOf = from.map((source, i) => {
    const own = source * kindCount + kinds[i];
    const target = to[i] * kindCount + kinds[i];
    const shared = back[i] ? 0 : outs[own] > ins[target] ? 1 : 2;
    const key = (shared === 1 ? own : target) * 3 + shared;
    const [first, last] = back[i] ? [layer[to[i]], layer[source]] : [layer[source] + 1, layer[to[i]] - 1];
    const trunk = trunks.get(key);
    if (trunk) {
      trunk.first = Math.min(trunk.first, first);
      trunk.last = Math.max(trunk.last, last);
      return trunk;
    }
    const made: Trunk = { back: !!back[i], target: to[i], first, last, cells: [], nets: new Map(), ports: new Map() };
    trunks.set(key, made);
    return made;
  });

  const cellLayer = Array.from(layer);
  for (const trunk of trunks.values()) for (let at = trunk.first; at <= trunk.last; at++) {
    trunk.cells.push(cellLayer.length);
    cellLayer.push(at);
  }
  const upper: number[] = [];
  const lower: number[] = [];
  const link = (a: number, b: number) => { upper.push(a); lower.push(b); };
  const linked = new Set<number>();
  const once = (a: number, b: number) => {
    const key = a * cellLayer.length + b;
    if (!linked.has(key)) link(a, b);
    linked.add(key);
  };
  from.forEach((source, i) => {
    const { back: up, cells, first } = trunkOf[i];
    const [below, above] = [layer[source] + 1, layer[to[i]] - 1];
    if (up) {
      if (cells[below - first] !== undefined) once(source, cells[below - first]);
    } else if (below > above) once(source, to[i]);
    else {
      once(source, cells[below - first]);
      once(cells[above - first], to[i]);
    }
  });
  for (const { cells } of trunks.values()) for (let i = 1; i < cells.length; i++) link(cells[i - 1], cells[i]);
  // an edge that goes back passes beside its target, the longest one outside.
  const ends = [...trunks.values()].filter(({ back }) => back).sort((a, b) => b.cells.length - a.cells.length)
    .map(({ cells, target }) => [cells[0], target] as const);

  const rows = orderOf({ count: cellLayer.length, layers, layer: cellLayer, upper, lower, ends });
  const lines = [...trunks.values()].sort((a, b) => b.cells.length - a.cells.length).map(({ back, target, cells }) => ({ cells, beside: back ? target : -1 }));
  threadLines(rows, lines, upper, lower, cellLayer.length);
  const halves = Float64Array.from(cellLayer, (_, cell) => cell < count ? (widths[cell] + BLOCK_GAP) / 2 : PASS_GAP / 2);
  const middles = columnsOf({ rows, upper, lower, halves, passes: count });

  // where the edges leave and reach the blocks.
  const nets: Net[][] = Array.from({ length: layers + 1 }, () => []);
  const sides: Pin[][] = Array.from({ length: count * 2 }, () => []);
  const pass = (trunk: Trunk, at: number) => middles[trunk.cells[at - trunk.first]];
  const netOf = (trunk: Trunk, gap: number) => {
    const known = trunk.nets.get(gap);
    if (known) return known;
    const net: Net = { tops: [], bottoms: [], lane: -1 };
    const [above, below] = [pass(trunk, gap - 1), pass(trunk, gap)];
    if (above !== undefined) net.tops.push({ x: above, block: -1, want: above });
    if (below !== undefined) net.bottoms.push({ x: below, block: -1, want: below });
    nets[gap].push(net);
    trunk.nets.set(gap, net);
    return net;
  };
  const port = (trunk: Trunk, block: number, low: boolean) => {
    const key = block * 2 + (low ? 1 : 0);
    const known = trunk.ports.get(key);
    if (known) return known;
    const pin: Pin = { x: middles[block], block, want: middles[block] };
    trunk.ports.set(key, pin);
    sides[key].push(pin);
    const net = netOf(trunk, layer[block] + (low ? 1 : 0));
    (low ? net.tops : net.bottoms).push(pin);
    return pin;
  };
  for (const trunk of trunks.values())
    for (let at = trunk.first; at < trunk.last; at++) if (pass(trunk, at) !== pass(trunk, at + 1)) netOf(trunk, at + 1);
  const pins = trunkOf.map((trunk, i) => [port(trunk, from[i], true), port(trunk, to[i], false)]);
  slide(nets, sides, middles, widths);

  // the height of everything.
  const tall = new Float64Array(layers);
  for (let i = 0; i < count; i++) tall[layer[i]] = Math.max(tall[layer[i]], sizes[i * 2 + 1]);
  const tops = new Float64Array(layers);
  const firstLane = new Float64Array(layers + 1);
  let height = 0;
  for (let gap = 0; gap <= layers; gap++) {
    const own = nets[gap];
    const { lane, count: used } = lanesOf(own.map(net => ({ tops: net.tops.map(({ x }) => x), bottoms: net.bottoms.map(({ x }) => x) })));
    own.forEach((net, i) => { net.lane = lane[i]; });
    firstLane[gap] = height + ABOVE;
    if (used) height += ABOVE + (used - 1) * LANE + BELOW;
    else if (gap && gap < layers) height += ABOVE + BELOW;
    if (gap === layers) break;
    tops[gap] = height;
    height += tall[gap];
  }

  const places = new Float64Array(count * 2);
  let left = Infinity;
  let right = -Infinity;
  for (let cell = 0; cell < middles.length; cell++) {
    const half = cell < count ? widths[cell] / 2 : 0;
    left = Math.min(left, middles[cell] - half);
    right = Math.max(right, middles[cell] + half);
  }
  for (let i = 0; i < count; i++) {
    places[i * 2] = middles[i] - widths[i] / 2 - left;
    places[i * 2 + 1] = tops[layer[i]];
  }
  const routes = from.map((source, i) => {
    const trunk = trunkOf[i];
    const [start, end] = pins[i];
    const route = [start.x - left, tops[layer[source]] + sizes[source * 2 + 1]];
    let x = start.x;
    const cross = (gap: number, next: number) => {
      if (next === x) return;
      const y = firstLane[gap] + netOf(trunk, gap).lane * LANE;
      route.push(x - left, y, next - left, y);
      x = next;
    };
    const [low, high] = [layer[source], layer[to[i]]];
    if (trunk.back) for (let at = low; at >= high; at--) cross(at + 1, pass(trunk, at));
    else for (let at = low + 1; at < high; at++) cross(at, pass(trunk, at));
    cross(high, end.x);
    route.push(end.x - left, tops[high]);
    return route;
  });
  return { width: right - left, height, places, routes };
}

// moves the ends of the edges along their blocks, to where the other end is.
function slide(nets: Net[][], sides: Pin[][], middles: ArrayLike<number>, widths: number[]) {
  const wanted = (pins: Pin[], others: Pin[]) => {
    const long = others.find(({ block }) => block < 0) ?? (others.length ? undefined : pins.find(({ block }) => block < 0));
    const at = long?.x ?? (others.length < 2 ? others[0].x : others.map(({ x }) => x).sort((a, b) => a - b)[others.length >> 1]);
    for (const pin of pins) if (pin.block >= 0) pin.want = at;
  };
  for (let round = 0; round < 6; round++) {
    const low = round % 2 === 0;
    for (const gap of nets) for (const { tops, bottoms } of gap) if (low) wanted(tops, bottoms); else wanted(bottoms, tops);
    for (let block = 0; block < widths.length; block++) spread(sides[block * 2 + (low ? 1 : 0)], middles[block], widths[block] / 2 - PORT);
  }
}

// as near to where each wants to be as the room between them allows.
function spread(pins: Pin[], middle: number, room: number) {
  if (!pins.length) return;
  pins.sort((a, b) => a.want - b.want);
  room = Math.max(0, room);
  const step = Math.min(PORT, pins.length > 1 ? Math.floor(room * 2 / (pins.length - 1)) : 0);
  const groups: { sum: number; size: number }[] = [];
  pins.forEach((pin, i) => {
    groups.push({ sum: pin.want - i * step, size: 1 });
    for (let last = groups.length - 1; last && groups[last - 1].sum / groups[last - 1].size > groups[last].sum / groups[last].size; last--) {
      groups[last - 1].sum += groups[last].sum;
      groups[last - 1].size += groups[last].size;
      groups.pop();
    }
  });
  let i = 0;
  for (const { sum, size } of groups) {
    const at = Math.round(Math.max(middle - room, Math.min(middle + room - (pins.length - 1) * step, sum / size)));
    for (let n = 0; n < size; n++, i++) pins[i].x = at + i * step;
  }
}

// blocks that are not connected are drawn beside each other, in rows.
export function layoutGraph({ sizes, edges, entry = -1, wide }: GraphShape): GraphLayout {
  const count = sizes.length / 2;
  let room = 0;
  for (let i = 0; i < count; i++) room += (sizes[i * 2] + BLOCK_GAP) * (sizes[i * 2 + 1] + ABOVE + BELOW);
  const widest = wide ?? Math.max(WIDE, 1.5 * Math.sqrt(room));
  const edgeCount = edges.length / 3;
  const part = Int32Array.from({ length: count }, (_, i) => i);
  const find = (block: number) => {
    while (part[block] !== block) block = part[block] = part[part[block]];
    return block;
  };
  for (let i = 0; i < edgeCount; i++) {
    const [a, b] = [find(edges[i * 3]), find(edges[i * 3 + 1])];
    part[Math.max(a, b)] = Math.min(a, b);
  }
  const parts = new Map<number, { blocks: number[]; edges: number[] }>();
  const own = new Int32Array(count);
  if (entry >= 0) parts.set(find(entry), { blocks: [], edges: [] });
  for (let i = 0; i < count; i++) {
    const at = find(i);
    if (!parts.has(at)) parts.set(at, { blocks: [], edges: [] });
    own[i] = parts.get(at)!.blocks.push(i) - 1;
  }
  for (let i = 0; i < edgeCount; i++) parts.get(find(edges[i * 3]))!.edges.push(i);

  const done = [...parts.values()].map(({ blocks, edges: list }) => ({
    blocks, list,
    ...layoutPart(blocks.flatMap(block => [sizes[block * 2], sizes[block * 2 + 1]]),
      list.map(i => own[edges[i * 3]]), list.map(i => own[edges[i * 3 + 1]]), list.map(i => edges[i * 3 + 2]),
      entry >= 0 && find(entry) === find(blocks[0]) ? own[entry] : -1, widest),
  }));
  const area = done.reduce((sum, { width, height }) => sum + (width + PART_GAP) * (height + PART_GAP), 0);
  const most = Math.max(done[0]?.width ?? 0, Math.sqrt(area * 2));
  const places = new Float64Array(count * 2);
  const routes: number[][] = Array.from({ length: edgeCount });
  let [x, y, row, width, height] = [0, 0, 0, 0, 0];
  for (const one of done) {
    if (x && x + one.width > most) {
      x = 0;
      y += row + PART_GAP;
      row = 0;
    }
    one.blocks.forEach((block, i) => {
      places[block * 2] = one.places[i * 2] + x;
      places[block * 2 + 1] = one.places[i * 2 + 1] + y;
    });
    one.list.forEach((edge, i) => { routes[edge] = one.routes[i].map((value, n) => value + (n % 2 ? y : x)); });
    width = Math.max(width, x + one.width);
    height = Math.max(height, y + one.height);
    row = Math.max(row, one.height);
    x += one.width + PART_GAP;
  }
  const starts = new Uint32Array(edgeCount + 1);
  routes.forEach((route, i) => { starts[i + 1] = starts[i] + route.length / 2; });
  const corners = new Float64Array(starts[edgeCount] * 2);
  routes.forEach((route, i) => corners.set(route, starts[i] * 2));
  return { width, height, places, corners, starts };
}
