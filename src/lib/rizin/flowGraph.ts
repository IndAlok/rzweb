import type { RzDisasmLine } from '@/types/rizin';
import { addAddress, addressValue, type Address } from './analysisModel';
import type { GraphElements } from './graphs';
import { readGraph, readListing } from './listing';
import type { FunctionDetailCacheEntry } from './rizinProtocol';

// an instruction with what rizin remarks on it, or a line of text about the whole block.
export type BlockRow = { line: RzDisasmLine; remarks: string[] } | { line?: undefined; text: string };

export interface BlockText {
  // names of its address.
  labels: string[];
  rows: BlockRow[];
}

// a flow graph with the text of each block by its id.
export interface FlowGraph extends GraphElements { texts: ReadonlyMap<string, BlockText> }

type Lines = ReadonlyMap<Address, RzDisasmLine>;

const label = /^;-- (.*?):?(?:; .*)?$/;
// references, variables and sections. other remarks belong to the instruction below them.
const aboutBlock = /^; (?:[A-Z]+ XREFS? |(?:var|arg) .* @ |\[\d+\] )/;

function linesIn(lines: Lines, start: Address, size: number) {
  const end = BigInt(start) + BigInt(size);
  const found: RzDisasmLine[] = [];
  let at: Address | null = start;
  while (at !== null && BigInt(at) < end) {
    const line = lines.get(at);
    if (!line?.size) break;
    found.push(line);
    at = addAddress(at, line.size);
  }
  return found;
}

// jumps inside the function, which are edges of the graph.
function drawn(text: string, lines: Lines) {
  const places = /^; CODE XREFS? /.test(text) ? text.match(/[@,] [^\s,]+/g) ?? [] : [];
  return places.length > 0 && places.every(place => lines.has(addressValue(place.slice(2)) ?? -1));
}

// rizin prints a block as text without addresses. its instructions are the ones that the listing has in this range.
export function blockText(body: string, own: RzDisasmLine[], lines: Lines): BlockText {
  const texts = body.split('\n').map(text => text.replace(/^▸ /, '').trim()).filter(text => text && !drawn(text, lines));
  // the signature of the function stands above its first instruction.
  let above = texts.filter(text => text[0] !== ';').length - own.length;
  const matched = own.length > 0 && above >= 0;
  const labels: string[] = [];
  const rows: BlockRow[] = [];
  let remarks: string[] = [];
  let next = 0;
  let code = false;
  for (const text of texts) {
    const name = label.exec(text)?.[1];
    if (name && !code) labels.push(name);
    else if (text[0] === ';') {
      if (matched && !aboutBlock.test(text)) remarks.push(name ?? text.slice(1).trim());
      else rows.push({ text });
    } else if (matched && above-- <= 0) {
      rows.push({ line: own[next++], remarks });
      remarks = [];
      code = true;
    } else {
      rows.push({ text });
      code = !matched;
    }
  }
  return { labels, rows: [...rows, ...remarks.map(text => ({ text: '; ' + text }))] };
}

export function readFlowGraph(detail: FunctionDetailCacheEntry): FlowGraph {
  const graph = readGraph(detail);
  const lines: Lines = new Map(readListing(detail).lines.map(line => [line.offset, line]));
  const sizes = new Map((detail.blocks ?? []).map(({ addr, size }) => [addressValue(addr), size ?? 0]));
  return {
    ...graph,
    texts: new Map(graph.nodes.map(({ id, offset, body = '' }) =>
      [id, blockText(body, offset == null ? [] : linesIn(lines, offset, sizes.get(offset) ?? 0), lines)])),
  };
}
