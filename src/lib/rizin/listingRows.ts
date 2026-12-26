import { linesShown, type SourceLine } from '../../../mcp/src/sourceLines';
import { formatAddressShort } from '@/lib/utils/format';
import { visibleLine, visibleText } from '@/lib/visibleText';
import type { RzDisasmLine, RzFunction, RzReference } from '@/types/rizin';
import { addAddress, type Address } from './analysisModel';
import { functionChanges } from './listing';

export interface FunctionHead {
  // null where the code belongs to no function.
  address: Address | null;
  name: string;
  original?: string;
  // a function can own blocks far from its start.
  continues: boolean;
  facts: string;
}

// what stands above an instruction. every part is one row, in this order.
export interface Above {
  gap?: boolean;
  head?: FunctionHead;
  signature?: string;
  labels?: string[];
  from?: RzReference[];
  source?: { text: string; at: SourceLine };
}

// the source lines that a file names, and how their paths are written.
export interface Sources {
  starts?: ReadonlyMap<Address, SourceLine>;
  name: (file: string) => string;
}

export interface ListingRows {
  // the first row of every line, and at the end the number of all rows.
  starts: Uint32Array;
  // the rows of a line in front of its instruction.
  lead: Uint8Array;
  above: ReadonlyMap<number, Above>;
}

// further lines of a comment or a structure are left to the inspector.
export const MOST_LINES = 40;

const linesIn = (text: string) => {
  let count = 1;
  for (let at = text.indexOf('\n'); at >= 0 && count < MOST_LINES; at = text.indexOf('\n', at + 1)) count++;
  return count;
};

// rizin prints name() for a function without known arguments.
export function signatureOf(fn: RzFunction) {
  const text = visibleLine((fn.signature ?? '').replace(/;?\s*$/, ''));
  return /^\S+\s*\(\s*\)$/.test(text) ? '' : text;
}

const amount = (count: number, one: string) => `${count.toLocaleString()} ${one}${count === 1 ? '' : 's'}`;

// the indegree of rizin also counts the jumps inside the function.
export function factsOf({ realsz, size, nbbs }: RzFunction, references: readonly RzReference[]) {
  const calls = references.filter(({ type }) => type === 'CALL').length;
  return [amount(realsz || size, 'byte'), nbbs > 0 && amount(nbbs, 'block'), calls > 0 && 'called from ' + amount(calls, 'place')]
    .filter(Boolean).join(', ');
}

// the rows of a listing, all of one height, so that nothing has to be measured.
export function listingRows(lines: RzDisasmLine[], functions: ReadonlyMap<Address, RzFunction>, sources?: Sources): ListingRows {
  const starts = new Uint32Array(lines.length + 1);
  const lead = new Uint8Array(lines.length);
  const above = new Map<number, Above>();
  const changes = functionChanges(lines);
  const written = sources?.starts && linesShown(lines.map(line => line.offset), sources.starts);
  let rows = 0;
  for (let i = 0; i < lines.length; i++) {
    const { offset, flags, xrefs, disasm, comment } = lines[i];
    starts[i] = rows;
    const owner = changes.get(i);
    let own = '';
    const source = written?.get(offset);
    if (owner !== undefined || flags.length || xrefs.length || source) {
      const parts: Above = {};
      if (owner !== undefined) {
        const fn = owner === null ? undefined : functions.get(owner);
        const continues = owner !== null && owner !== offset;
        const signature = fn && !continues && signatureOf(fn);
        own = owner === null ? '' : fn?.name || formatAddressShort(owner);
        parts.head = { address: owner, name: visibleText(own), original: fn?.original, continues, facts: fn && !continues ? factsOf(fn, xrefs) : '' };
        if (i) parts.gap = true;
        if (signature) parts.signature = signature;
      }
      const labels = flags.filter(flag => flag !== own);
      if (labels.length) parts.labels = labels.map(visibleText);
      if (xrefs.length) parts.from = xrefs;
      if (source) {
        parts.source = { text: visibleText(sources!.name(source.file) + ':' + source.line), at: source };
        // a second line at the same address does not name it again.
        written!.delete(offset);
      }
      lead[i] = Object.keys(parts).length;
      if (lead[i]) above.set(i, parts);
    }
    rows += lead[i] + Math.max(linesIn(disasm), comment ? linesIn(comment) : 1);
  }
  starts[lines.length] = rows;
  return { starts, lead, above };
}

// the line that holds a row.
export function lineAt({ starts }: ListingRows, row: number) {
  let low = 0;
  let high = starts.length - 2;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (starts[middle] <= row) low = middle;
    else high = middle - 1;
  }
  return low;
}

