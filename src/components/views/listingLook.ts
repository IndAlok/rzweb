import { ARROWS, type Columns } from '@/lib/rizin/listingRows';
import { lineText, type Known, type Token } from '@/lib/rizin/operands';
import type { RzDisasmLine } from '@/types/rizin';

// what all lines of a listing have in common.
export interface ListingLook {
  // the ids of the rows start with it.
  id: string;
  known: Known;
  columns: Columns;
  // the characters that fit into a row.
  room: number;
  rowHeight: number;
  phone: boolean;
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
