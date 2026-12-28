import { ArrowDownUp } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { Button, ContextMenu, contextMenuAt, Input, MenuButton, OriginalName, type ContextMenuState, type MenuEntry } from '@/components/ui';
import { HiddenNote } from '@/components/ui/HiddenNote';
import { useLeaving, useRowHeight, useSteady } from '@/hooks';
import { useRowWindow } from '@/hooks/useRowWindow';
import { copyText } from '@/lib/copy';
import { composes, latinKey } from '@/lib/shortcuts';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { namedText, reasonOf } from '@/lib/reasons';
import { cn } from '@/lib/utils';
import { formatAddressShort, formatSize, isLibrary } from '@/lib/utils/format';
import { nameTitle, visibleText } from '@/lib/visibleText';
import type { RzFunction } from '@/types/rizin';
import { columnDigits, functionOrders, functionRows, rowElements, type DrawnRow, type FunctionOrder } from './functionRows';

interface FunctionsViewProps {
  functions: RzFunction[];
  tab?: object;
  analyzing?: boolean;
  analyzed?: boolean;
  problem?: string;
  opened: boolean;
  selected?: Address | null;
  onSelect?: (fcn: RzFunction) => void;
  onRename?: (offset: Address, name: string) => Promise<void>;
  onShowInHex?: (offset: Address) => void;
  onReferences?: (offset: Address) => void;
  onAsk?: (offset: Address) => void;
  className?: string;
}

const AROUND = 3;
const SCROLLING = 1000;
const places = new WeakMap<object, { filter: string; row: number; order: FunctionOrder; shown?: Address | null }>();

// one element instead of the icon's four, since a whole page draws at once.
const Dots = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.75" strokeLinecap="round" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01" /></svg>
);

interface RowProps {
  fn: RzFunction;
  index: number;
  count: number;
  top: number;
  height: number;
  open: boolean;
  stop: boolean;
  addressWidth: string;
  sizeWidth: string;
  on: {
    use: (offset: Address) => void;
    open: (fn: RzFunction) => void;
    key: (event: KeyboardEvent<HTMLElement>, index: number) => void;
    menu: (event: MouseEvent<HTMLElement>, fn: RzFunction) => void;
  };
}

const Row = memo(function Row({ fn, index, count, top, height, open, stop, addressWidth, sizeWidth, on }: RowProps) {
  const { offset, name, original, size } = fn;
  const address = formatAddressShort(offset);
  // talkback with chrome 152 says nothing for a pressed button with a label and several texts.
  const says = `Open function ${name}${original ? `, original name ${visibleText(original)},` : ''} at ${address}`;
  return (
    <li aria-posinset={index + 1} aria-setsize={count} data-function-address={address} data-function-name={name} data-selected={open || undefined}
      className={cn('absolute inset-x-0 flex items-center [contain:layout_style]', open ? 'bg-ink text-sheet' : 'hover:bg-line focus-within:bg-line')} style={{ top, height }}
      onContextMenu={event => on.menu(event, fn)}>
      <button type="button" data-open="" tabIndex={stop ? 0 : -1} aria-pressed={open} aria-label={says}
        className="flex h-full min-w-0 flex-1 items-center gap-2.5 pl-3 text-left focus-visible:-outline-offset-2"
        onFocus={() => on.use(offset)} onClick={() => on.open(fn)} onKeyDown={event => on.key(event, index)}>
        <span className="sr-only">{says}</span>
        <span aria-hidden="true" className={cn('shrink-0', !open && 'text-ink-3')} style={{ width: addressWidth }}>{address.slice(2)}</span>
        <span aria-hidden="true" title={nameTitle(name, original)} className={cn('min-w-0 flex-1 truncate', !open && (isLibrary(name) ? 'text-lib' : 'text-ink'))}>{visibleText(name) || '<unnamed>'}<OriginalName name={original} title="" quiet={!open} /></span>
      </button>
      <span className={cn('shrink-0 pl-2 pr-2.5 text-right tabular-nums [li:focus-within>&]:hidden [li:hover>&]:hidden pointer-coarse:!hidden', !open && 'text-ink-3')} style={{ width: sizeWidth }} title={formatSize(size ?? 0)}>{size ?? 0}</span>
      <button type="button" tabIndex={-1} aria-label={`More for ${name}`} title="More" onClick={event => on.menu(event, fn)}
        style={{ width: sizeWidth }} className="hidden h-full shrink-0 items-center justify-end pr-2.5 [li:focus-within>&]:flex [li:hover>&]:flex pointer-coarse:!flex"><Dots /></button>
    </li>
  );
});

