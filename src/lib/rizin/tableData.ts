import { displayCell, tableAddress, type Column } from '../../../mcp/src/tableContent';
import { runNow, type Work } from '../idle';
import { address64 } from './mappedPage';
export { displayCell, tableAddress, tableContent, type Column } from '../../../mcp/src/tableContent';

export interface Sort {
  column: number;
  descending: boolean;
}

export function fileOffset(value: unknown, fileSize: number) {
  const address = tableAddress(value);
  if (!address || !Number.isSafeInteger(fileSize)) return null;
  const offset = Number(address);
  return offset < fileSize ? offset : null;
}

export function lastByte(start: unknown, length: unknown) {
  const address = tableAddress(start);
  const size = address64(length);
  if (!address || !size || size === '0x0') return null;
  return tableAddress(String(BigInt(address) + BigInt(size) - 1n));
}

export function isNumeric<T>({ kind }: Column<T>) {
  return kind !== undefined && kind !== 'text';
}

// digits sort by value. their length comes first, so that plain string order works.
function nameKey(text: string) {
  const letters = /\P{ASCII}/u.test(text) ? text.normalize('NFD').replace(/\p{M}+/gu, '') : text;
  return letters.toLowerCase().replace(/[0-9]+/g, run => {
    const digits = run.replace(/^0+(?=.)/, '');
    return '0' + String.fromCharCode(digits.length) + digits;
  });
}

function decimal(address: string) {
  const value = Number(address);
  return String(Number.isSafeInteger(value) ? value : BigInt(address));
}

// rows that are searched as one text, and the most that is compared or read before the page gets a turn.
const BLOCK = 1024;

// the places of the chosen rows among all rows. null stands for all of them in their own order.
export type Selection = Uint32Array | null;

export interface TableIndex<T> {
  rows: readonly T[];
  // everything that a filter needs, made before someone types.
  prepare: () => Work<void>;
  select: (query: string, sort: Sort | null) => Work<Selection>;
}

export function tableIndex<T>(rows: readonly T[], columns: Column<T>[]): TableIndex<T> {
  const blocks = Math.ceil(rows.length / BLOCK);
  const found = { texts: [] as Block[], numbers: [] as Block[] };
  const orders = new Map<string, Uint32Array>();

  // one long text is searched much faster than many short ones.
  type Block = { text: string; starts: Uint32Array };
  function block(at: number, numeric: boolean): Block {
    const made = numeric ? found.numbers : found.texts;
    if (made[at]) return made[at];
    const first = at * BLOCK;
    const count = Math.min(BLOCK, rows.length - first);
    const starts = new Uint32Array(count + 1);
    const searched = columns.filter(column => isNumeric(column) === numeric);
    // joined at once. a text that grows piece by piece is put together only when it is searched.
    const parts: string[] = [];
    for (let i = 0, length = 0; i < count; i++) {
      for (const column of searched) {
        const cell = displayCell(column, rows[first + i]);
        if (!cell) continue;
        const part = !numeric ? cell.toLowerCase() : column.kind === 'number' ? cell : cell + '\n' + cell.split(' ').map(decimal).join('\n');
        parts.push(part);
        length += part.length + 1;
      }
      starts[i + 1] = length;
    }
    // line breaks between the cells, because no query holds one.
    return made[at] = { text: parts.join('\n'), starts };
  }

  function mark({ text, starts }: Block, term: string, first: number, marks: Uint8Array) {
    let row = 0;
    for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, starts[row])) {
      while (starts[row + 1] <= at) row++;
      marks[first + row++] = 1;
    }
  }

  function* prepare(): Work<void> {
    for (let at = 0; at < blocks; at++) {
      block(at, false);
      yield;
      block(at, true);
      yield;
    }
  }

  function* order({ column: index, descending }: Sort): Work<Uint32Array> {
    const name = index + (descending ? '-' : '+');
    const known = orders.get(name);
    if (known) return known;
    const column = columns[index];
    const numeric = isNumeric(column);
    // numbers aligned to the right compare as text.
    const keys: (string | null)[] = [];
    for (const row of rows) {
      const text = displayCell(column, row);
      keys.push(text && (numeric ? text.split(' ', 1)[0].padStart(20) : nameKey(text)));
      if (keys.length % BLOCK === 0) yield;
    }
    // missing values stay last in either direction and ties keep rizin's order.
    const compare = (i: number, j: number) => {
      const a = keys[i];
      const b = keys[j];
      if (a === b) return i - j;
      if (a === null) return 1;
      if (b === null) return -1;
      return a < b === descending ? 1 : -1;
    };
    let from = new Uint32Array(rows.length);
    let to = new Uint32Array(rows.length);
    for (let i = 0; i < from.length; i++) from[i] = i;
    for (let start = 0; start < from.length; start += BLOCK) {
      from.subarray(start, start + BLOCK).sort(compare);
      yield;
    }
    for (let width = BLOCK; width < from.length; width *= 2) {
      for (let start = 0; start < from.length; start += 2 * width) {
        const middle = Math.min(start + width, from.length);
        const end = Math.min(middle + width, from.length);
        let left = start;
        let right = middle;
        for (let at = start; at < end; at++) {
          to[at] = left < middle && (right >= end || compare(from[left], from[right]) < 0) ? from[left++] : from[right++];
          if (at % BLOCK === 0) yield;
        }
      }
      [from, to] = [to, from];
    }
    orders.set(name, from);
    return from;
  }

  function* select(query: string, sort: Sort | null): Work<Selection> {
    const term = query.trim().toLowerCase();
    const sorted = sort && columns[sort.column] ? yield* order(sort) : null;
    if (!term) return sorted;
    const byNumber = /^[0-9a-fx]+$/.test(term);
    // a table fills an address up with zeros in front.
    const filled = byNumber && term.replace(/^(?:0x)?0+(?=[0-9a-f])/, '0x');
    const marks = new Uint8Array(rows.length);
    for (let at = 0; at < blocks; at++) {
      mark(block(at, false), term, at * BLOCK, marks);
      if (byNumber) mark(block(at, true), term, at * BLOCK, marks);
      if (filled && filled !== term) mark(block(at, true), filled, at * BLOCK, marks);
      yield;
    }
    let count = 0;
    for (const hit of marks) count += hit;
    const chosen = new Uint32Array(count);
    for (let at = 0, next = 0; next < count; at++) {
      const row = sorted ? sorted[at] : at;
      if (marks[row]) chosen[next++] = row;
    }
    return chosen;
  }

  return { rows, prepare, select };
}

// the chosen rows themselves, for an export.
export function tableRows<T>(rows: readonly T[], columns: Column<T>[]) {
  const index = tableIndex(rows, columns);
  return (query: string, sort: Sort | null): readonly T[] => {
    const chosen = runNow(index.select(query, sort));
    return chosen ? Array.from(chosen, i => rows[i]) : rows;
  };
}
