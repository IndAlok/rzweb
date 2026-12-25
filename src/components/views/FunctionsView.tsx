import { ArrowDownUp, Ellipsis } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { Button, ContextMenu, contextMenuAt, Input, MenuButton, type ContextMenuState, type MenuEntry } from '@/components/ui';
import { useRowHeight } from '@/hooks';
import { copyText } from '@/lib/copy';
import { composes, latinKey } from '@/lib/shortcuts';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { cn } from '@/lib/utils';
import { formatAddressShort, formatSize, plainText } from '@/lib/utils/format';
import type { RzFunction } from '@/types/rizin';
import { columnDigits, functionOrders, functionRows, isLibrary, type FunctionOrder } from './functionRows';

interface FunctionsViewProps {
  functions: RzFunction[];
  // of the file tab. filter, order and place in the list are kept for as long as it is open.
  tab?: object;
  // the analysis runs, and its functions come at the end.
  analyzing?: boolean;
  selected?: Address | null;
  onSelect?: (fcn: RzFunction) => void;
  onRename?: (offset: Address, name: string) => Promise<boolean | undefined>;
  onShowInHex?: (offset: Address) => void;
  onReferences?: (offset: Address) => void;
  className?: string;
}

const OVERSCAN = 8;
// rows around the open function when the list moves to it.
const AROUND = 3;
const SCROLLING = 1000;
const places = new WeakMap<object, { filter: string; top: number; order: FunctionOrder; shown?: Address | null }>();

