import { Check, ChevronRight } from 'lucide-react';
import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useCloseRequest } from '@/hooks/useCloseRequest';
import { useMedia } from '@/hooks/useMedia';
import { SMALL } from '@/lib/screens';
import { cn } from '@/lib/utils';
import { visibleText } from '@/lib/visibleText';
import { SheetHead } from './Sheet';

export interface MenuItem {
  label: string;
  // fewer words, for the bar of a small screen.
  brief?: string;
  // what the item does, or its state at the right.
  run?: () => void;
  keys?: string;
  hint?: string;
  // the reason why it cannot be used now.
  blocked?: string;
  checked?: boolean;
  // one of several, where checked marks the present choice.
  choice?: boolean;
  // a colour that the label names.
  swatch?: string;
  danger?: boolean;
  // what holds a name or an address, which nobody translates.
  code?: 'all' | 'hint';
  items?: () => MenuEntry[];
}

// null draws a line.
export type MenuEntry = MenuItem | null;

type Place = { x: number; y: number; width: number; height: number; side: 'below' | 'right' };

const margin = 4;
const HOVER = 180;

function position({ x, y, width, height, side }: Place, box: DOMRect) {
  const [maxX, maxY] = [window.innerWidth - box.width - margin, window.innerHeight - box.height - margin];
  let left = side === 'below' ? x : x + width;
  let top = side === 'below' ? y + height : y - 5;
  if (left > maxX) left = side === 'right' && x - box.width >= margin ? x - box.width : maxX;
  if (top > maxY) top = side === 'below' && y - box.height >= margin ? y - box.height : maxY;
  return { left: Math.max(margin, left), top: Math.max(margin, top) };
}

const WHY = 260;
// beside the row, on the side with room, or else below it.
function besideRow(row: HTMLElement) {
  const { left, right, top, bottom } = row.getBoundingClientRect();
  if (right + WHY + margin <= window.innerWidth) return { left: right + 2, top };
  return left - WHY - margin >= 0 ? { right: window.innerWidth - left + 2, top } : { left: left + 24, top: bottom };
}

const items = (menu: HTMLElement | null) => [...menu?.querySelectorAll<HTMLElement>(':scope > [role^=menuitem]') ?? []];

