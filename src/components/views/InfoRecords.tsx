import { useMemo, useState, type MouseEvent } from 'react';
import { Button } from '@/components/ui';
import { AddressText, zeros } from '@/components/ui/AddressText';
import { VisibleText } from '@/components/ui/VisibleText';
import { displayCell, isNumeric } from '@/lib/rizin/tableData';
import { opensBeside } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import type { Goes } from './FloorPlan';
import type { InfoTable } from './infoFacts';

const FIRST = 20;
const STEP = 100;
// a letter of the lists in pixels, and the room between two columns.
const LETTER = 7.4;
const GAP = 16;
// a name as long as this does not push the other columns away.
const NAME = 24;

interface InfoRecordsProps extends Goes {
  table: InfoTable;
  width: number;
  // the same records in the explorer.
  onAll?: () => void;
}

// a list of the file's own records. it grows on demand and scrolls with the page around it.
export function InfoRecords({ table: { title, rows, columns, note }, width, onAll, onNavigate, onBeside, onFile }: InfoRecordsProps) {
  const [limit, setLimit] = useState(FIRST);
  const shown = rows.slice(0, limit);
  const more = rows.length - shown.length;
  const { digits, fits } = useMemo(() => {
    const sample = rows.slice(0, 200).map(row => columns.map(column => displayCell(column, row) ?? ''));
    const digits = columns.map(({ kind }, i) => kind === 'address' || kind === 'file' ? sample.reduce((most, row) => Math.max(most, row[i].length - 2), 8) : 0);
    const letters = columns.map((column, i) => Math.max(column.title.length * 0.78, digits[i] || Math.min(isNumeric(column) ? 99 : NAME, sample.reduce((most, row) => Math.max(most, row[i].length), 0))));
    return { digits, fits: letters.reduce((sum, letter) => sum + letter * LETTER + GAP, 0) <= width };
  }, [rows, columns, width]);
  if (!rows.length) return null;

  const cell = (i: number, text: string) => {
    const { kind, title } = columns[i];
    const go = kind === 'address' ? onNavigate && ((event: MouseEvent) => (opensBeside(event) && onBeside || onNavigate)(text))
      : kind === 'file' ? onFile && (() => onFile(Number(text))) : undefined;
    if (kind !== 'address' && kind !== 'file') return <VisibleText text={text.slice(0, 1000)} />;
    const look = { ...zeros(text, digits[i]), children: <AddressText address={text} /> };
    return go ? <button type="button" data-stop="" tabIndex={-1} aria-label={title + ' ' + text} onClick={go} className="zeros underline-offset-2 hover:underline" {...look} /> : <span className="zeros" {...look} />;
  };
  const missing = <span className="text-ink-3" aria-label="Missing">—</span>;

  return (
    <section data-stops="" className="min-w-0">
      <div className="flex min-h-5 flex-wrap items-baseline gap-x-3">
        <h3 className="font-semibold">{title}</h3>
        <span className="tabular-nums text-ink-2">{more > 0 && shown.length.toLocaleString() + ' of '}{rows.length.toLocaleString()} {rows.length === 1 ? 'item' : 'items'}</span>
        {onAll && <Button variant="link" size="sm" data-stop="" tabIndex={-1} className="ml-auto h-5 px-0" aria-label={`Open in Explorer, ${title}`} onClick={onAll}>Open in Explorer</Button>}
      </div>
      {note && <p className="text-ink-2">{note}</p>}
      {fits ? (
        <table aria-label={title} className="mono mt-1 [&_td]:py-0 [&_td]:pr-4 [&_th]:pr-4">
          <thead><tr className="text-left text-ink-3">{columns.map(column => <th key={column.title} scope="col" className={cn('whitespace-nowrap font-sans text-xs font-normal', column.kind === 'number' && 'text-right')}>{column.title}</th>)}</tr></thead>
          <tbody translate="no">{shown.map((row, at) => (
            <tr key={at} className="align-top hover:bg-line">{columns.map((column, i) => {
              const text = displayCell(column, row);
              return <td key={i} className={cn(isNumeric(column) ? 'whitespace-nowrap text-ink-2' : i ? '' : '[overflow-wrap:anywhere]', column.kind === 'number' && 'text-right')}>{text === null ? missing : cell(i, text)}</td>;
            })}</tr>
          ))}</tbody>
        </table>
      ) : (
        <ul translate="no" aria-label={title} className="mt-1 border-t border-rule font-mono text-xs leading-5">{shown.map((row, at) => (
          <li key={at} className="border-b border-rule py-1">
            {columns.map((column, i) => {
              const text = displayCell(column, row);
              if (text === null) return i ? null : <div key={i}>{missing}</div>;
              if (!i) return <div key={i} className="[overflow-wrap:anywhere]">{cell(i, text)}</div>;
              return <span key={i} className="mr-3 inline-block text-ink-2 [overflow-wrap:anywhere]"><span translate="yes" className="font-sans text-ink-3">{column.title} </span>{cell(i, text)}</span>;
            })}
          </li>
        ))}</ul>
      )}
      {more > 0 && <Button size="sm" variant="outline" className="mt-2" onClick={() => setLimit(limit + STEP)}>Show {Math.min(STEP, more)} more</Button>}
    </section>
  );
}
