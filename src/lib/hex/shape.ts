export const columnChoices = [8, 16, 32] as const;
// zero chooses by the room.
export type ColumnChoice = 0 | (typeof columnChoices)[number];

// bytes stand in groups of this many.
const GROUP = 8;
const EDGE = 1.5;
const GAP = 2;
// a byte and the space behind it.
const CELL = 3;
// 32 columns, and the zeros in front of an offset, leave this much for the names at the end of the row.
const NAMES = 20;

// where the parts of a row of bytes lie, in characters from its left edge.
export interface HexShape {
  columns: number;
  digits: number;
  // from one byte to the next.
  cell: number;
  bytesAt: number;
  // null while the text is hidden.
  textAt: number | null;
  namesAt: number;
  // without the names.
  width: number;
}

export type HexPart = 'bytes' | 'text';

export const byteAt = ({ bytesAt, cell }: Pick<HexShape, 'bytesAt' | 'cell'>, column: number) => bytesAt + column * cell + Math.floor(column / GROUP);

interface Room {
  size: number;
  // the characters that fit into the pane.
  room: number;
  choice: ColumnChoice;
  // spare shows it where the bytes leave the room.
  text: boolean | 'spare';
  // a small screen has no zeros in front of an offset.
  small?: boolean;
  // the least and the most characters of a byte that a finger has to hit.
  finger?: { least: number; most: number };
}

export function hexShape({ size, room, choice, text, small, finger }: Room): HexShape {
  const needed = Math.max(4, Math.max(0, size - 1).toString(16).length);
  const least = Math.max(CELL, finger?.least ?? 0);
  const shaped = (columns: number, shown: boolean, cell = least, digits = needed): HexShape => {
    const bytesAt = EDGE + digits + GAP;
    const end = byteAt({ bytesAt, cell }, columns - 1) + 2 + GAP;
    const namesAt = shown ? end + columns + GAP : end;
    return { columns, digits, cell, bytesAt, textAt: shown ? end : null, namesAt, width: namesAt - GAP + EDGE / 2 };
  };
  const free = (columns: number, shown: boolean) => room - shaped(columns, shown).width - (columns === 32 ? NAMES : 0);
  const columns = choice || [32, 16, 8].find(count => free(count, text === true) >= 0) || 4;
  const shown = text === 'spare' ? free(columns, true) >= 0 : text;
  const wider = finger ? Math.max(0, Math.floor(free(columns, shown) / columns * 10) / 10) : 0;
  const cell = Math.min(least + wider, Math.max(least, finger?.most ?? 0));
  const padded = shaped(columns, shown, cell, Math.max(8, needed));
  return !small && room - padded.namesAt >= NAMES ? padded : shaped(columns, shown, cell);
}

const within = (value: number, most: number) => Math.max(0, Math.min(most, value));

// the column of a point, for a pointer that went down in this part. it can be outside of the part by now.
export function columnAt({ columns, cell, bytesAt, textAt }: HexShape, x: number, part: HexPart): number {
  if (part === 'text' && textAt !== null) return within(Math.floor(x - textAt), columns - 1);
  // half of the space beside a byte belongs to it.
  const from = x - bytesAt + (cell - 2) / 2;
  const group = within(Math.floor(from / (GROUP * cell + 1)), Math.ceil(columns / GROUP) - 1);
  return within(group * GROUP + within(Math.floor((from - group * (GROUP * cell + 1)) / cell), GROUP - 1), columns - 1);
}

export function partAt({ bytesAt, textAt, namesAt }: HexShape, x: number): HexPart | 'offset' | 'names' {
  if (x < bytesAt - GAP / 2) return 'offset';
  if (x >= namesAt - GAP / 2) return 'names';
  return textAt !== null && x >= textAt - GAP / 2 ? 'text' : 'bytes';
}
