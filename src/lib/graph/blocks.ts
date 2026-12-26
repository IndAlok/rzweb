import type { BlockRow, BlockText } from '@/lib/rizin/flowGraph';
import type { Address } from '@/lib/rizin/analysisModel';
import type { GraphElements, GraphNode } from '@/lib/rizin/graphs';
import { mnemonicOf } from '@/lib/rizin/listingRows';
import { lineText, originalsIn, type Hue, type Known } from '@/lib/rizin/operands';
import { formatAddressShort, isLibrary } from '@/lib/utils/format';
import { cutText, fitting, placesOf, quotedOriginal, visibleLine, visibleText } from '@/lib/visibleText';
import type { RzDisasmLine } from '@/types/rizin';

// a piece of text in one colour. at counts places from the left, a wide letter has two.
export interface Run { at: number; text: string; hue?: Hue }

export interface Row {
  // the instruction in this row. a line about the block has none.
  line?: RzDisasmLine;
  runs: () => Run[];
}

export function rowText(row: Row) {
  let end = 0;
  return row.runs().map(({ at, text }) => {
    const gap = ' '.repeat(at - end);
    end = at + placesOf(text);
    return gap + text;
  }).join('');
}

export interface Block {
  node: GraphNode;
  // stand in its head. a graph of calls has only names.
  address: string;
  name: string;
  // what the block does, for the parts of the graph where its text cannot be read.
  hue?: Hue;
  rows: Row[];
  // in places.
  width: number;
}

// longer rows and names are cut. the list has all of them.
const WIDEST = 80;
const NAME = 48;

type CodeRow = Extract<BlockRow, { line: object }>;

function fitted(runs: Run[]): Run[] {
  const last = runs[runs.length - 1];
  if (!last || last.at + placesOf(last.text) <= WIDEST) return runs;
  return runs.filter(({ at }) => at < WIDEST).map((run, i, all) =>
    i < all.length - 1 && run.at + placesOf(run.text) < WIDEST ? run : { ...run, text: fitting(run.text, WIDEST - 1 - run.at) + '…' });
}

const remarksOf = ({ line, remarks }: CodeRow, known: Known) => [...remarks.map(visibleLine), ...originalsIn(line, known).map(quotedOriginal)];

function codeRuns(row: CodeRow, addresses: number, mnemonics: number, known: Known): Run[] {
  const { mnemonic, operands } = lineText(row.line, known);
  const runs: Run[] = addresses ? [{ at: 0, text: formatAddressShort(row.line.offset).slice(2), hue: 'ink-3' }] : [];
  let at = addresses;
  const add = (text: string, hue?: Hue) => {
    runs.push({ at, text, hue });
    at += placesOf(text);
  };
  add(mnemonic.text, mnemonic.hue);
  at = Math.max(at + 1, addresses + mnemonics);
  for (const { text, hue } of operands) add(text.replace(/\n/g, ' '), hue);
  remarksOf(row, known).forEach((remark, i) => {
    if (!i) at += 2;
    add(i ? ', ' : '; ', 'ink-3');
    add(remark, /^["']/.test(remark) ? 'text' : 'ink-3');
  });
  return fitted(runs);
}

const codeWidth = (row: CodeRow, addresses: number, mnemonics: number, known: Known) => {
  const { line } = row;
  const remarks = remarksOf(row, known);
  const text = line.disasm.split('\n').map(visibleLine).join(' ');
  const first = mnemonicOf(text).length;
  return addresses + Math.max(first + 1, mnemonics) + Math.max(0, placesOf(text) - first - 1)
    + (remarks.length ? 2 + remarks.reduce((sum, remark) => sum + 2 + placesOf(remark), 0) : 0);
};

// what a block of code does first of all: leave the function, call others or use a string.
function hueOf(node: GraphNode, rows: BlockRow[], leaves: boolean, { names, strings }: Known): Hue | undefined {
  if (node.external) return 'ext';
  if (leaves) return 'flow';
  let hue: Hue | undefined;
  for (const { line } of rows) {
    if (line && /call/.test(line.type)) {
      if (!isLibrary(names.get(line.jump ?? -1) ?? line.disasm)) return 'func';
      hue = 'lib';
    } else if (!hue && line?.refs.some(({ addr }) => strings.has(addr))) hue = 'text';
  }
  return hue;
}

export interface BlockOptions {
  calls: boolean;
  // without it, only the heads of the blocks are drawn.
  text: boolean;
  addresses: boolean;
  known: Known;
}

const NO_TEXT: BlockText = { labels: [], rows: [] };

const named = (name: string, original?: string) => original ? `${name} ${quotedOriginal(original)}` : name;

// what is written in every block of a graph. rows are put together when they come into view.
export function blocksOf({ nodes, edges }: GraphElements, texts: ReadonlyMap<string, BlockText>, { calls, text, addresses, known }: BlockOptions): Block[] {
  if (calls) return nodes.map(node => {
    const name = cutText(named(visibleText(node.label) || '<unnamed>', node.original), NAME) + (node.kind === 'data' ? ', data' : '') + (node.expandable ? ' +' : '');
    return { node, address: '', name, hue: node.kind === 'import' || isLibrary(node.label) ? 'lib' : node.kind ? 'ext' : 'func', rows: [], width: placesOf(name) };
  });
  const cases = new Map<string, string[]>();
  const followed = new Set<string>();
  for (const { source, target, type, label } of edges) {
    followed.add(source);
    if (type === 'switch' && label) cases.set(target, [...cases.get(target) ?? [], label]);
  }
  const digitsOf = (offset?: Address) => offset == null ? '' : formatAddressShort(offset).slice(2);
  const digits = addresses && text ? 2 + nodes.reduce((most, { offset }) => Math.max(most, digitsOf(offset).length), 4) : 0;
  return nodes.map((node, i) => {
    const { labels, rows: lines } = texts.get(node.id) ?? NO_TEXT;
    const own = node.offset == null ? undefined : known.names.get(node.offset);
    // the labels of cases are those of the edges, which name all of them at once.
    const names = [own && named(visibleText(own), known.originals?.get(node.offset!)), ...[...cases.get(node.id) ?? [], ...labels.filter(name => name !== own && !/^(?:case |default$)/.test(name))].map(visibleText)];
    const name = cutText(names.filter(Boolean).join(', '), NAME);
    const address = digitsOf(node.offset) || cutText(visibleText(node.label), NAME);
    const shown = text ? lines : [];
    const mnemonics = 1 + Math.min(12, shown.reduce((most, { line }) => line ? Math.max(most, mnemonicOf(line.disasm).length) : most, 6));
    const rows = shown.map((row): Row => row.line
      ? { line: row.line, runs: once(() => codeRuns(row, digits, mnemonics, known)) }
      : { runs: once(() => [{ at: 0, text: cutText(visibleLine(row.text), WIDEST), hue: row.text[0] === ';' ? 'ink-3' : 'ink-2' }]) });
    if (node.external) rows.unshift({ runs: () => [{ at: 0, text: 'outside the function', hue: 'ink-3' }] });
    const width = shown.reduce((most, row) => Math.max(most, row.line ? codeWidth(row, digits, mnemonics, known) : placesOf(visibleLine(row.text))), node.external ? 20 : 0);
    return {
      node, address, name, rows, hue: hueOf(node, lines, i > 0 && !followed.has(node.id), known),
      width: Math.max(placesOf(address) + (name && 3 + placesOf(name) || 0), Math.min(WIDEST, width)),
    };
  });
}

function once<T>(read: () => T) {
  let value: T | undefined;
  return () => value ??= read();
}
