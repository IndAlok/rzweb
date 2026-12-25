import type { ReactNode } from 'react';
import { displayCell, isNumeric, tableAddress, type Column } from '@/lib/rizin/tableData';
import { visibleText } from '@/lib/visibleText';

export interface DataColumn<T> extends Column<T> {
  // has the name of a row, which is copied as its value and stands on top on a small screen. the first one with a value counts.
  main?: boolean;
  // a class for the colour of what the bytes are.
  tone?: string | ((row: T) => string | undefined);
  // not on the screen as long as no row has a value.
  optional?: boolean;
  // drawn instead of the plain text.
  render?: (row: T, text: string) => ReactNode;
  // what the drawing needs beside its text, in characters.
  extra?: number;
}

// a cell with more addresses, or a longer text, is complete in the details.
export const PLACES = 3;
export const LONGEST = 400;

// letters that take two places in a font of fixed width.
const wide = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/gu;

export function textPlaces(text: string) {
  const shown = visibleText(text.slice(0, LONGEST));
  return shown.length + (/^[ -~]*$/.test(shown) ? 0 : (shown.match(wide)?.length ?? 0));
}

export const nameColumn = <T>(columns: DataColumn<T>[], row: T) => {
  const main = columns.filter(column => column.main);
  return main.find(column => displayCell(column, row)) ?? main[0] ?? columns.find(column => !isNumeric(column)) ?? columns[0];
};

const SAMPLE = 200;

// some rows from the start, some from everywhere, and the last one, which has the highest address in most tables.
export function sampleRows<T>(rows: readonly T[]): readonly T[] {
  if (rows.length <= SAMPLE) return rows;
  const step = (rows.length - 1) / (SAMPLE - 40);
  return [...rows.slice(0, 40), ...Array.from({ length: SAMPLE - 40 }, (_, i) => rows[Math.round((i + 1) * step)])];
}

// how many digits the addresses of a column get. zeros fill them up as in a listing.
export function addressDigits<T>(column: Column<T>, rows: readonly T[]) {
  if (column.kind !== 'address' && column.kind !== 'file') return 0;
  let digits = 8;
  for (const row of rows) for (const at of displayCell(column, row)?.split(' ') ?? []) digits = Math.max(digits, at.length - 2);
  return digits;
}

// the least and the most characters of a column. those that can grow share the room there is.
export interface Fit {
  least: number;
  most: number;
}

function places<T>(column: DataColumn<T>, rows: readonly T[], digits: number) {
  let most = 1;
  for (const row of rows) {
    const text = displayCell(column, row);
    if (!text) continue;
    const several = column.kind === 'address' || column.kind === 'file' ? text.split(' ').length : 0;
    const length = several ? Math.min(several, PLACES) * (digits + 1) - 1 + (several > PLACES ? 11 : 0) : textPlaces(text);
    most = Math.max(most, length);
  }
  return most + (column.extra ?? 0);
}

const MAIN = { least: 20, most: LONGEST };
const OTHER = { least: 10, most: 32 };

// the head is set in narrower letters. a mark for the order follows.
const headPlaces = <T>({ title }: Column<T>) => Math.ceil(title.length * 0.78) + 2;

export const widthLimits = { min: 4, max: 400 };

// the widths of all columns from some of the rows. chosen has those that someone set.
export function fitColumns<T>(columns: DataColumn<T>[], sample: readonly T[], digits: number[], chosen: Record<string, number>): Fit[] {
  const last = columns.reduce((found, column, i) => isNumeric(column) ? found : i, -1);
  return columns.map((column, i) => {
    const set = chosen[column.title];
    if (set) return { least: set, most: set };
    const head = headPlaces(column);
    const content = Math.max(head, places(column, sample, digits[i]));
    if (isNumeric(column)) return { least: content, most: content };
    const limit = column.main || i === last ? MAIN : OTHER;
    const most = Math.max(head, Math.min(content, limit.most));
    return { least: Math.min(most, Math.max(head, (column.main ? MAIN : OTHER).least)), most };
  });
}

// the width that shows every value of a column.
export function widestValue<T>(column: DataColumn<T>, rows: readonly T[], digits: number) {
  const head = headPlaces(column);
  return Math.min(widthLimits.max, Math.max(head, places(column, rows.length > 20_000 ? sampleRows(rows) : rows, digits)));
}

// the pixels beside the text of a cell, on both sides together.
export const CELL_ROOM = 12;

const inPixels = (characters: number) => `calc(${characters}ch + ${CELL_ROOM}px)`;

// the grid that the table hands down to its rows, so that a drag changes one element and no row.
// the free room is in the last place, where the button of a row is.
export const gridColumns = (fits: Fit[]) => [...fits.map(({ least, most }) => least === most ? inPixels(least) : `minmax(${inPixels(least)}, ${inPixels(most)})`), 'minmax(var(--more), 1fr)'].join(' ');

// below this width the table scrolls sideways.
export const leastWidth = (fits: Fit[]) => `calc(${fits.reduce((sum, { least }) => sum + least, 0)}ch + ${fits.length * CELL_ROOM + 2}px + var(--more))`;

// the addresses of a row, the one that it is about first.
export function rowPlaces<T>(columns: Column<T>[], row: T, target?: (row: T) => unknown): string[] {
  const about = target && tableAddress(target(row));
  const places = columns.flatMap(column => column.kind === 'address' ? displayCell(column, row)?.split(' ') ?? [] : []);
  return [...new Set(about ? [about, ...places] : places)];
}

// the place in the file, unless it is beyond what a number holds.
export function rowFile<T>(columns: Column<T>[], row: T) {
  const offsets = columns.map(column => column.kind === 'file' ? displayCell(column, row) : null);
  return offsets.find(offset => offset !== null && Number.isSafeInteger(Number(offset)));
}

// a row as other programs take it, with tabs between the cells.
export const rowText = <T>(columns: Column<T>[], row: T) => columns.map(column => visibleText(displayCell(column, row) ?? '')).join('\t');

// what can be typed into the filter, with values out of the table.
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
