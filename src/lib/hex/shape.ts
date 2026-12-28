export const columnChoices = [8, 16, 32] as const;
export type ColumnChoice = 0 | (typeof columnChoices)[number];

const GROUP = 8;
const EDGE = 1.5;
const GAP = 2;
const CELL = 3;
const NAMES = 20;

export interface HexShape {
  columns: number;
  digits: number;
  cell: number;
  bytesAt: number;
  textAt: number | null;
  namesAt: number;
  width: number;
}

export type HexPart = 'bytes' | 'text';

export const byteAt = ({ bytesAt, cell }: Pick<HexShape, 'bytesAt' | 'cell'>, column: number) => bytesAt + column * cell + Math.floor(column / GROUP);

interface Room {
  size: number;
  room: number;
  choice: ColumnChoice;
  // 'spare' shows text only if the bytes leave room.
  text: boolean | 'spare';
  small?: boolean;
  // min and max characters per byte as a touch target.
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

// the pointer may have left the part it started in.
export function columnAt({ columns, cell, bytesAt, textAt }: HexShape, x: number, part: HexPart): number {
  if (part === 'text' && textAt !== null) return within(Math.floor(x - textAt), columns - 1);
  // half the gap beside a byte belongs to it.
  const from = x - bytesAt + (cell - 2) / 2;
  const group = within(Math.floor(from / (GROUP * cell + 1)), Math.ceil(columns / GROUP) - 1);
  return within(group * GROUP + within(Math.floor((from - group * (GROUP * cell + 1)) / cell), GROUP - 1), columns - 1);
}

export function partAt({ bytesAt, textAt, namesAt }: HexShape, x: number): HexPart | 'offset' | 'names' {
  if (x < bytesAt - GAP / 2) return 'offset';
  if (x >= namesAt - GAP / 2) return 'names';
  return textAt !== null && x >= textAt - GAP / 2 ? 'text' : 'bytes';
}
