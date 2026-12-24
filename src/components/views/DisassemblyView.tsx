import type { Address } from '@/lib/rizin/analysisModel';
import { highlightColors } from '../../../mcp/src/annotation';
import { functionChanges, rowAt, tintOf } from '@/lib/rizin/listing';
import { linesShown, type SourceLine } from '../../../mcp/src/sourceLines';
import type { SourceNotes } from '@/hooks';
import { useCallback, useId, useRef, useEffect, useLayoutEffect, useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import { useSettingsStore } from '@/stores';
import { composes, opensBeside } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { formatAddress } from '@/lib/utils/format';
import type { RzDisasmLine } from '@/types/rizin';
import { ScrollArea } from '@/components/ui';
import { ChevronRight, Columns2, Highlighter, MessageSquare, Binary } from 'lucide-react';

export interface DisassemblyViewProps {
  lines: RzDisasmLine[];
  address: Address;
  // changes with every jump, also with one to the same address.
  jump: unknown;
  // the functions by their start.
  names: ReadonlyMap<Address, string>;
  highlights?: ReadonlyMap<Address, string>;
  // the listing stays, only the current address moves.
  onSelect?: (address: Address, byKey: boolean) => void;
  onNavigate?: (address: Address) => void;
  // opens a target on the other side of the split.
  onBeside?: (address: Address) => void;
  besideTitle?: string;
  onComment?: (address: Address, text: string) => Promise<boolean>;
  // an empty colour removes the highlight.
  onHighlight?: (address: Address, color: string) => void;
  onShowInHex?: (address: Address) => void;
  onXrefs?: (address: Address) => void;
  onFlags?: (address: Address) => void;
  sourceLines?: SourceNotes;
  onSource?: (at: SourceLine) => void;
  className?: string;
}

// a followed jump replaces the listing. the new one takes over the focus.
let hadFocus = false;

// where an instruction leads: its jump, or the data that it uses.
const targetOf = (line?: RzDisasmLine) => line?.jump ?? line?.refs[0]?.addr;

// a narrow listing leaves out the bytes, and only its current row has buttons. so it is without a mouse to point at rows.
const narrow = '[@container(max-width:480px)]:hidden';

export function DisassemblyView({
  lines, address, jump, names, highlights, onSelect, onNavigate, onBeside, besideTitle = 'Open in second pane', onComment, onHighlight, onShowInHex, onXrefs, onFlags, sourceLines, onSource, className,
}: DisassemblyViewProps) {
  const showLineNumbers = useSettingsStore((s) => s.showLineNumbers);
  const gridRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState<{ addr: Address; value: string } | null>(null);

  const current = useMemo(() => rowAt(lines, address), [lines, address]);
  const edited = useMemo(() => lines.findIndex(line => line.offset === editing?.addr), [lines, editing?.addr]);
  const changes = useMemo(() => functionChanges(lines), [lines]);
  const sources = useMemo(() => sourceLines?.starts && linesShown(lines.map(line => line.offset), sourceLines.starts), [lines, sourceLines?.starts]);
  const rows = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scrollRef.current?.closest<HTMLElement>('[data-radix-scroll-area-viewport]') ?? null,
    estimateSize: index => changes.has(index) || lines[index].flags.length || sources?.has(lines[index].offset) ? 44 : 24,
    // a new function here would measure every row again.
    getItemKey: useCallback((index: number) => lines[index].offset, [lines]),
    overscan: 20,
    paddingStart: 8,
    paddingEnd: 8,
    // the current row is named by the grid, and a comment being typed keeps the keyboard focus.
    rangeExtractor: range => {
      const kept = [current, edited].filter(index => index >= 0);
      return [...new Set([...defaultRangeExtractor(range), ...kept])].sort((a, b) => a - b);
    },
  });

  // follow the current address, but not when the same listing is only refreshed.
  const followed = useRef<unknown>(null);
  useEffect(() => {
    if (current < 0 || followed.current === jump) return;
    followed.current = jump;
    rows.scrollToIndex(current);
  }, [current, jump, rows]);

  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (hadFocus && document.activeElement === document.body) grid?.focus({ preventScroll: true });
    return () => { hadFocus = !!grid?.contains(document.activeElement); };
  }, []);

  const addressWidth = useMemo(() =>
    lines.some(line => formatAddress(line.offset, 32).length > 10) ? 'w-44' : 'w-24', [lines]);
  const listId = useId();
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!lines.length || event.target !== event.currentTarget || event.altKey || (opensBeside(event) && event.key !== 'Enter')) return;
    const page = Math.max(1, Math.floor(event.currentTarget.clientHeight / 24) - 1);
    const steps: Record<string, number> = {
      ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity,
    };
    const line = lines[current];
    const target = opensBeside(event) ? targetOf(line) : line?.jump;
    if (event.key in steps) onSelect?.(lines[Math.max(0, Math.min(current + steps[event.key], lines.length - 1))].offset, true);
    else if (event.key === 'Enter' && target != null) (opensBeside(event) ? onBeside : onNavigate)?.(target);
    else return;
    event.preventDefault();
  };

  // the field takes the focus along when it goes, unless something else has it by then.
  const closeEditor = () => {
    flushSync(() => setEditing(null));
    if (document.activeElement === document.body) gridRef.current?.focus({ preventScroll: true });
  };
  const [saving, setSaving] = useState(false);
  const submitComment = async () => {
    if (!editing || !onComment || saving) return;
    setSaving(true);
    try {
      if (await onComment(editing.addr, editing.value)) closeEditor();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={cn('flex flex-col h-full bg-background font-mono overflow-hidden [container-type:inline-size]', className)}>
      <header className="flex h-8 items-center border-b border-border bg-muted/30 px-4 text-[10px] font-medium text-muted-foreground uppercase tracking-wider shrink-0">
        {showLineNumbers && <div className={addressWidth}>Address</div>}
        <div className={cn('w-20', narrow)}>Bytes</div>
        <div className="flex-1 px-2">Instruction</div>
      </header>

      <ScrollArea
        ref={gridRef}
        role="grid"
        tabIndex={0}
        aria-label="Instructions"
        aria-rowcount={lines.length}
        aria-activedescendant={current < 0 ? undefined : listId + current}
        className="flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-0"
        onKeyDown={handleKeyDown}
      >
        <div className="relative" ref={scrollRef} style={{ height: rows.getTotalSize() }}>
          {rows.getVirtualItems().map(({ index, key, start }) => {
            const line = lines[index];
            const data = line.type === 'data';
            const owner = changes.get(index);
            const name = owner == null ? undefined : names.get(owner) ?? formatAddress(owner, 0);
            const labels = line.flags.filter(flag => flag !== name);
            const color = highlights?.get(line.offset);
            const tint = color && tintOf(color) + '4d';
            const more = Math.max(0, line.refs.length - 16) + Math.max(0, line.xrefs.length - 3);
            const target = targetOf(line);
            const written = sources?.get(line.offset);
            const act = (run: (event: MouseEvent) => void) => ({
              type: 'button' as const,
              tabIndex: index === current ? 0 : -1,
              onClick: (event: MouseEvent) => { event.stopPropagation(); run(event); },
            });
            const follow = (label: string, to: Address, look: string) =>
              <button key={label + to} {...act(event => (opensBeside(event) && onBeside || onNavigate)?.(to))} disabled={!onNavigate} title={names.get(to)}
                className={cn('ml-2 rounded border px-1 text-xs hover:underline', look)}>{label} {formatAddress(to, 0)}</button>;
            return (
              <div
                key={key}
                ref={rows.measureElement}
                data-index={index}
                id={listId + index}
                role="row"
                aria-labelledby={['labels', 'address', 'code'].map(part => listId + index + part).join(' ')}
                aria-rowindex={index + 1}
                aria-selected={index === current}
                data-offset={line.offset}
                style={{ transform: `translateY(${start}px)`, backgroundImage: tint && `linear-gradient(${tint}, ${tint})` }}
                className={cn(
                  'group absolute inset-x-0 top-0 flex min-h-[1.5rem] flex-wrap items-center px-4 py-0.5 text-sm hover:bg-accent/50 cursor-pointer transition-colors',
                  index > 0 && owner !== undefined && 'border-t',
                  index === current && 'bg-primary/10 hover:bg-primary/15 border-l-2 border-primary'
                )}
                onClick={() => onSelect?.(line.offset, false)}
              >
                {(owner !== undefined || labels.length > 0 || written) && (
                  <div role="gridcell" id={listId + index + 'labels'} className="flex basis-full flex-wrap gap-x-4 text-xs">
                    {owner === null && <span className="text-muted-foreground">No function</span>}
                    {owner != null && <button {...act(() => onNavigate?.(owner))} title="Open this function"
                      className="break-all text-left font-semibold text-code-function hover:underline">
                      {name}{owner !== line.offset && ' continues'}
                    </button>}
                    {labels.map(label => <button key={label} {...act(() => onFlags?.(line.offset))} title="Show in Flags"
                      className="break-all text-left text-muted-foreground hover:underline">{label}:</button>)}
                    {written && <button {...act(() => onSource?.(written))} title={'Show line ' + written.line + ' of ' + written.file}
                      className="break-all text-left text-code-comment hover:underline">{sourceLines!.name(written.file)}:{written.line}</button>}
                  </div>
                )}
                {showLineNumbers && (
                  <div role="gridcell" id={listId + index + 'address'} className={cn(addressWidth, "shrink-0 text-code-address")}>
                    {formatAddress(line.offset, 32)}
                  </div>
                )}

                <div role="gridcell" title={line.bytes} className={cn('w-20 shrink-0 break-all text-muted-foreground text-[10px] pr-2', narrow)}>
                  {data && line.bytes.length > 32 ? line.bytes.slice(0, 32) + '…' : line.bytes}
                </div>

                <div role="gridcell" id={listId + index + 'code'} className="flex-1 overflow-hidden px-2">
                  <span className={cn('font-medium', data ? 'text-code-keyword' : 'text-code-instruction')}>
                    {line.disasm.split(' ')[0]}
                  </span>{' '}
                  <span className={cn('text-foreground', data && 'whitespace-pre-wrap break-words')}>
                    {line.disasm.split(' ').slice(1).join(' ')}
                  </span>

                  {line.jump != null && follow(/call/.test(line.type) ? 'call' : 'jump', line.jump, 'text-primary')}
                  {line.fail != null && follow('fail', line.fail, 'text-primary')}
                  {editing?.addr === line.offset ? (
                    <div className="my-1 flex max-w-xl items-end gap-2" onClick={e => e.stopPropagation()}>
                      <textarea
                        aria-label="Instruction comment"
                        className="min-w-0 flex-1 rounded border bg-background p-1 text-xs"
                        autoFocus
                        disabled={saving}
                        rows={2}
                        value={editing.value}
                        onChange={e => setEditing({ addr: line.offset, value: e.target.value })}
                        onKeyDown={e => {
                          if (composes(e.nativeEvent)) return;
                          e.stopPropagation();
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            void submitComment();
                          } else if (e.key === 'Escape') closeEditor();
                        }}
                        placeholder="Shift+Enter for a new line. Leave empty to clear."
                      />
                      <button className="rounded border px-2 py-1 text-xs" disabled={saving} onClick={() => void submitComment()}>
                        {saving ? 'Saving…' : editing.value ? 'Save comment' : 'Clear comment'}
                      </button>
                      <button className="rounded border px-2 py-1 text-xs" disabled={saving} onClick={closeEditor}>Cancel</button>
                    </div>
                  ) : (
                    line.comment && (
                      <span className="ml-4 whitespace-pre-wrap break-words text-code-comment italic">; {line.comment}</span>
                    )
                  )}

                  {line.refs.slice(0, 16).map(({ type, addr }) => follow(type, addr, 'bg-secondary'))}
                  {line.xrefs.slice(0, 3).map(({ type, addr }) => follow(type + ' from', addr, 'text-muted-foreground'))}
                  {more > 0 && <button {...act(() => onXrefs?.(line.offset))} title="Show all in Xrefs"
                    className="ml-2 text-xs text-muted-foreground underline">+{more} more</button>}
                </div>

                <div role="gridcell" className={cn('flex shrink-0 items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100',
                  index === current ? '[@container(max-width:480px)]:basis-full [@container(max-width:480px)]:justify-end [@container(max-width:480px)]:opacity-100'
                    : cn(narrow, '[@media(hover:none)]:hidden'))}>
                  {onBeside && target != null && (
                    <button {...act(() => onBeside(target))}
                      className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                      title={besideTitle}
                    >
                      <Columns2 className="h-3 w-3" />
                    </button>
                  )}
                  {onComment && !editing && (
                    <button
                      onClick={(e) => { e.stopPropagation(); setEditing({ addr: line.offset, value: line.comment ?? '' }); }}
                      tabIndex={index === current ? 0 : -1}
                      className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                      title="Comment"
                    >
                      <MessageSquare className="h-3 w-3" />
                    </button>
                  )}
                  {onHighlight && (
                    <label title="Highlight" className="relative rounded p-0.5 text-muted-foreground focus-within:ring-2 focus-within:ring-ring hover:bg-accent hover:text-foreground">
                      <Highlighter className="h-3 w-3" />
                      <select
                        aria-label="Highlight"
                        value={color ?? ''}
                        onClick={event => event.stopPropagation()}
                        onChange={event => onHighlight(line.offset, event.target.value)}
                        tabIndex={index === current ? 0 : -1}
                        className="absolute inset-0 w-full cursor-pointer opacity-0"
                      >
                        <option value="">No highlight</option>
                        {highlightColors.map(name => <option key={name} value={name}>{name[0].toUpperCase() + name.slice(1)}</option>)}
                        {tint && !(highlightColors as string[]).includes(color) && <option value={color}>{color}</option>}
                      </select>
                    </label>
                  )}
                  {onShowInHex && (
                    <button
                      onClick={(e) => { e.stopPropagation(); onShowInHex(line.offset); }}
                      tabIndex={index === current ? 0 : -1}
                      className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                      title="Show in hex"
                    >
                      <Binary className="h-3 w-3" />
                    </button>
                  )}
                </div>

                {line.jump !== undefined && (
                  <ChevronRight className="h-3 w-3 text-muted-foreground opacity-40 self-center" />
                )}
              </div>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
