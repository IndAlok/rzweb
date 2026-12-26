import { formatAddress, formatAddressShort } from '@/lib/utils/format';
import { quotedOriginal, visibleLine } from '@/lib/visibleText';
import type { RzDisasmLine } from '@/types/rizin';
import { rowsByAddress } from './listing';
import type { ListingRows } from './listingRows';
import { lineText, type Known, type Token } from './operands';

export type RowText = 'rows' | 'bytes' | 'instructions';

// longer bytes, for example of a string, don't push the others aside.
const WIDEST = 30;

// lines of a listing as text. names and the source line are the ones that stand above a line.
export function listingText(lines: RzDisasmLine[], form: RowText, names: (line: RzDisasmLine) => string[] = () => [], source: (line: RzDisasmLine) => string | undefined = () => undefined): string {
  const text = ({ disasm }: RzDisasmLine) => disasm.split('\n').map(visibleLine);
  if (form === 'instructions') return lines.map(line => text(line).join('\n')).join('\n');
  const width = lines.reduce((most, { bytes }) => bytes.length > WIDEST ? most : Math.max(most, bytes.length), 0);
  return lines.flatMap(line => {
    const [first, ...rest] = text(line);
    const front = formatAddress(line.offset, 32) + (form === 'bytes' ? '  ' + line.bytes.padEnd(width) : '') + '  ';
    const [note, ...notes] = line.comment?.split('\n').map(visibleLine) ?? [];
    const written = source(line);
    return [
      ...names(line).map(name => name + ':'),
      ...written ? ['; ' + written] : [],
      front + first + (note !== undefined ? '  ; ' + note : ''),
      ...[...rest, ...notes.map(more => '; ' + more)].map(more => ' '.repeat(front.length) + more),
    ];
  }).join('\n');
}

const written = (tokens: Token[]) => tokens.map(({ text }) => text).join('');

// what a search looks through: all that a listing shows for a line, in small letters. a second line at the same address counts as a part of the first.
export function searchedText(lines: RzDisasmLine[], { above }: ListingRows, known: Known, bytes: boolean): string[] {
  const rows = rowsByAddress(lines);
  const texts = Array<string>(lines.length).fill('');
  lines.forEach((line, i) => {
    const { head, signature = '', labels = [], from = [], source } = above.get(i) ?? {};
    const { mnemonic, operands, notes } = lineText(line, known);
    texts[rows.get(line.offset)!] += [
      head?.original ? `${head.name} ${quotedOriginal(head.original)}` : head?.name ?? '', signature, ...labels.map(label => label + ':'), ...from.map(({ addr }) => formatAddressShort(addr)), source?.text ?? '',
      formatAddress(line.offset, 32), formatAddressShort(line.offset), bytes ? line.bytes : '',
      mnemonic.text + ' ' + written(operands), ...line.comment?.split('\n').map(visibleLine) ?? [], written(notes), '',
    ].join('\n').toLowerCase();
  });
  return texts;
}