function Popup({ id, label, entries, place, focus, close, step, press }: {
  id: string;
  label: string;
  entries: MenuEntry[];
  place: Place;
  // where the keyboard starts. a menu opened with the pointer marks nothing.
  focus: 'first' | 'last' | 'menu';
  // all closes every level, back gives the focus to the item that opened this one.
  close: (how: 'all' | 'back') => void;
  // to the menu beside this one in a menu bar.
  step?: (by: -1 | 1) => void;
  // the pointer went down on the button that opened the menu and has not been let go.
  press?: boolean;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const hover = useRef<ReturnType<typeof setTimeout>>(undefined);
  const inside = useRef(!press);
  const [spot, setSpot] = useState<{ left: number; top: number }>();
  const [open, setOpen] = useState<{ index: number; place: Place; focus: 'first' | 'menu' }>();
  // the reason of the row with the focus. a tooltip needs a mouse.
  const [why, setWhy] = useState<{ text: string; place: CSSProperties }>();
  const child = useId();
  // without room beside it, a menu comes up from the lower edge, and a group lies over the list it was in.
  const sheet = useMedia(SMALL);

  useLayoutEffect(() => {
    if (!sheet) setSpot(position(place, menu.current!.getBoundingClientRect()));
  }, [place, sheet]);

  const shown = sheet || spot !== undefined;
  useLayoutEffect(() => {
    if (!shown) return;
    const rows = items(menu.current);
    (focus === 'menu' ? menu.current : rows[focus === 'last' ? rows.length - 1 : 0])?.focus({ preventScroll: true });
  }, [shown, focus]);

  useEffect(() => () => clearTimeout(hover.current), []);

  const openChild = (index: number, element: HTMLElement, how: 'first' | 'menu') => {
    const { x, y, width, height } = element.getBoundingClientRect();
    setOpen({ index, place: { x, y, width, height, side: 'right' }, focus: how });
  };

  const choose = (entry: MenuItem, index: number, element: HTMLElement, how: 'first' | 'menu') => {
    if (entry.blocked !== undefined) return;
    if (entry.items) return openChild(index, element, how);
    close('all');
    entry.run?.();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const rows = items(menu.current);
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const go = (index: number) => rows[(index + rows.length) % rows.length]?.focus();
    const row = rows[at];
    const index = Number(row?.dataset.index);
    const entry = entries[index];
    if (event.key === 'ArrowDown') go(at + 1);
    else if (event.key === 'ArrowUp') go(at < 0 ? -1 : at - 1);
    else if (event.key === 'Home' || event.key === 'PageUp') go(0);
    else if (event.key === 'End' || event.key === 'PageDown') go(-1);
    else if (event.key === 'Escape') close('back');
    else if (event.key === 'Tab') return close('all');
    else if (event.key === 'ArrowRight') {
      if (entry?.items && entry.blocked === undefined) openChild(index, row, 'first');
      else step?.(1);
    } else if (event.key === 'ArrowLeft') {
      if (place.side === 'right') close('back');
      else step?.(-1);
    } else if (event.key === 'Enter' || (event.key === ' ' && Date.now() - typed.current.at > 600)) {
      if (entry) choose(entry, index, row, 'first');
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now();
      const text = (now - typed.current.at < 600 ? typed.current.text : '') + event.key.toLowerCase();
      typed.current = { text, at: now };
      // the same letter again goes to the next item that starts with it.
      const same = [...text].every(letter => letter === text[0]);
      const wanted = same ? text[0] : text;
      const from = same ? at + 1 : Math.max(at, 0);
      const order = rows.map((_, i) => rows[(from + i) % rows.length]);
      order.find(item => item.dataset.label!.startsWith(wanted))?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'mouse') return;
    inside.current = true;
    const row = (event.target as HTMLElement).closest<HTMLElement>('[role^=menuitem]');
    if (!row || row === document.activeElement) return;
    row.focus({ preventScroll: true });
    const index = Number(row.dataset.index);
    clearTimeout(hover.current);
    if (open?.index === index) return;
    // time to reach an open submenu across the items between.
    hover.current = setTimeout(() => {
      const entry = entries[index];
      if (entry?.items && entry.blocked === undefined) openChild(index, row, 'menu');
      else setOpen(undefined);
    }, HOVER);
  };

  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    // press the menu, drag to an item, let go.
    if (press && inside.current && event.button === 0 && event.pointerType === 'mouse') {
      (event.target as HTMLElement).closest<HTMLElement>('[role^=menuitem]')?.click();
      inside.current = false;
    }
  };

  const entry = open && entries[open.index];
  const rows = (
    <div ref={menu} id={id} role="menu" aria-label={label} tabIndex={-1} data-menu=""
      onKeyDown={onKeyDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onContextMenu={event => event.preventDefault()}
      onScroll={() => setWhy(shown => shown && { ...shown, place: besideRow(document.activeElement as HTMLElement) })}
      className={cn('select-none overflow-y-auto overscroll-contain bg-raised py-1 text-ink outline-none',
        sheet ? 'min-h-0 text-lg' : 'fixed z-50 max-h-[calc(100%-8px)] min-w-[200px] max-w-[min(440px,calc(100%-8px))] rounded-lg border border-edge text-sm shadow-md')}
      style={sheet ? undefined : spot ?? { left: 0, top: 0, visibility: 'hidden' }}>
      {entries.map((item, index) => item === null ? <div key={index} role="separator" className="my-1 h-px bg-rule" /> : (
        <div key={index} data-index={index} data-label={item.label.toLowerCase()} tabIndex={-1}
          role={item.checked === undefined ? 'menuitem' : item.choice ? 'menuitemradio' : 'menuitemcheckbox'}
          aria-checked={item.checked} aria-disabled={item.blocked !== undefined || undefined} aria-describedby={item.blocked && `${id}-why-${index}`}
          aria-haspopup={item.items && 'menu'} aria-expanded={item.items && open?.index === index}
          onFocus={event => setWhy(item.blocked && !sheet ? { text: item.blocked, place: besideRow(event.currentTarget) } : undefined)} onBlur={() => setWhy(undefined)}
          onClick={event => choose(item, index, event.currentTarget, event.detail ? 'menu' : 'first')}
          className={cn('group flex cursor-default items-center gap-2 pl-2 pr-3 outline-none focus:bg-ink focus:text-sheet', sheet ? 'min-h-11 py-1 pl-3 pr-4' : 'min-h-control',
            item.blocked !== undefined && 'text-ink-3', item.danger && item.blocked === undefined && 'text-danger', open?.index === index && 'bg-line')}>
          <span className="flex w-4 shrink-0 justify-center" aria-hidden="true">
            {item.checked && (item.choice ? <span className="h-1.5 w-1.5 bg-current" /> : <Check size={14} strokeWidth={1.75} />)}
          </span>
          {item.swatch && <span aria-hidden="true" className="h-3 w-3 shrink-0 border border-edge forced-color-adjust-none" style={{ background: item.swatch }} />}
          <span translate={item.code === 'all' ? 'no' : undefined} className={cn('min-w-0 flex-1', sheet ? '[overflow-wrap:anywhere]' : 'truncate')}>
            {visibleText(item.label)}
            {sheet && item.blocked && <span className="block text-sm" aria-hidden="true">{item.blocked}</span>}
          </span>
          {item.blocked && <span hidden id={`${id}-why-${index}`}>{item.blocked}</span>}
          {(sheet ? item.hint : item.keys ?? item.hint) && <span translate={item.keys || item.code ? 'no' : undefined} className={cn('ml-4 max-w-[50%] shrink-0 truncate text-xs text-ink-3 group-focus:text-current', item.keys && !sheet && 'font-mono')}>{sheet ? item.hint : item.keys ?? item.hint}</span>}
          {item.items && <ChevronRight size={14} strokeWidth={1.5} className="-mr-1 ml-4 shrink-0" aria-hidden="true" />}
        </div>
      ))}
    </div>
  );
  return (
    <>
      {why && <p aria-hidden="true" className="pointer-events-none fixed z-50 max-w-[260px] rounded border border-edge bg-raised px-2 py-1 text-xs text-ink shadow-md" style={why.place}>{why.text}</p>}
      {!sheet ? rows : (
        <div data-sheet="" className="safe-bottom fixed inset-x-0 bottom-0 z-50 flex max-h-[85%] animate-sheet flex-col rounded-t-lg border-t border-edge bg-raised text-ink shadow-md">
          <SheetHead title={visibleText(label)} back={place.side === 'right' ? () => close('back') : undefined} close={() => close('all')} />
          {rows}
        </div>
      )}
      {open && entry?.items && <Popup key={open.index} id={child} label={entry.label} entries={entry.items()} place={open.place} focus={open.focus} step={step} press={press}
        close={how => {
          if (how === 'all') return close('all');
          setOpen(undefined);
          items(menu.current).find(item => Number(item.dataset.index) === open.index)?.focus();
        }} />}
    </>
  );
}

// closes the menu when the pointer goes down outside of it, and gives the focus back.
function Layer({ anchor, back = anchor, onClose, children }: { anchor: HTMLElement | null; back?: HTMLElement | null; onClose: () => void; children: ReactNode }) {
  const latest = useRef(onClose);
  const sheet = useMedia(SMALL);
  useCloseRequest(true, onClose);
  useEffect(() => { latest.current = onClose; });
  useEffect(() => {
    const outside = (event: Event) => {
      const target = event.target as Element | null;
      if (!target?.closest?.('[data-menu], [data-sheet]') && !anchor?.contains(target)) latest.current();
    };
    const leave = () => latest.current();
    // the keyboard of a phone goes away when the menu takes the focus, which changes only the height.
    const { innerWidth } = window;
    const resized = () => { if (window.innerWidth !== innerWidth) leave(); };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('wheel', outside, { capture: true, passive: true });
    window.addEventListener('resize', resized);
    window.addEventListener('blur', leave);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('wheel', outside, true);
      window.removeEventListener('resize', resized);
      window.removeEventListener('blur', leave);
    };
  }, [anchor]);
  // a dialog keeps the focus inside, so its menus have to be inside as well.
  return createPortal(<>
    {/* closes with the end of the tap, or the tap would reach what is below. */}
    {sheet && <div data-sheet="" aria-hidden="true" className="fixed inset-0 z-50 animate-fade-in bg-black/50" onClick={onClose} />}
    {children}
  </>, back?.closest('[role=dialog]') ?? document.body);
}

