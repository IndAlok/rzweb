import { expect, it } from 'vitest';
import type { GraphElements } from '@/lib/rizin/graphs';
import { readListing } from '@/lib/rizin/listing';
import { blocksOf } from '../blocks';
import { layoutGraph } from '../layout';
import { layoutShape, metricsOf, shapeOf, type Picture } from '../picture';
import { strokesOf } from '../strokes';
import { graphSvg } from '../svg';

const [cmp, ret] = readListing({ updatedAt: 0, disasm: { ops: [{ offset: 0x1000, size: 3, disasm: 'cmp edi, 0x70', type: 'cmp' }, { offset: 0x1010, size: 1, disasm: 'ret', type: 'ret' }] } }).lines;
const graph: GraphElements = {
  nodes: [{ id: 'a', label: 'a<b>&"', offset: 0x1000 }, { id: 'b', label: 'loop\u0001\ufffe', offset: 0x1010 }],
  edges: [{ source: 'a', target: 'b', type: 'fail' }, { source: 'a', target: 'b', type: 'jump' }, { source: 'b', target: 'b', label: 'again' }],
  source: 'agf', truncated: false, totals: { nodes: 2, edges: 3 },
};
const texts = new Map([['a', { labels: ['<script>'], rows: [{ line: cmp, remarks: [] }] }], ['b', { labels: [], rows: [{ line: ret, remarks: [] }] }]]);
const blocks = blocksOf(graph, texts, { calls: false, text: true, addresses: true, known: { names: new Map(), strings: new Map() } });
const shape = shapeOf(blocks, graph.edges, metricsOf('12px monospace', 12, 7, 17), { start: 0x1000 });
const layout = layoutGraph(layoutShape(shape, false));
const picture: Picture = { ...shape, ...layout, ...strokesOf(layout, [1, 0, 2]) };

const count = (text: string, part: string) => text.split(part).length - 1;

it('draws a jump between functions with dashes', () => {
  const links = shapeOf(blocks, [{ source: 'a', target: 'b', type: 'call' }, { source: 'a', target: 'b', type: 'jump' }], shape.metrics, { calls: true });
  const laid = layoutGraph(layoutShape(links, true));
  const file = graphSvg({ ...links, ...laid, ...strokesOf(laid, [links.links[2], links.links[5]]) }, 'Call graph');
  expect(file.match(/<path[^>]*stroke-dasharray[^>]*><title>([^<]*)/g)?.map(path => path.replace(/.*<title>/, ''))).toEqual([expect.stringMatching(/^jump from a/)]);
});

it('draws every block and every edge once', () => {
  const file = graphSvg(picture, 'Control flow graph');
  expect(count(file, '<rect')).toBe(graph.nodes.length + 1);
  expect(count(file, '<path')).toBe(graph.edges.length + 1);
  expect(count(file, 'stroke-dasharray')).toBe(1);
  expect(file).toContain('>again from loop\\x01\\ufffe to loop\\x01\\ufffe<');
});

it('has words in the text in the order of the listing', () => {
  const words = graphSvg(picture, 'Control flow graph').replace(/<title>.*?<\/title>/g, '').replace(/<[^>]*>/g, '');
  expect(words).toContain('0x1000 &lt;script&gt;');
  expect(words).toContain('1000 cmp edi');
});

it('stays a valid file with names of any kind', () => {
  const file = graphSvg(picture, 'a & b < "c"\u0000');
  expect(file).not.toMatch(/[^\t\n\r\x20-\ufffd]/u);
  expect(file).not.toContain('<b>');
  const open: string[] = [];
  for (const [, end, name] of file.matchAll(/<(\/?)([a-z]+)[^<>]*>/g)) {
    if (end) expect(open.pop()).toBe(name);
    else open.push(name);
  }
  expect(open).toEqual([]);
});

it('shows the colour of a highlighted instruction', () => {
  expect(count(graphSvg(picture, '', new Map([[0x1000, 'red']])), '<rect')).toBe(graph.nodes.length + 2);
});

it('keeps the spaces inside a text', () => {
  const spaced = blocksOf(graph, new Map([['a', { labels: [], rows: [{ line: cmp, remarks: ['"a   b"'] }] }]]), { calls: false, text: true, addresses: true, known: { names: new Map(), strings: new Map() } });
  const file = graphSvg({ ...picture, blocks: spaced }, '');
  expect(file).toContain('&quot;a   b&quot;');
  expect(file).toMatch(/<g [^>]*xml:space="preserve"/);
});
