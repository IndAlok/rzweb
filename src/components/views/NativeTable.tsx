import { Fragment, useContext, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Columns2, Copy, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Input } from '@/components/ui';
import { useKept, ViewMemory } from '@/hooks';
import { opensBeside } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { downloadBytes } from '@/lib/utils/download';
import { displayCell, tableAddress, tableContent, tableRows, type Column, type Sort } from '@/lib/rizin/tableData';
import type { ReportState } from '@/lib/rizin/rizinProtocol';
import {
  exportFormats, exportName, exportTable, type ExportedTable, type ExportFormat, type ExportSource,
} from '../../../mcp/src/exportManifest';

export interface TableControls {
  // where the rows come from, for the exported file.
  source: () => Promise<ExportSource>;
  className?: string;
  state?: ReportState;
  onReload?: () => Promise<unknown>;
  // how far the report is while it is read again.
  progress?: ReactNode;
  onNavigate?: (address: string) => void;
  // opens an address in the second pane.
  onBeside?: (address: string) => void;
  onFile?: (offset: number) => void;
}

interface TableProps<T> extends TableControls {
  title: string;
  rows: readonly T[];
  columns: Column<T>[];
  tools?: ReactNode;
  actions?: (row: T) => ReactNode;
  copy?: (row: T) => string | undefined;
  // the address that a row is about, unless it is the first one in it.
  target?: (row: T) => unknown;
  // the text to start with.
  filter?: string;
  // what the rows belong to, for a table that shows others elsewhere.
  about?: string;
  // what was chosen in the tools, and what the exported rows do not have.
  options?: ExportedTable['options'];
  leftOut?: string[];
  // what to say when there are no rows.
  empty?: string;
  render?: (row: T, title: string) => ReactNode;
  // the record in a json export, where it is not the whole row.
  forExport?: (row: T) => unknown;
  // for rows that are one page of a longer result. an export takes every page, or names the one it has.
  // null means stopped or failed, and already reported.
  loadAll?: () => Promise<readonly T[] | null>;
  pageName?: string;
}

// a cell with more addresses names the rest in its details.
const PLACES = 3;

async function copyValue(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('Copied');
  } catch {
    toast.error('The browser could not copy the text.');
  }
}