export const FunctionsView = memo(function FunctionsView({ functions, tab, analyzing, selected, onSelect, onRename, onShowInHex, onReferences, className }: FunctionsViewProps) {
  const place = tab && places.get(tab);
  const rowHeight = useRowHeight();
  const [filter, setFilter] = useState(place?.filter ?? '');
  const [order, setOrder] = useState<FunctionOrder>(place?.order ?? 'address');
  const [top, setTop] = useState(place?.top ?? 0);
  const [height, setHeight] = useState(400);
  const [renaming, setRenaming] = useState<{ offset: Address; value: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  // the row that was used last, until another function opens.
  const [used, setUsed] = useState<{ at: Address; selected?: Address | null }>();
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // the open function that the list has moved to, and when the person moved it last.
  const reached = useRef(place?.shown);
  const moved = useRef({ to: -1, at: -SCROLLING });

  const rows = useMemo(() => functionRows(functions, filter, order), [functions, filter, order]);
  const digits = useMemo(() => columnDigits(functions), [functions]);
  const empty = !rows.length;
  const first = Math.max(0, Math.floor(top / rowHeight) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((top + height) / rowHeight) + OVERSCAN);
  const current = useMemo(() => selected == null ? -1 : rows.findIndex(({ offset }) => addressValue(offset) === selected), [rows, selected]);
  const cursor = useMemo(() => used?.selected === selected ? rows.findIndex(({ offset }) => offset === used?.at) : -1, [rows, used, selected]);
  // the tab key stops at one row. it stays when it is scrolled away, or the focus would go with it.
  const stop = cursor >= 0 ? cursor : current >= 0 ? current : Math.min(Math.ceil(top / rowHeight), rows.length - 1);
  const shown = rows.slice(first, last).map((fn, i) => ({ fn, index: first + i }));
  if (rows[stop] && stop < first) shown.unshift({ fn: rows[stop], index: stop });
  else if (rows[stop] && stop >= last) shown.push({ fn: rows[stop], index: stop });

  // a selected tab gets its functions a moment later, and only then can its list scroll.
  useLayoutEffect(() => {
    if (empty || !list.current) return;
    list.current.scrollTop = (tab && places.get(tab)?.top) ?? 0;
    setTop(list.current.scrollTop);
  }, [empty, tab]);
  // another function opened. its row comes into view, unless the filter hides it or the list is being scrolled.
  useLayoutEffect(() => {
    if (current < 0 || reached.current === selected) return;
    reached.current = selected;
    const element = list.current!;
    const [above, below] = [current * rowHeight - element.scrollTop, (current + 1) * rowHeight - element.scrollTop - element.clientHeight];
    if ((above >= 0 && below <= 0) || performance.now() - moved.current.at < SCROLLING) return;
    const near = Math.min(AROUND * rowHeight, element.clientHeight / 3);
    if (above < -element.clientHeight || below > element.clientHeight) element.scrollTop += (above + below) / 2;
    else element.scrollTop += above < 0 ? above - near : below + near;
    moved.current.to = element.scrollTop;
    setTop(element.scrollTop);
  }, [current, selected, rowHeight]);
  useEffect(() => {
    if (tab) places.set(tab, { filter, top, order, shown: reached.current });
  }, [tab, filter, top, order, current]);
  useEffect(() => {
    const element = list.current!;
    const watch = new ResizeObserver(() => setHeight(element.clientHeight));
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  const show = useCallback((index: number) => {
    const element = list.current!;
    if (index * rowHeight < element.scrollTop) element.scrollTop = index * rowHeight;
    else if ((index + 1) * rowHeight > element.scrollTop + element.clientHeight) element.scrollTop = (index + 1) * rowHeight - element.clientHeight;
  }, [rowHeight]);
  const rowOf = (offset: Address) => list.current?.querySelector<HTMLElement>(`[data-function-address="${formatAddressShort(offset)}"]`);

  // the field takes the focus along when it goes, unless something else has it by then.
  const endRename = (offset: Address) => {
    flushSync(() => setRenaming(null));
    if (document.activeElement !== document.body) return;
    // the filter may leave out the new name.
    (rowOf(offset)?.querySelector<HTMLElement>('[data-open]') ?? field.current)?.focus({ preventScroll: true });
  };
  const submitRename = async () => {
    if (!renaming || !onRename || saving) return;
    setSaving(true);
    try {
      if (await onRename(renaming.offset, renaming.value)) endRename(renaming.offset);
    } finally {
      setSaving(false);
    }
  };

  const actions = ({ offset, name }: RzFunction): MenuEntry[] => [
    { label: 'Rename', keys: 'N', run: () => setRenaming({ offset, value: name }), blocked: onRename ? undefined : 'The project cannot be changed.' },
    { label: 'Copy function name', run: () => void copyText(name) },
    { label: 'Copy address', run: () => void copyText(formatAddressShort(offset)) },
    null,
    { label: 'References', keys: 'X', run: () => onReferences?.(offset) },
    { label: 'Show in hex', keys: 'H', run: () => onShowInHex?.(offset) },
  ];
  const openMenu = (event: MouseEvent<HTMLElement>, fn: RzFunction) => setMenu(contextMenuAt(event, fn.name, actions(fn)));

  const onKeyDown = (event: KeyboardEvent<HTMLElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || renaming) return;
    const page = Math.max(1, Math.floor(height / rowHeight) - 1);
    const steps: Record<string, number> = { ArrowDown: index + 1, ArrowUp: index - 1, PageDown: index + page, PageUp: index - page, Home: 0, End: rows.length - 1 };
    const fn = rows[index];
    const key = event.shiftKey ? '' : latinKey(event.nativeEvent);
    if (Object.prototype.hasOwnProperty.call(steps, event.key)) {
      const next = Math.max(0, Math.min(rows.length - 1, steps[event.key]));
      flushSync(() => setUsed({ at: rows[next].offset, selected }));
      show(next);
      flushSync(() => setTop(list.current!.scrollTop));
      rowOf(rows[next].offset)?.querySelector<HTMLElement>('[data-open]')?.focus({ preventScroll: true });
    } else if (key === 'n' && onRename) setRenaming({ offset: fn.offset, value: fn.name });
    else if (key === 'x' && onReferences) onReferences(fn.offset);
    else if (key === 'h' && onShowInHex) onShowInHex(fn.offset);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <aside aria-label="Functions" className={cn('flex h-full min-h-0 flex-col bg-sheet', className)}>
      <div className="flex h-8 shrink-0 items-center gap-2 pl-3 pr-1.5 pointer-coarse:h-11">
        <h2 className="font-semibold">Functions</h2>
        <span className="min-w-0 flex-1 truncate tabular-nums text-ink-3">{rows.length.toLocaleString()}{filter && ` of ${functions.length.toLocaleString()}`}</span>
        <span role="status" className="sr-only">{filter && `${rows.length.toLocaleString()} of ${functions.length.toLocaleString()} functions`}</span>
        <MenuButton label="Order of the functions" entries={() => [
          ...(Object.keys(functionOrders) as FunctionOrder[]).map(id => ({ label: functionOrders[id], run: () => setOrder(id), checked: order === id, choice: true })),
          null,
          { label: 'Jump to start', keys: 'Home', run: () => show(0), blocked: empty ? 'The list is empty.' : undefined },
          { label: 'Jump to end', keys: 'End', run: () => show(rows.length - 1), blocked: empty ? 'The list is empty.' : undefined },
        ]}>
          {props => <Button variant="ghost" size="icon-sm" title="Order" {...props}><ArrowDownUp size={14} strokeWidth={1.5} aria-hidden="true" /></Button>}
        </MenuButton>
      </div>
      <div className="shrink-0 border-b border-rule px-2 pb-1.5">
        <Input ref={field} data-first="" aria-label="Search functions" placeholder="Filter by name or address" value={filter} className="h-control text-xs" autoComplete="off" spellCheck={false}
          onChange={event => {
            setFilter(event.target.value);
            if (list.current) list.current.scrollTop = 0;
          }}
          onKeyDown={event => {
            if (composes(event.nativeEvent)) return;
            if (event.key === 'Escape' && filter) { event.preventDefault(); event.stopPropagation(); setFilter(''); }
            else if (event.key === 'ArrowDown' && rows.length) {
              event.preventDefault();
              rowOf(rows[stop].offset)?.querySelector<HTMLElement>('[data-open]')?.focus({ preventScroll: true });
              show(stop);
            } else if (event.key === 'Enter' && rows.length && filter) onSelect?.(rows[0]);
          }} />
      </div>
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain" onScroll={({ currentTarget: { scrollTop } }) => {
        if (scrollTop !== moved.current.to) moved.current.at = performance.now();
        moved.current.to = -1;
        setTop(scrollTop);
      }}>
        {empty ? (
          <p className="px-3 py-3 text-ink-2">{filter ? 'No function has this in its name or address.' : analyzing ? 'Functions show here when the analysis ends.' : 'No functions yet. Run the analysis to find them.'}</p>
        ) : (
          // safari takes a list without bullets for no list.
          <ul role="list" translate="no" aria-label="Function list" className="relative font-mono text-[length:var(--list-size)]" style={{ height: rows.length * rowHeight }}>
            {shown.map(({ fn, index }) => {
              const { offset, name, size } = fn;
              const open = index === current;
              const address = formatAddressShort(offset);
              if (renaming?.offset === offset) return (
                <li key={'rename ' + address} data-function-address={address} data-function-name={name} className="absolute inset-x-0 z-10 flex items-center gap-1 bg-line px-1" style={{ top: index * rowHeight, height: rowHeight }}>
                  <input aria-label="New function name" autoFocus value={renaming.value} disabled={saving} spellCheck={false} autoComplete="off"
                    className="h-full min-w-0 flex-1 border border-edge bg-sheet px-1 text-ink outline-none focus-visible:border-ink"
                    onFocus={event => event.currentTarget.select()} onChange={event => setRenaming({ offset, value: event.target.value })}
                    onKeyDown={event => {
                      event.stopPropagation();
                      if (composes(event.nativeEvent)) return;
                      if (event.key === 'Enter') void submitRename();
                      else if (event.key === 'Escape') endRename(offset);
                    }} />
                  <button type="button" disabled={saving} className="h-full px-1.5 font-sans hover:bg-rule" onClick={() => void submitRename()}>Save</button>
                  <button type="button" disabled={saving} className="h-full px-1.5 font-sans hover:bg-rule" onClick={() => endRename(offset)}>Cancel</button>
                </li>
              );
              return (
                <li key={address + name} aria-posinset={index + 1} aria-setsize={rows.length} data-function-address={address} data-function-name={name} data-selected={open || undefined}
                  className={cn('group absolute inset-x-0 flex items-center', open ? 'bg-ink text-sheet' : 'hover:bg-line focus-within:bg-line')} style={{ top: index * rowHeight, height: rowHeight }}
                  onContextMenu={event => openMenu(event, fn)}>
                  <button type="button" data-open="" tabIndex={index === stop ? 0 : -1} aria-pressed={open} aria-label={`Open function ${name} at ${address}`} title={name}
                    className="flex h-full min-w-0 flex-1 items-center gap-2.5 pl-3 text-left focus-visible:-outline-offset-2"
                    onFocus={() => setUsed({ at: offset, selected })} onClick={() => onSelect?.(fn)} onKeyDown={event => onKeyDown(event, index)}>
                    <span className={cn('shrink-0', !open && 'text-ink-3')} style={{ width: digits.address + 'ch' }}>{address.slice(2)}</span>
                    <span className={cn('min-w-0 flex-1 truncate', !open && (isLibrary(name) ? 'text-lib' : 'text-ink'))}>{plainText(name) || '<unnamed>'}</span>
                  </button>
                  <span className={cn('shrink-0 pl-2 pr-2.5 text-right tabular-nums group-focus-within:hidden group-hover:hidden pointer-coarse:!hidden', !open && 'text-ink-3')} style={{ width: `calc(${digits.size}ch + 18px)` }} title={formatSize(size ?? 0)}>{size ?? 0}</span>
                  <button type="button" tabIndex={-1} aria-label={`More for ${name}`} title="More" onClick={event => openMenu(event, fn)}
                    style={{ width: `calc(${digits.size}ch + 18px)` }} className="hidden h-full shrink-0 items-center justify-end pr-2.5 group-focus-within:flex group-hover:flex pointer-coarse:!flex"><Ellipsis size={14} strokeWidth={1.75} aria-hidden="true" /></button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </aside>
  );
});
