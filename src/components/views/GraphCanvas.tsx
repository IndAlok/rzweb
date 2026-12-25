import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { StoreApi } from 'zustand';
import { useLongPress, useMedia } from '@/hooks';
import { FORCED, readLook } from '@/lib/graph/look';
import { moved } from '@/lib/graph/moves';
import { isReadable, paint } from '@/lib/graph/paint';
import { blockBox, spotAt, spotBox, type Picture, type Spot } from '@/lib/graph/picture';
import { firstView, fitView, held, placed, reveal, sameRoom, zoomAt, type Place, type Room, type Size, type View } from '@/lib/graph/viewport';
import type { Address } from '@/lib/rizin/analysisModel';
import { latinKey, opensBeside } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';

// where the picture stands, and the room that it has.
export type GraphScreen = StoreApi<View & Size>;
// how a graph was left, and where its cursor was.
export type Left = Place & { at: Address };

interface GraphCanvasProps {
  box: RefObject<HTMLDivElement | null>;
  label: string;
  // nothing while a graph is read or gets its places.
  picture: Picture | null;
  // the picture is about to change.
  busy: boolean;
  screen: GraphScreen;
  // the tools stand in the upper right corner.
  corner: boolean;
  // the tools and the map, which can hide the cursor.
  covers: RefObject<HTMLDivElement | null>;
  // a graph with a key that is not here starts over.
  views: Map<string, Left>;
  viewKey: string;
  spot: Spot | null;
  // the address of the spot. the page is told later when keys move it.
  at: Address;
  onRest: () => void;
  tints?: ReadonlyMap<Address, string>;
  theme: string;
  onSelect: (spot: Spot, byKey: boolean) => void;
  onOpen: (spot: Spot, beside: boolean) => void;
  onCopy: (spot: Spot) => void;
  onMenu: (spot: Spot, x: number, y: number, back: HTMLElement) => void;
}

type Spread = Event & { scale: number; clientX: number; clientY: number };

const SLOP = 4;
const KEPT_VIEWS = 64;
const STEP = 1.2;
const TWICE = 400;

const nameOf = ({ blocks }: Picture, block: number) => blocks[block].node.offset ?? blocks[block].node.id;

// the same block stays where it was on the screen, although others came or went around it.
function anchored(old: Picture, next: Picture, view: View, room: Room, spot: Spot | null): View {
  const inSight = (block: number) => {
    const { left, top, right, bottom } = blockBox(old, block);
    return right * view.zoom + view.x > 0 && left * view.zoom + view.x < room.width && bottom * view.zoom + view.y > 0 && top * view.zoom + view.y < room.height;
  };
  const places = new Map(next.blocks.map((_, i) => [nameOf(next, i), i]));
  const near = [...spot ? old.blocks.flatMap((_, i) => nameOf(old, i) === nameOf(next, spot.block) ? [i] : []) : [], ...old.blocks.keys()]
    .find(block => places.has(nameOf(old, block)) && inSight(block));
  if (near === undefined) return firstView(next, room, blockBox(next, spot?.block ?? 0));
  const [before, now] = [blockBox(old, near), blockBox(next, places.get(nameOf(old, near))!)];
  const by = (from: number, to: number) => Math.round((from - to) * view.zoom);
  return held({ zoom: view.zoom, x: view.x + by(before.left, now.left), y: view.y + by(before.top, now.top) }, next, room);
}

