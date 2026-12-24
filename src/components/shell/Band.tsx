import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useEngineState, useMedia, useReferences, useSettled } from '@/hooks';
import { bandParts, bandProfile, columnsOf, nearest, paintBand, shifted, zoomed, type BandParts, type BandView } from '@/lib/band';
import { runInTurns } from '@/lib/idle';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { SHORT } from '@/lib/screens';
import { cn } from '@/lib/utils';
import { formatAddressShort, plainText } from '@/lib/utils/format';
import type { RzFunction, RzSection, RzString } from '@/types/rizin';
import { functionAt, functionOrder, sectionAt, sectionLabels, sliderStep, type FunctionOrder } from './bandView';

interface BandProps {
  // the file tab. another one starts with the whole file again.
  tab: object | null;
  // answers which places refer to the address of the cursor.
  instance: RizinInstance | null;
  address: Address;
  revision: number;
  // the file as it was opened. changed bytes are marked instead.
  bytes: Uint8Array | Blob | null;
  size: number;
  sections: RzSection[];
  functions: RzFunction[];
  strings: RzString[];
  // the places of the layout, both ways. null when an address is not in the file.
  offsetOf: (address: Address) => number | null;
  addressOf: (offset: number) => Address | null;
  // where the cursor is.
  offset: number | null;
  marks: readonly Marked[];
  edited: readonly number[];
  running: boolean;
  theme: string;
  onGo: (offset: number) => void;
}

export interface Marked { offset: number; name: string }

// the cursor rests before the engine is asked, as in the inspector.
const REST = 140;
// the shortest part of a file that fills the band.
const LEAST = 256;
// how far from a tick a pointer still means it.
const REACH = 2;
const CHAR = 6.3;
// the colour of each of KINDS and how strong it is. code without a function stays grey until the analysis finds one.
const FILLS: readonly [string, number][] = [['--edge', 0.25], ['--edge', 0.5], ['--fill-data', 1], ['--edge', 0.35], ['--fill-text', 1], ['--fill-lib', 1], ['--fill-func', 1]];

const reader = (bytes: Uint8Array | Blob) => bytes instanceof Uint8Array
  ? async (at: number, length: number) => bytes.subarray(at, at + length)
  : async (at: number, length: number) => new Uint8Array(await bytes.slice(at, at + length).arrayBuffer());

const nobody: FunctionOrder = { starts: [], rows: [] };
const nowhere: readonly number[] = [];

