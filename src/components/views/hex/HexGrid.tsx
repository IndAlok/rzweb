import { forwardRef, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useLongPress, useMedia, useRowHeight, useSettled, useSteady } from '@/hooks';
import type { ByteBlocks, FilePiece } from '@/lib/hex/blocks';
import { stepCursor } from '@/lib/hex/byteCursor';
import { placeAfter, placeFor, scrollSpace, type Place, type Space } from '@/lib/hex/longScroll';
import { unitAt, type ByteMark } from '@/lib/hex/marks';
import { namesIn, shownName, type ByteName, type ByteNames } from '@/lib/hex/names';
import { inside, rangeOf, selecting, type ByteSelection } from '@/lib/hex/selection';
import { byteAt, columnAt, hexShape, partAt, type ColumnChoice, type HexPart } from '@/lib/hex/shape';
import { spansIn, type Spans } from '@/lib/hex/spans';
import { countText, HEX, printable } from '@/lib/hex/text';
import { SMALL } from '@/lib/screens';
import { cn } from '@/lib/utils';
import { HexRow } from './HexRow';
import { RangeHandle } from './RangeHandle';

// rows beyond both edges, and how many of them come at once.
const AHEAD = 8;
const STEP = 4;
// a scroll event this long after the wheel, a finger or the last one of them still belongs to it.
const SAME_MOVE = 300;
// without an answer by then, the rows stand there without their bytes.
const SOON = 80;

export interface Picked {
  extend?: boolean;
  // one of many, from a held key or a drag.
  passing?: boolean;
  // a pointer chooses it, a key stays in the one it is in.
  part?: HexPart;
}

export interface HexGridHandle {
  focus: () => void;
}

interface HexGridProps {
  size: number;
  columns: ColumnChoice;
  // spare shows the text only where it takes nothing from the bytes.
  text: boolean | 'spare';
  selection: ByteSelection;
  // each jump brings the cursor into view again.
  jump: number;
  blocks: ByteBlocks;
  names: ByteNames;
  found: Spans;
  marks: Spans<ByteMark>;
  writable: boolean;
  // what is typed in, over the byte that it changes.
  field: { at: number; part: HexPart; content: ReactNode } | null;
  onPick: (offset: number, how: Picked) => void;
  onRange: (range: ByteSelection, how: Picked) => void;
  onOpen: (offset: number, part: HexPart) => void;
  // the keys that do not move the cursor.
  onKey: (event: KeyboardEvent<HTMLDivElement>) => void;
  onMenu: (event: MouseEvent<HTMLDivElement>, cell: Element | null) => void;
}

const asText = (bytes: Uint8Array) => String.fromCharCode.apply(null, bytes as unknown as number[]);
const changedIn = ({ bytes, before }: FilePiece) => before ? bytes.reduce((bits, byte, i) => byte === before[i] ? bits : bits | 1 << i, 0) : 0;
const pairsIn = (spans: Spans, from: number, to: number) =>
  spansIn(spans, from, to).map(span => `${Math.max(from, span.from) - from}-${Math.min(to, span.to) - from}`).join(' ');

