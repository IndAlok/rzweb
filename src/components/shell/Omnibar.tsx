import { Search, Star, X } from 'lucide-react';
import { Fragment, memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Busy, Kbd } from '@/components/ui';
import { isNumber, isPlace, MAX_RESULTS, nearness } from '@/components/ui/paletteSearch';
import { useEngineData, type Bookmark } from '@/hooks';
import { useCloseRequest } from '@/hooks/useCloseRequest';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { address64 } from '@/lib/rizin/mappedPage';
import type { Located } from '@/lib/rizin/navigation';
import { readLine } from '@/lib/rizin/calculation';
import { markText, useCommandMarks } from '@/lib/rizin/commandMarks';
import { hasPlace } from '@/lib/rizin/records';
import { copyText } from '@/lib/copy';
import { runInTurns } from '@/lib/idle';
import { ALT_KEY, composes, KEYS, keyText } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { formatAddressShort } from '@/lib/utils/format';
import { quotedOriginal, visibleText } from '@/lib/visibleText';
import type { View } from '@/lib/views';
import { useUIStore, type ActivePanel } from '@/stores';
import type { RzExport, RzFunction, RzImport, RzSection, RzString } from '@/types/rizin';
import { findCommands, type CommandHelp } from '../../../mcp/src/commandHelp';
import type { NamedCommand } from './menus';
import { findCommandsNamed, foundIn, LEAST_TEXT, restOf, viewMatches, nearestFirst, type Found, type Lists, type Offer, type OfferGroup, type RankedGroup } from './offers';
import type { NamedPlace } from './places';

interface OmnibarProps {
  // the open file. another one closes the field.
  tab: string | null;
  // null while the file opens, and after its engine stopped.
  rizin: RizinInstance | null;
  // why nothing of the file can be opened.
  closed?: string;
  failed: boolean;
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
  // where the keyboard goes after a jump, and when nothing had it before.
  main: () => void;
}

const MOST_RECENT = 12;
const PAGE = 10;
const NOTHING: Found = { text: '', functions: [], strings: [], places: [] };
const named = <T extends { name: string }>(title: string, rows: readonly T[], at: (row: T) => unknown) => ({ title, rows, at, name: (row: T) => row.name });

