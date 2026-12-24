import { Search, Star, X } from 'lucide-react';
import { Fragment, memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Busy, Kbd } from '@/components/ui';
import { find, isPlace, MAX_RESULTS, searchable } from '@/components/ui/paletteSearch';
import { useEngineData, type Bookmark } from '@/hooks';
import { useCloseRequest } from '@/hooks/useCloseRequest';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { address64 } from '@/lib/rizin/mappedPage';
import type { Located } from '@/lib/rizin/navigation';
import { ALT_KEY, composes, KEYS, keyText } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { formatAddressShort } from '@/lib/utils/format';
import type { View } from '@/lib/views';
import { useUIStore, type ActivePanel } from '@/stores';
import type { RzExport, RzFunction, RzImport, RzSection, RzString } from '@/types/rizin';
import { findCommands, type CommandHelp } from '../../../mcp/src/commandHelp';
import type { NamedCommand } from './menus';
import { findCommandsNamed, restOf, viewMatches, withoutRepeats, type Named, type Offer, type OfferGroup } from './offers';
import type { NamedPlace } from './places';

interface OmnibarProps {
  rizin: RizinInstance | null;
  revision: number;
  address: Address;
  // the function at the address, when the listing shows one.
  here?: string;
  views: readonly View[];
  functions: RzFunction[];
  strings: RzString[];
  imports: RzImport[];
  exports: RzExport[];
  sections: RzSection[];
  marks: readonly Bookmark[];
  // the last places and the menus, read when the field opens.
  recent: () => readonly NamedPlace[];
  commands: () => NamedCommand[];
  help?: Record<string, CommandHelp>;
  locate: (text: string) => Promise<Located>;
  open: (place: Located) => void;
  revisit: (index: number) => void;
  inspect: (address: string) => void;
  bookmark: () => void;
  marked: boolean;
  onString: (address: Address) => void;
  onSelectFunction: (fn: RzFunction) => void;
  onSelectView: (view: ActivePanel) => void;
  onRunCommand: (command: string) => void;
  onTypeCommand: (text: string) => void;
  onSearch: (text: string) => void;
  // where the keyboard goes when nothing had it before.
  main: () => HTMLElement | null;
}

const MOST_PLACES = 20;
const MOST_RECENT = 12;
const PAGE = 10;