export const HexGrid = forwardRef<HexGridHandle, HexGridProps>(function HexGrid({ size, columns: choice, text, selection: wanted, jump, blocks, names, found, marks, writable, field, onPick, onRange, onOpen, onKey, onMenu }, handle) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const zeros = useRef<HTMLSpanElement>(null);
  const rowHeight = useRowHeight();
  const [touch, small] = [useMedia('(pointer: coarse)'), useMedia(SMALL)];
  const [room, setRoom] = useState<{ width: number; height: number; letter: number } | null>(null);
  useLayoutEffect(() => {
    const look = () => {
      const { clientWidth: width, clientHeight: height } = box.current!;
      const letter = zeros.current!.getBoundingClientRect().width / 100;
      if (letter) setRoom(last => last?.width === width && last.height === height && last.letter === letter ? last : { width, height, letter });
    };
    look();
    const watch = new ResizeObserver(look);
    watch.observe(box.current!);
    // another font or size of the text.
    watch.observe(zeros.current!);
    return () => watch.disconnect();
  }, []);

  const shape = useMemo(() => {
    const { width, letter } = room ?? { width: 0, letter: 8 };
    return hexShape({ size, room: width / letter, choice, text, small, finger: touch ? { least: (text === true ? 24 : 34) / letter, most: 40 / letter } : undefined });
  }, [size, room, choice, text, small, touch]);
  const { columns, digits, textAt } = shape;
  const rows = Math.ceil(size / columns);
  const view = Math.max(rowHeight, (room?.height ?? 0) - rowHeight);
  const most = Math.ceil(view / rowHeight) + 2 * AHEAD + STEP;
  const space = useMemo(() => scrollSpace(rows * rowHeight, view), [rows, rowHeight, view]);
  const selection = inside(wanted, size);
  const { cursor } = selection;
  const range = rangeOf(selection);
  const many = range.to - range.from > 1;

  // the exact position. drawn holds only what the rows need.
  const place = useRef<Place>({ top: 0, base: 0, scrolled: 0 });
  const [drawn, setDrawn] = useState({ from: 0, base: 0, key: 0, placed: false });
  const late = useSettled(drawn.placed, SOON);
  const go = (next: Place, byScroll?: 'drag' | 'wheel') => {
    place.current = next;
    if (Math.abs(box.current!.scrollTop - next.scrolled) >= 1) box.current!.scrollTop = next.scrolled;
    const first = Math.floor(next.top / rowHeight);
    blocks.show(first * columns, Math.ceil((next.top + view) / rowHeight) * columns, byScroll === 'drag');
    const from = Math.max(0, Math.floor((first - AHEAD) / STEP) * STEP);
    if (from !== drawn.from || next.base !== drawn.base || !drawn.placed) {
      // a row that stays keeps its element. where none stays, they all take the new bytes.
      const key = Math.abs(from - drawn.from) < most ? drawn.key + from - drawn.from : drawn.key;
      const draw = () => setDrawn({ from, base: next.base, key, placed: true });
      if (byScroll) flushSync(draw); else draw();
    }
  };

  // where the box was scrolled to, and by what. null when it stands where it was put.
  const moved = useRef(0);
  const onMove = () => { moved.current = performance.now(); };
  const scrolled = (within = space) => {
    const { scrollTop } = box.current!;
    if (Math.abs(scrollTop - place.current.scrolled) < 1) return null;
    const byWheel = performance.now() - moved.current < SAME_MOVE;
    if (byWheel) onMove();
    return { next: placeAfter(within, place.current, scrollTop, byWheel), by: byWheel ? 'wheel' as const : 'drag' as const };
  };
  const onScroll = () => {
    const to = scrolled();
    if (to) go(to.next, to.by);
  };

  const before = useRef<{ cursor: number; jump: number; columns: number; rowHeight: number; view: number; space: Space; typing: boolean } | null>(null);
  // a key brings the cursor back into view, also when it stays where it is.
  const keyed = useRef(false);
  useLayoutEffect(() => {
    if (!room) return;
    const last = before.current;
    before.current = { cursor, jump, columns, rowHeight, view, space, typing: !!field };
    const byKey = keyed.current;
    keyed.current = false;
    const row = Math.floor(cursor / columns) * rowHeight;
    // whole rows from the top on.
    const middle = row - Math.floor((view / rowHeight - 1) / 2) * rowHeight;
    if (!last) return go(placeFor(space, middle));
    let { top } = place.current;
    const stepped = cursor !== last.cursor || jump !== last.jump || byKey || (!!field && !last.typing);
    // most steps end here, before anything asks the box and it is laid out for it.
    if (last.space === space && last.columns === columns && (!stepped || (row >= top && row + rowHeight <= top + view))) return;
    // the box can be scrolled already, with its event still to come.
    const ahead = columns === last.columns && rowHeight === last.rowHeight ? scrolled(last.space)?.next : undefined;
    if (ahead) top = ahead.top;
    if (columns !== last.columns || rowHeight !== last.rowHeight || view !== last.view) {
      // a pane of another size keeps a cursor that was in view, or else its first row.
      const above = Math.floor(last.cursor / last.columns) * last.rowHeight - top;
      const now = Math.floor(last.cursor / columns);
      // the last row of a file ends exactly at the edge, or a part of a pixel past it.
      if (above > -1 && above + last.rowHeight < last.view + 1) top = Math.min(now, Math.ceil(Math.max(now + 1 - view / rowHeight, now - above / last.rowHeight))) * rowHeight;
      else if (columns !== last.columns || rowHeight !== last.rowHeight) top = Math.floor(top / last.rowHeight * last.columns / columns) * rowHeight;
    }
    if (stepped) {
      const [above, below] = [top - row, row + rowHeight - top - view];
      if (above > view || below > view) top = middle;
      else if (above > 0) top = row;
      else if (below > 0) top = Math.ceil((top + below) / rowHeight) * rowHeight;
    }
    if (top !== ahead?.top || last.space !== space) go(placeFor(space, top));
  });

  useImperativeHandle(handle, () => ({ focus: () => box.current?.focus({ preventScroll: true }) }), []);

  const byPoint = (x: number, y: number, part?: HexPart) => {
    const { left, top } = body.current!.getBoundingClientRect();
    const across = (x - left) / room!.letter;
    const row = Math.max(0, Math.min(rows - 1, Math.floor((y - top + place.current.base) / rowHeight)));
    const here = part ?? partAt(shape, across);
    const column = here === 'offset' ? 0 : here === 'names' ? columns - 1 : columnAt(shape, across, here);
    return { offset: Math.min(row * columns + column, size - 1), part: here === 'text' ? here : 'bytes' as const };
  };
  // what was pressed. a reader or a script names an element and no point.
  const under = ({ target, clientX, clientY }: { target: EventTarget; clientX: number; clientY: number }) => {
    const element = (target as Element).closest<HTMLElement>('[data-at], [role=gridcell][id]');
    if (element) return { offset: Number(element.dataset.at ?? element.id.slice(id.length)), part: 'bytes' as const };
    return byPoint(clientX, clientY);
  };

  // a press of the mouse selects at once and takes the range along. a finger may be about to scroll, so it counts when it is up.
  const drag = useRef<{ part: HexPart; x: number; y: number; frame: number } | null>(null);
  const pressed = useRef(false);
  const touched = useRef(false);
  const hold = (x: number, y: number, target: Element) => {
    if (target.closest('input')) return;
    const { offset, part } = under({ target, clientX: x, clientY: y });
    const { from, to } = unitAt(marks, offset, size);
    onRange(selecting(from, to), { part });
  };
  const press = useLongPress(hold);
  const { follow } = useSteady({
    follow: () => {
      if (!drag.current) return;
      const { part, x, y } = drag.current;
      const { top, bottom } = box.current!.getBoundingClientRect();
      const first = top + rowHeight;
      const beyond = y < first ? y - first : y > bottom ? y - bottom : 0;
      if (beyond) go(placeFor(space, place.current.top + beyond / 2));
      const { offset } = byPoint(x, Math.max(first, Math.min(y, bottom - 1)), part);
      if (offset !== cursor) onPick(offset, { extend: true, passing: true, part });
      drag.current.frame = beyond ? requestAnimationFrame(follow) : 0;
    },
  });
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    pressed.current = false;
    touched.current = event.pointerType === 'touch';
    press.handlers.onPointerDown(event);
    if (touched.current || event.button !== 0 || (event.target as Element).closest('input')) return;
    const { offset, part } = under(event);
    pressed.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { part, x: event.clientX, y: event.clientY, frame: 0 };
    onPick(offset, { extend: event.shiftKey, part });
  };
  const pull = (x: number, y: number) => {
    if (!drag.current) return;
    Object.assign(drag.current, { x, y });
    if (!drag.current.frame) follow();
  };
  const onPointerMove = (event: PointerEvent) => {
    press.handlers.onPointerMove(event);
    pull(event.clientX, event.clientY);
  };
  const onPointerEnd = () => {
    press.handlers.onPointerUp();
    if (drag.current) cancelAnimationFrame(drag.current.frame);
    drag.current = null;
    setTimeout(() => { pressed.current = false; });
  };
  const onClick = (event: MouseEvent) => {
    if (pressed.current || (event.target as Element).closest('input')) return;
    const { offset, part } = under(event);
    onPick(offset, { extend: event.shiftKey, part });
  };
  const onDoubleClick = (event: MouseEvent) => {
    const { offset, part } = under(event);
    if (!(event.target as Element).closest('input')) onOpen(offset, part);
  };
  // only under the mouse: a screen reader says a title after every byte.
  const hint = ({ target, type }: MouseEvent) => {
    const byte = (target as Element).closest<HTMLElement>('[role=gridcell][id]');
    if (type === 'mouseover' && writable) byte?.setAttribute('title', 'Double-click to edit');
    else byte?.removeAttribute('title');
  };
  const cell = () => document.getElementById(id + cursor);
  const onContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    // the menu key means the cursor.
    if (event.target !== box.current) {
      if (touched.current) {
        // android asks for a menu when the finger rests.
        event.preventDefault();
        if (press.done()) return;
        press.cancel();
        return hold(event.clientX, event.clientY, event.target as Element);
      }
      const { offset, part } = under(event);
      // the menu is about what is selected by then.
      if (offset < range.from || offset >= range.to) flushSync(() => onPick(offset, { part }));
    }
    onMenu(event, event.target === box.current ? cell() : null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.altKey) return;
    const page = Math.max(1, Math.floor(view / rowHeight) - 1);
    const next = stepCursor(event.key, cursor, { size, columns, page }, event.ctrlKey || event.metaKey);
    const pages = event.key === 'PageDown' || (event.key === ' ' && !event.shiftKey) ? 1 : event.key === 'PageUp' || event.key === ' ' ? -1 : 0;
    if (next === null && !(pages && event.key === ' ')) return onKey(event);
    event.preventDefault();
    // the view goes along with a page, so the cursor stays where it is on the screen.
    if (pages && !event.ctrlKey && !event.metaKey) go(placeFor(space, place.current.top + pages * page * rowHeight));
    if (next === null) return;
    keyed.current = true;
    onPick(next, { extend: event.shiftKey, passing: true });
  };

  // the names and marks of a row. those on the screen keep theirs, those that went by do not pile up.
  const besides = useMemo(() => {
    const known = new Map<number, { names: ByteName[]; marked: string }>();
    return (from: number) => {
      const last = known.get(from);
      if (last) return last;
      if (known.size > 1000) known.clear();
      const to = Math.min(from + columns, size);
      const here = spansIn(marks, from, to);
      const records = here.flatMap(mark => mark.name && mark.from >= from ? [shownName({ at: mark.from, kind: 'record', name: mark.name })] : []);
      const row = {
        names: [...namesIn(names, from, to), ...records],
        marked: here.map(mark => `${Math.max(from, mark.from) - from}-${Math.min(to, mark.to) - from}-${mark.kind}`).join(' '),
      };
      known.set(from, row);
      return row;
    };
  }, [names, marks, columns, size]);

  const count = drawn.placed && (late || blocks.answered) ? Math.min(rows - drawn.from, most) : 0;
  const column = cursor % columns;
  const nameRoom = room ? Math.floor(room.width / room.letter - shape.namesAt) - 1 : 0;
  const total = countText(size);
  const within = (offset: number) => Math.max(0, Math.min(columns, offset));
  const ch = (characters: number) => characters + 'ch';
  const cursorDrawn = cursor >= drawn.from * columns && cursor < (drawn.from + count) * columns;
  const grip = (end: 'from' | 'to') => {
    const offset = end === 'from' ? range.from : range.to - 1;
    const row = Math.floor(offset / columns) - drawn.from;
    if (row < 0 || row >= count) return null;
    const top = (drawn.from + row) * rowHeight - drawn.base;
    const across = (byteAt(shape, offset % columns) + 1) * room!.letter;
    return <RangeHandle end={end} left={across + (end === 'from' ? -room!.letter : room!.letter)} top={top} height={rowHeight} width={room!.width} below={top + 2 * rowHeight <= Math.max(space.height, view)}
      start={() => {
        const { left, top: edge } = body.current!.getBoundingClientRect();
        drag.current = { part: 'bytes', x: 0, y: 0, frame: 0 };
        onRange({ cursor: offset, anchor: end === 'from' ? range.to - 1 : range.from, held: selection.held }, { passing: true });
        return { x: left + across, y: edge + top + rowHeight / 2 };
      }}
      pull={pull} stop={onPointerEnd} />;
  };
  return (
    <div ref={box} role="grid" translate="no" tabIndex={0} data-first="" aria-label="File bytes" aria-rowcount={rows} aria-readonly={!writable} aria-multiselectable="true"
      aria-activedescendant={cursorDrawn ? id + cursor : undefined}
      // the cursor shows where the keyboard is, and a frame while it is scrolled away.
      className={cn('pane code absolute inset-0 overflow-auto overscroll-contain bg-sheet [overflow-anchor:none]', cursorDrawn ? 'outline-none' : 'focus-visible:-outline-offset-2')}
      style={{ '--byte-space': ch(shape.cell - 2), '--bytes-at': ch(shape.bytesAt), '--text-at': ch(textAt ?? 0), '--names-at': ch(shape.namesAt) } as React.CSSProperties}
      onScroll={onScroll} onWheel={onMove} onTouchMove={onMove} onKeyDown={onKeyDown} onContextMenu={onContextMenu}>
      <div aria-hidden="true" className="invisible absolute h-0 w-0 overflow-hidden"><span ref={zeros} className="inline-block">{'0'.repeat(100)}</span></div>
      <div data-ruler="" aria-hidden="true" className="sticky top-0 z-10 bg-sheet text-ink-3 shadow-[inset_0_-1px_rgb(var(--rule))]" style={{ height: rowHeight, minWidth: ch(shape.width) }}>
        <div className="byte-row top-0">
          {digits > 4 && <span className="byte-offset">offset</span>}
          <span className="byte-cells">{HEX.slice(0, columns).map((name, i) => <span key={i} className={cn(i === column && 'text-ink', i > 0 && i % 8 === 0 && 'ml-[1ch]')}>{name}</span>)}</span>
          {textAt !== null && <span className="byte-text">{HEX.slice(0, columns).map((name, i) => <span key={i} className={i === column ? 'text-ink' : undefined}>{name[1]}</span>)}</span>}
          <i className="byte-ground top-auto border-b-2 border-ink" style={{ left: ch(byteAt(shape, column)), width: ch(2) }} />
          {textAt !== null && <i className="byte-ground top-auto border-b-2 border-ink" style={{ left: ch(textAt + column), width: ch(1) }} />}
          {nameRoom > total.length && <span className="right-3">{total}</span>}
        </div>
      </div>
      <div ref={body} role="presentation" className="relative cursor-default select-none" style={{ height: space.height, minWidth: ch(shape.width) }}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} onClick={onClick} onDoubleClick={onDoubleClick} onMouseOver={hint} onMouseOut={hint}>
        {Array.from({ length: Math.max(0, count) }, (_, i) => {
          const row = drawn.from + i;
          const from = row * columns;
          const to = Math.min(from + columns, size);
          const piece = blocks.piece(from, to);
          const here = cursor >= from && cursor < to;
          const value = here && piece ? piece.bytes[column] : undefined;
          const { names: rowNames, marked } = besides(from);
          const spoken = value === undefined ? undefined : ['0x' + cursor.toString(16), HEX[value], printable(value) && String.fromCharCode(value),
            ...rowNames.filter(({ at }) => at === cursor).map(({ name }) => name)].filter(Boolean).join(', ');
          return (
            <HexRow key={drawn.key + i} id={id} index={row} offset={from} top={row * rowHeight - drawn.base} shape={shape} length={to - from}
              bytes={piece ? asText(piece.bytes) : undefined} changed={piece ? changedIn(piece) : 0}
              cursor={here ? column : -1} from={many ? within(range.from - from) : 0} to={many ? within(range.to - from) : 0}
              found={pairsIn(found, from, to)} marked={marked} names={rowNames} room={nameRoom} spoken={spoken} />
          );
        })}
        {touch && room && many && <>{grip('from')}{grip('to')}</>}
        {/* one element for every byte, so that the keyboard of a phone stays when the next one is typed. */}
        {field && room && (
          <div role="row" aria-rowindex={Math.floor(field.at / columns) + 1} className="byte-row z-[1]" style={{ top: Math.floor(field.at / columns) * rowHeight - drawn.base }}>
            <span role="gridcell" aria-colindex={field.at % columns + 2} className="bottom-0 right-0 flex" style={{ left: ch(field.part === 'text' && textAt !== null ? textAt + field.at % columns : byteAt(shape, field.at % columns)) }}>{field.content}</span>
          </div>
        )}
      </div>
    </div>
  );
});
