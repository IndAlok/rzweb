import type { Address } from '@/lib/rizin/analysisModel';
import type { GraphEdge } from '@/lib/rizin/graphs';
import type { Block } from './blocks';
import type { GraphShape } from './layout';
import type { Drawing } from './layout.worker';
import type { Box } from './viewport';

// how an edge is drawn: taken, not taken, or without a condition.
export const TAKEN = 0;
export const NOT_TAKEN = 1;
export const PLAIN = 2;

export interface Metrics {
  font: string;
  // the size of a letter, and the height of a row and of the head of a block.
  size: number;
  character: number;
  row: number;
  head: number;
}

export interface Shape {
  blocks: Block[];
  // the edges in the order of the layout, and their source, target and kind as numbers.
  edges: GraphEdge[];
  links: Int32Array;
  sizes: Float64Array;
  metrics: Metrics;
  // the block where the function starts.
  entry?: number;
}

export type Picture = Shape & Drawing;

// a row of a block. -1 is its head.
export interface Spot { block: number; row: number }

export const PAD = 9;
export const ABOVE_ROWS = 4;
const BELOW_ROWS = 5;

export const metricsOf = (font: string, size: number, character: number, row: number): Metrics => ({ font, size, character, row, head: row + 2 });

// what the layout needs to know: how large the blocks are and which edges connect them.
export function shapeOf(blocks: Block[], all: readonly GraphEdge[], metrics: Metrics, start?: Address): Shape {
  const { character, row, head } = metrics;
  const sizes = new Float64Array(blocks.length * 2);
  blocks.forEach(({ width, rows }, i) => {
    sizes[i * 2] = 2 * Math.ceil((width * character + 2 * PAD) / 2);
    sizes[i * 2 + 1] = head + (rows.length ? 1 + ABOVE_ROWS + rows.length * row + BELOW_ROWS : 2);
  });
  const index = new Map(blocks.map(({ node }, i) => [node.id, i]));
  const conditional = new Set(all.filter(({ type }) => type === 'fail').map(({ source }) => source));
  const kindOf = ({ source, type }: GraphEdge) => type === 'fail' ? NOT_TAKEN : type === 'jump' && conditional.has(source) ? TAKEN : PLAIN;
  // what comes first stands at the left: the way on when a condition does not hold.
  const edges = all.filter(({ source, target }) => index.has(source) && index.has(target))
    .sort((a, b) => index.get(a.source)! - index.get(b.source)! || Number(b.type === 'fail') - Number(a.type === 'fail'));
  const links = Int32Array.from(edges.flatMap(edge => [index.get(edge.source)!, index.get(edge.target)!, kindOf(edge)]));
  const entry = blocks.findIndex(({ node }) => start !== undefined && node.offset === start);
  return { blocks, edges, links, sizes, metrics, entry: entry < 0 ? undefined : entry };
}

export const layoutShape = ({ sizes, links, entry }: Shape, calls: boolean): GraphShape => ({ sizes, edges: links, ...calls ? { wide: 1800 } : { entry } });

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
// new names and colours can leave every block and edge where it is.
export const sameShape = (a: Shape, b: Shape) => same(a.sizes, b.sizes) && same(a.links, b.links);

export function blockBox({ places, sizes }: Picture, block: number): Box {
  const [left, top] = [places[block * 2], places[block * 2 + 1]];
  return { left, top, right: left + sizes[block * 2], bottom: top + sizes[block * 2 + 1] };
}

export function spotBox(picture: Picture, { block, row }: Spot): Box {
  const box = blockBox(picture, block);
  if (row < 0) return { ...box, bottom: box.top + picture.metrics.head };
  const top = box.top + picture.metrics.head + 1 + ABOVE_ROWS + row * picture.metrics.row;
  return { ...box, top, bottom: top + picture.metrics.row };
}

export function spotAt(picture: Picture, x: number, y: number): Spot | null {
  for (let block = picture.blocks.length - 1; block >= 0; block--) {
    const { left, top, right, bottom } = blockBox(picture, block);
    if (x < left || x >= right || y < top || y >= bottom) continue;
    const { rows } = picture.blocks[block];
    const row = Math.floor((y - top - picture.metrics.head - 1 - ABOVE_ROWS) / picture.metrics.row);
    return { block, row: Math.max(-1, Math.min(rows.length - 1, row)) };
  }
  return null;
}

// the address that a row stands for: that of its instruction, or of the next one.
export function addressAt({ blocks }: Pick<Picture, 'blocks'>, { block, row }: Spot): Address | undefined {
  const { node, rows } = blocks[block];
  return rows.slice(Math.max(0, row)).find(({ line }) => line)?.line!.offset ?? node.offset;
}

// the row of an address, which can lie inside an instruction. its block is known.
export function spotOf({ blocks }: Pick<Picture, 'blocks'>, id: string | undefined, address: Address | undefined): Spot | null {
  const block = blocks.findIndex(({ node }) => node.id === id);
  if (block < 0) return null;
  const { node, rows } = blocks[block];
  let row = rows.findIndex(({ line }) => line && line.offset === address);
  if (row < 0 && address !== undefined && address !== node.offset) {
    const at = BigInt(address);
    rows.forEach(({ line }, i) => { if (line && BigInt(line.offset) <= at) row = i; });
  }
  return { block, row };
}
