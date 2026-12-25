import { Copy, X } from 'lucide-react';
import { useId, type MouseEvent, type ReactNode } from 'react';
import { useKept } from '@/hooks/useKept';
import { copyText } from '@/lib/copy';
import { displayCell } from '@/lib/rizin/tableData';
import { opensBeside } from '@/lib/shortcuts';
import { visibleText } from '@/lib/visibleText';
import { Button } from './Button';
import { Sheet } from './Sheet';
import { Splitter } from './Splitter';
import type { DataColumn } from './tableLayout';
import { VisibleText } from './VisibleText';

interface TableDetailsProps<T> {
  // what the row is called.
  name: string;
  // over the page, where the rows have no room to give.
  sheet: boolean;
  columns: DataColumn<T>[];
  row: T;
  onNavigate?: (address: string) => void;
  onBeside?: (address: string) => void;
  onFile?: (offset: number) => void;
  close: () => void;
  // instead of the record.
  children?: ReactNode;
}

const USUAL = 208;

// every value of the selected row in full.
export function TableDetails<T>({ name, sheet, columns, row, onNavigate, onBeside, onFile, close, children }: TableDetailsProps<T>) {
  const [height, setHeight] = useKept('Row details/height', USUAL);
  const id = useId();
  const follow = (event: MouseEvent, place: string, file: boolean) => {
    if (file) onFile?.(Number(place));
    else (opensBeside(event) && onBeside || onNavigate)?.(place);
  };
  const body = (
    <>
      <dl className="grid grid-cols-[minmax(80px,auto)_minmax(0,1fr)] gap-x-4 px-3 py-2 sm:max-w-4xl">
        {columns.map(column => {
          const text = displayCell(column, row);
          if (text === null) return null;
          const file = column.kind === 'file';
          const places = file ? onFile && [text] : column.kind === 'address' ? onNavigate && text.split(' ') : undefined;
          return (
            <div key={column.title} className="group/value contents">
              <dt className="leading-5 text-ink-2">{column.title}</dt>
              <dd translate="no" className="flex min-w-0 items-start gap-2 font-mono text-xs leading-5">
                <span className="max-h-40 min-w-0 select-text overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {places ? places.map((place, i) => <button key={i} type="button" className="mr-[1ch] underline-offset-2 hover:underline" onClick={event => follow(event, place, file)}>{place}</button>) : <VisibleText text={text} />}
                </span>
                <button type="button" aria-label={'Copy ' + column.title.toLowerCase()} title="Copy" onClick={() => void copyText(text, visibleText(text))}
                  className="grid h-5 w-5 shrink-0 place-items-center rounded-sm text-ink-3 opacity-0 hover:bg-line hover:text-ink focus-visible:opacity-100 group-hover/value:opacity-100 pointer-coarse:h-6 pointer-coarse:w-6 pointer-coarse:opacity-100">
                  <Copy size={12} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </dd>
            </div>
          );
        })}
      </dl>
      {children ?? <pre translate="no" className="mx-3 mb-3 select-text whitespace-pre-wrap border-t border-rule pt-2 font-mono text-xs leading-5 text-ink-2 [overflow-wrap:anywhere]">{JSON.stringify(row, null, 2)}</pre>}
    </>
  );
  if (sheet) return <Sheet title={name} open close={close}>{body}</Sheet>;
  return (
    <>
      <Splitter label="Height of the details" size={height} min={96} max={480} pane="below" onSize={setHeight} onReset={() => setHeight(USUAL)} controls={id} />
      <section id={id} aria-label={'Details of ' + name} className="flex max-h-[60%] shrink-0 flex-col" style={{ height }}
        onKeyDown={event => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          close();
        }}>
        <div className="flex h-control shrink-0 items-center gap-2 pl-3 pr-0.5">
          <h3 translate="no" className="min-w-0 flex-1 truncate font-mono text-xs font-semibold">{name}</h3>
          <Button variant="ghost" size="icon-sm" className="h-[calc(var(--control)-2px)]" aria-label="Close details" onClick={close}><X size={14} strokeWidth={1.5} aria-hidden="true" /></Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{body}</div>
      </section>
    </>
  );
}
