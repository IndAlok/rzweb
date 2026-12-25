import { ArrowLeft } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Button, Check, ContextMenu, contextMenuAt, Input, type ContextMenuState } from '@/components/ui';
import { useRowHeight, useRowWindow } from '@/hooks';
import { copyText } from '@/lib/copy';
import type { Row } from '@/lib/rizin/containers';
import type { MemberBrowser, MemberView } from '@/lib/rizin/memberBrowser';
import { composes } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { counted, formatSize } from '@/lib/utils/format';

interface Props {
  browser: MemberBrowser;
  view: MemberView;
  name: string;
  disabled?: boolean;
  // the height of the rows.
  className?: string;
  onOpen: (row: Row) => void;
  onOptions: (row: Row) => void;
  onWhole: () => void;
  // stands below the rows for as long as there is something.
  children?: ReactNode;
}

const share = ({ done, total }: { done: number; total?: number }) => total ? Math.floor(done / total * 100) + ' %' : done.toLocaleString();

export function MemberList({ browser, view, name, disabled, className, onOpen, onOptions, onWhole, children }: Props) {
  const { level, listing, reading, looked, filter, programs, total, rows, cursor, chosen, unsorted, problem } = view;
  const rowHeight = useRowHeight();
  const id = useId();
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const { first, last, base, height, view: seen, onScroll, scrollTo, show, shift } = useRowWindow(list, body, total, rowHeight);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);

  // another list begins at its first row. one that comes back goes on where it was left, as soon as its height is known.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (!cursor) scrollTo(0); }, [level, filter, programs]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (cursor) show(cursor); }, [seen]);
  useEffect(() => browser.show(first, last), [browser, first, last, total]);

  const current = rows.get(cursor);
  const activate = (row: Row | undefined) => { if (row && !disabled && !row.closed) onOpen(row); };
  const back = () => void browser.open(level.slice(0, -1));
  const move = (to: number) => {
    browser.move(to);
    show(browser.view.cursor);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const page = Math.max(1, Math.floor(seen / rowHeight) - 1);
    const steps: Record<string, number> = { ArrowDown: cursor + 1, ArrowUp: cursor - 1, PageDown: cursor + page, PageUp: cursor - page, Home: 0, End: total - 1 };
    if (Object.prototype.hasOwnProperty.call(steps, event.key)) move(steps[event.key]);
    else if (event.key === 'Enter') activate(current);
    else if (event.key === ' ' && current) browser.toggle(current);
    else if (event.key === 'Backspace' && level.length) back();
    // the letter lands in the search field.
    else if (event.key.length === 1) return void search.current!.focus();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const openMenu = (event: MouseEvent<HTMLElement>, row: Row, index: number) => {
    move(index);
    const blocked = row.closed;
    setMenu(contextMenuAt(event, row.name, [
      { label: row.kind?.container && !row.kind.packs ? 'Show its files' : 'Open', keys: 'Enter', run: () => activate(row), blocked },
      { label: 'Open with options', run: () => onOptions(row), blocked },
      { label: chosen.has(row.index) ? 'Leave out' : 'Choose', keys: 'Space', run: () => browser.toggle(row), blocked },
      null,
      { label: 'Copy name', run: () => void copyText(row.name) },
    ]));
  };

  const status = problem ?? (reading ? `Reading the list, ${counted(reading.done, 'file')} so far`
    : current?.closed ? `It can't be opened. ${current.closed}`
      : current?.link ? `It is a link to ${current.link}.` : looked ? `Looking at the files, ${share(looked)}` : listing?.notes.join(' '));
  const all = counted(listing?.total ?? total, 'file');
  const files = (listing ? listing.format + ', ' : '') + (filter || programs ? `${total.toLocaleString()} of ${all}` : all);

  return (
    <section aria-label={'Files in ' + name} className="grid min-w-0 grid-cols-1 gap-1.5">
      {!!level.length && <Button variant="ghost" size="sm" className="-ml-2.5 min-w-0 max-w-full shrink justify-self-start" onClick={back}>
        <ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" /><span className="truncate">Back to <span translate="no">{browser.title(level.length - 1)}</span></span>
      </Button>}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 truncate tabular-nums">{files}</p>
        <Check label="Programs only" checked={programs} onChange={event => void browser.search({ programs: event.target.checked })} />
      </div>
      <Input ref={search} type="search" aria-label="Find a file inside" placeholder="Find by name" value={filter} autoComplete="off" spellCheck={false}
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
        className={cn('pane relative overflow-y-auto overflow-x-hidden overscroll-contain rounded border border-edge bg-sheet font-mono text-[length:var(--list-size)]', className)}>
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
                <span className="-mx-2 grid h-full w-8 shrink-0 place-items-center pointer-coarse:w-11" onClick={event => { event.stopPropagation(); move(index); browser.toggle(row); }}>
                  <input type="checkbox" tabIndex={-1} aria-hidden="true" checked={chosen.has(row.index)} disabled={!!row.closed} readOnly />
                </span>
                <span translate="no" className="flex min-w-0 flex-1">
                  <span className={cn('min-w-0 shrink truncate', !at && 'text-ink-3')}>{folder}</span>
                  <span className={cn('min-w-0 max-w-full shrink-0 truncate', !at && row.closed && 'text-ink-3')}>{leaf}</span>
                </span>
                <span className={cn('w-[14ch] shrink-0 truncate max-sm:w-[10ch]', !at && (row.kind?.damaged ? 'text-danger' : 'text-ink-2'))}>
                  {row.closed ? 'Closed' : row.link ? 'Link' : row.kind?.name}
                </span>
                <span className={cn('w-[8ch] shrink-0 text-right tabular-nums max-sm:hidden', !at && 'text-ink-2')}>{row.size === undefined ? '' : formatSize(row.size)}</span>
              </div>
            );
          })}
        </div>
        {!total && !reading && !problem && <p className="absolute inset-x-3 top-3 font-sans text-sm text-ink-2">{filter || programs ? 'No file fits.' : 'No files were found inside.'}</p>}
      </div>
      {children ?? <div className="flex min-h-control flex-wrap items-center gap-x-2 gap-y-1">
        <p role="status" className={cn('min-w-0 flex-1 text-xs [overflow-wrap:anywhere]', problem ? 'text-danger' : 'text-ink-2')}>{status}</p>
        {unsorted && <Button variant="link" size="sm" onClick={() => { scrollTo(0); void browser.sort(); }}>Show programs first</Button>}
        <Button variant="outline" size="sm" disabled={disabled || !current || !!current.closed} onClick={() => onOptions(current!)}>Options</Button>
        <Button variant="outline" size="sm" disabled={disabled} onClick={onWhole}>Open the whole file</Button>
      </div>}
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </section>
  );
}