export function NativeTable<T>({ title, columns, rows, state, tools, actions, copy, target, filter = '', about = '', options, leftOut, empty = 'No records for this file.', source, render, forExport, loadAll, pageName, onReload, progress, onNavigate, onBeside, onFile, className }: TableProps<T>) {
  // a table that is opened with a filter was asked for that, and not for how it was left.
  const kept = (part: string) => filter ? null : [title, about, part].join('/');
  const [query, setQuery] = useKept(kept('query'), filter);
  const term = useDeferredValue(query);
  const [page, setPage] = useKept(kept('page'), 0);
  const [size, setSize] = useKept(title + '/size', 50);
  const [sort, setSort] = useKept<Sort | null>(kept('sort'), null);
  const applied = useDeferredValue(sort);
  const [expanded, setExpanded] = useState<T | null>(null);
  const [exporting, setExporting] = useState(false);
  const [reloading, setReloading] = useState(false);
  const select = useMemo(() => tableRows(rows, columns), [rows, columns]);
  const ordered = useMemo(() => select(term, applied), [select, term, applied]);
  const last = Math.max(0, Math.ceil(ordered.length / size) - 1);
  const index = Math.min(page, last);
  const start = index * size;
  const end = Math.min(start + size, ordered.length);
  const scroller = useRef<HTMLDivElement>(null);
  const memory = useContext(ViewMemory);
  const place = kept('top');
  const top = useRef(memory?.get(place ?? '') as number | undefined);
  const filled = ordered.length > 0;
  useEffect(() => {
    if (!scroller.current || !filled) return;
    scroller.current.scrollTop = top.current ?? 0;
    top.current = 0;
  }, [term, index, size, applied, filled]);
  const busy = query !== term || sort !== applied || exporting || state?.status === 'loading';

  function changeSort(column: number) {
    setPage(0);
    setSort(current => current?.column === column ?
      (current.descending ? null : { column, descending: true }) : { column, descending: false });
  }

  async function download(format: ExportFormat) {
    setExporting(true);
    try {
      const all = loadAll && await loadAll();
      if (all === null) return;
      const found = all ? tableRows(all, columns)(term, applied) : ordered;
      const table = {
        table: title, command: state?.command, options, filter: term.trim() || undefined,
        sort: applied ? { column: columns[applied.column].title, descending: applied.descending } : undefined, part: pageName, leftOut,
      };
      const files = await exportTable(format, exportName(table) + '.' + format, await source(), table,
        { ...tableContent(columns, found), ...(forExport && { records: found.map(forExport) }) });
      for (const [name, data] of Object.entries(files)) downloadBytes(data, name);
    } catch (error) {
      toast.error(title + ' not exported', { description: error instanceof RangeError ? 'There are too many rows for one file. Filter the table and try again.'
        : error instanceof Error ? error.message : String(error) });
    } finally {
      setExporting(false);
    }
  }

  async function reload(read: () => Promise<unknown>) {
    setReloading(true);
    try {
      await read();
    } catch (error) {
      toast.error(title + ' not reloaded', { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setReloading(false);
    }
  }

  function cell(row: T, column: Column<T>) {
    const text = displayCell(column, row);
    if (text === null) return <span className="text-muted-foreground" aria-label="Missing">—</span>;
    const jump = column.kind === 'address' ? onNavigate :
      column.kind === 'file' && onFile && Number.isSafeInteger(Number(text)) ? () => onFile(Number(text)) : null;
    if (jump) {
      const places = text.split(' ');
      return <>
        {places.slice(0, PLACES).map((place, i) => (
          <button key={i} type="button" className="mr-2 text-code-address underline-offset-4 hover:underline"
            aria-label={column.title + ' ' + place}
            onClick={event => (opensBeside(event) && column.kind === 'address' && onBeside || jump)(place)}>{place}</button>
        ))}
        {places.length > PLACES && <span title={text}>and {places.length - PLACES} more</span>}
      </>;
    }
    return render?.(row, column.title) ?? <span title={text} className="block max-w-[36rem] truncate">{text}</span>;
  }

  const targetOf = (row: T) => tableAddress(target ? target(row)
    : columns.flatMap(column => column.kind === 'address' ? displayCell(column, row)?.split(' ') ?? [] : [])[0]);
  const acts = !!(actions || copy || onBeside);

  return (
    <section className={cn('flex h-full min-h-0 flex-col overflow-y-auto bg-background text-xs', className)} aria-label={title}>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <div className="relative min-w-40 flex-1">
          <Search aria-hidden className="absolute left-2 top-2 h-4 w-4 text-muted-foreground" />
          <Input className="h-8 pl-8 text-xs" value={query} aria-label={'Filter ' + title}
            placeholder="Filter columns or address" onChange={event => { setQuery(event.target.value); setPage(0); }} />
        </div>
        {tools}
        {(Object.keys(exportFormats) as ExportFormat[]).map(format => (
          <Button key={format} variant="outline" size="sm" disabled={busy || !ordered.length}
            aria-label={'Export ' + title + ' as ' + exportFormats[format] + (pageName ? ', ' + pageName : '')}
            onClick={() => void download(format)}>
            {exportFormats[format] + (pageName ? ', ' + pageName : '')}
          </Button>
        ))}
      </div>
      {state && state.status !== 'ready' && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/30 px-3 py-1.5">
          <p role="status">{reloading ? 'Reading this report again…' : state.message}</p>
          {(reloading || state.status === 'loading') && progress}
          {onReload && state.status !== 'loading' && (
            <Button variant="outline" size="sm" disabled={reloading} onClick={() => void reload(onReload)}>Reload</Button>
          )}
        </div>
      )}
      <div ref={scroller} className="min-h-32 flex-1 overflow-auto pb-4" aria-busy={busy || reloading}
        onScroll={event => { if (place) memory?.set(place, event.currentTarget.scrollTop); }}>
        <table className="w-full whitespace-nowrap text-left text-xs" aria-label={title + ' records'}>
          <thead className="sticky top-0 z-10 bg-muted text-muted-foreground">
            <tr>
              <th className="w-7"><span className="sr-only">Details</span></th>
              {columns.map(({ title: heading }, i) => (
                <th key={heading} scope="col" className="px-2 py-1.5 font-medium"
                  aria-sort={applied?.column !== i ? 'none' : applied.descending ? 'descending' : 'ascending'}>
                  <button onClick={() => changeSort(i)} className="py-0.5 hover:text-foreground">
                    {heading}<span aria-hidden>{sort?.column === i && (sort.descending ? ' ↓' : ' ↑')}</span>
                  </button>
                </th>
              ))}
              {acts && <th scope="col" className="px-2 font-medium">Actions</th>}
            </tr>
          </thead>
          <tbody className="font-mono">
            {ordered.slice(start, end).map((row, i) => {
              const open = expanded === row;
              const text = copy?.(row);
              const beside = onBeside && targetOf(row);
              return (
                <Fragment key={start + i}>
                  <tr className="border-b border-border/50 hover:bg-accent/40">
                    <td className="pl-1">
                      <button aria-label={'Details for row ' + (start + i + 1)} aria-expanded={open}
                        className="rounded p-1 hover:bg-accent" onClick={() => setExpanded(open ? null : row)}>
                        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </button>
                    </td>
                    {columns.map(column => <td key={column.title} className="px-2 py-1.5">{cell(row, column)}</td>)}
                    {/* a floating scroll bar takes the clicks at the end of a row in webkit. */}
                    {acts && <td className="pl-2 pr-6">
                      <div className="flex items-center gap-2">
                        {text && <button title="Copy value" aria-label={'Copy value of row ' + (start + i + 1)}
                          className="rounded p-1 hover:bg-accent" onClick={() => void copyValue(text)}><Copy size={13} /></button>}
                        {beside && <button title="Open in second pane" aria-label={'Open ' + beside + ' in second pane'}
                          className="rounded p-1 hover:bg-accent" onClick={() => onBeside(beside)}><Columns2 size={13} /></button>}
                        {actions?.(row)}
                      </div>
                    </td>}
                  </tr>
                  {open && <tr><td colSpan={columns.length + (acts ? 2 : 1)} className="border-b bg-muted/20">
                    <pre className="max-h-64 max-w-[70vw] overflow-auto whitespace-pre-wrap break-all p-3">{JSON.stringify(row, null, 2)}</pre>
                  </td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {!busy && !ordered.length && <p className="p-5 text-muted-foreground">
          {rows.length ? 'No matches.' : !state || state.status === 'ready' ? empty : ''}
        </p>}
      </div>
      <footer className="flex flex-wrap items-center gap-2 border-t px-3 py-1.5">
        <span role="status" className="mr-auto tabular-nums text-muted-foreground">
          {ordered.length ? (start + 1) + '–' + end + ' of ' + ordered.length : '0 records'}
          {ordered.length !== rows.length && ' · ' + rows.length + ' total'}
          {pageName && ' · ' + pageName}
          {state?.command && ' · ' + state.command}
        </span>
        <select aria-label="Rows per page" className="rounded border bg-background p-1" value={size}
          onChange={event => { setPage(0); setSize(Number(event.target.value)); }}>
          {[25, 50, 100, 250].map(count => <option key={count} value={count}>{count} rows</option>)}
        </select>
        <Button size="sm" variant="ghost" disabled={!index} onClick={() => setPage(0)}>First</Button>
        <Button size="sm" variant="ghost" disabled={!index} onClick={() => setPage(index - 1)}>Previous</Button>
        <Button size="sm" variant="ghost" disabled={index >= last} onClick={() => setPage(index + 1)}>Next</Button>
        <Button size="sm" variant="ghost" disabled={index >= last} onClick={() => setPage(last)}>Last</Button>
      </footer>
    </section>
  );
}
