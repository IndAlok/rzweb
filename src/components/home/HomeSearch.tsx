import { Search, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { nearness } from '@/components/ui/paletteSearch';
import { commandsOf } from '@/components/shell/menus';
import { findCommandsNamed, nearestFirst, type Offer } from '@/components/shell/offers';
import { Kbd } from '@/components/ui/Kbd';
import type { BarMenu } from '@/components/ui/Menu';
import { useCloseRequest } from '@/hooks/useCloseRequest';
import type { RzwebContext } from '@/lib/context/types';
import { filterProjects } from '@/lib/rizin/projectInfo';
import { composes, KEYS } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/uiStore';
import { projectName } from '../../../mcp/src/names';

const MOST = 8;
const PAGE = 10;
// what the field shows before anything is typed.
const FIRST = ['Open a file', 'Open project file', 'Settings', 'Keyboard shortcuts'];

interface Props {
  projects: RzwebContext[];
  menus: BarMenu[];
  onOpen: (project: RzwebContext) => void;
}

// finds a project by its name, tag or hash, and every command of the menus.
export function HomeSearch({ projects, menus, onOpen }: Props) {
  const open = useUIStore(state => state.commandPaletteOpen);
  const { openPalette, closePalette } = useUIStore.getState();
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLElement | null>(null);
  const id = useId();
  const text = query.trim();

  const commands = useMemo(() => open ? commandsOf(menus) : [], [open, menus]);
  const close = () => {
    closePalette();
    if (before.current?.isConnected) before.current.focus({ preventScroll: true });
    else input.current?.blur();
    before.current = null;
  };
  const finish = (act?: () => void) => { close(); act?.(); };

  useLayoutEffect(() => {
    setQuery('');
    setChosen(0);
    if (!open || document.activeElement === input.current) return;
    before.current = document.activeElement as HTMLElement | null;
    input.current!.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => () => useUIStore.getState().closePalette(), []);
  useCloseRequest(open, close);

  const found = [false, true].flatMap(archived => filterProjects(projects, text, archived));
  const wanted = text ? findCommandsNamed(commands, text) : FIRST.flatMap(name => commands.filter(({ label }) => label === name));
  const near = (name = '') => Math.min(2, nearness(text, name));
  const groups = !open ? [] : nearestFirst([
    { title: 'Projects', near: near(found[0]?.name), offers: found.slice(0, MOST).map((project): Offer => ({
      id: project.id, label: projectName(project.name), code: true, note: project.archived ? 'archived' : undefined, run: () => finish(() => onOpen(project)),
    })) },
    { title: 'Commands', near: near(wanted[0]?.label), offers: wanted.map(({ menu, label, keys, blocked, run }): Offer => ({
      id: menu + label, label, note: keys ?? menu, more: blocked, blocked, run: () => finish(run),
    })) },
  ]).filter(({ offers }) => offers.length);
  const offers = groups.flatMap(group => group.offers);
  const at = Math.min(chosen, offers.length - 1);

  const choose = (offer?: Offer) => { if (offer && offer.blocked === undefined) offer.run(); };
  const move = (to: number) => {
    if (!offers.length) return;
    setChosen(to);
    list.current?.querySelector(`[data-index="${to}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (composes(event.nativeEvent) || event.altKey) return;
    if (!open) {
      if (event.key !== 'ArrowDown' && event.key !== 'Enter') return;
      openPalette();
    } else if (event.key === 'ArrowDown') move((at + 1) % offers.length);
    else if (event.key === 'ArrowUp') move((at - 1 + offers.length) % offers.length);
    else if (event.key === 'PageDown') move(Math.min(offers.length - 1, at + PAGE));
    else if (event.key === 'PageUp') move(Math.max(0, at - PAGE));
    else if (event.key === 'Enter') choose(offers[at]);
    else if (event.key === 'Escape') close();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  let index = -1;
  return (
    <div ref={box} role="search" aria-label="Find" className={cn('relative flex w-[clamp(200px,30vw,300px)] min-w-0 max-sm:hidden',
      open && 'max-sm:fixed max-sm:inset-x-0 max-sm:bottom-[var(--covered,0px)] max-sm:top-0 max-sm:z-50 max-sm:flex max-sm:w-auto max-sm:flex-col max-sm:bg-raised')}
      onBlur={event => {
        // the window can lose the focus while the field keeps it.
        if (open && document.activeElement !== input.current && !box.current!.contains(event.relatedTarget)) closePalette();
      }}>
      <div className="flex h-control min-w-0 flex-1 items-center gap-2 rounded border border-edge bg-sheet pl-2 pr-1 text-ink-3 focus-within:outline focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-ink max-sm:m-2 max-sm:h-11 max-sm:flex-none">
        <Search size={14} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
        <input ref={input} role="combobox" aria-label="Find a project or command" aria-expanded={open} aria-controls={open ? id : undefined} aria-autocomplete="list"
          aria-activedescendant={open && offers.length ? `${id}-${at}` : undefined} placeholder="Find a project or command"
          className="h-full min-w-0 flex-1 bg-transparent text-ellipsis text-ink outline-0 max-sm:text-base" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="go"
          value={query} onPointerDown={() => { if (!open) before.current = document.activeElement as HTMLElement | null; }}
          onClick={() => { if (!open) openPalette(); }}
          onChange={event => { if (!open) openPalette(); setQuery(event.target.value); setChosen(0); }} onKeyDown={onKeyDown} />
        {!open && <Kbd aria-hidden="true" keys={KEYS.search} className="pointer-coarse:hidden" />}
        {open && <button type="button" aria-label="Close search" className="grid h-11 w-11 shrink-0 place-items-center text-ink-2 sm:hidden" onClick={close}><X size={18} strokeWidth={1.5} aria-hidden="true" /></button>}
      </div>
      {open && (
        <div ref={list} id={id} role="listbox" aria-label="Results" onMouseDown={event => event.preventDefault()}
          className="absolute right-0 top-full z-40 mt-1 max-h-[min(70vh,560px)] w-[min(480px,calc(100vw-16px))] overflow-y-scroll overscroll-contain rounded-lg border border-edge bg-raised py-1 text-ink shadow-md max-sm:static max-sm:mt-0 max-sm:max-h-none max-sm:min-h-0 max-sm:w-full max-sm:flex-1 max-sm:rounded-none max-sm:border-x-0 max-sm:border-b-0 max-sm:shadow-none">
          {groups.map(({ title, offers: rows }, n) => (
            <div key={title} role="group" aria-labelledby={`${id}-group-${n}`}>
              <div id={`${id}-group-${n}`} className="px-3 pb-0.5 pt-2 text-xs text-ink-3">{title}</div>
              {rows.map(offer => {
                const i = ++index;
                const active = i === at;
                return (
                  <div key={offer.id} id={`${id}-${i}`} role="option" data-value={offer.id} data-index={i} aria-selected={active} aria-disabled={offer.blocked !== undefined || undefined}
                    className={cn('flex min-h-control cursor-default items-center gap-4 px-3 max-sm:min-h-11', offer.blocked !== undefined && 'text-ink-3', active && 'bg-ink text-sheet')}
                    onPointerMove={() => { if (!active) setChosen(i); }} onClick={() => choose(offer)}>
                    <span className="min-w-0 flex-1">
                      <span translate={offer.code ? 'no' : undefined} className={cn('block truncate', offer.code && 'font-mono text-xs leading-5')} title={offer.label.length > 40 ? offer.label : undefined}>{offer.label}</span>
                      {offer.more && <span className={cn('block truncate pb-1 text-xs', !active && 'text-ink-2')}>{offer.more}</span>}
                    </span>
                    {offer.note && <span className={cn('shrink-0 text-xs', !active && 'text-ink-3')}>{offer.note}</span>}
                  </div>
                );
              })}
              {title === 'Projects' && found.length > MOST && <p className="px-3 py-1 text-xs text-ink-3">{found.length - MOST} more. Type another word to narrow them down.</p>}
            </div>
          ))}
          {!offers.length && <p className="px-3 py-2 text-ink-2">No project and no command has this name.</p>}
        </div>
      )}
    </div>
  );
}