// the whole file from its first to its last byte.
export const Band = memo(function Band({ tab, instance, address, revision, bytes, size, sections, functions, strings, offsetOf, addressOf, offset, marks, edited, running, theme, onGo }: BandProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const below = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState<BandView>({ from: 0, to: Math.max(1, size) });
  const [parts, setParts] = useState<BandParts | null>(null);
  const [profile, setProfile] = useState<{ view: BandView; values: Float32Array } | null>(null);
  const [pointed, setPointed] = useState<{ at: number; touch: boolean } | null>(null);
  const [drag, setDrag] = useState(false);
  const [order, setOrder] = useState(nobody);
  const hidden = useMedia(SHORT);
  const { value: references } = useReferences(instance, useSettled(address, REST), revision, !!size && !hidden);
  const referring = useMemo(() => references?.to.flatMap(({ addr }) => offsetOf(addr) ?? []) ?? nowhere, [references, offsetOf]);
  const { hits } = useEngineState(instance, rz => ({ hits: rz?.hits ?? nowhere }));

  useLayoutEffect(() => {
    const element = box.current!;
    const look = () => setWidth(Math.floor(element.clientWidth));
    look();
    const watch = new ResizeObserver(look);
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(() => setView({ from: 0, to: Math.max(1, size) }), [size, tab]);

  // a large program has some hundred thousand parts, so nothing waits for them.
  useEffect(() => runInTurns(bandParts({ sections, functions, strings, imageSize: size, offsetOf }), setParts, true), [sections, functions, strings, size, offsetOf]);
  useEffect(() => runInTurns(functionOrder(functions), setOrder, true), [functions]);
  useEffect(() => {
    if (!bytes || !width || !size) return;
    const stop = new AbortController();
    void bandProfile(reader(bytes), view.from, view.to, width, stop.signal).then(values => setProfile({ view, values })).catch(() => undefined);
    return () => stop.abort();
  }, [bytes, width, view, size]);

  const { edges, labels } = useMemo(() => sectionLabels(sections, view, width, CHAR), [sections, view, width]);

  // drawn once for each change.
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context || !width) return;
    const ratio = window.devicePixelRatio || 1;
    const height = element.clientHeight;
    element.width = Math.round(width * ratio);
    element.height = Math.round(height * ratio);
    const style = getComputedStyle(element);
    const colour = (name: string) => `rgb(${style.getPropertyValue(name).trim().split(/\s+/).join(',')})`;
    const fills = FILLS.map(([name, strength]) => [colour(name), strength] as const);
    const kinds = parts ? paintBand(parts, view.from, view.to, width) : new Uint8Array(width);
    const known = profile?.values.length !== width ? null : profile.view === view ? profile.values : shifted(profile.values, profile.view, view);
    for (let x = 0; x < width; x++) {
      const [fill, strength] = fills[kinds[x]];
      context.fillStyle = fill;
      context.globalAlpha = strength * (known ? 0.2 + known[x] * 0.8 : 0.6);
      const start = Math.round(x * ratio);
      context.fillRect(start, 0, Math.round((x + 1) * ratio) - start, element.height);
    }
    context.globalAlpha = 1;
    context.fillStyle = colour('--sheet');
    for (const x of edges) context.fillRect(Math.round(x * ratio), 0, Math.max(1, Math.round(ratio)), element.height);
  }, [parts, profile, view, width, edges, theme]);

  const marked = useMemo(() => marks.map(mark => mark.offset), [marks]);
  // each kind has a form of its own, so nobody has to tell the colours apart.
  useEffect(() => {
    const element = below.current;
    const context = element?.getContext('2d');
    if (!element || !context || !width) return;
    const ratio = window.devicePixelRatio || 1;
    element.width = Math.round(width * ratio);
    element.height = Math.round(element.clientHeight * ratio);
    const style = getComputedStyle(element);
    const draw = (offsets: readonly number[], name: string, from: number, wide: number, high: number) => {
      context.fillStyle = `rgb(${style.getPropertyValue(name).trim().split(/\s+/).join(',')})`;
      for (const x of columnsOf(offsets, view, width)) context.fillRect(Math.round((x + from) * ratio), 0, Math.max(1, Math.round(wide * ratio)), Math.round(high * ratio));
    };
    draw(hits, '--data', 0, 1, 3);
    draw(referring, '--func', 0, 1, 5);
    draw(edited, '--danger', 0, 2, 5);
    draw(marked, '--ink', -1, 3, 5);
  }, [hits, referring, edited, marked, view, width, theme]);

  const at = (clientX: number, { from, to } = view) => {
    const { left } = box.current!.getBoundingClientRect();
    const share = Math.max(0, Math.min(1, (clientX - left) / Math.max(1, width)));
    return Math.min(size - 1, Math.floor(from + share * (to - from)));
  };
  // what is marked close by, or else the place itself.
  const aim = (clientX: number) => {
    const [value, reach] = [at(clientX), ((view.to - view.from) / Math.max(1, width)) * REACH];
    return nearest([marked, edited, referring, hits].flatMap(offsets => nearest(offsets, value, reach) ?? []), value, reach) ?? value;
  };
  const place = (value: number) => ((value - view.from) / (view.to - view.from)) * width;
  const visible = (value: number) => value >= view.from && value < view.to;
  const words = (value: number) => {
    const known = addressOf(value);
    return [
      known === null ? 'file:0x' + value.toString(16) : formatAddressShort(known), sectionAt(sections, value)?.name, functionAt(order, known)?.name,
      marks.find(mark => mark.offset === value)?.name, edited.includes(value) && 'changed', referring.includes(value) && 'refers to the cursor', hits.includes(value) && 'found',
    ].flatMap(part => part ? plainText(part) : []).join('  ');
  };

  // wheel listeners of react are passive, and the page must not zoom or scroll here.
  const zoom = useRef<(event: WheelEvent) => void>(() => undefined);
  zoom.current = event => {
    event.preventDefault();
    if (!size) return;
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      const by = Math.round((event.deltaX / Math.max(1, width)) * (view.to - view.from));
      const start = Math.max(0, Math.min(size - (view.to - view.from), view.from + by));
      setView({ from: start, to: start + view.to - view.from });
    } else setView(last => zoomed(last, at(event.clientX, last), Math.pow(1.0018, event.deltaY), size, LEAST));
  };
  useEffect(() => {
    const element = box.current!;
    const listen = (event: WheelEvent) => zoom.current(event);
    element.addEventListener('wheel', listen, { passive: false });
    return () => element.removeEventListener('wheel', listen);
  }, []);

  const held = useRef(new Map<number, number>());
  const point = ({ clientX, pointerType }: PointerEvent) => setPointed({ at: aim(clientX), touch: pointerType === 'touch' });
  const letGo = () => { setDrag(false); setPointed(null); };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !size) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    held.current.set(event.pointerId, event.clientX);
    if (held.current.size > 1) return letGo();
    setDrag(true);
    point(event);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const before = held.current.get(event.pointerId);
    if (before !== undefined && held.current.size > 1) {
      // two fingers zoom. what is under the one that rests stays there.
      held.current.set(event.pointerId, event.clientX);
      const other = [...held.current].find(([id]) => id !== event.pointerId)![1];
      const [was, is] = [Math.abs(before - other), Math.abs(event.clientX - other)];
      if (Math.min(was, is) > 8) setView(last => zoomed(last, at(other, last), was / is, size, LEAST));
    } else if (size && (drag || event.pointerType === 'mouse')) point(event);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    held.current.delete(event.pointerId);
    if (!drag) return;
    setDrag(false);
    onGo(aim(event.clientX));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape' && drag) letGo();
    else if (event.key === '+' || event.key === '-') setView(zoomed(view, offset ?? view.from, event.key === '+' ? 0.5 : 2, size, LEAST));
    else {
      const next = sliderStep(event.key, offset ?? view.from, view, size, event.shiftKey);
      if (next === null) return;
      onGo(next);
      if (next < view.from || next >= view.to) setView(zoomed({ from: next, to: next + 1 }, next, view.to - view.from, size, LEAST));
    }
    event.preventDefault();
  };

  const all = view.from === 0 && view.to >= size;
  const middle = pointed ? place(pointed.at) : 0;
  return (
    <div ref={box} role="slider" tabIndex={size ? 0 : -1} aria-label="Place in the file" aria-orientation="horizontal"
      aria-valuemin={0} aria-valuemax={Math.max(0, size - 1)} aria-valuenow={offset ?? 0} aria-valuetext={offset === null ? 'Not in the file' : words(offset)} aria-disabled={!size || undefined}
      className="relative h-10 shrink-0 cursor-crosshair touch-none select-none border-b border-rule bg-chrome font-mono text-[10.5px] leading-[15px] text-ink-3 focus-visible:-outline-offset-2 short:hidden max-sm:h-[26px]"
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
      onPointerCancel={event => { held.current.delete(event.pointerId); letGo(); }}
      onPointerLeave={() => { if (!drag) setPointed(null); }} onDoubleClick={() => setView({ from: 0, to: Math.max(1, size) })} onKeyDown={onKeyDown}>
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-4 overflow-hidden max-sm:hidden">
        {labels.map(({ text, x }) => <span key={text + x} className="absolute top-px pl-1" style={{ left: x }}>{text}</span>)}
      </div>
      <canvas ref={canvas} aria-hidden="true" className="absolute left-0 top-4 h-3.5 w-full max-sm:top-1" />
      <canvas ref={below} aria-hidden="true" className="absolute left-0 top-8 h-1.5 w-full max-sm:top-[19px]" />
      {offset !== null && visible(offset) && (
        <i aria-hidden="true" className="absolute top-[13px] h-5 w-0.5 -translate-x-px bg-ink max-sm:top-0.5" style={{ left: place(offset) }} />
      )}
      {pointed !== null && (
        // above a finger, which would cover it.
        <span aria-hidden="true" data-words="" className={cn('pointer-events-none absolute z-20 truncate whitespace-pre border border-edge bg-raised px-1.5 text-xs text-ink',
          pointed.touch ? 'inset-x-0 bottom-full py-2' : 'top-0', !pointed.touch && middle > width / 2 && '-translate-x-full')}
          style={pointed.touch ? undefined : { left: middle, maxWidth: Math.max(middle, width - middle) }}>{words(pointed.at)}</span>
      )}
      {running && <span aria-hidden="true" className="busy-line absolute inset-x-0 -bottom-px h-px" />}
      {!all && <span aria-hidden="true" className="absolute right-0 top-0 bg-chrome px-1 max-sm:hidden">0x{view.from.toString(16)} to 0x{view.to.toString(16)}</span>}
    </div>
  );
});
