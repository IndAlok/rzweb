import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { bandParts, bandProfile, paintBand, zoomed, type BandParts, type BandView } from '@/lib/band';
import type { Address } from '@/lib/rizin/analysisModel';
import { whenIdle } from '@/lib/idle';
import { cn } from '@/lib/utils';
import type { RzFunction, RzSection, RzString } from '@/types/rizin';
import { functionAt, sectionAt, sectionLabels, sliderStep, sortedFunctions } from './bandView';

interface BandProps {
  // the file tab. another one starts with the whole file again.
  tab: object | null;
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
  marks: readonly number[];
  edited: readonly number[];
  running: boolean;
  theme: string;
  onGo: (offset: number) => void;
}

const LEAST = 256;
const CHAR = 6.3;
// the colour of each of KINDS and how strong it is. code without a function stays grey until the analysis finds one.
const FILLS: readonly [string, number][] = [['--edge', 0.25], ['--edge', 0.5], ['--fill-data', 1], ['--edge', 0.35], ['--fill-text', 1], ['--fill-lib', 1], ['--fill-func', 1]];

const reader = (bytes: Uint8Array | Blob) => bytes instanceof Uint8Array
  ? async (at: number, length: number) => bytes.subarray(at, at + length)
  : async (at: number, length: number) => new Uint8Array(await bytes.slice(at, at + length).arrayBuffer());

const hexAddress = (value: Address) => '0x' + BigInt(value).toString(16);

// the whole file from its first to its last byte.
export const Band = memo(function Band({ tab, bytes, size, sections, functions, strings, offsetOf, addressOf, offset, marks, edited, running, theme, onGo }: BandProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState<BandView>({ from: 0, to: Math.max(1, size) });
  const [parts, setParts] = useState<BandParts | null>(null);
  const [profile, setProfile] = useState<{ view: BandView; values: Float32Array } | null>(null);
  const [pointed, setPointed] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);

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
  useEffect(() => whenIdle(() => setParts(bandParts({ sections, functions, strings, imageSize: size, offsetOf }))), [sections, functions, strings, size, offsetOf]);
  useEffect(() => {
    if (!bytes || !width || !size) return;
    const stop = new AbortController();
    void bandProfile(reader(bytes), view.from, view.to, width, stop.signal).then(values => setProfile({ view, values })).catch(() => undefined);
    return () => stop.abort();
  }, [bytes, width, view, size]);

  const { edges, labels } = useMemo(() => sectionLabels(sections, view, width, CHAR), [sections, view, width]);
  const sorted = useMemo(() => sortedFunctions(functions), [functions]);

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
    const known = profile?.view === view && profile.values.length === width ? profile.values : null;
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

  const at = (clientX: number) => {
    const { left } = box.current!.getBoundingClientRect();
    const share = Math.max(0, Math.min(1, (clientX - left) / Math.max(1, width)));
    return Math.min(size - 1, Math.floor(view.from + share * (view.to - view.from)));
  };
  const place = (value: number) => ((value - view.from) / (view.to - view.from)) * width;
  const visible = (value: number) => value >= view.from && value < view.to;
  // one tick for each pixel is enough.
  const ticks = (values: readonly number[]) => [...new Set(values.filter(visible).map(value => Math.round(place(value))))];
  const words = (value: number) => {
    const address = addressOf(value);
    return [address === null ? 'file:0x' + value.toString(16) : hexAddress(address), sectionAt(sections, value)?.name, functionAt(sorted, address)?.name].filter(Boolean).join('  ');
  };

  // wheel listeners of react are passive, and the page must not zoom or scroll here.
  const zoom = useRef<(event: WheelEvent) => void>(() => undefined);
  zoom.current = event => {
    event.preventDefault();
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      const by = Math.round((event.deltaX / Math.max(1, width)) * (view.to - view.from));
      const start = Math.max(0, Math.min(size - (view.to - view.from), view.from + by));
      setView({ from: start, to: start + view.to - view.from });
    } else setView(zoomed(view, at(event.clientX), Math.pow(1.0018, event.deltaY), size, LEAST));
  };
  useEffect(() => {
    const element = box.current!;
    const listen = (event: WheelEvent) => zoom.current(event);
    element.addEventListener('wheel', listen, { passive: false });
    return () => element.removeEventListener('wheel', listen);
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !size) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag(true);
    setPointed(at(event.clientX));
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    setDrag(false);
    onGo(at(event.clientX));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === '+' || event.key === '-') setView(zoomed(view, offset ?? view.from, event.key === '+' ? 0.5 : 2, size, LEAST));
    else {
      const next = sliderStep(event.key, offset ?? view.from, view, size, event.shiftKey);
      if (next === null) return;
      onGo(next);
      if (next < view.from || next >= view.to) setView(zoomed({ from: next, to: next + 1 }, next, view.to - view.from, size, LEAST));
    }
    event.preventDefault();
  };

  const all = view.from === 0 && view.to >= size;
  return (
    <div ref={box} role="slider" tabIndex={size ? 0 : -1} aria-label="Place in the file" aria-orientation="horizontal"
      aria-valuemin={0} aria-valuemax={Math.max(0, size - 1)} aria-valuenow={offset ?? 0} aria-valuetext={offset === null ? 'Not in the file' : words(offset)} aria-disabled={!size || undefined}
      className="relative h-10 shrink-0 cursor-crosshair touch-none select-none border-b border-rule bg-chrome font-mono text-[10.5px] leading-[15px] text-ink-3 focus-visible:-outline-offset-2 short:hidden max-sm:h-[26px]"
      onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={() => { setDrag(false); setPointed(null); }}
      onPointerMove={event => { if (size && (drag || event.pointerType === 'mouse')) setPointed(at(event.clientX)); }}
      onPointerLeave={() => { if (!drag) setPointed(null); }} onDoubleClick={() => setView({ from: 0, to: Math.max(1, size) })} onKeyDown={onKeyDown}>
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-4 overflow-hidden max-sm:hidden">
        {labels.map(({ text, x }) => <span key={text + x} className="absolute top-px pl-1" style={{ left: x }}>{text}</span>)}
      </div>
      <canvas ref={canvas} aria-hidden="true" className="absolute left-0 top-4 h-3.5 w-full max-sm:top-1" />
      <div aria-hidden="true" className="absolute inset-x-0 top-8 h-2 max-sm:top-[19px]">
        {ticks(marks).map(x => <i key={'m' + x} className="absolute top-0 h-[5px] w-px bg-ink" style={{ left: x }} />)}
        {ticks(edited).map(x => <i key={'e' + x} className="absolute top-0 h-[5px] w-0.5 bg-danger" style={{ left: x }} />)}
      </div>
      {offset !== null && visible(offset) && (
        <i aria-hidden="true" className="absolute top-[13px] h-5 w-0.5 -translate-x-px bg-ink max-sm:top-0.5" style={{ left: place(offset) }} />
      )}
      {pointed !== null && (
        <span aria-hidden="true" className={cn('pointer-events-none absolute top-0 z-20 whitespace-pre border border-edge bg-raised px-1.5 text-xs text-ink max-sm:top-full',
          place(pointed) > width / 2 ? '-translate-x-full' : '')} style={{ left: place(pointed) }}>{words(pointed)}</span>
      )}
      {running && <span aria-hidden="true" className="busy-line absolute inset-x-0 -bottom-px h-px" />}
      {!all && <span aria-hidden="true" className="absolute right-0 top-0 bg-chrome px-1 max-sm:hidden">0x{view.from.toString(16)} to 0x{view.to.toString(16)}</span>}
    </div>
  );
});
