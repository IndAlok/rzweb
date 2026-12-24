import { displayCell, tableAddress, type Column } from '../../../mcp/src/tableContent';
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

function isNumeric<T>({ kind }: Column<T>) {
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

// a large table is filtered on every key press, so the text and the order of its rows are kept.
export function tableRows<T>(rows: readonly T[], columns: Column<T>[]) {
  const orders = new Map<string, number[]>();
  let texts: string[] | undefined;
  let numbers: string[] | undefined;

  function searchText(row: T, numeric: boolean) {
    let line = '';
    for (const column of columns) {
      if (isNumeric(column) !== numeric) continue;
      const text = displayCell(column, row);
      if (!text) continue;
      line += '\n' + (numeric ? text : text.toLowerCase());
      if (numeric && column.kind !== 'number') line += '\n' + text.split(' ').map(decimal).join('\n');
    }
    return line;
  }

  function orderBy({ column: index, descending }: Sort) {
    const column = columns[index];
    const numeric = isNumeric(column);
    // numbers aligned to the right compare as text.
    const keys = rows.map(row => {
      const text = displayCell(column, row);
      return text && (numeric ? text.split(' ', 1)[0].padStart(20) : nameKey(text));
    });
    // missing values stay last in either direction and ties keep rizin's order.
    return [...keys.keys()].sort((i, j) => {
      const a = keys[i];
      const b = keys[j];
      if (a === b) return 0;
      if (a === null) return 1;
      if (b === null) return -1;
      return a < b === descending ? 1 : -1;
    });
  }

  return (query: string, sort: Sort | null): readonly T[] => {
    const term = query.trim().toLowerCase();
    let order: number[] | undefined;
    if (sort && columns[sort.column]) {
      const key = sort.column + (sort.descending ? '-' : '+');
      order = orders.get(key) ?? orderBy(sort);
      orders.set(key, order);
    }
    if (!term) return order ? order.map(i => rows[i]) : rows;
    texts ??= rows.map(row => searchText(row, false));
    const byNumber = /^[0-9a-fx]+$/.test(term);
    if (byNumber) numbers ??= rows.map(row => searchText(row, true));
    const found: T[] = [];
    for (let at = 0; at < rows.length; at++) {
      const i = order ? order[at] : at;
      if (texts[i].includes(term) || (byNumber && numbers![i].includes(term))) found.push(rows[i]);
    }
    return found;
  };
}
