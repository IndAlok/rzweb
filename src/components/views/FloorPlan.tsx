import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Button, ContextMenu, type ContextMenuState, type MenuEntry } from '@/components/ui';
import { AddressText, zeros } from '@/components/ui/AddressText';
import { VisibleText } from '@/components/ui/VisibleText';
import { useKept, useMedia, useRowHeight } from '@/hooks';
import { useLongPress } from '@/hooks/useLongPress';
import { copyText } from '@/lib/copy';
import { lastByte } from '@/lib/rizin/tableData';
import { useRowActions } from '@/lib/rowActions';
import { SMALL } from '@/lib/screens';
import { MOD_KEY, opensBeside } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { visibleText } from '@/lib/visibleText';
import { byteCount, wordsOf } from './infoFacts';
import { floorPlan, planParts, type PartKind, type PlanBlock, type PlanPart, type PlanSide } from './planLayout';

export interface Goes {
  onNavigate?: (address: string) => void;
  // opens an address in the second pane.
  onBeside?: (address: string) => void;
  onFile?: (offset: number) => void;
}

interface FloorPlanProps extends Goes {
  rows: readonly unknown[];
  noun: readonly [one: string, several: string];
  size: number;
  // the pixels there are.
  width: number;
  onAll?: () => void;
}

const TONES: Record<PartKind, string> = { code: 'text-fill-func', library: 'text-fill-lib', data: 'text-fill-data', none: 'text-ink-3' };
const STEP = 10;

const hex = (value: number) => '0x' + value.toString(16);
const nameOf = ({ name }: PlanPart) => visibleText(name) || 'no name';

function sizeText({ memory, file }: PlanPart) {
  if (!memory || memory === file) return byteCount(file);
  return byteCount(memory) + (file ? `, ${file.toLocaleString()} in the file` : ', none in the file');
}

function Strip({ side: { blocks, cuts, end }, x, width, parts, current }: { side: PlanSide; x: number; width: number; parts: PlanPart[]; current?: number }) {
  return (
    <>
      <rect x={x + 0.5} y={0.5} width={width - 1} height={Math.max(1, end - 1)} fill="none" stroke="currentColor" className="text-rule" />
      {blocks.map(({ part, from, hollow, to, lane, lanes }) => {
        const left = x + lane * width / lanes;
        const across = width / lanes - (lane < lanes - 1 ? 1 : 0);
        // a line of the ground keeps blocks of one colour apart.
        const high = (top: number, bottom: number) => Math.max(1, bottom - top - (bottom - top > 4 ? 1 : 0));
        return (
          <g key={part} data-at={part} className={TONES[parts[part].kind]}>
            {hollow > from && <rect x={left} y={from} width={across} height={high(from, hollow)} fill="currentColor" />}
            {to > hollow && <rect x={left + 0.5} y={hollow + 0.5} width={across - 1} height={Math.max(1, high(hollow, to) - 1)} stroke="currentColor" className="fill-sheet" />}
            {part === current && <rect x={left - 1} y={from - 1} width={across + 2} height={high(from, to) + 2} fill="none" stroke="currentColor" strokeWidth="2" className="text-ink" />}
          </g>
        );
      })}
      {cuts.map(({ from, to }) => (
        <g key={from} className="text-ink-2">
          <path d={`M${x - 1} ${(from + to) / 2 + 2}l${width + 2} -7v5l-${width + 2} 7z`} className="fill-sheet" />
          <path d={`M${x - 3} ${(from + to) / 2 + 2.5}l${width + 6} -7.5m0 5l-${width + 6} 7.5`} fill="none" stroke="currentColor" />
        </g>
      ))}
    </>
  );
}

