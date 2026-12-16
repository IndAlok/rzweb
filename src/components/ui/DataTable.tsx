import { CircleHelp, SlidersHorizontal } from 'lucide-react';
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { useKept, ViewMemory } from '@/hooks/useKept';
import { useLeaving } from '@/hooks/useLeaving';
import { useLongPress } from '@/hooks/useLongPress';
import { useMedia } from '@/hooks/useMedia';
import { useRowHeight } from '@/hooks/useRowHeight';
import { useRowWindow } from '@/hooks/useRowWindow';
import { useSelection, type Shown } from '@/hooks/useSelection';
import { useSettled } from '@/hooks/useSettled';
import { asTyped } from '@/lib/asTyped';
import { copyText } from '@/lib/copy';
import type { Pages } from '@/lib/pageReader';
import { displayCell, tableContent, tableIndex, tableRows, type Sort } from '@/lib/rizin/tableData';
import type { ReportState } from '@/lib/rizin/rizinProtocol';
import { useRowActions } from '@/lib/rowActions';
import { SHORT, SMALL } from '@/lib/screens';
import { composes, findKey, latinKey, MOD_KEY, opensBeside } from '@/lib/shortcuts';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { downloadBytes } from '@/lib/utils/download';
import { visibleText } from '@/lib/visibleText';
import { useSettingsStore } from '@/stores/settingsStore';
import { exportFormats, exportName, exportTable, type ExportedTable, type ExportFormat, type ExportSource } from '../../../mcp/src/exportManifest';
import { Button } from './Button';
import { ReportProblem } from './ReportProblem';
import { Input } from './Input';
import { ContextMenu, MenuButton, type ContextMenuState, type MenuEntry } from './Menu';
import { Select } from './Select';
import { Sheet } from './Sheet';
import { TableDetails } from './TableDetails';
import { TableHead } from './TableHead';
import { addressDigits, filterExamples, fitColumns, gridColumns, leastWidth, nameColumn, rowFile, rowPlaces, rowText, sampleRows, widestValue, widthLimits, type DataColumn } from './tableLayout';
import { TableRow } from './TableRow';

export type { DataColumn } from './tableLayout';

export interface TableControls {
  source?: () => Promise<ExportSource>;
  className?: string;
  state?: ReportState;
  onReload?: () => Promise<unknown>;
  progress?: ReactNode;
  onNavigate?: (address: string) => void;
  onBeside?: (address: string) => void;
  onFile?: (offset: number) => void;
}

interface DataTableProps<T> extends TableControls {
  title: string;
  heading?: boolean;
  noun?: readonly [string, string];
  rows: readonly T[] | Pages<T>;
  columns: DataColumn<T>[];
  search?: (row: T) => string;
  origin?: string;
  tools?: ReactNode;
  form?: ReactNode;
  menu?: (row: T, showForm: () => void) => MenuEntry[];
  target?: (row: T) => unknown;
  details?: (row: T) => ReactNode;
  filter?: string;
  filterName?: string;
  about?: string;
  options?: ExportedTable['options'];
  leftOut?: string[];
  empty?: ReactNode;
  forExport?: (row: T) => unknown;
  part?: string;
}

interface Cursor {
  row: number;
  name: string;
  address?: string;
}

const NONE: Record<string, number> = {};
const ROWS = ['row', 'rows'] as const;
const SMALL_ROW = 48;
// how far a row may move while its list is reread.
const REACH = 2000;
const REST = 80;

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

function together<T>({ here, size }: Pages<T>) {
  const pages = [...here].sort(([a], [b]) => a - b);
  return { here: pages.flatMap(([, rows]) => rows), places: pages.flatMap(([page, rows]) => rows.map((_, i) => page * size + i)) };
}

