import { ArrowLeft } from 'lucide-react';
import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent } from 'react';
import { Button, ContextMenu, contextMenuAt, Input, type ContextMenuState } from '@/components/ui';
import { useRowHeight, useRowWindow } from '@/hooks';
import { copyText } from '@/lib/copy';
import type { Row } from '@/lib/rizin/containers';
import type { MemberBrowser } from '@/lib/rizin/memberBrowser';
import { composes } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { formatSize } from '@/lib/utils/format';

interface Props {
  browser: MemberBrowser;
  name: string;
  disabled?: boolean;
  // the files that the main button would open.
  onPick: (rows: Row[]) => void;
  onOpen: (row: Row) => void;
  onOptions: (row: Row) => void;
  onWhole: () => void;
}

const share = ({ done, total }: { done: number; total?: number }) => total ? Math.floor(done / total * 100) + ' %' : done.toLocaleString();

export function MemberList({ browser, name, disabled, onPick, onOpen, onOptions, onWhole }: Props) {
  const view = useSyncExternalStore(browser.listen, browser.current);
  const { level, listing, reading, looked, filter, programs, total, rows, unsorted, problem } = view;
  const rowHeight = useRowHeight();
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const { first, last, base, height, view: seen, onScroll, scrollTo, show, shift } = useRowWindow(list, body, total, rowHeight);
  const [cursor, setCursor] = useState(0);
  const [chosen, setChosen] = useState<ReadonlyMap<number, Row>>(new Map());
  const [menu, setMenu] = useState<ContextMenuState | null>(null);

  // another list begins at its first row.
  const place = JSON.stringify([level, filter, programs]);
  const [previous, setPrevious] = useState(place);
  if (previous !== place) {
    setPrevious(place);
    setCursor(0);
    if (JSON.parse(previous)[0].join() !== level.join()) setChosen(new Map());
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => scrollTo(0), [place]);
  useEffect(() => browser.show(first, last), [browser, first, last, total]);

  const current = rows.get(cursor);
  useEffect(() => onPick(chosen.size ? [...chosen.values()] : current ? [current] : []), [chosen, current, onPick]);

  const toggle = (row: Row) => {
    if (row.closed) return;
    browser.touch();
    setChosen(before => {
      const next = new Map(before);
      if (!next.delete(row.index)) next.set(row.index, row);
      return next;
    });
  };
  const activate = (row: Row | undefined) => {
    if (!row || disabled || row.closed) return;
    if (row.kind?.container) void browser.open([...level, row.index]);
    else onOpen(row);
  };
  const move = (next: number) => {
    const to = Math.max(0, Math.min(total - 1, next));
    browser.touch();
    setCursor(to);
    show(to);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const page = Math.max(1, Math.floor(seen / rowHeight) - 1);
    const steps: Record<string, number> = { ArrowDown: cursor + 1, ArrowUp: cursor - 1, PageDown: cursor + page, PageUp: cursor - page, Home: 0, End: total - 1 };
    if (Object.prototype.hasOwnProperty.call(steps, event.key)) move(steps[event.key]);
    else if (event.key === 'Enter') activate(current);
    else if (event.key === ' ' && current) toggle(current);
    else if (event.key === 'Backspace' && level.length) void browser.open(level.slice(0, -1));
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const openMenu = (event: MouseEvent<HTMLElement>, row: Row, index: number) => {
    move(index);
    const blocked = row.closed;
    setMenu(contextMenuAt(event, row.name, [
      row.kind?.container ? { label: 'Show its files', run: () => activate(row), blocked } : { label: 'Open', run: () => activate(row), blocked },
      { label: 'Open with options', run: () => onOptions(row), blocked },
      { label: chosen.has(row.index) ? 'Leave out' : 'Choose', keys: 'Space', run: () => toggle(row), blocked },
      null,
      { label: 'Copy name', run: () => void copyText(row.name) },
    ]));
  };

  const outer = listing?.trail.length ? listing.trail[listing.trail.length - 2] ?? name : '';
  const status = problem ?? (reading ? `Reading the list, ${reading.done.toLocaleString()} files so far`
    : current?.closed ? `${current.name} can't be opened. ${current.closed}`
      : looked ? `Looking at the files, ${share(looked)}` : listing?.notes.join(' '));

  return (
    <section aria-label={'Files in ' + name} className="mt-3 text-xs">
      <div className="flex min-h-control flex-wrap items-center gap-x-3 gap-y-1">
        {!!level.length && <Button variant="ghost" size="sm" className="min-w-0 max-w-full shrink" onClick={() => void browser.open(level.slice(0, -1))}>
          <ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" /><span className="truncate">Back to {outer}</span>
        </Button>}
        <p className="min-w-0 flex-1 truncate tabular-nums text-ink-2">
          {listing ? `${listing.format}, ` : ''}{filter || programs ? `${total.toLocaleString()} of ${(listing?.total ?? total).toLocaleString()}` : total.toLocaleString()} files
        </p>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={programs} onChange={event => void browser.search({ programs: event.target.checked })} />
          Programs only
        </label>
      </div>
      <Input aria-label="Find a file inside" placeholder="Find by name" value={filter} autoComplete="off" spellCheck={false} className="mt-1 h-control text-xs"
        onChange={event => void browser.search({ filter: event.target.value })}
        onKeyDown={event => {
          if (composes(event.nativeEvent)) return;
          if (event.key === 'Escape' && filter) void browser.search({ filter: '' });
          else if (event.key === 'ArrowDown') list.current!.focus();
          else if (event.key === 'Enter') activate(current);
          else return;
          event.preventDefault();
          event.stopPropagation();
        }} />
      <div ref={list} role="listbox" aria-label="Files inside" aria-multiselectable="true" tabIndex={0} aria-busy={!!reading || undefined}
        aria-activedescendant={current ? id + cursor : undefined} onKeyDown={onKeyDown}
        onScroll={event => { onScroll(); if (event.currentTarget.scrollTop) browser.touch(); }}
        className="pane relative mt-1 h-[min(320px,45vh)] overflow-y-auto overflow-x-hidden overscroll-contain border border-rule bg-sheet font-mono text-[length:var(--list-size)]">
        <div ref={body} style={{ height }}>
          {Array.from({ length: Math.max(0, last - first) }, (_, i) => first + i).map(index => {
            const row = rows.get(index);
            if (!row) return null;
            const folder = row.name.replace(/[^/]*$/, '');
            const leaf = row.name.slice(folder.length);
            const at = index === cursor;
            return (
              <div key={index} id={id + index} role="option" aria-selected={chosen.has(row.index)} aria-disabled={!!row.closed || undefined}
                aria-posinset={index + 1} aria-setsize={total} title={row.name}
                aria-label={[row.name, row.closed ? 'closed' : row.kind?.name, row.size !== undefined && formatSize(row.size), row.link && 'link to ' + row.link].filter(Boolean).join(', ')}
                className={cn('absolute inset-x-0 flex cursor-default items-center gap-2 px-2', at ? 'block-cursor' : 'hover:bg-line')}
                style={{ top: shift + (index - base) * rowHeight, height: rowHeight }}
                onClick={() => { move(index); list.current!.focus({ preventScroll: true }); activate(row); }} onContextMenu={event => openMenu(event, row, index)}>
                <input type="checkbox" tabIndex={-1} aria-hidden="true" checked={chosen.has(row.index)} disabled={!!row.closed} readOnly className="shrink-0"
                  onClick={event => { event.stopPropagation(); move(index); toggle(row); }} />
                <span className="flex min-w-0 flex-1">
                  <span className={cn('min-w-0 shrink truncate', !at && 'text-ink-3')}>{folder}</span>
                  <span className={cn('min-w-0 max-w-full shrink-0 truncate', !at && row.closed && 'text-ink-3')}>{leaf}</span>
                </span>
                <span className={cn('w-[14ch] shrink-0 truncate max-sm:w-[9ch]', !at && (row.kind?.damaged ? 'text-danger' : 'text-ink-2'))}>
                  {row.closed ? 'Closed' : row.link ? 'Link' : row.kind?.name}
                </span>
                <span className={cn('w-[9ch] shrink-0 text-right tabular-nums max-sm:hidden', !at && 'text-ink-3')}>{row.size === undefined ? '' : formatSize(row.size)}</span>
              </div>
            );
          })}
        </div>
        {!total && !reading && !problem && <p className="absolute inset-x-3 top-3 font-sans text-ink-2">{filter || programs ? 'No file fits.' : 'No files were found inside.'}</p>}
      </div>
      <div className="mt-1 flex min-h-control flex-wrap items-center gap-x-3 gap-y-1">
        <p role="status" className={cn('min-w-0 flex-1 truncate', problem ? 'text-danger' : 'text-ink-2')} title={status}>{status}</p>
        {unsorted && <Button variant="link" size="sm" onClick={() => { scrollTo(0); setCursor(0); void browser.sort(); }}>Show programs first</Button>}
        <Button variant="ghost" size="sm" disabled={disabled || !current || !!current.closed} onClick={() => onOptions(current!)}>Options</Button>
        <Button variant="ghost" size="sm" disabled={disabled} onClick={onWhole}>Open the whole file</Button>
      </div>
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </section>
  );
}