type Opened = { focus: 'first' | 'last' | 'menu'; place: Place; press: boolean };

function below(element: HTMLElement): Place {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height: height + 2, side: 'below' };
}

// chrome 92, firefox 129 and safari 18.2 are the first whose click says what pressed, and on ios it says mouse for a finger.
let pressed: string | undefined;
function byMouse(event: MouseEvent) {
  const types = [pressed, (event.nativeEvent as globalThis.PointerEvent).pointerType].filter(type => type !== undefined);
  pressed = undefined;
  return event.detail > 0 && types.length > 0 && types.every(type => type === 'mouse');
}

// a button that opens a menu. the render function gets everything the button needs.
export function MenuButton({ label, entries, children }: {
  label: string;
  entries: () => MenuEntry[];
  children: (props: {
    ref: (element: HTMLElement | null) => void;
    'aria-haspopup': 'menu';
    'aria-expanded': boolean;
    'aria-controls'?: string;
    onPointerDown: (event: PointerEvent<HTMLElement>) => void;
    onClick: (event: MouseEvent<HTMLElement>) => void;
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  }) => ReactNode;
}) {
  const [button, setButton] = useState<HTMLElement | null>(null);
  const [opened, setOpened] = useState<Opened>();
  const id = useId();
  const open = (focus: Opened['focus'], press = false) => button && setOpened({ focus, press, place: below(button) });
  return (
    <>
      {children({
        ref: setButton,
        'aria-haspopup': 'menu',
        'aria-expanded': opened !== undefined,
        'aria-controls': opened && id,
        onPointerDown: event => {
          pressed = event.pointerType;
          if (event.button !== 0 || event.pointerType !== 'mouse') return;
          event.preventDefault();
          if (opened) setOpened(undefined);
          else open('menu', true);
        },
        // touch, pen and assistive technology.
        onClick: event => { if (!byMouse(event)) open(event.detail ? 'menu' : 'first'); },
        onKeyDown: event => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          open(event.key === 'ArrowUp' ? 'last' : 'first');
        },
      })}
      {opened && (
        <Layer anchor={button} onClose={() => setOpened(undefined)}>
          <Popup id={id} label={label} entries={entries()} {...opened} close={() => { setOpened(undefined); button?.focus(); }} />
        </Layer>
      )}
    </>
  );
}