export interface Columns {
  // in characters, with the space behind them. 0 hides a column.
  address: number;
  bytes: number;
  mnemonic: number;
  arrows: boolean;
}

// in characters. eight lanes and the way to the instruction.
export const ARROWS = 8;
const OPERANDS = 24;
const NOTES = 12;
// the page that a long function shows first. its rest must not move the columns.
const PAGE = 64;

// with the prefix that some of x86 have.
export const mnemonicOf = (disasm: string) => /^(?:(?:notrack|bnd|lock|rep(?:n?[ez])?|xacquire|xrelease) )?\S*/.exec(disasm)![0];

// the bytes go first in a narrow pane, then the arrows.
export function columnsFor(lines: RzDisasmLine[], room: number, show: { address: boolean; bytes: boolean; phone: boolean }): Columns {
  let [digits, size, mnemonic] = [8, 1, 7];
  for (const { offset, bytes, disasm, type } of lines.slice(0, PAGE)) {
    digits = Math.max(digits, formatAddressShort(offset).length - 2);
    if (type === 'data') continue;
    size = Math.max(size, bytes.length);
    mnemonic = Math.max(mnemonic, Math.min(12, mnemonicOf(disasm).replace(/^.* /, '').length));
  }
  // a phone has no room for leading zeros, and few functions are longer than 64 KiB.
  if (show.phone) digits = Math.min(8, lines.length ? formatAddressShort(addAddress(lines[0].offset, 0xffff)).length - 2 : 8);
  const address = show.address ? digits + 2 : 0;
  const width = size > 8 ? 18 : 10;
  const code = address + mnemonic + 1 + OPERANDS;
  return {
    address,
    mnemonic: mnemonic + 1,
    bytes: !show.phone && show.bytes && room >= code + NOTES + ARROWS + width ? width : 0,
    arrows: !show.phone && room >= code + NOTES + ARROWS,
  };
}

// a note that would lose more than its end is left to the title of its row.
export const holdsNote = (room: number, length: number) => room >= Math.min(NOTES, length);

// longer lines are cut, and the inspector has the rest.
const WIDEST = 240;

export const longest = (text: string) => text.includes('\n') ? Math.max(...text.split('\n', MOST_LINES).map(line => line.length)) : text.length;

// how many characters the lines have behind their mnemonic. with strings, their notes count as well.
export function widestText(lines: RzDisasmLine[], strings: ReadonlyMap<Address, string> | null, originals?: ReadonlyMap<Address, string>) {
  let most = 0;
  for (const { disasm, comment, refs, jump } of lines) {
    let length = longest(disasm) - Math.max(0, disasm.indexOf(' '));
    if (strings && comment) length += longest(comment) + 4;
    const string = strings && refs.length ? strings.get(refs[0].addr) : undefined;
    if (string) length += Math.min(64, string.length) + 6;
    const original = strings && originals?.get(jump ?? refs[0]?.addr);
    if (original) length += original.length + 6;
    most = Math.max(most, length);
  }
  return Math.min(WIDEST, most);
}

// how many of them stand in a row with commas between them, with the count of the others behind them.
export function fitting(texts: string[], room: number) {
  let used = -2;
  let fits = 0;
  for (let i = 0; i < texts.length; i++) {
    used += texts[i].length + 2;
    if (used > room) return Math.max(1, fits);
    if (used + ` and ${texts.length - i - 1} more`.length <= room) fits = i + 1;
  }
  return texts.length;
}

const kinds = [
  { words: 'from', of: (type: string) => type === 'CODE' },
  { words: 'called from', of: (type: string) => type === 'CALL' },
  { words: 'used at', of: (type: string) => type !== 'CODE' && type !== 'CALL' },
];

// the references to a place by kind, as many as the row holds.
export function referenceGroups(references: RzReference[], room: number) {
  const groups = kinds.map(({ words, of }) => ({ words, references: references.filter(({ type }) => of(type)) })).filter(group => group.references.length);
  const texts = groups.flatMap(({ words, references: refs }) => refs.map(({ addr }, i) => (i ? '' : words + ' ') + formatAddressShort(addr)));
  let left = fitting(texts, room);
  const more = texts.length - left;
  return {
    more,
    groups: groups.flatMap(({ words, references: refs }) => {
      const shown = refs.slice(0, Math.max(0, left));
      left -= shown.length;
      return shown.length ? [{ words, references: shown }] : [];
    }),
  };
}
