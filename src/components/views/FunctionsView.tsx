import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { useState, useMemo, useCallback, useRef, useEffect, useLayoutEffect, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';
import { composes } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { formatAddressShort, formatSize } from '@/lib/utils/format';
import type { RzFunction } from '@/types/rizin';
import { Input, Badge } from '@/components/ui';
import { Search, Hash, Box, ChevronUp, ChevronDown, Pencil, Binary, Copy } from 'lucide-react';

interface FunctionsViewProps {
  functions: RzFunction[];
  tab?: object;
  selected?: Address | null;
  onSelect?: (fcn: RzFunction) => void;
  onRename?: (offset: Address, name: string) => Promise<boolean | undefined>;
  onShowInHex?: (offset: Address) => void;
  className?: string;
}

const ROW_HEIGHT = 52;
const OVERSCAN = 5;

// filter and scroll position of each open file's list. they go away with its tab.
const places = new WeakMap<object, { filter: string; top: number }>();

export function FunctionsView({ functions, tab, selected, onSelect, onRename, onShowInHex, className }: FunctionsViewProps) {
  const place = tab && places.get(tab);
  const [filter, setFilter] = useState(place?.filter ?? '');
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(place?.top ?? 0);
  const [containerHeight, setContainerHeight] = useState(400);
  const [renaming, setRenaming] = useState<{ offset: Address; value: string } | null>(null);

  const [saving, setSaving] = useState(false);
  const filterRef = useRef<HTMLInputElement>(null);
  // the field takes the focus along when it goes, unless something else has it by then.
  const endRename = (offset: Address) => {
    flushSync(() => setRenaming(null));
    if (document.activeElement !== document.body) return;
    const row = containerRef.current?.querySelector(`[data-function-address="${formatAddressShort(offset)}"]`);
    // the filter may leave out the new name.
    (row?.querySelector<HTMLElement>('[title="Rename"]') ?? filterRef.current)?.focus();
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

  const validFunctions = useMemo(() => {
    return functions.filter(f => f && typeof f.name === 'string');
  }, [functions]);

  const filteredFunctions = useMemo(() => {
    if (!filter.trim()) return validFunctions;
    const term = filter.toLowerCase();
    return validFunctions.filter(
      (f) =>
        (f.name?.toLowerCase() || '').includes(term) ||
        formatAddressShort(f.offset).includes(term)
    );
  }, [validFunctions, filter]);

  const totalRows = filteredFunctions.length;
  const totalHeight = totalRows * ROW_HEIGHT;
  const empty = !totalRows;

  // a selected tab gets its functions a moment later, and only then can its list scroll.
  useLayoutEffect(() => {
    const list = containerRef.current;
    if (empty || !list) return;
    list.scrollTop = (tab && places.get(tab)?.top) ?? 0;
    setScrollTop(list.scrollTop);
  }, [empty, tab]);

  useEffect(() => {
    if (tab) places.set(tab, { filter, top: scrollTop });
  }, [tab, filter, scrollTop]);
  
  const startRow = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endRow = Math.min(totalRows, Math.ceil((scrollTop + containerHeight) / ROW_HEIGHT) + OVERSCAN);

  // the tab key stops at one row: the one used last, until another function opens.
  const [used, setUsed] = useState<{ at: Address; selected?: Address | null }>();
  const stop = useMemo(() => {
    const rowOf = (at?: Address | null) => at == null ? -1 : filteredFunctions.findIndex(f => addressValue(f.offset) === at);
    const last = used?.selected === selected ? rowOf(used?.at) : -1;
    return last < 0 ? rowOf(selected) : last;
  }, [filteredFunctions, used, selected]);
  const stopRow = stop < 0 ? Math.min(Math.ceil(scrollTop / ROW_HEIGHT), totalRows - 1) : stop;

  const visibleRows = useMemo(() => {
    const rows = filteredFunctions.slice(startRow, endRow).map((data, i) => ({ index: startRow + i, data }));
    // it stays when it is scrolled away, or the focus would go with it. in order, because moving it loses the focus too.
    const kept = filteredFunctions[stopRow] && { index: stopRow, data: filteredFunctions[stopRow] };
    if (kept && stopRow < startRow) rows.unshift(kept);
    else if (kept && stopRow >= endRow) rows.push(kept);
    return rows.map(row => ({ ...row, current: selected != null && addressValue(row.data.offset) === selected }));
  }, [filteredFunctions, startRow, endRow, stopRow, selected]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const row = (event.target as Element).closest<HTMLElement>('[data-index]');
    const page = Math.max(1, Math.floor(containerHeight / ROW_HEIGHT) - 1);
    const steps: Record<string, number> = {
      ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity,
    };
    if (!row || renaming || !(event.key in steps) || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(Number(row.dataset.index) + steps[event.key], totalRows - 1));
    flushSync(() => setUsed({ at: addressValue(filteredFunctions[next].offset)!, selected }));
    const target = event.currentTarget.querySelector(`[data-index="${next}"]`)!;
    target.scrollIntoView({ block: 'nearest' });
    target.querySelector('button')!.focus({ preventScroll: true });
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        setContainerHeight(entry.contentRect.height);
      }
    });

    observer.observe(container);
    setContainerHeight(container.clientHeight);

    return () => observer.disconnect();
  }, []);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    setScrollTop(e.currentTarget.scrollTop);
  }, []);

  const copyName = async (name: string) => {
    try {
      await navigator.clipboard.writeText(name);
      toast.success('Copied ' + name, { duration: 1500 });
    } catch {
      toast.error('Could not access the clipboard.');
    }
  };

  const jumpToStart = useCallback(() => {
    if (containerRef.current) containerRef.current.scrollTop = 0;
  }, []);

  const jumpToEnd = useCallback(() => {
    if (containerRef.current) containerRef.current.scrollTop = totalHeight - containerHeight;
  }, [totalHeight, containerHeight]);

  return (
    <aside aria-label="Functions" className={cn('flex flex-col h-full bg-background border-r border-border', className)}>
      <div className="p-3 border-b border-border space-y-3 shrink-0 [@media(max-height:480px)]:space-y-1 [@media(max-height:480px)]:py-1">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Box className="h-4 w-4 text-primary" />
            Functions
            <Badge variant="secondary" className="ml-1 px-1.5 py-0 h-4 text-[10px]">
              {filteredFunctions.length.toLocaleString()}{filter && ` / ${validFunctions.length.toLocaleString()}`}
            </Badge>
          </h3>
          <div className="flex gap-1">
            <button onClick={jumpToStart} className="p-1 hover:bg-accent rounded" title="Jump to start">
              <ChevronUp className="h-3 w-3" />
            </button>
            <button onClick={jumpToEnd} className="p-1 hover:bg-accent rounded" title="Jump to end">
              <ChevronDown className="h-3 w-3" />
            </button>
          </div>
        </div>
        <div className="relative">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            ref={filterRef}
            aria-label="Search functions"
            placeholder="Search functions..."
            value={filter}
            onChange={(e) => { setFilter(e.target.value); setScrollTop(0); jumpToStart(); }}
            className="pl-8 h-8 text-xs"
          />
        </div>
      </div>

      <div
        ref={containerRef}
        className="flex-1 overflow-auto p-1"
        onScroll={handleScroll}
        onKeyDown={handleKeyDown}
      >
        <div role="list" style={{ height: totalHeight, position: 'relative' }}>
          {visibleRows.map(({ index, data: fcn, current }) => (
            <div
              key={`${fcn.offset ?? index}-${index}`}
              role="listitem"
              aria-posinset={index + 1}
              aria-setsize={totalRows}
              data-index={index}
              data-function-address={formatAddressShort(fcn.offset)}
              data-function-name={fcn.name}
              data-selected={current || undefined}
              onFocus={() => setUsed({ at: addressValue(fcn.offset)!, selected })}
              style={{
                position: 'absolute',
                top: index * ROW_HEIGHT,
                left: 0,
                right: 0,
                height: ROW_HEIGHT,
              }}
              className={cn(
                'w-full flex flex-col items-start gap-0.5 px-3 py-2 rounded-md transition-colors text-left group mx-0.5 focus-within:ring-1 focus-within:ring-primary',
                current
                  ? 'bg-primary text-primary-foreground'
                  : 'hover:bg-accent hover:text-accent-foreground'
              )}
            >
              <div className="flex items-center justify-between w-full gap-2">
                {renaming?.offset === fcn.offset ? (
                  <div className="relative flex min-w-0 flex-1 items-center gap-1">
                    <Input
                      aria-label="New function name"
                      autoFocus
                      value={renaming.value}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setRenaming({ offset: fcn.offset, value: e.target.value })}
                      disabled={saving}
                      onKeyDown={(e) => {
                        if (composes(e.nativeEvent)) return;
                        if (e.key === 'Enter') void submitRename();
                        else if (e.key === 'Escape') endRename(fcn.offset);
                      }}
                      className="h-6 min-w-0 flex-1 text-xs"
                    />
                    <button disabled={saving} onClick={() => void submitRename()} className="text-xs">Save</button>
                    <button disabled={saving} onClick={() => endRename(fcn.offset)} className="text-xs">Cancel</button>
                  </div>
                ) : (
                  <>
                    <button type="button" tabIndex={index === stopRow ? 0 : -1} className="absolute inset-0 rounded-md"
                      aria-label={'Open function ' + fcn.name + ' at ' + formatAddressShort(fcn.offset)}
                      aria-pressed={current} onClick={() => onSelect?.(fcn)} />
                    <span className="text-sm font-medium truncate flex-1">
                      {fcn.name || '<unnamed>'}
                    </span>
                    <span className="relative flex shrink-0 items-center gap-1 opacity-70 group-hover:opacity-100 group-focus-within:opacity-100">
                      <button type="button" tabIndex={index === stopRow ? 0 : -1} onClick={() => void copyName(fcn.name)}
                        className="rounded p-0.5 hover:bg-background/30" title="Copy function name" aria-label={'Copy name of ' + fcn.name}>
                        <Copy className="h-3 w-3" />
                      </button>
                      {onRename && !renaming && (
                        <button
                          tabIndex={index === stopRow ? 0 : -1}
                          onClick={(e) => { e.stopPropagation(); setRenaming({ offset: fcn.offset, value: fcn.name ?? '' }); }}
                          className="rounded p-0.5 hover:bg-background/30"
                          title="Rename"
                          aria-label={'Rename ' + fcn.name}
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                      {onShowInHex && (
                        <button
                          tabIndex={index === stopRow ? 0 : -1}
                          onClick={(e) => { e.stopPropagation(); onShowInHex(fcn.offset); }}
                          className="rounded p-0.5 hover:bg-background/30"
                          title="Show in hex"
                          aria-label={'Show ' + fcn.name + ' in hex'}
                        >
                          <Binary className="h-3 w-3" />
                        </button>
                      )}
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-3 w-full">
                <span className={cn(
                  "text-[10px] flex shrink-0 items-center gap-1",
                  current ? "text-primary-foreground" : "text-muted-foreground"
                )}>
                  <Hash className="h-3 w-3" />
                  {formatSize(fcn.size ?? 0)}
                </span>
                {(fcn.nbbs ?? 0) > 0 && (
                  <span className={cn(
                    "text-[10px] truncate",
                    current ? "text-primary-foreground" : "text-muted-foreground"
                  )}>
                    {fcn.nbbs} {fcn.nbbs === 1 ? 'block' : 'blocks'}
                  </span>
                )}
                <span className={cn(
                  "ml-auto shrink-0 text-[10px] tabular-nums",
                  current ? "text-primary-foreground" : "text-muted-foreground"
                )}>
                  {formatAddressShort(fcn.offset)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {filteredFunctions.length === 0 && (
        <div className="p-8 text-center text-sm text-muted-foreground italic">
          {filter ? 'No functions match filter' : 'No functions found'}
        </div>
      )}

      <footer className="flex h-5 items-center justify-between border-t border-border bg-muted/20 px-3 text-[9px] text-muted-foreground shrink-0 [@media(max-height:480px)]:hidden">
        <span>Viewing {Math.min(endRow - startRow, totalRows)} of {totalRows.toLocaleString()}</span>
        <span>Row {Math.floor(scrollTop / ROW_HEIGHT) + 1}</span>
      </footer>
    </aside>
  );
}