export interface BarMenu {
  label: string;
  entries: () => MenuEntry[];
}

export const MenuBar = memo(function MenuBar({ label, menus, className }: { label: string; menus: BarMenu[]; className?: string }) {
  const bar = useRef<HTMLDivElement>(null);
  const [opened, setOpened] = useState<Opened & { index: number }>();
  // the one that tab reaches.
  const [current, setCurrent] = useState(0);
  const before = useRef<HTMLElement | null>(null);
  const id = useId();
  const buttons = () => [...bar.current!.querySelectorAll<HTMLElement>('[role=menuitem]')];

  const open = (index: number, focus: Opened['focus'], press = false) => {
    if (!opened) before.current = document.activeElement as HTMLElement | null;
    setCurrent(index);
    setOpened({ index, focus, press, place: below(buttons()[index]) });
  };
  const move = (index: number) => (index + menus.length) % menus.length;

  return (
    <div ref={bar} role="menubar" aria-label={label} className={cn('flex items-center', className)}>
      {menus.map((menu, index) => (
        <button key={menu.label} type="button" role="menuitem" tabIndex={index === current ? 0 : -1}
          aria-haspopup="menu" aria-expanded={opened?.index === index} aria-controls={opened?.index === index ? id : undefined}
          className="h-control rounded px-2 text-ink-2 hover:bg-line hover:text-ink aria-expanded:bg-ink aria-expanded:text-sheet"
          onFocus={() => setCurrent(index)}
          onPointerDown={event => {
            pressed = event.pointerType;
            if (event.button !== 0 || event.pointerType !== 'mouse') return;
            event.preventDefault();
            if (opened?.index === index) setOpened(undefined);
            else open(index, 'menu', true);
          }}
          onPointerEnter={event => { if (opened && opened.index !== index && event.pointerType === 'mouse') open(index, 'menu', opened.press); }}
          onClick={event => { if (!byMouse(event)) open(index, event.detail ? 'menu' : 'first'); }}
          onKeyDown={event => {
            if (event.key === 'ArrowRight') buttons()[move(index + 1)].focus();
            else if (event.key === 'ArrowLeft') buttons()[move(index - 1)].focus();
            else if (event.key === 'Home') buttons()[0].focus();
            else if (event.key === 'End') buttons()[menus.length - 1].focus();
            else if (event.key === 'ArrowDown') open(index, 'first');
            else if (event.key === 'ArrowUp') open(index, 'last');
            else return;
            event.preventDefault();
          }}>
          {menu.label}
        </button>
      ))}
      {opened && (
        <Layer anchor={bar.current} onClose={() => setOpened(undefined)}>
          <Popup key={opened.index} id={id} label={menus[opened.index].label} entries={menus[opened.index].entries()} {...opened}
            step={by => open(move(opened.index + by), 'first')}
            close={how => {
              setOpened(undefined);
              // a command acts on the view that had the focus before.
              const back = how === 'back' ? buttons()[opened.index] : before.current;
              back?.focus({ preventScroll: true });
            }} />
        </Layer>
      )}
    </div>
  );
});