export function DataTable<T>({ title, heading, noun = ROWS, rows, columns: allColumns, search, origin, state, tools, form, menu, target, details, filter = '', filterName = 'Filter ' + title,
  about = '', options, leftOut, empty = 'No records for this file.', source, forExport, part, onReload, progress, onNavigate, onBeside, onFile, className }: DataTableProps<T>) {
  const kept = (name: string) => filter ? null : [title, about, name].join('/');
  const [query, setQuery] = useKept(kept('query'), filter);
  const [order, setOrder] = useKept<{ title: string; descending: boolean } | null>(kept('sort'), null);
  const [cursor, setCursor] = useKept<Cursor | null>(kept('cursor'), null);
  const [open, setOpen] = useKept(title + '/details', false);
  const widths = useSettingsStore(settings => settings.columnWidths[title]) ?? NONE;
  const setColumnWidth = useSettingsStore(settings => settings.setColumnWidth);
  const small = useMedia(SMALL);
  const short = useMedia(SHORT);
  const [exporting, setExporting] = useState<AbortController | null>(null);
  const [reloading, setReloading] = useState(false);
  const [shownMenu, setShownMenu] = useState<ContextMenuState | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [hovered, setHovered] = useState(-1);
  const inSheet = small || short;
  const [formAsked, setFormAsked] = useState(0);
  const formPlace = useRef<HTMLDivElement>(null);
  const [sent, setSent] = useState(false);
  const grid = useRef<HTMLTableElement>(null);
  const body = useRef<HTMLTableSectionElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();

  const pages = 'here' in rows ? rows : undefined;
  const { here, places } = useMemo(() => 'here' in rows ? together(rows) : { here: rows, places: null }, [rows]);
  const columns = useMemo(() => allColumns.filter(column => !column.optional || here.some(row => displayCell(column, row) !== null)), [allColumns, here]);
  const sort = useMemo(() => {
    const column = columns.findIndex(({ title }) => title === order?.title);
    return column < 0 ? null : { column, descending: order!.descending };
  }, [columns, order]);
  const setSort = (next: Sort | null) => setOrder(next && { title: columns[next.column].title, descending: next.descending });
  const term = query.trim();
  const searched = useMemo(() => search ? [...columns, { title: '', value: search }] : columns, [columns, search]);
  const index = useMemo(() => tableIndex(here, searched), [here, searched]);
  const { shown, working } = useSelection(index, term, sort);
  const sparse = shown && !shown.term && !shown.sort ? pages : undefined;
  const all = shown?.index.rows ?? [];
  const chosen = shown?.chosen;
  const total = sparse ? sparse.total : all.length;
  const count = chosen ? chosen.length : total;
  const rowOf = (at: number): T | undefined => sparse ? sparse.here.get(Math.floor(at / sparse.size))?.[at % sparse.size] : all[at];
  const rowAt = (at: number) => rowOf(chosen ? chosen[at] : at);

  const sample = useMemo(() => sampleRows(here), [here]);
  const digits = useMemo(() => columns.map(column => addressDigits(column, sample)), [columns, sample]);
  const layout = useMemo(() => {
    const fits = fitColumns(columns, sample, digits, widths);
    return { gridTemplateColumns: gridColumns(fits), '--table': leastWidth(fits) } as CSSProperties;
  }, [columns, sample, digits, widths]);
  const links = useMemo(() => ({ address: !!onNavigate && !small, file: !!onFile && !small }), [onNavigate, onFile, small]);
  const nameOf = (row: T) => displayCell(nameColumn(columns, row), row) ?? '';
  const placesOf = (row: T) => rowPlaces(columns, row, target);
  const cursorAt = (at: number): Cursor => {
    const row = rowAt(at);
    const place = chosen ? chosen[at] : at;
    return { row: places && !sparse ? places[place] : place, name: row === undefined ? '' : nameOf(row), address: row && placesOf(row)[0] };
  };

  // finds the cursor row in a reread list, where it may be renamed or gone.
  const cursorRow = useMemo(() => {
    if (!cursor || !total) return -1;
    const place = places && !sparse ? places.findIndex(place => place >= cursor.row) : cursor.row;
    const start = place < 0 || place >= total ? total - 1 : place;
    if (!cursor.name && !cursor.address) return start;
    const nearest = (same: (row: T) => boolean) => {
      for (let away = 0; away < REACH; away++) for (const at of [start + away, start - away]) {
        const row = rowOf(at);
        if (row !== undefined && same(row)) return at;
      }
      return -1;
    };
    const sameAddress = (row: T) => placesOf(row)[0] === cursor.address;
    const same = nearest(row => nameOf(row) === cursor.name && sameAddress(row));
    if (same >= 0) return same;
    const renamed = cursor.address === undefined ? -1 : nearest(sameAddress);
    return renamed >= 0 ? renamed : start;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, all, sparse]);
  const place = cursorRow < 0 || !chosen ? cursorRow : chosen.indexOf(cursorRow);
  // a filtered list without the cursor puts it on the first row.
  const current = place < 0 && shown?.term && count ? 0 : place;
  const currentRow = current < 0 ? undefined : rowAt(current);

  const rowHeight = Math.max(useRowHeight(), small ? SMALL_ROW : 0);
  const { first, last, base, height, view, shift, onScroll, scrollTo, show, standing, position } = useRowWindow(grid, body, count, rowHeight);
  const drawn = Array.from({ length: last - first }, (_, i) => first + i);
  if (current >= 0 && current < first) drawn.unshift(current);
  else if (current >= last) drawn.push(current);

  useEffect(() => {
    if (!sparse) return;
    const { size, here } = sparse;
    const range = (from: number, to: number) => {
      const start = Math.floor(Math.max(0, from) / size);
      return Array.from({ length: Math.ceil(Math.min(count, to) / size) - start }, (_, i) => start + i);
    };
    const near = new Set([...range(first, last), ...range(2 * first - last, 2 * last - first)]);
    const missing = [...near].filter(page => !here.has(page));
    if (!missing.length) return;
    const timer = setTimeout(() => sparse.want(missing), REST);
    return () => clearTimeout(timer);
  }, [sparse, first, last, count]);
  // filtering and sorting need all pages. if reading stops, they cover the loaded rows.
  const incomplete = !!pages && here.length < pages.total;
  const partly = incomplete && (term || sort) ? pages.all : undefined;
  const [stopped, setStopped] = useState<{ all: unknown } | null>(null);
  const readAll = partly === stopped?.all ? undefined : partly;
  useEffect(() => {
    if (!readAll) return;
    const abort = new AbortController();
    void readAll(abort.signal).then(rows => { if (!rows && !abort.signal.aborted) setStopped({ all: readAll }); });
    return () => abort.abort();
  }, [readAll]);
  useEffect(() => () => exporting?.abort(), [exporting]);

  // restores the scroll place with its rows. a new filter or order starts at the top.
  const memory = useContext(ViewMemory);
  const topName = kept('top');
  const before = useRef<Shown<T> | null>(null);
  const filled = count > 0;
  useLayoutEffect(() => {
    if (!filled || !shown) return;
    const { term, sort } = before.current ?? {};
    if (!before.current) scrollTo(((topName && memory?.get(topName) as number | undefined) || 0) * rowHeight);
    else if (term && !shown.term && place >= 0) scrollTo((place + 0.5) * rowHeight - view / 2);
    else if (term !== shown.term || sort !== shown.sort) scrollTo(0);
    before.current = shown;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, filled]);
  useLeaving(() => { if (topName && filled && before.current) memory?.set(topName, standing() / rowHeight); });

  const moveTo = (at: number) => {
    const next = Math.max(0, Math.min(count - 1, at));
    setCursor(cursorAt(next));
    show(next);
  };
  const focusRows = () => grid.current?.focus({ preventScroll: true });

  const ownEntries = (row: T) => menu?.(row, () => {
    if (inSheet) setToolsOpen(true);
    setFormAsked(asked => asked + 1);
  }) ?? [];
  const openRow = (row: T, inSecond = false) => {
    const [address] = placesOf(row);
    const offset = rowFile(columns, row);
    if (address && onNavigate) (inSecond && onBeside || onNavigate)(address);
    else if (offset && onFile) onFile(Number(offset));
    else {
      const [first] = ownEntries(row);
      if (first?.run && first.blocked === undefined && !first.danger) first.run();
      else setOpen(true);
    }
  };
  const entriesFor = (row: T, column = nameColumn(columns, row)): MenuEntry[] => {
    const [address, ...others] = onNavigate ? placesOf(row) : [];
    const offset = onFile && rowFile(columns, row);
    const value = displayCell(column, row) ?? nameOf(row);
    const own = ownEntries(row);
    if (!address && !offset && own[0]?.run && !own[0].danger) own[0] = { ...own[0], keys: 'Enter' };
    return [
      ...address ? [{ label: 'Open ' + address, brief: 'Open', keys: 'Enter', run: () => onNavigate!(address) }] : [],
      ...address && onBeside && !small ? [{ label: `Open ${address} in second pane`, keys: MOD_KEY + '+Enter', run: () => onBeside(address) }] : [],
      ...offset ? [{ label: `Show ${offset} in hex`, brief: 'Hex', run: () => onFile!(Number(offset)) }] : [],
      ...others.slice(0, 8).map(other => ({ label: 'Open ' + other, brief: 'Open ' + other.replace(/^0x.+(?=.{8}$)/, '\u2026'), run: () => onNavigate!(other) })),
      ...address || offset ? [null] : [],
      ...own, ...own.length ? [null] : [],
      { label: 'Copy value', keys: MOD_KEY + '+C', run: () => void copyText(value, visibleText(value)) },
      { label: 'Copy row', run: () => void copyText(rowText(columns, row), 'the row') },
      { label: 'Details', keys: 'Space', checked: small ? undefined : open, run: () => setOpen(small || !open) },
    ];
  };
  const openMenu = (row: T, x: number, y: number, column?: DataColumn<T>) =>
    setShownMenu({ x, y, back: grid.current, label: visibleText(nameOf(row).slice(0, 200)) || title, entries: entriesFor(row, column) });

  const under = ({ target }: { target: EventTarget }) => {
    const element = target as Element;
    const line = element.closest<HTMLElement>('tr[data-at]');
    if (!line) return null;
    const cell = element.closest<HTMLElement>('td[data-column]');
    const at = Number(line.dataset.at);
    return { element, at, row: rowAt(at), cell, column: cell ? columns[Number(cell.dataset.column)] : undefined };
  };
  const press = useLongPress((x, y, target) => {
    const on = under({ target });
    if (on?.row === undefined) return;
    setCursor(cursorAt(on.at));
    openMenu(on.row, x, y, on.column);
  });
  const pointer = {
    onMouseDown: (event: MouseEvent<HTMLElement>) => {
      const on = under(event);
      if (!on) return;
      setCursor(cursorAt(on.at));
      // rows keep focus when their buttons are pressed.
      if (!on.element.closest('button')) return;
      event.preventDefault();
      focusRows();
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      const on = under(event);
      if (on?.row === undefined) return;
      const link = on.element.closest<HTMLElement>('[data-place]')?.dataset;
      const more = on.element.closest('[data-more]')?.getBoundingClientRect();
      if (more) openMenu(on.row, more.left, more.bottom);
      else if (link?.kind === 'file') onFile?.(Number(link.place));
      else if (link) (opensBeside(event) && onBeside || onNavigate)?.(link.place!);
    },
    onDoubleClick: (event: MouseEvent<HTMLElement>) => {
      const on = under(event);
      if (on?.row !== undefined && !on.element.closest('button')) openRow(on.row, opensBeside(event));
    },
    onMouseLeave: () => setHovered(-1),
    // a tooltip only for cut-off text.
    onMouseOver: (event: MouseEvent<HTMLElement>) => {
      const { at = -1, cell, row, column } = under(event) ?? {};
      setHovered(at);
      if (cell && row !== undefined && column) cell.title = cell.scrollWidth > cell.clientWidth ? visibleText((displayCell(column, row) ?? '').slice(0, 1000)) : '';
    },
  };
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    if (press.done()) return event.preventDefault();
    press.cancel();
    const on = under(event);
    if (on?.row !== undefined) {
      event.preventDefault();
      setCursor(cursorAt(on.at));
      openMenu(on.row, event.clientX + 1, event.clientY + 1, on.column);
    } else if (event.target === grid.current && event.button !== 2 && currentRow !== undefined) {
      event.preventDefault();
      show(current);
      const box = document.getElementById(`${id}-${current}`)!.getBoundingClientRect();
      openMenu(currentRow, box.left + 16, box.bottom);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== grid.current || !count) return;
    const { key } = event;
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    const page = Math.max(1, Math.floor(view / rowHeight) - 1);
    const to = { ArrowDown: current + 1, ArrowUp: current - 1, PageDown: current + page, PageUp: current - page, Home: 0, End: count - 1 }[key];
    if (to !== undefined && plain && !event.shiftKey) moveTo(to);
    else if (key === 'Enter' && currentRow !== undefined) openRow(currentRow, opensBeside(event));
    else if (key === ' ' && plain) setOpen(!open);
    else if (key === 'Escape' && open) setOpen(false);
    else if (latinKey(event) === 'c' && opensBeside(event) && currentRow !== undefined && !String(window.getSelection())) void copyText(nameOf(currentRow), visibleText(nameOf(currentRow)));
    else if (key.length === 1 && plain) {
      setQuery(query + key);
      field.current?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const onFieldKey = (event: KeyboardEvent<HTMLElement>) => {
    if (composes(event.nativeEvent)) return;
    if (event.key === 'Escape' && query) setQuery('');
    else if (event.key === 'ArrowDown' && count) {
      moveTo(Math.max(0, current));
      focusRows();
    } else if (event.key === 'Enter' && !working) {
      const row = rowAt(Math.max(0, current));
      if (row !== undefined) openRow(row, opensBeside(event));
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  // the browser's find would only see drawn rows.
  const onFind = (event: KeyboardEvent<HTMLElement>) => {
    if (!findKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
    field.current?.focus();
    field.current?.select();
  };

  const download = async (format: ExportFormat) => {
    const abort = new AbortController();
    setExporting(abort);
    try {
      const every = pages ? await pages.all(abort.signal) : here;
      if (!every) return;
      const found = tableRows(every, searched)(term, sort);
      const table = {
        table: title, command: state?.command, origin, options, filter: term || undefined,
        sort: order && sort ? { column: order.title, descending: order.descending } : undefined, part: exportedPart, leftOut,
      };
      const files = await exportTable(format, exportName(table) + '.' + format, await source!(), table,
        { ...tableContent(allColumns, found), ...(forExport && { records: found.map(forExport) }) });
      for (const [name, data] of Object.entries(files)) downloadBytes(data, name);
    } catch (error) {
      toast.error(title + ' not exported', { description: error instanceof RangeError ? 'There are too many rows for one file. Filter the table and try again.' : message(error) });
    } finally {
      setExporting(null);
    }
  };
  const reload = async () => {
    setReloading(true);
    try {
      await onReload!();
    } catch (error) {
      toast.error(title + ' not reloaded', { description: message(error) });
    } finally {
      setReloading(false);
    }
  };

  const onWidth = useCallback((column: number, width: number | null) => setColumnWidth(title, columns[column].title,
    Math.max(widthLimits.min, Math.min(widthLimits.max, Math.round(width ?? widestValue(columns[column], here, digits[column]))))), [title, columns, here, digits, setColumnWidth]);

  const tapped = small && place >= 0 ? currentRow : undefined;
  const tappedName = tapped === undefined ? '' : visibleText(nameOf(tapped)) || title;
  const latest = useRef(entriesFor);
  useEffect(() => { latest.current = entriesFor; });
  useRowActions(useMemo(() => tapped === undefined ? null : { label: tappedName, entries: () => latest.current(tapped) }, [tapped, tappedName]));

  useEffect(() => {
    if (!formAsked) return;
    // a sheet takes focus itself when it opens.
    const timer = setTimeout(() => {
      const field = formPlace.current?.querySelector('input');
      field?.focus();
      field?.select();
    });
    return () => clearTimeout(timer);
  }, [formAsked]);
  const loading = state?.status === 'loading';
  const ready = !state || state.status === 'ready';
  useEffect(() => {
    if (!sent || loading) return;
    setSent(false);
    if (ready) setToolsOpen(false);
  }, [sent, loading, ready]);

  const busy = working || !!exporting || reloading || loading;
  const nouns = noun[(pages?.total ?? total) === 1 ? 0 : 1];
  const numbers = count === total ? total.toLocaleString('en') : `${count.toLocaleString('en')} of ${total.toLocaleString('en')}`;
  const amount = !total && (busy || !ready) ? ''
    : incomplete && !sparse ? `${numbers} read, ${pages.total.toLocaleString('en')} ${nouns} in all`
    : [`${numbers} ${nouns}`, part].filter(Boolean).join(', ');
  const brief = small && amount === `${numbers} ${nouns}`;
  const longestAmount = brief ? 2 * total.toLocaleString('en').length + 4 : Math.max(amount.length, 2 * total.toLocaleString('en').length + nouns.length + 5);
  const exportedPart = [part, state?.status === 'stale' && 'read before the last change'].filter(Boolean).join(', ') || undefined;
  const collecting = exporting && incomplete;
  const note = reloading ? 'Reading this report again…' : loading ? state.message : collecting ? `Collecting all ${noun[1]}…` : readAll ? `Reading the other ${noun[1]}…` : undefined;
  const [pageLabel, pageStep] = collecting ? ['Cancel export', () => exporting.abort()] as const
    : readAll ? ['Stop reading', () => setStopped({ all: readAll })] as const
    : partly ? ['Read the rest', () => setStopped(null)] as const : [];
  const problem = !ready && !loading && !reloading && <ReportProblem message={state.message} onReload={onReload && (() => void reload())} />;
  const exportButton = source && (
    <MenuButton label={'Export ' + title} entries={() => (Object.keys(exportFormats) as ExportFormat[]).map(format => (
      { label: `Export ${title} as ${exportFormats[format]}${exportedPart ? ', ' + exportedPart : ''}`, run: () => void download(format) }))}>
      {props => <Button variant={inSheet ? 'outline' : 'ghost'} size="sm" aria-label={'Export ' + title} disabled={busy || !count} {...props}>Export</Button>}
    </MenuButton>
  );

  return (
    <section className={cn('flex h-full min-h-0 flex-col bg-sheet text-sm', className)} aria-label={title} onKeyDown={onFind}>
      <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1.5 border-b border-rule px-2 py-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {heading && <h3 className="font-semibold max-sm:w-full">{title}</h3>}
          <div className="relative max-w-[280px] flex-[1_1_168px] max-sm:max-w-none max-sm:basis-24">
            <Input ref={field} className="sm pr-7 pointer-coarse:pr-10" value={query} aria-label={filterName} placeholder={small ? 'Filter' : 'Filter columns or address'}
              {...asTyped} enterKeyHint="go" onChange={event => setQuery(event.target.value)} onKeyDown={onFieldKey} />
            <MenuButton label="What the filter finds" entries={() => filterExamples(columns, sample).map(([about, text]) => (
              { label: about, hint: text, run: () => { setQuery(text); field.current?.focus(); } }))}>
              {props => <button type="button" title="What the filter finds" aria-label="What the filter finds" {...props}
                className="absolute inset-y-px right-px grid w-6 place-items-center rounded text-ink-3 hover:text-ink aria-expanded:text-ink pointer-coarse:w-10"><CircleHelp size={14} strokeWidth={1.5} aria-hidden="true" /><span className="sr-only">What the filter finds</span></button>}
            </MenuButton>
          </div>
          <div className="flex min-w-0 items-baseline gap-x-3" style={{ flex: `${brief ? 0 : 1} 1 ${Math.ceil(longestAmount * 0.85)}ch` }}>
            {amount && <span aria-hidden="true" className="tabular-nums">{brief ? numbers : amount}</span>}
            {/* one line high: what doesn't fit is hidden entirely. */}
            <span className={cn('flex h-5 min-w-0 flex-1 flex-wrap gap-x-3 overflow-hidden text-ink-2', amount && 'max-sm:hidden')} title={note ? undefined : origin}>
              {note ? <><span className="min-w-0 truncate">{note}</span>{(reloading || loading) && progress}</> : <>
                {state?.command && <span translate="no" className="font-mono text-xs leading-5 text-ink-3">{state.command}</span>}
                {origin && <span className="min-w-0 flex-[1_1_16ch] truncate">{origin}</span>}
              </>}
            </span>
          </div>
          <span aria-live="polite" aria-atomic="true" className="sr-only">{useSettled(note ?? amount, 700)}</span>
          {pageLabel && <Button variant="outline" size="sm" onClick={pageStep}>{pageLabel}</Button>}
          {tools && !inSheet && <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">{tools}</div>}
        </div>
        {inSheet
          ? <Button variant="outline" size="sm" aria-haspopup="dialog" onClick={() => setToolsOpen(true)}><SlidersHorizontal size={14} strokeWidth={1.5} aria-hidden="true" />Tools</Button>
          : exportButton}
        {form && !inSheet && <div ref={formPlace} className="col-span-2">{form}</div>}
      </div>
      {problem}
      <div className="pane relative min-h-0 flex-1">
        <table ref={grid} role="grid" tabIndex={0} data-first="" aria-label={title + ' records'} aria-rowcount={count + 1} aria-busy={busy || !!readAll} aria-activedescendant={current < 0 ? undefined : `${id}-${current}`}
          className={cn('mono absolute inset-0 block overflow-auto bg-sheet overscroll-contain [--more:24px] pointer-coarse:[--more:44px] focus-visible:-outline-offset-2 pointer-coarse:select-none', !small && '[scroll-padding:calc(var(--control)+1px)_var(--more)_0_0]', current >= 0 && 'outline-none')} style={layout}
          onFocus={event => { if (event.target === grid.current && count) setCursor(cursor => cursor ?? cursorAt(Math.min(count - 1, Math.ceil(position.current / rowHeight)))); }}
          onScroll={() => { onScroll(); if (topName) memory?.set(topName, position.current / rowHeight); }} onKeyDown={onKeyDown} onContextMenu={onContextMenu}>
          {small
            ? <thead role="rowgroup" className="sr-only"><tr role="row" aria-rowindex={1}>{columns.map(column => <th key={column.title} role="columnheader">{column.title}</th>)}</tr></thead>
            : <TableHead columns={columns} sort={sort} onSort={setSort} onWidth={onWidth} onReset={() => setColumnWidth(title)} leave={() => { if (count) moveTo(Math.max(0, current)); focusRows(); }} />}
          <tbody ref={body} role="rowgroup" translate="no" className={cn('relative block w-full [grid-template-columns:inherit]', !small && 'min-w-[var(--table)]')} style={{ height, '--shift': shift + 'px' } as CSSProperties} {...pointer} {...press.handlers}>
            {drawn.map(at => <TableRow key={at} row={rowAt(at)} at={at} top={(at - base) * rowHeight} height={rowHeight} id={`${id}-${at}`} columns={columns} digits={digits} links={links} current={at === current} more={!small && (at === current || at === hovered)} small={small} />)}
          </tbody>
        </table>
        {!count && (
          <div className={cn('absolute inset-x-0 px-2 py-1.5 text-ink-2', small ? 'top-0' : 'top-[calc(var(--control)+1px)]')}>
            {busy ? <Waiting height={rowHeight} />
              : total ? <p>No matches. <Button variant="link" size="sm" onClick={() => { setQuery(''); field.current?.focus(); }}>Clear filter</Button></p>
              : ready && <div>{empty}</div>}
          </div>
        )}
      </div>
      {open && currentRow !== undefined && (
        <TableDetails name={visibleText(nameOf(currentRow)) || title} sheet={inSheet} columns={columns} row={currentRow} record={forExport ? forExport(currentRow) : currentRow}
          onNavigate={onNavigate} onBeside={small ? undefined : onBeside} onFile={onFile} close={() => { setOpen(false); focusRows(); }}>
          {details?.(currentRow)}
        </TableDetails>
      )}
      <ContextMenu menu={shownMenu} onClose={() => setShownMenu(null)} />
      <Sheet title={title} open={toolsOpen && inSheet} close={() => setToolsOpen(false)}>
        {toolsOpen && problem}
        <div className="flex flex-col items-start gap-3 p-3" onSubmit={() => setSent(true)}>
          {tools && <div className="flex flex-wrap items-center gap-3">{tools}</div>}
          <label className="flex w-full items-center gap-2">Sort by
            <Select className="min-w-0 flex-1" value={sort ? sort.column + (sort.descending ? '-' : '+') : ''} onChange={({ target: { value } }) => setSort(value ? { column: parseInt(value), descending: value.endsWith('-') } : null)}>
              <option value="">Original order</option>
              {columns.flatMap(({ title }, i) => [<option key={i + '+'} value={i + '+'}>{title}</option>, <option key={i + '-'} value={i + '-'}>{title}, descending</option>])}
            </Select>
          </label>
          {form && inSheet && <div ref={formPlace}>{form}</div>}
          {exportButton}
        </div>
      </Sheet>
    </section>
  );
}

function Waiting({ height }: { height: number }) {
  return (
    <div aria-hidden="true" className="animate-fade-in [animation-delay:200ms] [animation-fill-mode:both]">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="flex items-center gap-4" style={{ height }}>
          <span className="h-2 w-16 bg-line" /><span className="h-2 bg-line" style={{ width: 90 + i * 53 % 140 }} /><span className="h-2 w-10 bg-line" />
        </div>
      ))}
    </div>
  );
}
