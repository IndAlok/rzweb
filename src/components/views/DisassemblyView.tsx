import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import type { LineActions } from '@/components/shell/menus';
import { ContextMenu, type ContextMenuState, type MenuEntry } from '@/components/ui';
import { useCodeWindow, useLongPress, useMedia, useRowHeight } from '@/hooks';
import { copyText } from '@/lib/copy';
import { copyRange, rangeFormats } from '@/lib/copyRange';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { jumpLanes } from '@/lib/rizin/jumpLanes';
import { rowAt, rowsByAddress, tintOf } from '@/lib/rizin/listing';
import { ARROWS, columnsFor, lineAt, listingRows, widestText } from '@/lib/rizin/listingRows';
import { listingText, type RowText } from '@/lib/rizin/listingText';
import { useRowActions } from '@/lib/rowActions';
import { SMALL } from '@/lib/screens';
import { opensBeside } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { formatAddressShort } from '@/lib/utils/format';
import { useSettingsStore } from '@/stores';
import type { RzDisasmLine, RzFunction } from '@/types/rizin';
import { highlightColors } from '../../../mcp/src/annotation';
import { CommentField } from './CommentField';
import { JumpArrows, JumpEdges } from './JumpArrows';
import { ListingLine } from './ListingLine';
import { codeStart, EDGE, notesStart, type ListingLook } from './listingLook';
import { useListingCursor } from './useListingCursor';
import { useRowDrag } from './useRowDrag';

export interface DisassemblyViewProps {
  lines: RzDisasmLine[];
  address: Address;
  // changes with every jump, also with one to the same address.
  jump: unknown;
  // by the address where they start.
  functions: ReadonlyMap<Address, RzFunction>;
  names: ReadonlyMap<Address, string>;
  strings: ReadonlyMap<Address, string>;
  highlights?: ReadonlyMap<Address, string>;
  // what can be done at an address, together with what its row adds.
  menu: (address: Address, line: LineActions) => MenuEntry[];
  // the listing stays, only the current address moves.
  onSelect: (address: Address, byKey: boolean) => void;
  onNavigate: (address: Address) => void;
  // opens a target on the other side of the split.
  onBeside: (address: Address) => void;
  besideTitle?: string;
  onComment: (address: Address, text: string) => Promise<boolean>;
  // an empty colour removes the highlight.
  onHighlight: (address: Address, color: string) => void;
  onRead: (address: Address, length: number) => Promise<Uint8Array>;
  onXrefs: (address: Address) => void;
  onFlags: (address: Address) => void;
}

// a followed jump replaces the listing. the new one takes over the focus.
let hadFocus = false;
// a listing that comes back stands where it was left.
const places = new WeakMap<RzDisasmLine[], { jump: unknown; top: number }>();
// rows that stay visible around the target of a jump.
const AROUND = 6;
// the least width of the field for a comment, in characters.
const FIELD = 44;

// where an instruction leads: its jump, or the data that it uses.
const targetsOf = ({ jump, fail, refs }: RzDisasmLine) =>
  [...new Set([jump, ...refs.map(({ addr }) => addr), fail])].filter((to): to is Address => to !== undefined);