export interface ContextMenuState {
  x: number;
  y: number;
  label: string;
  entries: MenuEntry[];
  back: HTMLElement | null;
}

// the menu of a row, at the pointer or, for the keyboard, below the row.
export function ContextMenu({ menu, onClose }: { menu: ContextMenuState | null; onClose: () => void }) {
  const id = useId();
  const [place, setPlace] = useState<Place>();
  const [shown, setShown] = useState(menu);
  if (shown !== menu) {
    setShown(menu);
    setPlace(menu ? { x: menu.x, y: menu.y, width: 0, height: 0, side: 'below' } : undefined);
  }
  if (!menu || !place) return null;
  return (
    <Layer anchor={null} back={menu.back} onClose={onClose}>
      <Popup id={id} label={menu.label} entries={menu.entries} place={place} focus="first" close={() => { onClose(); menu.back?.focus({ preventScroll: true }); }} />
    </Layer>
  );
}

export function contextMenuAt(event: MouseEvent<HTMLElement>, label: string, entries: MenuEntry[]): ContextMenuState {
  event.preventDefault();
  const back = document.activeElement as HTMLElement | null;
  // the menu key gives no position.
  const byKey = event.clientX === 0 && event.clientY === 0;
  const box = (event.target as HTMLElement).getBoundingClientRect();
  return { label, entries, back, x: byKey ? box.left + 16 : event.clientX + 1, y: byKey ? box.bottom : event.clientY + 1 };
}
