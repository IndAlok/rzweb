import type { ReactNode } from 'react';
import { displayCell, isNumeric, tableAddress, type Column } from '@/lib/rizin/tableData';
import { placesOf, visibleText } from '@/lib/visibleText';

export interface DataColumn<T> extends Column<T> {
  main?: boolean;
  tone?: string | ((row: T) => string | undefined);
  optional?: boolean;
  render?: (row: T, text: string) => ReactNode;
  extra?: number;
}

export const PLACES = 3;
export const LONGEST = 400;

export function textPlaces(text: string) {
  return placesOf(visibleText(text.slice(0, LONGEST)));
}

export const nameColumn = <T>(columns: DataColumn<T>[], row: T) => {
  const main = columns.filter(column => column.main);
  return main.find(column => displayCell(column, row)) ?? main[0] ?? columns.find(column => !isNumeric(column)) ?? columns[0];
};

const SAMPLE = 200;

export function sampleRows<T>(rows: readonly T[]): readonly T[] {
  if (rows.length <= SAMPLE) return rows;
  const step = (rows.length - 1) / (SAMPLE - 40);
  return [...rows.slice(0, 40), ...Array.from({ length: SAMPLE - 40 }, (_, i) => rows[Math.round((i + 1) * step)])];
}

export function addressDigits<T>(column: Column<T>, rows: readonly T[]) {
  if (column.kind !== 'address' && column.kind !== 'file') return 0;
  let digits = 8;
  for (const row of rows) for (const at of displayCell(column, row)?.split(' ') ?? []) digits = Math.max(digits, at.length - 2);
  return digits;
}

export interface Fit {
  least: number;
  most: number;
}

// headings and reasons use narrower letters, and a heading has a sort mark.
const narrowPlaces = (text: string) => Math.ceil(text.length * 0.78) + 2;

function places<T>(column: DataColumn<T>, rows: readonly T[], digits: number) {
  let most = 1;
  for (const row of rows) {
    const text = displayCell(column, row);
    if (!text) {
      const why = column.missing?.(row);
      if (why) most = Math.max(most, narrowPlaces(why));
      continue;
    }
    const several = column.kind === 'address' || column.kind === 'file' ? text.split(' ').length : 0;
    const length = several ? Math.min(several, PLACES) * (digits + 1) - 1 + (several > PLACES ? 11 : 0) : textPlaces(text);
    most = Math.max(most, length);
  }
  return most + (column.extra ?? 0);
}

const MAIN = { least: 20, most: LONGEST };
const OTHER = { least: 10, most: 32 };

export const widthLimits = { min: 4, max: 400 };

export function fitColumns<T>(columns: DataColumn<T>[], sample: readonly T[], digits: number[], chosen: Record<string, number>): Fit[] {
  const last = columns.reduce((found, column, i) => isNumeric(column) ? found : i, -1);
  return columns.map((column, i) => {
    const set = chosen[column.title];
    if (set) return { least: set, most: set };
    const head = narrowPlaces(column.title);
    const content = Math.max(head, places(column, sample, digits[i]));
    if (isNumeric(column)) return { least: content, most: content };
    const limit = column.main || i === last ? MAIN : OTHER;
    const most = Math.max(head, Math.min(content, limit.most));
    return { least: Math.min(most, Math.max(head, (column.main ? MAIN : OTHER).least)), most };
  });
}

export function widestValue<T>(column: DataColumn<T>, rows: readonly T[], digits: number) {
  const head = narrowPlaces(column.title);
  return Math.min(widthLimits.max, Math.max(head, places(column, rows.length > 20_000 ? sampleRows(rows) : rows, digits)));
}

export const CELL_ROOM = 12;

const inPixels = (characters: number) => `calc(${characters}ch + ${CELL_ROOM}px)`;

// one grid inherited by rows, so a drag updates one element.
// free room goes last, where the row button is.
export const gridColumns = (fits: Fit[]) => [...fits.map(({ least, most }) => least === most ? inPixels(least) : `minmax(${inPixels(least)}, ${inPixels(most)})`), 'minmax(var(--more), 1fr)'].join(' ');

export const leastWidth = (fits: Fit[]) => `calc(${fits.reduce((sum, { least }) => sum + least, 0)}ch + ${fits.length * CELL_ROOM + 2}px + var(--more))`;

export function rowPlaces<T>(columns: Column<T>[], row: T, target?: (row: T) => unknown): string[] {
  const about = target && tableAddress(target(row));
  const places = columns.flatMap(column => column.kind === 'address' ? displayCell(column, row)?.split(' ') ?? [] : []);
  return [...new Set(about ? [about, ...places] : places)];
}

export function rowFile<T>(columns: Column<T>[], row: T) {
  const offsets = columns.map(column => column.kind === 'file' ? displayCell(column, row) : null);
  return offsets.find(offset => offset !== null && Number.isSafeInteger(Number(offset)));
}

export const rowText = <T>(columns: Column<T>[], row: T) => columns.map(column => visibleText(displayCell(column, row) ?? column.missing?.(row) ?? '')).join('\t');

export function filterExamples<T>(columns: Column<T>[], rows: readonly T[]): [about: string, text: string][] {
  const first = (fits: (column: Column<T>) => boolean, reads: RegExp) => {
    for (const column of columns.filter(fits)) for (const row of rows) {
      const text = displayCell(column, row)?.match(reads)?.[0];
      if (text && text !== '0x0') return text;
    }
  };
  const isText = (column: Column<T>) => !isNumeric(column);
  const text = first(isText, /[A-Za-z_]\w{3,29}/) ?? first(isText, /\S{1,30}/);
  const address = first(({ kind }) => kind === 'address' || kind === 'file', /^\S+/);
  return [
    ...text ? [['Text in any column', text] as [string, string]] : [],
    ...address ? [['An address, or a part of it', address], ['The same in decimal', String(BigInt(address))]] as [string, string][] : [],
  ];
}