export const FunctionsView = memo(function FunctionsView({ functions, tab, analyzing, analyzed, problem, opened, selected, onSelect, onRename, onShowInHex, onReferences, onAsk, className }: FunctionsViewProps) {
  const place = tab && places.get(tab);
  const rowHeight = useRowHeight();
  const [filter, setFilter] = useState(place?.filter ?? '');
  const [order, setOrder] = useState<FunctionOrder>(place?.order ?? 'address');
  const [renaming, setRenaming] = useState<{ offset: Address; value: string; problem?: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [used, setUsed] = useState<{ at: Address; selected?: Address | null }>();
  const list = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLUListElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const reached = useRef(place?.shown);
  const moved = useRef({ to: -1, at: -SCROLLING });

  const rows = useMemo(() => functionRows(functions, filter, order), [functions, filter, order]);
  const digits = useMemo(() => columnDigits(functions), [functions]);
  const empty = !rows.length;
  const { first, last, base, shift, height, view, onScroll, scrollTo, show, standing, position } = useRowWindow(list, body, rows.length, rowHeight);
  const current = useMemo(() => selected == null ? -1 : rows.findIndex(({ offset }) => addressValue(offset) === selected), [rows, selected]);
  const cursor = useMemo(() => used?.selected === selected ? rows.findIndex(({ offset }) => offset === used?.at) : -1, [rows, used, selected]);
  // the tab stop row stays rendered when scrolled away, or focus would go with it.
  const stop = cursor >= 0 ? cursor : current >= 0 ? current : Math.min(Math.ceil(position.current / rowHeight), rows.length - 1);
  const drawn = Array.from({ length: Math.max(0, last - first) }, (_, i) => first + i);
  if (rows[stop] && stop < first) drawn.unshift(stop);
  else if (rows[stop] && stop >= last) drawn.push(stop);
  const elements = useRef<DrawnRow[]>([]);
  elements.current = rowElements(drawn.map(index => formatAddressShort(rows[index].offset) + rows[index].name), elements.current);

  // a selected tab gets its functions a moment later, and only then can it scroll.
  useLayoutEffect(() => {
    if (!empty) scrollTo(((tab && places.get(tab)?.row) ?? 0) * rowHeight);
  }, [empty, tab]); // eslint-disable-line react-hooks/exhaustive-deps
  // scroll to a newly opened function, unless filtered out or the user is scrolling.
  useLayoutEffect(() => {
    if (current < 0 || reached.current === selected) return;
    reached.current = selected;
    const { clientHeight } = list.current!;
    const [above, below] = [current * rowHeight - position.current, (current + 1) * rowHeight - position.current - clientHeight];
    if ((above >= 0 && below <= 0) || performance.now() - moved.current.at < SCROLLING) return;
    const near = Math.min(AROUND * rowHeight, clientHeight / 3);
    const by = above < -clientHeight || below > clientHeight ? (above + below) / 2 : above < 0 ? above - near : below + near;
    scrollTo(position.current + by);
    moved.current.to = list.current!.scrollTop;
  }, [current, selected, rowHeight, position, scrollTo]);
  const remember = (at: number) => {
    if (tab) places.set(tab, { filter, order, shown: reached.current, row: empty ? places.get(tab)?.row ?? 0 : at / rowHeight });
  };
  useEffect(() => remember(position.current));
  useLeaving(() => remember(standing()));

  const rowOf = (offset: Address) => list.current?.querySelector<HTMLElement>(`[data-function-address="${formatAddressShort(offset)}"]`);

  // return focus when the field goes, unless something else took it.
  const endRename = (offset: Address) => {
    flushSync(() => setRenaming(null));
    if (document.activeElement !== document.body) return;
    (rowOf(offset)?.querySelector<HTMLElement>('[data-open]') ?? field.current)?.focus({ preventScroll: true });
  };
  const submitRename = async () => {
    if (!renaming || !onRename || saving) return;
    setSaving(true);
    try {
      await onRename(renaming.offset, namedText(renaming.value));
      endRename(renaming.offset);
    } catch (error) {
      setRenaming({ ...renaming, problem: reasonOf(error) });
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
    { label: 'Ask about this', keys: 'A', run: () => onAsk?.(offset) },
  ];
  const openMenu = (event: MouseEvent<HTMLElement>, fn: RzFunction) => setMenu(contextMenuAt(event, fn.name, actions(fn)));

  const onKeyDown = (event: KeyboardEvent<HTMLElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || renaming) return;
    const page = Math.max(1, Math.floor(view / rowHeight) - 1);
    const steps: Record<string, number> = { ArrowDown: index + 1, ArrowUp: index - 1, PageDown: index + page, PageUp: index - page, Home: 0, End: rows.length - 1 };
    const fn = rows[index];
    const key = event.shiftKey ? '' : latinKey(event.nativeEvent);
    if (Object.prototype.hasOwnProperty.call(steps, event.key)) {
      const next = Math.max(0, Math.min(rows.length - 1, steps[event.key]));
      flushSync(() => {
        setUsed({ at: rows[next].offset, selected });
        show(next);
      });
      rowOf(rows[next].offset)?.querySelector<HTMLElement>('[data-open]')?.focus({ preventScroll: true });
    } else if (key === 'n' && onRename) setRenaming({ offset: fn.offset, value: fn.name });
    else if (key === 'x' && onReferences) onReferences(fn.offset);
    else if (key === 'h' && onShowInHex) onShowInHex(fn.offset);
    else if (key === 'a' && onAsk) onAsk(fn.offset);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const on = useSteady({
    use: (at: Address) => setUsed({ at, selected }), open: (fn: RzFunction) => onSelect?.(fn), key: onKeyDown, menu: openMenu,
  });
  const [addressWidth, sizeWidth] = [digits.address + 'ch', `calc(${digits.size}ch + 18px)`];

  return (
    <aside aria-label="Functions" className={cn('flex h-full min-h-0 flex-col bg-sheet', className)}>
      <div className="flex h-8 shrink-0 items-center gap-2 pl-3 pr-1.5 pointer-coarse:h-11">
        <h2 className="font-semibold">Functions</h2>
        <span className="min-w-0 flex-1 truncate tabular-nums text-ink-3">{rows.length.toLocaleString('en')}{filter && ` of ${functions.length.toLocaleString('en')}`}</span>
        <span aria-live="polite" aria-atomic="true" className="sr-only">{filter && `${rows.length.toLocaleString('en')} of ${functions.length.toLocaleString('en')} functions`}</span>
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
            scrollTo(0);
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
      {problem && <p role="status" className="border-b border-line px-3 py-2 text-ink-2">{problem}</p>}
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain" onScroll={({ currentTarget: { scrollTop } }) => {
        if (scrollTop !== moved.current.to) moved.current.at = performance.now();
        moved.current.to = -1;
        onScroll();
        remember(position.current);
      }}>
        {empty ? (
          opened && (filter || !problem) && <p className="px-3 py-3 text-ink-2">{filter ? 'No function has this in its name or address.' : analyzing ? 'Functions show here when the analysis ends.' : analyzed ? 'The analysis found no functions in this file.' : 'No functions yet. Run the analysis to find them.'}</p>
        ) : (
          // safari drops list semantics without bullets.
          <ul ref={body} role="list" translate="no" aria-label="Function list" className="relative font-mono text-[length:var(--list-size)]" style={{ height }}>
            {drawn.map((index, i) => {
              const fn = rows[index];
              const { element } = elements.current[i];
              const { offset, name } = fn;
              const top = shift + (index - base) * rowHeight;
              const address = formatAddressShort(offset);
              if (renaming?.offset === offset) return (
                <li key={element} data-function-address={address} data-function-name={name} className="absolute inset-x-0 z-10 flex items-center gap-1 bg-line px-1" style={{ top, height: rowHeight }}>
                  <input aria-label="New function name" autoFocus value={renaming.value} readOnly={saving} spellCheck={false} autoComplete="off"
                    aria-invalid={renaming.problem ? true : undefined} aria-describedby={renaming.problem ? 'rename-problem' : undefined}
                    className="h-full min-w-0 flex-1 border border-edge bg-sheet px-1 text-ink outline-none focus-visible:border-ink"
                    onFocus={event => event.currentTarget.select()} onChange={event => setRenaming({ offset, value: event.target.value })}
                    onKeyDown={event => {
                      event.stopPropagation();
                      if (composes(event.nativeEvent)) return;
                      if (event.key === 'Enter') void submitRename();
                      else if (event.key === 'Escape') endRename(offset);
                    }} />
                  <button type="button" disabled={saving} className="h-full px-1.5 font-sans hover:bg-press" onClick={() => void submitRename()}>Save</button>
                  <button type="button" disabled={saving} className="h-full px-1.5 font-sans hover:bg-press" onClick={() => endRename(offset)}>Cancel</button>
                  <div className={cn('absolute inset-x-0 z-10 border border-edge bg-raised px-2 py-1 font-sans text-xs empty:hidden', top - position.current > view / 2 ? 'bottom-full' : 'top-full')}>
                    {renaming.problem && <p id="rename-problem" role="alert" className="text-danger [overflow-wrap:anywhere]">{visibleText(renaming.problem)}</p>}
                    <HiddenNote text={renaming.value} className="" />
                  </div>
                </li>
              );
              return (
                <Row key={element} fn={fn} index={index} count={rows.length} top={top} height={rowHeight} open={index === current} stop={index === stop}
                  addressWidth={addressWidth} sizeWidth={sizeWidth} on={on} />
              );
            })}
          </ul>
        )}
      </div>
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </aside>
  );
});