// a graph that is drawn, moved and read with mouse, keyboard and fingers. all of it is also in the list.
export function GraphCanvas({ box, label, picture, busy, screen, corner, covers, views, viewKey, spot, at, onRest, tints, theme, onSelect, onOpen, onCopy, onMenu }: GraphCanvasProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [focused, setFocused] = useState(false);
  const [dragging, setDragging] = useState(false);
  // the colours are read again when the theme is another one.
  const forced = useMedia(FORCED);
  const look = useMemo(() => ({ theme, ...readLook(forced) }), [theme, forced]);
  // drawn again on a screen with other pixels.
  useMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  const last = useRef<{ picture: Picture; key: string; at: Address; room: Room }>(undefined);
  // a row that was pressed is where the pointer is.
  const pressed = useRef(false);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const scale = useRef(1);
  const frame = useRef(0);

  const draw = () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    const { width, height, ...view } = screen.getState();
    const element = canvas.current;
    const context = element?.getContext('2d', { alpha: false });
    if (!context || !width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (element!.width !== w || element!.height !== h) Object.assign(element!, { width: w, height: h });
    paint(context, { picture, look, view, room: { width, height }, ratio, spot, focused, tints });
  };
  const covered = () => {
    const { left, top } = box.current!.getBoundingClientRect();
    return [...covers.current?.children ?? []].map(child => {
      const cover = child.getBoundingClientRect();
      return { left: cover.left - left, top: cover.top - top, right: cover.right - left, bottom: cover.bottom - top };
    });
  };
  // the graph gets a place before it is drawn for the first time, and the cursor comes back into view when it left it.
  const arrange = () => {
    const { width, height, ...view } = screen.getState();
    if (!picture || !width || !height) return;
    const room = { width, height, corner };
    const old = last.current?.key === viewKey ? last.current : undefined;
    const known = old ? { ...view, room: old.room, at: old.at } : views.get(viewKey);
    const start = blockBox(picture, spot?.block ?? picture.entry ?? 0);
    let next = known ? placed(known, picture, room, start) : firstView(picture, room, start);
    if (old && old.picture !== picture) next = anchored(old.picture, picture, next, room, spot);
    if (spot && !pressed.current) {
      const box = isReadable(picture, next.zoom) ? spotBox(picture, spot) : blockBox(picture, spot.block);
      // a cursor that moved is followed. one that was on screen stays there in a smaller pane.
      if (known?.at !== at || (!sameRoom(known.room, room) && reveal(known, box, known.room) === known)) next = reveal(next, box, room, covered());
    }
    pressed.current = false;
    last.current = { picture, key: viewKey, at, room };
    if (next.x !== view.x || next.y !== view.y || next.zoom !== view.zoom) screen.setState(next);
    keep();
  };
  const keep = () => {
    if (!last.current) return;
    const { x, y, zoom } = screen.getState();
    const { key, room, at } = last.current;
    views.delete(key);
    views.set(key, { x, y, zoom, room, at });
    if (views.size > KEPT_VIEWS) views.delete(views.keys().next().value!);
  };
  const latest = useRef({ draw, arrange, keep });
  useLayoutEffect(() => {
    latest.current = { draw, arrange, keep };
    arrange();
    draw();
  });

  useLayoutEffect(() => {
    const element = box.current!;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      const old = screen.getState();
      if (old.width === width && old.height === height) return;
      screen.setState({ width, height });
      latest.current.arrange();
      latest.current.draw();
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, [box, screen]);
  useEffect(() => {
    const stop = screen.subscribe(() => {
      latest.current.keep();
      frame.current ||= requestAnimationFrame(() => latest.current.draw());
    });
    return () => {
      stop();
      cancelAnimationFrame(frame.current);
    };
  }, [screen]);
  // the code font can arrive after the first picture.
  useEffect(() => {
    let left = false;
    void document.fonts?.ready.then(() => { if (!left) latest.current.draw(); });
    return () => { left = true; };
  }, []);

  const zoom = (by: number, x: number, y: number) => {
    const { width, height, ...view } = screen.getState();
    if (picture) screen.setState(zoomAt(view, by, x, y, picture, { width, height }));
  };
  const pan = (dx: number, dy: number) => {
    const { width, height, x, y, zoom: now } = screen.getState();
    if (picture) screen.setState(held({ zoom: now, x: x + dx, y: y + dy }, picture, { width, height }));
  };
  const inside = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
    const { left, top } = box.current!.getBoundingClientRect();
    return [clientX - left, clientY - top] as const;
  };
  const spotBelow = (event: { clientX: number; clientY: number }) => {
    const [x, y] = inside(event);
    const view = screen.getState();
    return picture && spotAt(picture, (x - view.x) / view.zoom, (y - view.y) / view.zoom);
  };

  // react adds wheel listeners that cannot stop the page from zooming.
  const wheel = useRef<(event: WheelEvent) => void>(() => undefined);
  const spread = useRef<(event: Spread) => void>(() => undefined);
  useLayoutEffect(() => {
    // safari has events of its own for two fingers on a touchpad. those on a screen come as pointers too.
    spread.current = event => {
      event.preventDefault();
      if (event.type === 'gesturechange' && !fingers.current.size) zoom(event.scale / scale.current, ...inside(event));
      scale.current = event.scale;
    };
    wheel.current = event => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 400 : 1;
      if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return pan(-unit * (event.deltaX || event.deltaY), event.shiftKey ? 0 : -unit * event.deltaY);
      // two fingers that move apart on a touchpad arrive as a wheel with ctrl and small steps.
      zoom(Math.exp(-event.deltaY * unit * (event.ctrlKey && Math.abs(event.deltaY) < 50 ? 0.01 : 0.0018)), ...inside(event));
    };
  });
  useEffect(() => {
    const element = box.current!;
    const turned = (event: WheelEvent) => wheel.current(event);
    const parted = (event: Event) => spread.current(event as Spread);
    element.addEventListener('wheel', turned, { passive: false });
    element.addEventListener('gesturestart', parted);
    element.addEventListener('gesturechange', parted);
    return () => {
      element.removeEventListener('wheel', turned);
      element.removeEventListener('gesturestart', parted);
      element.removeEventListener('gesturechange', parted);
    };
  }, [box]);

  const press = useLongPress((clientX, clientY) => {
    const at = spotBelow({ clientX, clientY });
    if (at) openMenu(at, clientX, clientY);
  });
  const start = useRef({ x: 0, y: 0, moved: false });
  // chrome gives the menu key a position too.
  const byKey = useRef(false);
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    press.handlers.onPointerDown(event);
    byKey.current = false;
    if (event.pointerType === 'mouse' && event.button > 1) return;
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.current.size === 1) start.current = { x: event.clientX, y: event.clientY, moved: false };
    else start.current.moved = true;
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    press.handlers.onPointerMove(event);
    const old = fingers.current.get(event.pointerId);
    if (!old) return;
    // it was let go outside of the canvas.
    if (!event.buttons) return onPointerEnd(event);
    const now = { x: event.clientX, y: event.clientY };
    if (!start.current.moved && Math.hypot(now.x - start.current.x, now.y - start.current.y) < SLOP) return;
    if (!dragging) {
      setDragging(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    start.current.moved = true;
    fingers.current.set(event.pointerId, now);
    const other = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1];
    if (!other) return pan(now.x - old.x, now.y - old.y);
    // the point between two fingers stays between them.
    const [ax, ay] = inside({ clientX: (old.x + other.x) / 2, clientY: (old.y + other.y) / 2 });
    zoom(Math.hypot(now.x - other.x, now.y - other.y) / Math.max(1, Math.hypot(old.x - other.x, old.y - other.y)), ax, ay);
    pan((now.x - old.x) / 2, (now.y - old.y) / 2);
  };
  const onPointerEnd = (event: PointerEvent<HTMLElement>) => {
    press.cancel();
    fingers.current.delete(event.pointerId);
    if (!fingers.current.size) setDragging(false);
  };

  const select = (next: Spot) => {
    pressed.current = true;
    onSelect(next, false);
  };
  const openMenu = (next: Spot, x: number, y: number) => {
    pressed.current = true;
    onMenu(next, x, y, box.current!);
  };
  const tapped = useRef({ at: 0, block: -1, row: -1 });
  const onClick = (event: MouseEvent<HTMLElement>) => {
    if (start.current.moved || press.done()) return;
    const at = spotBelow(event);
    if (!at) return;
    const beside = opensBeside(event);
    // the second click of two, also of a finger, which gives no event of its own.
    const again = !beside && event.timeStamp - tapped.current.at < TWICE && tapped.current.block === at.block && tapped.current.row === at.row;
    tapped.current = { at: again || beside ? 0 : event.timeStamp, ...at };
    if (again) return onOpen(at, false);
    select(at);
    if (beside) onOpen(at, true);
  };
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    if (press.done()) return;
    press.cancel();
    const at = byKey.current ? spot : spotBelow(event);
    if (!at || !picture) return;
    if (!byKey.current) return openMenu(at, event.clientX + 1, event.clientY + 1);
    const { x, y, zoom: now } = screen.getState();
    const { left, top } = event.currentTarget.getBoundingClientRect();
    const row = spotBox(picture, at);
    openMenu(at, left + Math.max(0, row.left * now + x + 16), top + row.bottom * now + y);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    byKey.current = true;
    if (event.altKey || !picture) return;
    const { width, height, x, y, zoom: now } = screen.getState();
    // the cursor stays where it is while it is in sight.
    const middle = (): [number, number] => {
      const at = spot && blockBox(picture, spot.block);
      const [cx, cy] = at ? [(at.left + at.right) / 2 * now + x, (at.top + Math.min(at.bottom, at.top + 40)) / 2 * now + y] : [-1, -1];
      return cx >= 0 && cx <= width && cy >= 0 && cy <= height ? [cx, cy] : [width / 2, height / 2];
    };
    const { key } = event;
    const beside = opensBeside(event);
    const next = beside ? undefined : moved(picture, spot ?? { block: picture.entry ?? 0, row: -1 }, key);
    if (next) onSelect(next, true);
    else {
      // every other key acts on the row that the page knows.
      if (!['Shift', 'Control', 'Meta'].includes(key)) flushSync(onRest);
      if (key === 'Enter' && spot) onOpen(spot, beside);
      else if (beside && !event.shiftKey && latinKey(event) === 'c' && spot) onCopy(spot);
      else if (beside) return;
      else if (key === '+' || key === '=') zoom(STEP, ...middle());
      else if (key === '-') zoom(1 / STEP, ...middle());
      else if (key === '0') screen.setState(fitView(picture, { width, height, corner }));
      else return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div ref={box} role="application" tabIndex={0} aria-label={label} aria-busy={busy} dir="ltr" data-graph=""
      className={cn('absolute inset-0 touch-none select-none overflow-hidden bg-sheet forced-color-adjust-none focus-visible:-outline-offset-2', spot && 'outline-none')}
      style={{ cursor: dragging ? 'grabbing' : 'default' }}
      onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); onRest(); }} onKeyDown={onKeyDown}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}
      onClick={onClick} onContextMenu={onContextMenu}>
      <canvas ref={canvas} aria-hidden="true" className="block h-full w-full" />
    </div>
  );
}
