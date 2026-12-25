import { tinted } from '@/lib/rizin/listing';
import type { Address } from '@/lib/rizin/analysisModel';
import type { Hue } from '@/lib/rizin/operands';
import { formatAddressShort } from '@/lib/utils/format';
import { placesOf, visibleText } from '@/lib/visibleText';
import type { Run } from './blocks';
import { ABOVE_ROWS, blockBox, NOT_TAKEN, PAD, TAKEN, type Picture } from './picture';

// the light theme on paper, whatever the theme of the page is.
const ground = '#ffffff';
const block = '#f8fafc';
const ink = '#191b18';
const rule = '#d6dad1';
const edge = '#81887b';
const taken = '#2a6b26';
const notTaken = '#b32513';
const hues: Record<Hue, string> = {
  func: '#1d5fa9', lib: '#08666a', text: '#2a6b26', data: '#785300', ext: '#9d2f6d', flow: '#a03b04', 'ink-2': '#474c44', 'ink-3': '#5a6055',
};
const MARGIN = 24;

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
// some characters cannot stand in xml, not even as an entity.
const escaped = (text: string) => visibleText(text).replace(/[\ufffe\uffff]/g, '').replace(/[&<>"]/g, sign => entities[sign]);
const tag = (name: string, attributes: Record<string, string | number | undefined>, inner = '') =>
  `<${name}${Object.entries(attributes).map(([key, value]) => value === undefined ? '' : ` ${key}="${escaped(String(value))}"`).join('')}>${inner}</${name}>`;

// the whole graph as a file that every browser and most programs for drawings open.
export function graphSvg(picture: Picture, title: string, tints?: ReadonlyMap<Address, string>) {
  const { blocks, edges, links, corners, starts, width, height, metrics } = picture;
  const { character, row: rowHeight, head } = metrics;
  const base = Math.round(rowHeight / 2 + metrics.size * 0.35);
  const color = (kind: number) => kind === TAKEN ? taken : kind === NOT_TAKEN ? notTaken : edge;
  const text = (x: number, y: number, runs: Run[], fill?: string) => tag('text', { y }, runs.map(({ at, text, hue }) =>
    tag('tspan', { x: +(x + at * character).toFixed(1), fill: fill ?? (hue && hues[hue]) }, escaped(text.trimEnd()))).join(' '));

  const arrow = (kind: number, inner: string) => tag('marker', { id: 'arrow' + kind, viewBox: '0 0 8 6', refX: 4, refY: 6, markerWidth: 8, markerHeight: 6, markerUnits: 'userSpaceOnUse', fill: color(kind) }, inner);
  const arrows = arrow(TAKEN, tag('path', { id: 'tip', d: 'M0 0H8L4 6Z' })) + [NOT_TAKEN, 2].map(kind => arrow(kind, tag('use', { href: '#tip' }))).join('');
  const lines = edges.map((edge, i) => {
    const points = Array.from(corners.subarray(starts[i] * 2, starts[i + 1] * 2), at => +at.toFixed(1));
    const kind = links[i * 3 + 2];
    const [from, to] = [links[i * 3], links[i * 3 + 1]].map(end => blocks[end].node.label);
    return tag('path', {
      d: points.reduce((line, at, i) => line + (i % 2 ? ' ' : i ? 'L' : 'M') + at, ''),
      stroke: color(kind), 'stroke-dasharray': kind === NOT_TAKEN ? '5 3' : undefined, 'marker-end': `url(#arrow${kind})`,
    }, tag('title', {}, escaped(`${edge.label ?? edge.type ?? 'edge'} from ${from} to ${to}`)));
  });
  const drawn = blocks.map(({ node, address, name, hue, rows, width }, i) => {
    const { left, top, right, bottom } = blockBox(picture, i);
    const start = top + head + 1 + ABOVE_ROWS;
    const marked = rows.flatMap(({ line }, row) => {
      const tint = line && tints?.get(line.offset);
      return tint ? [tag('rect', { x: left + 2, y: start + row * rowHeight, width: right - left - 4, height: rowHeight, fill: tinted(block, tint) })] : [];
    });
    // an address stands alone in a file, so it keeps its prefix.
    const heads = [...address ? [{ at: 0, text: node.offset == null ? address : formatAddressShort(node.offset), hue: 'ink-3' as const }] : [],
      ...name ? [{ at: address ? width - placesOf(name) : 0, text: name, hue: address ? undefined : hue }] : []];
    return tag('rect', { x: left, y: top, width: right - left, height: bottom - top, fill: block, stroke: edge })
      + (rows.length ? tag('line', { x1: left, x2: right, y1: top + head, y2: top + head, stroke: rule }) : '') + marked.join('')
      + text(left + PAD, top + base + (address ? 1 : 2), heads)
      + rows.map((row, i) => text(left + PAD, start + i * rowHeight + base, row.runs())).join('');
  });
  const [w, h] = [Math.ceil(width) + 2 * MARGIN, Math.ceil(height) + 2 * MARGIN];
  return tag('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: `${-MARGIN} ${-MARGIN} ${w} ${h}`, width: w, height: h },
    tag('title', {}, escaped(title)) + tag('defs', {}, arrows) + tag('rect', { x: -MARGIN, y: -MARGIN, width: w, height: h, fill: ground })
    + tag('g', { fill: 'none' }, lines.join('')) + tag('g', { fill: ink, 'xml:space': 'preserve', 'font-family': metrics.font.replace(/^\S+ /, ''), 'font-size': metrics.size }, drawn.join('')));
}
