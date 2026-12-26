import type { Address } from '@/lib/rizin/analysisModel';
import { ARROWS, type Columns } from '@/lib/rizin/listingRows';
import { lineText, type Hue, type Known, type Token } from '@/lib/rizin/operands';
import { formatAddress } from '@/lib/utils/format';
import type { RzDisasmLine } from '@/types/rizin';

export const hues: Record<Hue, string> = {
  func: 'text-func', lib: 'text-lib', text: 'text-text', data: 'text-data', ext: 'text-ext', flow: 'text-flow', 'ink-2': 'text-ink-2', 'ink-3': 'text-ink-3',
};

// the leading zeros and the digits. eight are enough on a phone to tell the lines of a function apart, and the name of the row has the whole address.
export function addressParts(address: Address, phone: boolean) {
  const text = formatAddress(address, 32).slice(2);
  const digits = text.replace(/^0+(?=.)/, '');
  if (!phone) return [text.slice(0, text.length - digits.length), digits];
  return ['', digits.length > 8 ? '\u2026' + digits.slice(-7) : digits];
}

// what all lines of a listing have in common.
export interface ListingLook {
  // the ids of the rows start with it.
  id: string;
  known: Known;
  columns: Columns;
  // the characters of a row that are in view.
  room: number;
  rowHeight: number;
  phone: boolean;
  // what is searched, in small letters.
  term: string;
  // without a mouse there is no title. what is cut can be scrolled to instead.
  touch: boolean;
}

// the space at the left edge, in characters.
export const EDGE = 1;

// where the instruction starts, in characters.
export const codeStart = ({ address, arrows, bytes }: Columns) => EDGE + address + (arrows ? ARROWS : 0) + bytes;

const lengthOf = (tokens: Token[]) => tokens.reduce((sum, { text }) => sum + text.length, 0);

// where the notes of a line start, and with them the field for its comment.
export function notesStart(line: RzDisasmLine, { known, columns }: Pick<ListingLook, 'known' | 'columns'>) {
  const { mnemonic, operands } = lineText(line, known);
  return codeStart(columns) + (mnemonic.text ? Math.max(columns.mnemonic, mnemonic.text.length + 1) : 0) + lengthOf(operands) + 2;
}