// where the parts of a file lie in memory and in the file, both drawn in one scale.
export function FloorPlan({ rows, noun, size, width, onNavigate, onBeside, onFile, onAll }: FloorPlanProps) {
  const room = Math.max(16, useRowHeight() - 4);
  const small = useMedia(SMALL);
  const parts = useMemo(() => planParts(rows, size), [rows, size]);
  const plan = useMemo(() => floorPlan(parts, size, room), [parts, size, room]);
  const [memory, file] = useMemo(() => [plan.memory, plan.file].map(({ blocks }) => new Map(blocks.map(block => [block.part, block]))), [plan]);
  const [selected, setSelected] = useKept<number | null>('Floor plan', null);
  const [pointed, setPointed] = useState<number>();
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const id = useId();

  const current = selected !== null && selected < parts.length ? selected : undefined;
  const named = plan.rows.flatMap(({ part }) => part ?? []);
  const about = parts[pointed ?? current ?? -1];

  const open = ({ address, offset }: PlanPart, inSecond = false) => {
    if (address && onNavigate) (inSecond && onBeside || onNavigate)(address);
    else if (offset !== null) onFile?.(offset);
  };
  const entriesFor = ({ name, address, offset }: PlanPart): MenuEntry[] => [
    ...address && onNavigate ? [{ label: 'Open ' + address, brief: 'Open', keys: 'Enter', run: () => onNavigate(address) }] : [],
    ...address && onBeside && !small ? [{ label: `Open ${address} in second pane`, keys: MOD_KEY + '+Enter', run: () => onBeside(address) }] : [],
    ...offset !== null && onFile ? [{ label: `Show ${hex(offset)} in hex`, brief: 'Hex', run: () => onFile(offset) }] : [],
    null,
    { label: 'Copy name', keys: MOD_KEY + '+C', run: () => void copyText(name, visibleText(name)) },
    ...address ? [{ label: 'Copy address', run: () => void copyText(address) }] : [],
    ...offset !== null ? [{ label: 'Copy file offset', run: () => void copyText(hex(offset)) }] : [],
  ];
  const openMenu = (part: number, x: number, y: number) => {
    setSelected(part);
    setMenu({ x, y, back: grid.current, label: nameOf(parts[part]), entries: entriesFor(parts[part]) });
  };
  const rowOf = (part: number) => document.getElementById(`${id}-${part}`);

  const under = ({ target }: { target: EventTarget }) => {
    const at = (target as Element).closest('[data-at]')?.getAttribute('data-at');
    return at === null || at === undefined ? undefined : Number(at);
  };
  const press = useLongPress((x, y, target) => {
    const part = under({ target });
    if (part !== undefined) openMenu(part, x, y);
  });
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    if (press.done()) return event.preventDefault();
    press.cancel();
    const part = under(event);
    const byKey = event.target === grid.current && event.button !== 2 && current !== undefined ? rowOf(current)?.getBoundingClientRect() : undefined;
    if (part !== undefined) openMenu(part, event.clientX + 1, event.clientY + 1);
    else if (byKey) openMenu(current!, byKey.left + 16, byKey.bottom);
    else return;
    event.preventDefault();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== grid.current || !named.length) return;
    const { key } = event;
    const at = current === undefined ? -1 : named.indexOf(current);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + STEP, PageUp: at - STEP, Home: 0, End: named.length - 1 }[key];
    if (to !== undefined && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      const next = named[Math.max(0, Math.min(named.length - 1, to))];
      setSelected(next);
      rowOf(next)?.scrollIntoView({ block: 'nearest' });
    } else if (key === 'Enter' && current !== undefined) open(parts[current], opensBeside(event));
    else if (key === 'c' && opensBeside(event) && current !== undefined && !String(window.getSelection())) void copyText(parts[current].name, nameOf(parts[current]));
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const tapped = small && current !== undefined ? parts[current] : undefined;
  const latest = useRef(entriesFor);
  useEffect(() => { latest.current = entriesFor; });
  useRowActions(useMemo(() => tapped ? { label: [nameOf(tapped), tapped.perm, sizeText(tapped)].join('  '), entries: () => latest.current(tapped) } : null, [tapped]));

  // a line to each block, memory, what joins the two, the file, a line again.
  const [line, strip, join] = width < 400 ? [12, 24, 28] : [20, 32, 48];
  const inMemory = line;
  const inFile = line + strip + join;
  // the narrowest screens keep the names and leave the offsets to the menu.
  const offsets = width >= 340;
  const drawn = line + 2 * strip + join + (offsets ? line : 0);
  const wide = width >= 560;
  const most = (length: (part: PlanPart) => number, least: number) => named.reduce((most, part) => Math.max(most, length(parts[part])), least);
  const digits = most(({ address }) => (address?.length ?? 0) - 2, 8);
  const longest = Math.min(32, most(({ name }) => visibleText(name).length, noun[0].length));
  const sizes = most(({ memory, file }) => Math.max(memory, file).toLocaleString().length, 4);
  const template = { gridTemplateColumns: `minmax(0, calc(${longest + digits}ch + 20px)) ${drawn}px ${wide ? `calc(${sizes + 8}ch + 108px)` : offsets ? 'calc(8ch + 12px)' : ''}` };
  const lineTo = (side: PlanSide, block: PlanBlock | undefined, cut: { from: number; to: number } | undefined, at: number) => {
    const aim = block ?? cut;
    if (!aim || side === plan.file && !offsets) return null;
    const y = aim.to - aim.from < 4 ? (aim.from + aim.to) / 2 : Math.max(aim.from + 2, Math.min(aim.to - 2, at));
    return side === plan.memory ? `M0 ${at}h4L${inMemory - 2} ${y}` : `M${drawn} ${at}h-4L${inFile + strip + 2} ${y}`;
  };
  const place = (text: string, kind: 'address' | 'file', digits: number) => {
    const shown = { ...zeros(text, digits), className: cn('zeros', !small && 'underline-offset-2 hover:underline'), children: <AddressText address={text} /> };
    const opens = !small && (kind === 'file' ? onFile : onNavigate);
    return opens ? <button type="button" tabIndex={-1} data-kind={kind} aria-label={(kind === 'file' ? 'File offset ' : 'Address ') + text} {...shown} /> : <span {...shown} />;
  };
  const look = (part: number) => part === current ? 'block-cursor' : part === pointed ? 'bg-line' : '';

  const { base, memory: { bytes, empty }, overlaps, overlapping, unnamed } = plan;
  return (
    <div className="pane min-w-0">
      <div className="mb-1 flex h-5 items-center gap-3">
        <h3 className="shrink-0 font-semibold">Layout</h3>
        <span translate="no" className="min-w-0 flex-1 truncate font-mono text-xs text-ink-2">
          {about && [nameOf(about), about.perm, sizeText(about), about.address && about.memory > 1 && `${about.address} to ${lastByte(about.address, about.memory)}`].filter(Boolean).join('  ')}
        </span>
      </div>
      <div ref={grid} role="grid" translate="no" tabIndex={0} aria-label={wordsOf(noun[1]) + ' in memory and in the file'} aria-rowcount={plan.rows.length + 1}
        aria-activedescendant={current !== undefined && named.includes(current) ? `${id}-${current}` : undefined}
        className={cn('mono select-none focus-visible:outline-offset-2', current !== undefined && 'outline-none')}
        onFocus={event => { if (event.target === grid.current && named.length) setSelected(part => part !== null && part < parts.length ? part : named[0]); }}
        onKeyDown={onKeyDown} onContextMenu={onContextMenu} onMouseOver={event => setPointed(under(event))} onMouseLeave={() => setPointed(undefined)}
        onMouseDown={event => {
          const part = under(event);
          if (part === undefined) return;
          setSelected(part);
          // the grid keeps the focus when a button in it is pressed.
          event.preventDefault();
          grid.current?.focus({ preventScroll: true });
        }}
        onClick={event => {
          const part = parts[under(event) ?? -1];
          const kind = (event.target as Element).closest('[data-kind]')?.getAttribute('data-kind');
          if (kind === 'file') onFile?.(part.offset!);
          else if (kind) open(part, opensBeside(event));
        }}
        onDoubleClick={event => {
          const part = parts[under(event) ?? -1];
          if (part && !(event.target as Element).closest('button')) open(part, opensBeside(event));
        }}
        {...press.handlers}>
        {/* the font of the rows gives the columns their width. */}
        <div role="row" translate="yes" className="grid h-5 border-b border-rule leading-5 text-ink-3" style={template}>
          <div className="flex min-w-0 justify-between gap-2 pl-1 pr-1.5 font-sans text-xs leading-5"><span role="columnheader">{wordsOf(noun[0])}</span><span role="columnheader">Address</span></div>
          <div aria-hidden="true" className="relative font-sans text-xs leading-5">
            <span className="absolute -translate-x-1/2" style={{ left: inMemory + strip / 2 }}>Memory</span><span className="absolute -translate-x-1/2" style={{ left: inFile + strip / 2 }}>File</span>
          </div>
          <div className={offsets ? 'flex gap-3 pl-1.5' : 'sr-only'}><span role="columnheader" className="w-[8ch]"><span className="font-sans text-xs">Offset</span></span>
            <span role="columnheader" className={wide ? 'text-right' : 'sr-only'} style={wide ? { width: sizes + 'ch' } : undefined}><span className="font-sans text-xs">Size</span></span>
            <span role="columnheader" className={wide ? 'font-sans text-xs leading-5' : 'sr-only'}>Permissions</span></div>
        </div>
        <div role="rowgroup" className="relative mt-1.5 grid" style={{ ...template, height: plan.height, lineHeight: room + 'px' }}>
          {/* over the rows: forced colours fill the whole selected one. */}
          <svg aria-hidden="true" width={drawn} height={plan.height} className="relative z-[1] col-start-2 overflow-visible">
            {plan.memory.blocks.map(({ part, ...here }) => {
              const there = file.get(part);
              if (!there) return null;
              const [left, right] = [inMemory + strip, inFile];
              return <path key={part} data-at={part} d={`M${left} ${here.from}L${right} ${there.from}V${Math.max(there.from + 0.5, there.to)}L${left} ${Math.max(here.from + 0.5, here.hollow)}z`}
                className={part === current || part === pointed ? 'fill-edge' : 'fill-line'} />;
            })}
            {plan.rows.map(({ part, cut, side, at }) => {
              const lines = part === undefined ? [side === 'memory' ? lineTo(plan.memory, undefined, cut, at) : lineTo(plan.file, undefined, cut, at)]
                : [lineTo(plan.memory, memory.get(part), undefined, at), lineTo(plan.file, file.get(part), undefined, at)];
              return <path key={at} d={lines.filter(Boolean).join('')} fill="none" stroke="currentColor" className={part !== undefined && (part === current || part === pointed) ? 'text-ink' : 'text-edge'} />;
            })}
            <Strip side={plan.memory} x={inMemory} width={strip} parts={parts} current={current} />
            <Strip side={plan.file} x={inFile} width={strip} parts={parts} current={current} />
          </svg>
          {plan.rows.map(({ part, cut, side, at }) => {
            const spot = { top: at - room / 2, height: room };
            if (part === undefined) return (
              <div key={'cut ' + at} role="row" className="pointer-events-none absolute inset-x-0 grid font-sans text-xs text-ink-3 [grid-template-columns:inherit]" style={{ ...spot, lineHeight: 'inherit' }}>
                <span role="gridcell" className={cn('px-1.5', side === 'memory' || !offsets ? 'truncate text-right' : 'col-start-3 whitespace-nowrap')}>
                  {byteCount(cut!.bytes)}{side === 'memory' && ' empty'}<span className={side === 'memory' || offsets ? 'sr-only' : undefined}>{side === 'memory' ? ' in memory' : ' of the file in no ' + noun[0]}</span>
                </span>
              </div>
            );
            const { address, offset, perm, ...rest } = parts[part];
            return (
              <div key={part} role="row" id={`${id}-${part}`} data-at={part} aria-selected={part === current || undefined}
                className="pointer-events-none absolute inset-x-0 grid scroll-my-8 [grid-template-columns:inherit]" style={spot}>
                <div className={cn('pointer-events-auto flex min-w-0', look(part))}>
                  <span role="gridcell" className="min-w-0 flex-1 truncate whitespace-pre pl-1 pr-2">{rest.name ? <VisibleText text={rest.name.slice(0, 200)} /> : <span className="text-ink-3" aria-label="No name">—</span>}</span>
                  <span role="gridcell" className="shrink-0 pr-1.5 text-ink-2">{address ? place(address, 'address', digits) : <span className="sr-only">not in memory</span>}</span>
                </div>
                <div className={offsets ? cn('pointer-events-auto col-start-3 flex gap-3 pl-1.5', look(part)) : 'sr-only'}>
                  <span role="gridcell" className="w-[8ch] shrink-0 text-ink-2">{offset === null ? <span className="sr-only">not in the file</span> : place(hex(offset), 'file', 8)}</span>
                  <span role="gridcell" className={wide ? 'shrink-0 text-right text-ink-2' : 'sr-only'} style={wide ? { width: sizes + 'ch' } : undefined}>{Math.max(rest.memory, rest.file).toLocaleString()}</span>
                  <span role="gridcell" className={wide ? 'text-ink-2' : 'sr-only'}>{perm}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="mt-2 text-ink-2">
        {base && <p>Memory from <span translate="no">{base}</span> to <span translate="no">{lastByte(base, bytes)}</span>{empty > 0 && `, ${byteCount(empty)} of it empty`}.</p>}
        <p>{byteCount(size)} in the file{plan.file.empty > 0 && `, ${plan.file.empty.toLocaleString()} of them in no ${noun[0]}`}.</p>
        {overlaps.slice(0, 3).map(({ parts: [a, b], bytes, side }) => <p key={side + a + ' ' + b}><span translate="no">{nameOf(parts[a])}</span> and <span translate="no">{nameOf(parts[b])}</span> share {byteCount(bytes)} {side === 'memory' ? 'of memory' : 'of the file'}.</p>)}
        {overlapping > 3 && <p>There are more parts that lie on top of each other.</p>}
        {unnamed > 0 && <p>{unnamed.toLocaleString()} smaller {unnamed === 1 ? noun[0] : noun[1]} have no name here.{onAll && <> <Button variant="link" size="sm" className="h-5 px-0" onClick={onAll}>All {noun[1]}</Button></>}</p>}
      </div>
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </div>
  );
}