// where the page is, and the way to every address, name, view and command.
export const Omnibar = memo(function Omnibar(props: OmnibarProps) {
  const { rizin, revision, address, here, views, functions, strings, imports, exports, sections, marks, help } = props;
  const open = useUIStore(state => state.commandPaletteOpen);
  const paletteText = useUIStore(state => state.paletteText);
  const { openPalette, closePalette } = useUIStore.getState();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLElement | null>(null);
  const lookup = useRef<AbortController | null>(null);
  const id = useId();

  const change = (text: string) => {
    lookup.current?.abort();
    setLooking(false);
    setProblem('');
    setActive(0);
    setQuery(text);
  };

  useLayoutEffect(() => {
    if (!open) return change('');
    change(paletteText);
    const field = input.current!;
    if (document.activeElement !== field) {
      before.current = document.activeElement as HTMLElement | null;
      field.focus({ preventScroll: true });
    }
  }, [open, paletteText]);

  useEffect(() => () => lookup.current?.abort(), [address, rizin]);

  const text = query.trim();
  const command = text.startsWith('>') ? text.slice(1).trim() : null;
  const wantedHelp = help && text.startsWith('?') ? text.slice(1).trim() : null;
  const plain = command === null && wantedHelp === null;
  const searching = open && plain && text !== '';
  // one or two letters match nearly every string.
  const searchStrings = searching && text.length > 2;

  const functionNames = useMemo(() => searching ? searchable(functions, fn => fn.name, fn => fn.offset) : [], [searching, functions]);
  const stringTexts = useMemo(() => searchStrings ? searchable(strings, row => row.string, row => row.vaddr) : [], [searchStrings, strings]);
  const { items: foundFunctions, named } = useMemo(() => find(functionNames, text), [functionNames, text]);
  const { items: foundStrings } = useMemo(() => find(stringTexts, text), [stringTexts, text]);
  const foundHelp = useMemo(() => help && wantedHelp ? findCommands(help, wantedHelp) : [], [help, wantedHelp]);
  const { recent: readRecent, commands } = props;
  const [recent, menuCommands] = useMemo(() => open ? [readRecent(), commands()] : [[], []], [open, readRecent, commands]);

  const { value: flags } = useEngineData(rizin, 'flags', revision, async rz =>
    (await rz.flags('*')).flags.map(({ name, offset }) => ({ name, address: offset ?? '' })), searching);
  const placeNames = useMemo(() => {
    if (!searching) return [];
    const kinds: [string, Named[]][] = [
      ['Bookmarks', [...marks]],
      ['Imports', imports.map(({ name, plt }) => ({ name, address: plt ?? '' }))],
      ['Exports', exports.map(({ name, vaddr }) => ({ name, address: vaddr ?? '' }))],
      ['Sections', sections.map(({ name, vaddr }) => ({ name, address: vaddr }))],
      ['Flags', flags ?? []],
    ];
    return kinds.map(([title, rows]) => ({ title, rows: searchable(rows, row => row.name, row => row.address) }));
  }, [searching, marks, imports, exports, sections, flags]);
  const places = useMemo(() => withoutRepeats(
    placeNames.map(({ title, rows }) => ({ title, rows: find(rows, text).items })),
    [...foundFunctions.map(fn => ({ name: fn.name, address: fn.offset })), ...foundStrings.map(row => ({ name: '', address: row.vaddr! }))],
    MOST_PLACES,
  ), [placeNames, foundFunctions, foundStrings, text]);

  const finish = (act: () => void) => {
    closePalette();
    const back = before.current?.isConnected && before.current !== document.body ? before.current : props.main();
    before.current = null;
    if (back) back.focus({ preventScroll: true });
    else input.current?.blur();
    act();
  };

  useCloseRequest(open, () => finish(() => undefined));

  // stays open with the reason when nothing is there.
  const look = async (use: (place: Located) => void) => {
    lookup.current?.abort();
    const asked = lookup.current = new AbortController();
    setLooking(true);
    setProblem('');
    try {
      const place = await props.locate(text);
      if (!asked.signal.aborted) finish(() => use(place));
    } catch (error) {
      if (!asked.signal.aborted) setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      if (lookup.current === asked) setLooking(false);
    }
  };
  const inspect = (place: Located) => {
    if ('shared' in place) return props.open(place);
    if (place.address !== undefined) props.inspect(address64(place.address)!);
  };

  const place: OfferGroup = { title: 'Go to', offers: [
    { id: 'place', label: text, code: true, run: () => void look(props.open) },
    ...isPlace(text) ? [{ id: 'memory', label: 'Inspect mapped bytes there', run: () => void look(inspect) }] : [],
  ] };
  const shownViews = views.filter(view => viewMatches(text, view));
  const viewGroup: OfferGroup = { title: 'Views', offers: shownViews.map(({ id: view, title, alias, digit }) => ({
    id: 'nav-' + view, label: title, note: digit ? keyText([ALT_KEY, String(digit)]) : alias, run: () => finish(() => props.onSelectView(view)),
  })) };
  const viewOnTop = !named && shownViews.some(({ title }) => title.toLowerCase() === text.toLowerCase());
  const placeOnTop = searching && !named && isPlace(text);
  const commandGroup: OfferGroup = { title: 'Commands', offers: findCommandsNamed(menuCommands.filter(({ choice, menu }) => !choice || menu !== 'View'), text)
    .map(({ menu, label, keys, blocked, run }, i) => ({ id: `command-${i}`, label, note: keys ?? menu, blocked, run: () => finish(run!) })) };

  const groups: OfferGroup[] = !open ? []
    : command !== null ? [{ title: 'Run in the terminal', offers: command ? [{ id: 'run-command', label: command, code: true, run: () => finish(() => props.onRunCommand(command)) }] : [] }]
    : wantedHelp !== null ? [{ title: 'Rizin commands', rest: restOf(foundHelp.length), offers: foundHelp.slice(0, MAX_RESULTS).map(({ name, args, summary }) => ({
      id: 'help-' + name, label: name + (args ?? ''), more: summary, code: true, run: () => finish(() => props.onTypeCommand(args ? name + ' ' : name)),
    })) }]
    : !text ? [
      { title: 'Recent locations', offers: recent.slice(0, MOST_RECENT).map(({ index, name, where }) => ({ id: 'recent-' + index, label: name, note: where, code: true, run: () => finish(() => props.revisit(index)) })) },
      { title: 'Bookmarks', offers: marks.map(({ name, address: at }, i) => ({ id: 'Bookmarks-' + i, label: name, note: formatAddressShort(at), code: true, run: () => finish(() => props.open({ address: at })) })) },
      viewGroup,
    ]
    : [
      ...placeOnTop ? [place] : [],
      ...viewOnTop ? [viewGroup] : [],
      { title: 'Functions', offers: foundFunctions.map(fn => ({ id: `fn-${fn.offset}-${fn.name}`, label: fn.name, note: formatAddressShort(fn.offset), code: true, run: () => finish(() => props.onSelectFunction(fn)) })) },
      ...places.map(({ title, rows }) => ({ title, offers: rows.map(({ name, address: at }, i) => ({
        id: `${title}-${i}`, label: name, note: formatAddressShort(at), code: true, run: () => finish(() => props.open({ address: at })),
      })) })),
      { title: 'Strings', offers: foundStrings.map((row, i) => ({ id: `str-${row.vaddr}-${i}`, label: row.string, note: formatAddressShort(row.vaddr), code: true, run: () => finish(() => props.onString(row.vaddr!)) })) },
      ...viewOnTop ? [] : [viewGroup],
      commandGroup,
      ...placeOnTop ? [] : [place],
      { title: 'Everything in this project', offers: [{ id: 'workspace', label: `Search the workspace for ${text}`, note: keyText(KEYS.workspace), run: () => finish(() => props.onSearch(text)) }] },
    ];
  const shown = groups.filter(({ offers }) => offers.length);
  const offers = shown.flatMap(group => group.offers);
  const at = Math.min(active, offers.length - 1);
  const described = foundHelp.find(({ name }) => offers[at]?.id === 'help-' + name);

  const choose = (offer?: Offer) => { if (offer && offer.blocked === undefined) offer.run(); };
  const move = (next: number, turn = false) => {
    if (!offers.length) return;
    const to = turn ? (next + offers.length) % offers.length : Math.min(offers.length - 1, Math.max(0, next));
    setActive(to);
    list.current?.querySelector(`[data-index="${to}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (composes(event.nativeEvent) || event.altKey) return;
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'Enter') openPalette();
      else return;
    } else if (event.key === 'ArrowDown') move(at + 1, true);
    else if (event.key === 'ArrowUp') move(at - 1, true);
    else if (event.key === 'PageDown') move(at + PAGE);
    else if (event.key === 'PageUp') move(at - PAGE);
    else if (event.key === 'Enter') choose(offers[at]);
    else if (event.key === 'Escape') finish(() => undefined);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  let index = -1;
  const note = wantedHelp === '' ? 'Type what the command does, such as rename or references.'
    : command === '' ? 'Type a Rizin command, such as pdf or iS. It runs in the terminal.'
    : searching && !searchStrings ? 'Strings are searched from three characters on.' : !offers.length ? 'Nothing has this name.' : '';

  return (
    <div ref={box} role="search" aria-label="Go to" className={cn('relative flex min-w-0 max-sm:hidden sm:w-[clamp(200px,30vw,400px)]',
      open && 'max-sm:fixed max-sm:inset-x-0 max-sm:bottom-[var(--covered,0px)] max-sm:top-0 max-sm:z-50 max-sm:flex max-sm:flex-col max-sm:bg-raised')}
      onBlur={event => {
        // the window can lose the focus while the field keeps it.
        if (open && document.activeElement !== input.current && !box.current!.contains(event.relatedTarget)) closePalette();
      }}>
      <div className={cn('flex h-control flex-1 items-center gap-2 rounded border border-edge bg-sheet pl-2 pr-1 text-ink-3 focus-within:outline focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-ink',
        'max-sm:m-2 max-sm:flex-none')}>
        <Search size={14} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
        <input ref={input} role="combobox" aria-label="Go to virtual address" aria-expanded={open} aria-controls={open ? id : undefined} aria-autocomplete="list"
          aria-activedescendant={open && offers.length ? `${id}-${at}` : undefined} aria-busy={looking} aria-describedby={id + '-hint'} disabled={!rizin}
          className={cn('h-full min-w-0 bg-transparent font-mono text-xs text-ink outline-none', open ? 'placeholder:text-ink-3' : 'placeholder:text-ink', open || !here ? 'flex-1' : 'w-[10ch] flex-none')}
          autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="go"
          placeholder={address64(address) ?? 'Invalid address'} value={query}
          onPointerDown={() => { if (!open) before.current = document.activeElement as HTMLElement | null; }}
          onClick={() => { if (!open) openPalette(); }}
          onChange={event => { if (!open) openPalette(event.target.value); else change(event.target.value); }} onKeyDown={onKeyDown} />
        <span id={id + '-hint'} hidden>An address, a name, a name plus or minus a number, file: and an offset, or &gt; and a Rizin command. ? finds commands.</span>
        {!open && here && <span className="min-w-0 flex-1 truncate font-mono text-xs" aria-hidden="true" title={here} onClick={() => input.current?.click()}>{here}</span>}
        {looking && <Busy className="mr-1 shrink-0" />}
        {!open && <Kbd keys={KEYS.search} className="max-lg:hidden" />}
        {open
          ? <button type="button" aria-label="Close search" className="grid h-control w-control shrink-0 place-items-center rounded text-ink-2 hover:text-ink sm:hidden" onClick={() => finish(() => undefined)}><X size={16} strokeWidth={1.5} aria-hidden="true" /></button>
          : <button type="button" title={props.marked ? 'Remove bookmark' : 'Bookmark address'} aria-pressed={props.marked} disabled={!rizin}
            className="grid h-5 w-5 shrink-0 place-items-center rounded-sm hover:text-ink aria-pressed:text-ink" onClick={props.bookmark}>
            <Star size={14} strokeWidth={1.5} fill={props.marked ? 'currentColor' : 'none'} aria-hidden="true" />
          </button>}
      </div>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-1 flex max-h-[min(70vh,560px)] w-[min(600px,calc(100vw-16px))] flex-col rounded-lg border border-edge bg-raised text-ink shadow-md max-sm:static max-sm:mt-0 max-sm:max-h-none max-sm:min-h-0 max-sm:w-full max-sm:flex-1 max-sm:rounded-none max-sm:border-x-0 max-sm:border-b-0 max-sm:shadow-none"
          onPointerDown={event => { if (!(event.target as Element).closest('[role=region]')) event.preventDefault(); }}>
          {problem && <p role="alert" className="border-b border-rule px-3 py-2 text-danger">{problem}</p>}
          <div ref={list} id={id} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
            {shown.map(({ title, offers: rows, rest }, n) => (
              <div key={title} role="group" aria-labelledby={`${id}-group-${n}`}>
                <div id={`${id}-group-${n}`} className="px-3 pb-0.5 pt-2 text-xs text-ink-3">{title}</div>
                {rows.map(offer => {
                  const i = ++index;
                  return <Row key={offer.id} id={`${id}-${i}`} index={i} offer={offer} active={i === at} mark={() => setActive(i)} choose={() => choose(offer)} />;
                })}
                {rest && <p className="px-3 py-1 text-xs text-ink-3">{rest}</p>}
              </div>
            ))}
            {note && <p className="px-3 py-2 text-ink-2">{note}</p>}
          </div>
          {described && (described.description || described.details) && (
            <div role="region" aria-label={'Help for ' + described.name} tabIndex={0} className="max-h-40 overflow-y-auto border-t border-rule px-3 py-2 text-ink-2">
              {described.description && <p className="whitespace-pre-wrap">{described.description}</p>}
              {described.details?.map(({ title, lines }, i) => (
                <Fragment key={i}>
                  <p className="mt-2 font-semibold text-ink">{title}</p>
                  {lines.map(({ text: example, comment }, j) => <p key={j}><span className="font-mono text-xs text-ink">{example}</span> {comment}</p>)}
                </Fragment>
              ))}
            </div>
          )}
          {!text && <p className="flex flex-wrap gap-x-5 gap-y-1 border-t border-rule px-3 py-1.5 text-xs text-ink-3">
            <Hint sign="0x...">address</Hint><Hint sign="main+4">name</Hint><Hint sign="file:0x40">byte of the file</Hint><Hint sign="&gt;">run a command</Hint>{help && <Hint sign="?">find a command</Hint>}
          </p>}
        </div>
      )}
    </div>
  );
});

const Hint = ({ sign, children }: { sign: string; children: ReactNode }) =>
  <span><span className="font-mono text-ink-2">{sign}</span> {children}</span>;

function Row({ id, index, offer, active, mark, choose }: { id: string; index: number; offer: Offer; active: boolean; mark: () => void; choose: () => void }) {
  const { label, note, more, code, blocked } = offer;
  return (
    <div id={id} role="option" data-value={offer.id} data-index={index} aria-selected={active} aria-disabled={blocked !== undefined || undefined} title={blocked}
      className={cn('flex min-h-control cursor-default items-center gap-4 px-3', blocked !== undefined && 'text-ink-3', active && 'bg-ink text-sheet')}
      onPointerMove={() => { if (!active) mark(); }} onClick={choose}>
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate', code && 'font-mono text-xs leading-5')}>{label}</span>
        {more && <span className={cn('block truncate pb-1 text-xs', !active && 'text-ink-2')}>{more}</span>}
      </span>
      {note && <span className={cn('max-w-[45%] shrink-0 truncate font-mono text-xs', !active && 'text-ink-3')}>{note}</span>}
    </div>
  );
}