export function DisassemblyView(props: DisassemblyViewProps) {
  const { lines, address, jump, functions, names, strings, highlights, onSelect, onNavigate, onBeside, besideTitle = 'Open in second pane', onComment, onHighlight, onRead, onXrefs, onFlags } = props;
  const showAddress = useSettingsStore(state => state.showLineNumbers);
  const showBytes = useSettingsStore(state => state.showBytes);
  const rowHeight = useRowHeight();
  const phone = useMedia(SMALL);
  const touch = useMedia('(pointer: coarse)');
  const id = useId();
  const [editing, setEditing] = useState<{ addr: Address; value: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);

  const rows = useMemo(() => listingRows(lines, functions), [lines, functions]);
  const jumps = useMemo(() => jumpLanes(lines), [lines]);
  const known = useMemo(() => ({ names, strings }), [names, strings]);
  const total = rows.starts[lines.length];
  const { box, ruler, first, last, top, height, room, character, onScroll, scrollTo, reveal } = useCodeWindow(total, rowHeight);
  const columns = useMemo(() => columnsFor(lines, room - EDGE, { address: showAddress, bytes: showBytes, phone, touch }), [lines, room, showAddress, showBytes, phone, touch]);
  // long lines scroll sideways, all of them together.
  const width = useMemo(() => Math.max(room, codeStart(columns) + columns.mnemonic + widestText(lines, touch ? strings : null) + 1), [lines, strings, columns, touch, room]);
  const look = useMemo<ListingLook>(() => ({ id, known, columns, room: width, rowHeight, phone }), [id, known, columns, width, rowHeight, phone]);

  const { at, current, from, to, range, setRange, moveTo, tell } = useListingCursor(lines, address, onSelect);
  const several = range !== null && from < to;
  const edited = useMemo(() => editing ? rowAt(lines, editing.addr) : -1, [lines, editing]);
  const go = (index: number, { extend = false, byKey = false } = {}) => {
    const next = lines[index].offset;
    if (extend) setRange({ from: range?.from ?? at, to: next });
    else if (range) setRange(null);
    moveTo(next, byKey);
    if (byKey) reveal(rows.starts[index], rows.starts[index + 1]);
  };

  // follows a jump, and keeps what is on screen in its place when the same listing is read again or its rest arrives.
  const followed = useRef<unknown>(null);
  const drawn = useRef({ lines, rows, rowHeight, current });
  useLayoutEffect(() => {
    const old = drawn.current;
    drawn.current = { lines, rows, rowHeight, current };
    if (followed.current === jump) {
      if (old.rows === rows && old.rowHeight === rowHeight || !old.lines.length) return;
      const y = (index: number) => (old.rows.starts[index] + old.rows.lead[index]) * old.rowHeight - top.current;
      const kept = old.current >= 0 && y(old.current) >= 0 && y(old.current) < height ? old.current : lineAt(old.rows, Math.floor(top.current / old.rowHeight));
      const now = rowAt(lines, old.lines[kept].offset);
      if (now >= 0) scrollTo((rows.starts[now] + rows.lead[now]) * rowHeight - y(kept));
    } else if (current >= 0) {
      const place = followed.current === null ? places.get(lines) : undefined;
      followed.current = jump;
      if (place && place.jump === jump) scrollTo(place.top);
      else reveal(rows.starts[current], rows.starts[current + 1], AROUND);
    }
  }, [lines, rows, rowHeight, current, jump, height, top, scrollTo, reveal]);
  useLayoutEffect(() => () => { places.set(lines, { jump: followed.current, top: top.current }); }, [lines, top]);

  useLayoutEffect(() => {
    const grid = box.current;
    if (hadFocus && document.activeElement === document.body) grid?.focus({ preventScroll: true });
    return () => { hadFocus = !!grid?.contains(document.activeElement); };
  }, [box]);

  // a comment that is still open keeps its text and gets the focus instead.
  const edit = (index: number) => {
    const row = editing ? edited : index;
    if (!editing) setEditing({ addr: lines[index].offset, value: lines[index].comment ?? '' });
    else box.current!.querySelector('textarea')?.focus({ preventScroll: true });
    box.current!.scrollLeft = 0;
    if (row >= 0) reveal(rows.starts[row], rows.starts[row + 1]);
  };
  // the field takes the focus along when it goes, unless something else has it by then.
  const closeEditor = () => {
    flushSync(() => setEditing(null));
    if (document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  };
  const submitComment = async () => {
    if (!editing || saving) return;
    setSaving(true);
    try {
      if (await onComment(editing.addr, editing.value)) closeEditor();
    } finally {
      setSaving(false);
    }
  };

  const copy = (start: number, end: number, form: RowText) => {
    const named = new Map(lines.slice(start, end + 1).map((line, i) => [line, rows.above.get(start + i)]));
    void copyText(listingText([...named.keys()], form, line => {
      const { head, labels = [] } = named.get(line) ?? {};
      return [...head?.address != null && !head.continues ? [head.name] : [], ...labels];
    }), start < end ? `${(end - start + 1).toLocaleString()} instructions` : undefined);
  };
  const copies = (start: number, end: number): MenuEntry[] => {
    const chosen = lines.slice(start, end + 1);
    const text = window.getSelection()?.toString();
    const bytes = {
      length: chosen.reduce((sum, { size }) => sum + size, 0),
      name: 'memory-' + formatAddressShort(chosen[0].offset).slice(2),
      // the listing cuts the bytes of long data.
      read: async () => {
        const parts = await Promise.all(chosen.map(({ offset, size, bytes: hex }) =>
          hex.length === size * 2 ? (hex.match(/../g) ?? []).map(pair => parseInt(pair, 16)) : onRead(offset, size)));
        return Uint8Array.from(parts.flatMap(part => [...part]));
      },
    };
    return [
      ...text ? [{ label: 'Selected text', run: () => void copyText(text) }] : [],
      { label: 'With addresses', keys: 'Ctrl+C', run: () => copy(start, end, 'rows') },
      { label: 'With addresses and bytes', run: () => copy(start, end, 'bytes') },
      { label: start < end ? 'Instructions only' : 'Instruction only', run: () => copy(start, end, 'instructions') },
      null,
      ...rangeFormats.map(([format, label]) => ({ label, run: () => void copyRange(bytes, format) })),
    ];
  };

  const entriesFor = (index: number, before?: Address): MenuEntry[] => {
    const line = lines[index];
    const color = highlights?.get(line.offset) ?? '';
    const colors = [...highlightColors as readonly string[], ...color && !(highlightColors as readonly string[]).includes(color) ? [color] : []];
    const [start, end] = several && index >= from && index <= to ? [from, to] : [index, index];
    return props.menu(line.offset, {
      targets: targetsOf(line).map(target => ({ to: target, name: names.get(target) })),
      follow: onNavigate,
      beside: phone ? undefined : { label: besideTitle, open: onBeside },
      comment: phone ? undefined : () => edit(index),
      highlight: [
        { label: 'No highlight', choice: true, checked: !color, run: () => onHighlight(line.offset, '') },
        ...colors.map(name => ({ label: name[0].toUpperCase() + name.slice(1), swatch: tintOf(name), choice: true, checked: name === color, run: () => onHighlight(line.offset, name) })),
      ],
      rows: end - start + 1,
      copies: () => copies(start, end),
      select: before === undefined ? undefined
        : { label: `Select from ${formatAddressShort(before)} to here`, run: () => setRange({ from: before, to: line.offset }) },
    });
  };
  // a menu acts on its own row, which becomes the current one.
  const openMenu = (index: number, x: number, y: number) => {
    const before = current >= 0 && current !== index ? at : undefined;
    if (index !== current && (index < from || index > to)) go(index);
    setMenu({ x, y, label: formatAddressShort(lines[index].offset), entries: entriesFor(index, before), back: box.current });
  };
  const openMenuBelow = (index: number) => {
    const { left, top: edge } = box.current!.getBoundingClientRect();
    openMenu(index, left + codeStart(columns) * character, edge + rows.starts[index + 1] * rowHeight - top.current);
  };

  const lineOf = (target: EventTarget) => {
    const row = (target as Element).closest('[data-offset]');
    return row && box.current!.contains(row) ? Number(row.getAttribute('aria-rowindex')) - 1 : -1;
  };
  const touched = useRef(false);
  // the row was selected when the button went down, and the click that follows says nothing new.
  const pressed = useRef(false);
  const press = useLongPress((x, y, target) => {
    const index = lineOf(target);
    if (index >= 0) openMenu(index, x, y);
  });
  const drag = useRowDrag(box, {
    rowAt: y => lineAt(rows, Math.max(0, Math.min(total - 1, Math.floor((y - box.current!.getBoundingClientRect().top + box.current!.scrollTop) / rowHeight)))),
    select: (start, end) => {
      setRange({ from: lines[start].offset, to: lines[end].offset });
      moveTo(lines[end].offset, true);
    },
    done: tell,
  });

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    touched.current = event.pointerType === 'touch';
    pressed.current = false;
    press.handlers.onPointerDown(event);
    const target = event.target as Element;
    // on a mac, control and a click ask for the menu.
    if (touched.current || event.button !== 0 || event.ctrlKey || target.closest('button, [data-comment]')) return;
    const index = lineOf(target);
    if (index < 0) return;
    if (!event.shiftKey) drag.press(index, event.clientY);
    if (target.closest('[role=link]') || (index === current && !several && !event.shiftKey)) return;
    pressed.current = true;
    go(index, { extend: event.shiftKey });
  };
  const act = (link: HTMLElement, index: number, beside: boolean) => {
    const { to: target, more, references, flags } = link.dataset;
    if (more !== undefined) openMenuBelow(index);
    else if (references !== undefined) onXrefs(lines[index].offset);
    else if (flags !== undefined) onFlags(lines[index].offset);
    else (beside ? onBeside : onNavigate)(addressValue(target)!);
  };
  const onClick = (event: MouseEvent<HTMLElement>) => {
    const target = event.target as Element;
    const index = lineOf(target);
    if (index < 0 || target.closest('[data-comment]')) return;
    const link = target.closest<HTMLElement>('[role=link], [data-more]');
    // a finger selects the row first.
    if (!link || (touched.current && index !== current)) {
      if (!pressed.current) go(index, { extend: event.shiftKey });
      pressed.current = false;
    }
    // text that was selected with the mouse can end on a link.
    else if (window.getSelection()?.isCollapsed !== false) act(link, index, opensBeside(event));
  };
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    if ((event.target as Element).closest('[data-comment]')) return;
    event.preventDefault();
    if (press.done()) return;
    press.cancel();
    const index = lineOf(event.target);
    // the menu key gives no position.
    if (index >= 0 && (event.clientX || event.clientY)) openMenu(index, event.clientX + 1, event.clientY + 1);
    else if (current >= 0) openMenuBelow(current);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (!lines.length || event.altKey || target.closest('button, [data-comment]')) return;
    const { key } = event;
    const beside = opensBeside(event);
    const link = target.closest<HTMLElement>('[role=link]');
    const line: RzDisasmLine | undefined = lines[current];
    const row = rows.starts[Math.max(0, current)];
    const page = Math.max(1, Math.floor(height / rowHeight) - 1);
    const steps: Record<string, () => number> = {
      ArrowDown: () => current + 1, ArrowUp: () => current - 1, Home: () => 0, End: () => lines.length - 1,
      PageDown: () => Math.max(current + 1, lineAt(rows, Math.min(total - 1, row + page))), PageUp: () => Math.min(current - 1, lineAt(rows, Math.max(0, row - page))),
    };
    if (!beside && Object.prototype.hasOwnProperty.call(steps, key)) {
      box.current!.focus({ preventScroll: true });
      go(Math.max(0, Math.min(lines.length - 1, steps[key]())), { extend: event.shiftKey, byKey: true });
      return event.preventDefault();
    }
    // every other key acts on the row that the page knows.
    if (!['Shift', 'Control', 'Meta'].includes(key)) flushSync(tell);
    if (key === 'Enter' && link) act(link, lineOf(link), beside);
    else if (key === 'Enter' && beside && line && targetsOf(line).length) onBeside(targetsOf(line)[0]);
    else if (key === 'Enter' && !beside && line?.jump !== undefined) onNavigate(line.jump);
    else if (beside && !event.shiftKey && key.toLowerCase() === 'a') setRange({ from: lines[0].offset, to: lines[lines.length - 1].offset });
    else if (beside && !event.shiftKey && key.toLowerCase() === 'c' && line && !window.getSelection()?.toString()) copy(from, to, 'rows');
    else if (key === 'Escape' && several) setRange(null);
    else if (key === ';' && !beside && line && !phone) edit(current);
    else return;
    event.preventDefault();
  };

  // the bar below the listing of a phone.
  const latest = useRef(entriesFor);
  useLayoutEffect(() => { latest.current = entriesFor; });
  useRowActions(useMemo(() => phone && current >= 0 ? { label: formatAddressShort(lines[current].offset), entries: () => latest.current(current) } : null, [phone, lines, current]));
  useEffect(() => press.cancel, [press]);

  const [firstLine, lastLine] = total && character ? [lineAt(rows, first), lineAt(rows, last - 1)] : [0, -1];
  const shown = Array.from({ length: lastLine - firstLine + 1 }, (_, i) => firstLine + i);
  // the current row is named by the grid, and a comment being typed keeps the keyboard focus.
  if (character) for (const kept of new Set([current, edited])) if (kept >= 0 && (kept < firstLine || kept > lastLine)) shown.push(kept);
  // the field for a comment stands behind its instruction, or in the next row when that one is too long.
  const fieldFor = (index: number) => {
    const start = notesStart(lines[index], look);
    const left = Math.max(0, Math.min(start, room - FIELD));
    const down = left === start ? 0 : index < lines.length - 1 ? 1 : -1;
    return { left, top: (rows.lead[index] + down) * rowHeight };
  };
  const arrows = columns.arrows && lastLine >= firstLine && { jumps, rows, rowHeight, current, left: (EDGE + columns.address) * character, width: Math.floor(ARROWS * character) };

  return (
    <div className="pane relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <span ref={ruler} aria-hidden="true" className="code invisible absolute">{'0'.repeat(100)}</span>
      <div ref={box} role="grid" tabIndex={0} aria-label="Instructions" aria-multiselectable="true" aria-rowcount={lines.length} aria-activedescendant={current < 0 ? undefined : id + current}
        data-scroll="" dir="ltr" className={cn('code min-h-0 flex-1 cursor-default overflow-auto overscroll-contain outline-none pointer-coarse:select-none', drag.dragging && 'select-none')}
        onScroll={() => { press.cancel(); onScroll(); }} onKeyDown={onKeyDown} onClick={onClick} onContextMenu={onContextMenu} onBlur={tell}
        onPointerDown={onPointerDown} onPointerMove={event => { press.handlers.onPointerMove(event); drag.onPointerMove(event); }}
        onPointerUp={() => {
          press.cancel();
          drag.release();
          // a link that was pressed gives the focus back, because its row can leave the page.
          if (document.activeElement?.matches('[role=link]')) box.current!.focus({ preventScroll: true });
        }} onPointerCancel={() => { press.cancel(); drag.release(); }}
        onMouseDown={event => {
          // shift selects rows here, not text.
          if (!event.shiftKey || (event.target as Element).closest('[data-comment]')) return;
          event.preventDefault();
          box.current!.focus({ preventScroll: true });
        }}>
        <div role="presentation" className="relative min-w-full" style={{ height: total * rowHeight, width: width > room ? width + 'ch' : undefined }}>
          {arrows && <JumpEdges box={box} height={height} {...arrows} />}
          {shown.map(index => (
            <ListingLine key={rowsByAddress(lines).get(lines[index].offset) === index ? lines[index].offset : 'again ' + index} line={lines[index]} index={index} top={rows.starts[index]} height={rows.starts[index + 1] - rows.starts[index]}
              lead={rows.lead[index]} above={rows.above.get(index)} look={look} current={index === current} picked={several && index >= from && index <= to}
              color={highlights?.get(lines[index].offset)} editor={index === edited && editing ? (
                <CommentField value={editing.value} saving={saving} {...fieldFor(index)} room={room} rowHeight={rowHeight}
                  onChange={value => setEditing({ ...editing, value })} onSave={() => void submitComment()} onCancel={closeEditor} />
              ) : undefined} />
          ))}
          {arrows && <JumpArrows {...arrows} firstLine={firstLine} lastLine={lastLine} />}
        </div>
      </div>
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </div>
  );
}
