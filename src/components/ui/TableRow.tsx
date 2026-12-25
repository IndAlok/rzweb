import { Ellipsis } from 'lucide-react';
import { memo } from 'react';
import { displayCell } from '@/lib/rizin/tableData';
import { cn } from '@/lib/utils';
import { AddressText, zeros } from './AddressText';
import { LONGEST, nameColumn, PLACES, type DataColumn } from './tableLayout';
import { VisibleText } from './VisibleText';

export interface TableRowProps<T> {
  // undefined until its page is read.
  row: T | undefined;
  // the place in the list, and the pixels below the first drawn block.
  at: number;
  top: number;
  height: number;
  id: string;
  columns: DataColumn<T>[];
  // the length of the addresses in each column.
  digits: number[];
  // whether an address or an offset can be opened.
  links: { address: boolean; file: boolean };
  current: boolean;
  // shows the button for its menu.
  more: boolean;
  // two lines, with the name above.
  small: boolean;
}

// titles that are shorter in front of their value.
const BRIEF: Record<string, string> = { 'File offset': 'File', Destination: 'To' };

// the table finds what was pressed by the attributes.
function Places({ title, text, digits, open }: { title: string; text: string; digits: number; open?: 'address' | 'file' }) {
  const places = text.split(' ');
  return (
    <>
      {places.slice(0, PLACES).map((address, i) => {
        const shown = { ...zeros(address, digits), className: cn('zeros', i > 0 && 'ml-[1ch]', open && 'underline-offset-2 hover:underline'), children: <AddressText address={address} /> };
        return open ? <button key={i} type="button" tabIndex={-1} aria-label={title + ' ' + address} data-place={address} data-kind={open} {...shown} /> : <span key={i} {...shown} />;
      })}
      {places.length > PLACES && <span title={text} className="ml-[1ch] font-sans text-ink-3">and {places.length - PLACES} more</span>}
    </>
  );
}

function Row<T>({ row, at, top, height, id, columns, digits, links, current, more, small }: TableRowProps<T>) {
  if (row === undefined) return (
    <tr role="row" id={id} data-at={at} aria-rowindex={at + 2} aria-busy="true" aria-selected={current || undefined}
      className={cn('absolute inset-x-0 px-2', current && 'block-cursor')} style={{ top: `calc(var(--shift) + ${top}px)`, height }}>
      <td role="gridcell" className="block text-ink-3">{(at + 1).toLocaleString()}</td>
    </tr>
  );
  const name = small ? nameColumn(columns, row) : undefined;
  // the address that needs no name in front.
  const first = columns.findIndex(({ kind }) => kind === 'address');
  return (
    <tr role="row" id={id} data-at={at} aria-rowindex={at + 2} aria-selected={current || undefined}
      className={cn('absolute inset-x-0', small ? 'flex flex-wrap content-start gap-x-3 gap-y-0.5 overflow-hidden border-b border-rule px-3 pt-1' : 'grid [grid-template-columns:inherit] pl-0.5', current ? 'block-cursor' : 'hover:bg-line hover:[--ground:var(--line)]')}
      style={{ top: `calc(var(--shift) + ${top}px)`, height }}>
      {columns.map((column, i) => {
        const { title, kind, tone, render } = column;
        const text = displayCell(column, row);
        if (small && column !== name && text === null) return null;
        const place = kind === 'address' || kind === 'file' ? kind : undefined;
        const number = kind === 'number';
        return (
          <td key={title} role="gridcell" data-column={i}
            className={cn('block whitespace-pre', small ? column === name ? 'order-first basis-full truncate leading-5' : 'shrink-0 leading-[18px]' : cn('truncate px-1.5', number && 'text-right'),
              (place || number) && 'text-ink-2', typeof tone === 'function' ? tone(row) : tone)}>
            {small && (number || place) && i !== first && <span className="font-sans text-ink-3">{BRIEF[title] ?? title} </span>}
            {text === null ? <span className="text-ink-3" aria-label="Missing">—</span>
              : render ? render(row, text)
              : place ? <Places title={title} text={text} digits={digits[i]} open={links[place] ? place : undefined} />
              : <VisibleText text={text.slice(0, LONGEST)} />}
          </td>
        );
      })}
      {more && (
        <td role="gridcell" className="row-end block w-[var(--more)] justify-self-end">
          <button type="button" tabIndex={-1} data-more="" title="More" aria-label={`More for row ${at + 1}`} className="grid h-full w-full place-items-center">
            <Ellipsis size={14} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </td>
      )}
    </tr>
  );
}

export const TableRow = memo(Row) as typeof Row;
