import { addressValue, type Address } from '../rizin/analysisModel';

export type Part = { text: string } | { code: string } | { strong: string } | { text: string; to: string | number };
export type Block = { kind: 'text'; parts: Part[] } | { kind: 'head'; parts: Part[] } | { kind: 'list'; from: number | null; items: Part[][] } | { kind: 'table'; head: Part[][]; rows: Part[][][] } | { kind: 'code'; text: string };

export interface Places {
  named(name: string): string | number | undefined;
  has(address: string): boolean;
}

interface Known {
  functions: readonly { offset: Address; name: string }[];
  sections: readonly { vaddr: Address | null; covered?: string; vsize: number }[];
  offsetOf(address: Address): number | null;
}

export function placesOf({ functions, sections, offsetOf }: Known): Places {
  const starts = new Map<string, Address | undefined>();
  for (const { name, offset } of functions) {
    const short = name.slice(name.lastIndexOf('.') + 1);
    starts.set(short, starts.has(short) ? undefined : offset);
  }
  for (const { name, offset } of functions) starts.set(name, offset);
  return {
    named: name => starts.get(name),
    has: text => {
      const at = addressValue(text);
      return at !== null && (offsetOf(at) !== null || sections.some(({ vaddr, covered, vsize }) => {
        const from = addressValue(vaddr ?? covered);
        return from !== null && BigInt(at) >= BigInt(from) && BigInt(at) < BigInt(from) + BigInt(vsize);
      }));
    },
  };
}

const places = /0x[0-9a-f]+\b|[a-z_][\w.$@:]*\w(\(\))?/gi;

function linked(text: string, { named, has }: Places, code: boolean): Part[] {
  const out: Part[] = [];
  let from = 0;
  for (const match of text.matchAll(places)) {
    const [word] = match, name = word.replace('()', '');
    // plain words such as "read" or "main" in prose are not linked.
    const to = /^0x/i.test(word) ? has(word) ? word : undefined : code || word !== name || /[_.\d]/.test(name) ? named(name) : undefined;
    if (to === undefined) continue;
    if (match.index > from) out.push({ text: text.slice(from, match.index) });
    out.push({ text: word, to });
    from = match.index + word.length;
  }
  if (from < text.length) out.push({ text: text.slice(from) });
  return out;
}

function partsOf(line: string, known: Places): Part[] {
  return line.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).flatMap((piece): Part[] => {
    if (piece.length > 2 && piece[0] === '`' && piece.endsWith('`')) {
      const inside = piece.slice(1, -1), parts = linked(inside, known, true);
      return parts.length === 1 && 'to' in parts[0] ? parts : [{ code: inside }];
    }
    if (piece.length > 4 && piece.startsWith('**') && piece.endsWith('**')) return [{ strong: piece.slice(2, -2) }];
    return linked(piece, known, false);
  });
}

// a pipe in code or escaped belongs to the cell.
function cellsOf(line: string): string[] {
  const cells = [''];
  for (const [piece] of line.trim().matchAll(/\\\||`[^`]*`|[^]/g)) {
    if (piece === '|') cells.push(''); else cells[cells.length - 1] += piece === '\\|' ? '|' : piece;
  }
  if (cells[0] === '') cells.shift();
  if (cells[cells.length - 1] === '') cells.pop();
  return cells.map(cell => cell.trim());
}
const ruled = (line = '') => line.includes('|') && cellsOf(line).every(cell => /^:?-+:?$/.test(cell));

// only a few markdown forms. links and pictures stay text, so no answer can load or open anything.
export function readAnswer(text: string, known: Places): Block[] {
  const blocks: Block[] = [];
  let code: string[] | null = null, lines: string[] = [];
  const flush = () => {
    if (lines.length) blocks.push({ kind: 'text', parts: partsOf(lines.join('\n'), known) });
    lines = [];
  };
  const all = text.split('\n');
  for (let at = 0; at < all.length; at++) {
    const line = all[at];
    if (/^\s*```/.test(line)) {
      if (code) { blocks.push({ kind: 'code', text: code.join('\n') }); code = null; } else { flush(); code = []; }
      continue;
    }
    if (code) { code.push(line); continue; }
    if (line.includes('|') && ruled(all[at + 1])) {
      flush();
      const cells = (row: string) => cellsOf(row).map(cell => partsOf(cell, known)), rows: Part[][][] = [], top = cells(line);
      for (at += 2; all[at]?.includes('|'); at++) rows.push(cells(all[at]));
      at--;
      blocks.push({ kind: 'table', head: top, rows });
      continue;
    }
    const head = /^#{1,6}\s+(.+)$/.exec(line), item = /^\s*(?:[-*]|(\d+)[.)])\s+(.+)$/.exec(line), last = blocks[blocks.length - 1];
    if (head) { flush(); blocks.push({ kind: 'head', parts: partsOf(head[1], known) }); }
    else if (item) {
      const from = item[1] ? Number(item[1]) : null, parts = partsOf(item[2], known);
      const open = !lines.length && last?.kind === 'list' && (last.from === null) === (from === null);
      flush();
      if (open) last.items.push(parts); else blocks.push({ kind: 'list', from, items: [parts] });
    } else if (line.trim()) lines.push(line);
    else flush();
  }
  flush();
  if (code) blocks.push({ kind: 'code', text: code.join('\n') });
  return blocks;
}
