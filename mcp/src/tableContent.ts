import { address64 } from './location.js';

export interface Column<T> {
  title: string;
  kind?: 'address' | 'file' | 'number' | 'text';
  // an address column can hold several, which a cell shows with spaces between them.
  value: (row: T) => string | number | null | undefined | readonly (string | number)[];
}

const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0;

export function tableAddress(value: unknown) {
  if (typeof value === 'number') return isCount(value) ? '0x' + value.toString(16) : null;
  const address = address64(value);
  return address === '0xffffffffffffffff' ? null : address;
}

export function displayCell<T>(column: Column<T>, row: T) {
  const value = column.value(row);
  if (value == null || value === '') return null;
  if (column.kind === 'address' && Array.isArray(value)) return value.flatMap(at => tableAddress(at) ?? []).join(' ') || null;
  if (column.kind === 'address' || column.kind === 'file') return tableAddress(value);
  if (column.kind === 'number') {
    if (typeof value === 'number') return isCount(value) ? String(value) : null;
    const number = address64(value);
    return number && String(BigInt(number));
  }
  return String(value);
}

export interface TableContent {
  records: readonly unknown[];
  titles: string[];
  cells: (string | null)[][];
}

// the rows as they are in the engine, and as the table shows them.
export const tableContent = <T>(columns: Column<T>[], rows: readonly T[]): TableContent => ({
  records: rows, titles: columns.map(column => column.title), cells: rows.map(row => columns.map(column => displayCell(column, row))),
});
