import { linesShown, type SourceLine } from '../../../mcp/src/sourceLines';
import { formatAddressShort } from '@/lib/utils/format';
import { visibleLine, visibleText } from '@/lib/visibleText';
import type { RzDisasmLine, RzFunction, RzReference } from '@/types/rizin';
import { addAddress, type Address } from './analysisModel';
import { functionChanges } from './listing';

export interface FunctionHead {
  address: Address | null;
  name: string;
  original?: string;
  continues: boolean;
  facts: string;
}

export interface Above {
  gap?: boolean;
  head?: FunctionHead;
  signature?: string;
  labels?: string[];
  from?: RzReference[];
  source?: { text: string; at: SourceLine };
}

export interface Sources {
  starts?: ReadonlyMap<Address, SourceLine>;
  name: (file: string) => string;
}

export interface ListingRows {
  starts: Uint32Array;
  lead: Uint8Array;
  above: ReadonlyMap<number, Above>;
}

export const MOST_LINES = 40;

const linesIn = (text: string) => {
  let count = 1;
  for (let at = text.indexOf('\n'); at >= 0 && count < MOST_LINES; at = text.indexOf('\n', at + 1)) count++;
  return count;
};

// rizin prints name() when arguments are unknown.
export function signatureOf(fn: RzFunction) {
  const text = visibleLine((fn.signature ?? '').trimEnd().replace(/;$/, ''));
  return /^\S+\s*\(\s*\)$/.test(text) ? '' : text;
}

const amount = (count: number, one: string) => `${count.toLocaleString('en')} ${one}${count === 1 ? '' : 's'}`;

// rizin's indegree includes internal jumps.
export function factsOf({ realsz, size, nbbs }: RzFunction, references: readonly RzReference[]) {
  const calls = references.filter(({ type }) => type === 'CALL').length;
  return [amount(realsz || size, 'byte'), nbbs > 0 && amount(nbbs, 'block'), calls > 0 && 'called from ' + amount(calls, 'place')]
    .filter(Boolean).join(', ');
}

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
  address: number;
  bytes: number;
  mnemonic: number;
  arrows: boolean;
}

export const ARROWS = 8;
const OPERANDS = 24;
const NOTES = 12;
// columns follow the first page, so the rest does not move them.
const PAGE = 64;

export const mnemonicOf = (disasm: string) => /^(?:(?:notrack|bnd|lock|rep(?:n?[ez])?|xacquire|xrelease) )?\S*/.exec(disasm)![0];

// narrow panes drop bytes first, then arrows.
export function columnsFor(lines: RzDisasmLine[], room: number, show: { address: boolean; bytes: boolean; phone: boolean }): Columns {
  let [digits, size, mnemonic] = [8, 1, 7];
  for (const { offset, bytes, disasm, type } of lines.slice(0, PAGE)) {
    digits = Math.max(digits, formatAddressShort(offset).length - 2);
    if (type === 'data') continue;
    size = Math.max(size, bytes.length);
    mnemonic = Math.max(mnemonic, Math.min(12, mnemonicOf(disasm).replace(/^.* /, '').length));
  }
  // phones drop leading zeros. few functions exceed 64 kib.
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

// notes losing more than their end move to the row title.
export const holdsNote = (room: number, length: number) => room >= Math.min(NOTES, length);

const WIDEST = 240;

export const longest = (text: string) => text.includes('\n') ? Math.max(...text.split('\n', MOST_LINES).map(line => line.length)) : text.length;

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