// where the page is, and the way to every address, name, view and command.
export const Omnibar = memo(function Omnibar(props: OmnibarProps) {
  const { tab, rizin, closed, failed, revision, address, here, views, functions, strings, imports, exports, sections, marks, help } = props;
  const open = useUIStore(state => state.commandPaletteOpen);
  const paletteText = useUIStore(state => state.paletteText);
  const { openPalette, closePalette } = useUIStore.getState();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Found & { lists?: Lists }>(NOTHING);
  // the offer that was moved to. without one it is the first.
  const [chosen, setChosen] = useState<string | null>(null);
  // the enter key was pressed before everything was looked through.
  const [entered, setEntered] = useState(false);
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
    setEntered(false);
    setProblem('');
    setChosen(null);
    setQuery(text);
  };

  // the keyboard goes on where it was, or where the page went.
  const goBack = (jumped = false) => {
    const back = before.current;
    before.current = null;
    if (!jumped && back?.isConnected && back !== document.body) back.focus({ preventScroll: true });
    else props.main();
  };

  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    const field = input.current!;
    if (open) {
      change(paletteText);
      if (document.activeElement !== field) {
        before.current = document.activeElement as HTMLElement | null;
        field.focus({ preventScroll: true });
      }
    } else {
      change('');
      if (wasOpen.current && document.activeElement === field) goBack();
    }
    wasOpen.current = open;
  }, [open, paletteText]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => lookup.current?.abort(), [address, rizin]);
  useEffect(() => () => useUIStore.getState().closePalette(), [tab]);

  const text = query.trim();
  // the second one is what an input method for chinese or japanese types.
  const command = /^[>＞]/.test(text) ? text.slice(1).trim() : null;
  const wantedHelp = help && /^[?？]/.test(text) ? text.slice(1).trim() : null;
  const line = /^[=＝]/.test(text) ? text.slice(1).trim() : null;
  const searching = open && command === null && wantedHelp === null && line === null && text !== '';
  const { value: read, error: unread, loading: reading } = useEngineData(rizin, 'line ' + address + ' ' + line, revision, rz => readLine(rz, line!, address, props.locate), open && !!line && !closed);
  // an address would wait behind all names of a large file.
  const { value: flags, loading } = useEngineData(rizin, 'flags', revision, async rz => (await rz.flags('*')).flags, searching && !isNumber(text));
  const lists = useMemo<Lists>(() => ({
    functions, strings,
    places: [
      named('Bookmarks', marks, row => row.address), named('Imports', imports, row => row.plt), named('Exports', exports, row => hasPlace(row, 'iEj') ? row.vaddr : null),
      named('Sections', sections, row => row.vaddr), ...flags ? [named('Flags', flags, row => row.offset)] : [],
    ],
  }), [functions, strings, marks, imports, exports, sections, flags]);
  useLayoutEffect(() => searching ? runInTurns(foundIn(lists, text), answer => setFound({ ...answer, lists })) : undefined, [searching, lists, text]);
  const foundHelp = useMemo(() => help && wantedHelp ? findCommands(help, wantedHelp) : [], [help, wantedHelp]);
  const { marks: unproven, problem: unreadMarks } = useCommandMarks(!!foundHelp.length);
  const recent = open && (!text || searching) ? props.recent() : [];
  const menuCommands = searching ? props.commands() : [];

  const finish = (act: () => void, jumps = false) => {
    closePalette();
    goBack(jumps);
    act();
  };
  const jump = (act: () => void) => finish(act, true);
  // a menu is no place to go on after a command.
  const work = (act: () => void) => finish(act, !!before.current?.closest('[role=menubar]'));

  useCloseRequest(open, () => finish(() => undefined));

  // stays open with the reason when nothing is there.
  const look = async (use: (place: Located) => void) => {
    lookup.current?.abort();
    const asked = lookup.current = new AbortController();
    setLooking(true);
    setProblem('');
    try {
      const place = await props.locate(text);
      if (!asked.signal.aborted) jump(() => use(place));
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

  const row = (id: string, name: string, at: Address, run: () => void): Offer =>
    ({ id, label: visibleText(name) || '<unnamed>', note: formatAddressShort(at), code: true, run: () => jump(run) });
  // what matches in another way, such as by the name of its menu, is a part.
  const nearestOf = (name?: string, at?: unknown) => name === undefined ? 4 : nearness(found.text, name, at);
  const near = (names: (string | undefined)[]) => Math.min(2, ...names.map(name => nearness(text, name ?? '')));
  const placeGroup: OfferGroup = { title: 'Go to', offers: [
    { id: 'place', label: text, more: closed, blocked: closed, code: true, run: () => void look(props.open) },
    ...isPlace(text) ? [{ id: 'memory', label: 'Inspect mapped bytes there', more: closed, blocked: closed, run: () => void look(inspect) }] : [],
  ] };
  const functionGroup: RankedGroup = { title: 'Functions', near: Math.min(nearestOf(found.functions[0]?.name, found.functions[0]?.offset), nearestOf(found.functions[0]?.original)),
    offers: found.functions.map(fn => ({ ...row(`fn-${fn.offset}-${fn.name}`, fn.name, fn.offset, () => props.onSelectFunction(fn)), more: fn.original && 'Original name ' + quotedOriginal(fn.original) })) };
  const nameGroups = found.places.map(({ title, rows }): RankedGroup => ({ title, near: nearestOf(rows[0]?.name, rows[0]?.address),
    offers: rows.map(({ name, address: at }, i) => row(`${title}-${at}-${i}`, name, at, () => props.open({ address: at }))) }));
  const nearView = ({ title, alias }: View) => near([title, alias]);
  const shownViews = views.filter(view => viewMatches(text, view)).sort((a, b) => nearView(a) - nearView(b));
  const viewGroup: RankedGroup = { title: 'Views', near: Math.min(2, ...shownViews.map(nearView)),
    offers: shownViews.map(({ id: view, title, alias, digit }) => ({
      id: 'nav-' + view, label: title, note: digit ? keyText([ALT_KEY, String(digit)]) : alias, keys: !!digit, run: () => jump(() => props.onSelectView(view)),
    })) };
  // the menus list places too, which are in groups of their own here.
  const foundCommands = findCommandsNamed(menuCommands.filter(({ choice, menu, code }) => code !== 'all' && (!choice || menu !== 'View')), text);
  const commandGroup: RankedGroup = { title: 'Commands', near: near([foundCommands[0]?.label]),
    offers: foundCommands.map(({ menu, label, keys, hint, blocked, run }, i) => ({ id: `command-${i}-${menu}-${label}`, label, note: keys ?? hint ?? menu, keys: !!keys, more: blocked, blocked, run: () => work(run!) })) };
  const stringGroup: RankedGroup = { title: 'Strings', near: Math.max(3, nearestOf(found.strings[0]?.string, found.strings[0]?.vaddr)),
    offers: found.strings.map((text, i) => row(`str-${text.vaddr}-${i}`, text.string, text.vaddr!, () => props.onString(text.vaddr!))) };
  const recentGroup: RankedGroup = { title: 'Recent locations', near: 2,
    offers: recent.filter(({ name }) => name.toLowerCase().includes(text.toLowerCase())).slice(0, MOST_RECENT)
      .map(({ index, name, where }) => ({ id: 'recent-' + index, label: visibleText(name), note: where, code: true, run: () => jump(() => props.revisit(index)) })) };
  const placeOnTop = isPlace(text) && !(functionGroup.near === 0 && found.text === text);

  const groups: OfferGroup[] = !open ? []
    : command !== null ? [{ title: 'Run in the terminal', offers: command ? [{ id: 'run-command', label: command, more: failed ? closed : undefined, blocked: failed ? closed : undefined, code: true, run: () => finish(() => props.onRunCommand(command)) }] : [] }]
    : wantedHelp !== null ? [{ title: 'Rizin commands', rest: restOf(foundHelp.length), offers: foundHelp.slice(0, MAX_RESULTS).map(({ name, args, summary }) => ({
      id: 'help-' + name, label: name + (args ?? ''), more: summary, note: unproven.get(name)?.status, code: true, run: () => finish(() => props.onTypeCommand(args ? name + ' ' : name)),
    })) }]
    : line !== null ? (read?.readings ?? []).map(({ title, rows }) => ({ title, offers: rows.map(({ name, text: written }) => ({
      id: 'line-' + title + name, label: written, note: name, code: true, run: () => finish(() => void copyText(written)),
    })) }))
    : !text ? [
      recentGroup,
      { title: 'Bookmarks', offers: marks.map(({ name, address: at }, i) => row('Bookmarks-' + i, name, at, () => props.open({ address: at }))) },
      viewGroup,
    ]
    : [
      ...placeOnTop ? [placeGroup] : [],
      ...nearestFirst([functionGroup, ...nameGroups, viewGroup, commandGroup, recentGroup, stringGroup]),
      ...placeOnTop ? [] : [placeGroup],
      { title: 'Everything in this project', offers: [{ id: 'workspace', label: `Search the workspace for ${text}`, note: keyText(KEYS.workspace), keys: true, more: closed, blocked: closed, run: () => finish(() => props.onSearch(text)) }] },
    ];
  const shown = groups.filter(({ offers }) => offers.length);
  const offers = shown.flatMap(group => group.offers);
  const at = Math.max(offers.length ? 0 : -1, offers.findIndex(({ id }) => id === chosen));
  const described = foundHelp.find(({ name }) => offers[at]?.id === 'help-' + name);
  const mark = described && unproven.get(described.name);
  // the flags are read with the first letter, and a file that is still opening has no names yet.
  const complete = !searching && !(line && reading) || chosen !== null || shown[0]?.near === 0 && found.text === text
    || (failed || !closed) && (placeOnTop || !loading && found.text === text && found.lists === lists);

  const choose = (offer?: Offer) => { if (offer && offer.blocked === undefined) offer.run(); };
  const move = (next: number, turn = false) => {
    if (!offers.length) return;
    const to = turn ? (next + offers.length) % offers.length : Math.min(offers.length - 1, Math.max(0, next));
    setChosen(offers[to].id);
    list.current?.querySelector(`[data-index="${to}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  useEffect(() => {
    if (!entered || !complete) return;
    setEntered(false);
    choose(offers[at]);
  }, [entered, complete]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (composes(event.nativeEvent) || event.altKey) return;
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'Enter') openPalette();
      else return;
    } else if (event.key === 'ArrowDown') move(at + 1, true);
    else if (event.key === 'ArrowUp') move(at - 1, true);
    else if (event.key === 'PageDown') move(at + PAGE);
    else if (event.key === 'PageUp') move(at - PAGE);
    else if (event.key === 'Enter') {
      // a second press takes what is there.
      if (complete || entered) choose(offers[at]);
      else setEntered(true);
    } else if (event.key === 'Escape') finish(() => undefined);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  let index = -1;
  const busy = looking || entered;
  const place = rizin ? address64(address) ?? 'Invalid address' : 'Address or name';
  const note = wantedHelp === '' ? 'Type what the command does, such as rename or references.'
    : command === '' ? 'Type a Rizin command, such as pdf or iS. It runs in the terminal.'
    : line === '' ? 'Type a sum such as 0x10+4*2 or main+16, an instruction such as mov eax, 1, or bytes such as 90c3.'
    : line !== null ? closed ?? unread ?? (reading ? 'Reading…' : read?.problem ?? '')
    : searching && text.length < LEAST_TEXT ? 'Strings are searched from three characters on.' : !offers.length ? 'Nothing has this name.' : '';

  return (
    <div ref={box} role="search" aria-label="Go to" className={cn('relative flex min-w-0 max-sm:hidden sm:w-[clamp(200px,30vw,400px)]',
      open && 'max-sm:fixed max-sm:inset-x-0 max-sm:bottom-[var(--covered,0px)] max-sm:top-0 max-sm:z-50 max-sm:flex max-sm:flex-col max-sm:bg-raised')}
      onBlur={event => {
        // the window can lose the focus while the field keeps it.
        if (open && document.activeElement !== input.current && !box.current!.contains(event.relatedTarget)) closePalette();
      }}>
      <div className={cn('flex h-control min-w-0 flex-1 items-center gap-2 rounded border border-edge bg-sheet pl-2 pr-1 text-ink-3 focus-within:outline focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-ink',
        'max-sm:m-2 max-sm:flex-none')} onClick={() => { if (!rizin && !open) openPalette(); }}>
        <Search size={14} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
        <input ref={input} role="combobox" aria-label="Go to virtual address" aria-expanded={open} aria-controls={open ? id : undefined} aria-autocomplete="list"
          aria-activedescendant={open && offers.length ? `${id}-${at}` : undefined} aria-busy={busy} aria-describedby={id + '-hint'} disabled={!rizin && !open}
          className={cn('h-full min-w-0 bg-transparent font-mono text-xs text-ink outline-none disabled:pointer-events-none', open ? 'placeholder:text-ink-3' : 'placeholder:text-ink', open || !here ? 'flex-1' : 'flex-none')}
          style={open || !here ? undefined : { width: place.length + 'ch' }}
          autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="go"
          placeholder={place} value={query}
          onPointerDown={() => { if (!open) before.current = document.activeElement as HTMLElement | null; }}
          onClick={() => { if (!open) openPalette(); }}
          onChange={event => { if (!open) openPalette(event.target.value); else change(event.target.value); }} onKeyDown={onKeyDown} />
        <span id={id + '-hint'} hidden>An address or a name, or &gt; and a Rizin command. ? finds commands.</span>
        {!open && here && <span translate="no" className="min-w-0 flex-1 truncate font-mono text-xs" aria-hidden="true" title={here} onClick={() => input.current?.click()}>{here}</span>}
        {busy && <Busy className="mr-1 shrink-0" />}
        {!open && <Kbd aria-hidden="true" keys={KEYS.search} className="max-lg:hidden" />}
        {open
          ? <button type="button" aria-label="Close search" className="grid h-control w-control shrink-0 place-items-center rounded text-ink-2 hover:text-ink sm:hidden" onClick={() => finish(() => undefined)}><X size={16} strokeWidth={1.5} aria-hidden="true" /></button>
          : <button type="button" title={props.marked ? 'Remove bookmark' : 'Bookmark address'} aria-pressed={props.marked} disabled={!rizin}
            className="grid h-5 w-5 shrink-0 place-items-center rounded-sm hover:text-ink aria-pressed:text-ink" onClick={props.bookmark}>
            <Star size={14} strokeWidth={1.5} fill={props.marked ? 'currentColor' : 'none'} aria-hidden="true" />
          </button>}
      </div>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-1 flex max-h-[min(70vh,560px)] w-[min(600px,calc(100vw-16px))] flex-col rounded-lg border border-edge bg-raised text-ink shadow-md max-sm:static max-sm:mt-0 max-sm:max-h-none max-sm:min-h-0 max-sm:w-full max-sm:flex-1 max-sm:rounded-none max-sm:border-x-0 max-sm:border-b-0 max-sm:shadow-none"
          onMouseDown={event => { if (!(event.target as Element).closest('[role=region]')) event.preventDefault(); }}>
          {problem && <p role="alert" className="border-b border-rule px-3 py-2 text-danger">{problem}</p>}
          {/* safari keeps the first width of the rows when a scrollbar comes, and then part of each lies under it. */}
          <div ref={list} id={id} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-scroll overscroll-contain py-1">
            {shown.map(({ title, offers: rows, rest }, n) => (
              <div key={title} role="group" aria-labelledby={`${id}-group-${n}`}>
                <div id={`${id}-group-${n}`} className="px-3 pb-0.5 pt-2 text-xs text-ink-3">{title}</div>
                {rows.map(offer => {
                  const i = ++index;
                  return <Row key={offer.id} id={`${id}-${i}`} index={i} offer={offer} active={i === at} mark={() => setChosen(offer.id)} choose={() => choose(offer)} />;
                })}
                {rest && <p className="px-3 py-1 text-xs text-ink-3">{rest}</p>}
              </div>
            ))}
            {note && <p className="px-3 py-2 text-ink-2">{note}</p>}
          </div>
          {described && (described.description || described.details || mark || unreadMarks) && (
            <div role="region" aria-label={'Help for ' + described.name} tabIndex={0} className="max-h-40 overflow-y-auto border-t border-rule px-3 py-2 text-ink-2">
              {(mark || unreadMarks) && <p>{mark ? markText(described.name, mark) : unreadMarks}</p>}
              {described.description && <p className="whitespace-pre-wrap">{described.description}</p>}
              {described.details?.map(({ title, lines }, i) => (
                <Fragment key={i}>
                  <p className="mt-2 font-semibold text-ink">{title}</p>
                  {lines.map(({ text: example, comment }, j) => <p key={j}><span translate="no" className="font-mono text-xs text-ink">{example}</span> {comment}</p>)}
                </Fragment>
              ))}
            </div>
          )}
          {!text && <p className="flex flex-wrap gap-x-5 gap-y-1 border-t border-rule px-3 py-1.5 text-xs text-ink-3">
            <Hint sign="0x...">address</Hint><Hint sign="main+4">name</Hint><Hint sign="file:0x40">byte of the file</Hint><Hint sign="&gt;">run a command</Hint><Hint sign="=">calculate or assemble</Hint>{help && <Hint sign="?">find a command</Hint>}
          </p>}
        </div>
      )}
    </div>
  );
});

const Hint = ({ sign, children }: { sign: string; children: ReactNode }) =>
  <span><span className="font-mono text-ink-2">{sign}</span> {children}</span>;

function Row({ id, index, offer, active, mark, choose }: { id: string; index: number; offer: Offer; active: boolean; mark: () => void; choose: () => void }) {
  const { label, note, keys, more, code, blocked } = offer;
  return (
    <div id={id} role="option" data-value={offer.id} data-index={index} aria-selected={active} aria-disabled={blocked !== undefined || undefined} title={label.length > 40 ? label : undefined}
      className={cn('flex min-h-control cursor-default items-center gap-4 px-3', blocked !== undefined && 'text-ink-3', active && 'bg-ink text-sheet')}
      onPointerMove={() => { if (!active) mark(); }} onClick={choose}>
      <span className="min-w-0 flex-1">
        <span translate={code ? 'no' : undefined} className={cn('block truncate', code && 'font-mono text-xs leading-5')}>{label}</span>
        {more && <span className={cn('block truncate pb-1 text-xs', !active && 'text-ink-2')}>{more}</span>}
      </span>
      {note && <span translate="no" className={cn('max-w-[45%] shrink-0 truncate font-mono text-xs', !active && 'text-ink-3', keys && 'pointer-coarse:hidden')}>{note}</span>}
    </div>
  );
}
