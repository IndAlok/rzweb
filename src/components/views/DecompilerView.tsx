import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { createStore, useStore } from 'zustand';
import { renamesEntry, type LineActions } from '@/components/shell/menus';
import { Button, ContextMenu, type ContextMenuState, type MenuEntry, type MenuItem } from '@/components/ui';
import { useCodeWindow, useEngineData, useMedia, useRowHeight, useWiderThan } from '@/hooks';
import { copyText } from '@/lib/copy';
import type { RizinInstance } from '@/lib/rizin';
import { addressValue, requireAddress, type Address } from '@/lib/rizin/analysisModel';
import { codeTokens, functionWords, labelLines, wordsOf, type CodeNames } from '@/lib/rizin/decompiled';
import { listingLine } from '@/lib/rizin/listing';
import { useRowActions } from '@/lib/rowActions';
import { SMALL } from '@/lib/screens';
import { findKey, latinKey, opensBeside } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { downloadBytes } from '@/lib/utils/download';
import { formatAddressShort } from '@/lib/utils/format';
import { tabState } from '@/lib/utils/tabState';
import { cutText, visibleLine, visibleText } from '@/lib/visibleText';
import { useSettingsStore } from '@/stores';
import { decompilerNames, listingEngines, type DecompilerChoice, type FunctionListing } from '../../../mcp/src/decompiler';
import { CodeLine, type CodeLook } from './CodeLine';
import { CodeProblem, NoCode } from './CodeProblem';
import { FindLine } from './FindLine';
import { HeadActions } from './HeadActions';
import { headLine } from './headLook';
import { EDGE } from './listingLook';
import { useListingCursor } from './useListingCursor';
import { ownEvent, useRowInput } from './useRowInput';
import { WaitingRows } from './WaitingRows';

interface DecompilerViewProps {
  rizin: RizinInstance;
  revision: number;
  address: Address;
  // changes with every jump, also with one to the same address.
  jump: unknown;
  // has a place of its own in the second pane.
  pinned?: boolean;
  names: ReadonlyMap<Address, string>;
  // what can be done at an address, together with what its line adds.
  menu: (address: Address, line: LineActions) => MenuEntry[];
  // the function stays, only the current address moves.
  onSelect: (address: Address, byKey: boolean) => void;
  // opens a function or a place here, and an instruction in the listing.
  onFollow: (address: Address) => void;
  onSeek: (address: Address) => void;
  onBeside: (address: Address) => void;
  // asks for the new name of a function or of data.
  onRename: (address: Address) => void;
  onRenameVariable: (start: Address, name: string) => void;
  besideTitle?: string;
}

interface ViewState {
  engine: DecompilerChoice;
  // the function that was searched.
  start?: Address;
  query: string;
  // where the lines stood when the view was left.
  place?: { target: string; jump: unknown; address: Address; top: number; height: number };
}

const create = () => createStore<ViewState>(() => ({ engine: 'auto', query: '' }));
const stateOf = tabState(create);
const pinnedStateOf = tabState(create);

// the head has room for its actions, or for the choice of the engine and the search.
const WIDE = 900;
const ROOM = 600;
// lines that stay visible around the target of a jump.
const AROUND = 6;
// a name of a megabyte would stop the page. the copy and the saved file have the whole line.
const LONGEST = 4000;
const NO_LINES: string[] = [];
const itself = (line: number) => line;
// letters of other scripts can be twice as wide.
const widthOf = (text: string) => text.replace(/[^ -\u02ff]/g, '  ').length;

export function DecompilerView({ rizin, revision, address, jump, pinned = false, names, menu, onSelect, onFollow, onSeek, onBeside, onRename, onRenameVariable, besideTitle = 'Open in second pane' }: DecompilerViewProps) {
  const store = useMemo(() => (pinned ? pinnedStateOf : stateOf)(rizin), [rizin, pinned]);
  const engine = useStore(store, state => state.engine);
  const [attempt, setAttempt] = useState(0);
  // the listing stays until the function of the next address is known.
  const [shown, setShown] = useState<{ start: Address; name?: string }>();
  const target = shown ? shown.start + ' ' + engine : '';
  const { value, error, loading } = useEngineData(rizin, target + ' ' + attempt, revision, rz => rz.getDecompilation(shown!.start, engine), !!shown);
  // the lines also stay until another engine has its own. a refresh that changes nothing leaves cursor and selection alone.
  const [held, hold] = useState<{ start: Address; result: FunctionListing }>();
  const result = held?.start === shown?.start ? held?.result : undefined;
  const same = value?.code === result?.code && value?.engine === result?.engine && value?.notice === result?.notice;
  if (value && !same) hold({ start: shown!.start, result: value });
  const addresses = useMemo(() => result?.addresses.map(at => at === null ? null : addressValue(at)) ?? [], [result]);
  const own = useMemo(() => new Set(addresses.filter(at => at !== null)), [addresses]);
  // a line of this function needs no question.
  const { value: owner, error: lost } = useEngineData(rizin, (shown && own.has(address) ? shown.start : address) + ' ' + attempt, revision, async (rz) => {
    const at = shown && own.has(address) ? shown.start : address;
    const found = await rz.describeFunction(at);
    return { start: addressValue(found?.address) ?? at, name: found?.record.name, variables: new Set(found?.variables.map(({ name }) => name)) };
  });
  if (owner && (owner.start !== shown?.start || owner.name !== shown.name)) setShown(owner);

  const lines = useMemo(() => result?.code ? result.code.split('\n').map(line => cutText(visibleLine(line.replace(/\t/g, '    ')), LONGEST)) : NO_LINES, [result]);
  const words = useMemo(() => functionWords(names), [names]);
  const code = useMemo<CodeNames>(() => ({ ...words, labels: labelLines(lines), places: new Set([...own, ...names.keys()]), assembly: result?.engine === 'pseudo' }), [words, lines, own, names, result]);
  const query = useStore(store, state => state.start === shown?.start ? state.query : '');
  const term = query.toLowerCase();
  const hits = useMemo(() => term ? lines.flatMap((line, i) => line.toLowerCase().includes(term) ? [i] : []) : [], [lines, term]);

  const rowHeight = useRowHeight();
  const phone = useMedia(SMALL);
  const margin = useSettingsStore(state => state.showLineNumbers) && !phone && own.size > 0;
  const id = useId();
  const [open, setOpen] = useState<ContextMenuState | null>(null);
  const { box, ruler, first, last, top, cursor, leave, comeBack, height, room, character, onScroll, scrollTo, reveal } = useCodeWindow(lines.length, rowHeight);
  const longest = useMemo(() => lines.reduce((most, line) => Math.max(most, widthOf(line)), 0), [lines]);
  const look = useMemo<CodeLook>(() => ({
    id, names: code, numbers: Math.max(3, String(lines.length).length), rowHeight, term,
    address: margin ? Math.max(8, ...[...own].slice(0, 1).map(at => formatAddressShort(at).length - 2)) + 2 : 0,
  }), [id, code, lines, own, margin, rowHeight, term]);
  const codeStart = EDGE + look.numbers + 2 + look.address;
  const width = codeStart + longest + 1;

  // the line of the address on the page. a decompiler without addresses has none.
  const home = useMemo(() => result ? listingLine(result.addresses, address) : -1, [result, address]);
  const { current, from, to, range, setRange, moveTo, tell } = useListingCursor(address, onSelect,
    { placeOf: () => home, addressOf: line => addresses[line] ?? null, lineOf: itself }, result);
  const several = range !== null && from < to;
  const go = (line: number, { extend = false, byKey = false } = {}) => {
    if (extend) setRange({ from: range?.from ?? Math.max(0, current), to: line });
    else if (range) setRange(null);
    moveTo(line, byKey);
    if (byKey) reveal(line, line + 1);
  };

  useLayoutEffect(() => { cursor.current = { from: current, to: current + 1 }; }, [cursor, current]);

  // follows a jump and the row that another view selected. a view that comes back stands where it was left.
  const followed = useRef<{ target: string; jump: unknown; home: number }>(undefined);
  useLayoutEffect(() => {
    if (!lines.length) return;
    const last = followed.current;
    followed.current = { target, jump, home };
    const place = last ? undefined : store.getState().place;
    if (place && place.target === target && place.jump === jump && place.address === address) comeBack(place);
    else if (last?.target !== target || last.jump !== jump || (last.home !== home && current === home)) {
      if (home >= 0) reveal(home, home + 1, AROUND);
      else if (last?.target !== target) scrollTo(0);
    }
  }, [lines, target, jump, home, current, address, store, scrollTo, comeBack, reveal]);
  const left = useRef({ target, jump, address });
  useLayoutEffect(() => { left.current = { target, jump, address }; });
  useLayoutEffect(() => () => { store.setState({ place: { ...left.current, ...leave() } }); }, [store, leave]);

  const field = useRef<HTMLInputElement>(null);
  const find = (line: number) => {
    moveTo(line, true);
    if (range) setRange(null);
    reveal(line, line + 1, AROUND);
  };
  const search = (text: string) => {
    store.setState({ start: shown?.start, query: text });
    const wanted = text.toLowerCase();
    // the next line from the cursor on, or the first one of all.
    const has = (line: string) => line.toLowerCase().includes(wanted);
    const from = Math.max(0, current);
    const next = wanted ? lines.findIndex((line, i) => i >= from && has(line)) : -1;
    const line = next >= 0 || !wanted ? next : lines.findIndex(has);
    if (line >= 0) find(line);
  };
  const turn = (direction: 1 | -1) => {
    if (!hits.length) return;
    const next = direction > 0 ? hits.find(line => line > current) ?? hits[0] : [...hits].reverse().find(line => line < current) ?? hits[hits.length - 1];
    find(next);
  };

  // functions open here, and what is no code of a function in the listing.
  const follow = (at: Address) => (code.places.has(at) ? onFollow : onSeek)(at);
  const act = (link: HTMLElement, _line: number, beside: boolean) => {
    const { to: at, line, open: instruction } = link.dataset;
    if (line !== undefined) go(Number(line), { byKey: true });
    else (beside ? onBeside : instruction === undefined ? follow : onSeek)(addressValue(at)!);
  };
  const copyLines = (start: number, end: number) => void copyText(result!.code.split('\n').slice(start, end + 1).join('\n'), start < end ? `${(end - start + 1).toLocaleString()} lines` : undefined);
  const targetsOf = (line: number) => [...new Set(codeTokens(lines[line], code).flatMap(({ to: at }) => at === undefined ? [] : [at]))];
  const renamesOf = (line: number): MenuItem[] => {
    const inLine = codeTokens(lines[line], code);
    const variables = owner && owner.start === shown?.start ? wordsOf(inLine).filter(word => owner.variables.has(word)) : [];
    // a jump inside the function leads to an instruction, which has no name here.
    const places = new Map(inLine.flatMap(({ to: at, kind, text }) => at !== undefined && (kind === 'call' || !own.has(at)) ? [[at, names.get(at) ?? text] as const] : []));
    return [
      ...[...places].map(([at, name]) => ({ label: visibleText(name), code: 'all' as const, hint: formatAddressShort(at), run: () => onRename(at) })),
      ...variables.map(name => ({ label: visibleText(name), code: 'all' as const, hint: 'variable', run: () => onRenameVariable(shown!.start, name) })),
    ];
  };
  const entriesFor = (line: number, before?: number): MenuEntry[] => {
    const at = addresses[line];
    const [start, end] = several && line >= from && line <= to ? [from, to] : [line, line];
    const copy: MenuItem = { label: end > start ? `Copy ${(end - start + 1).toLocaleString()} lines` : 'Copy line', run: () => copyLines(start, end) };
    const select = before === undefined ? undefined : { label: `Select from line ${before + 1} to here`, run: () => setRange({ from: before, to: line }) };
    const targets = targetsOf(line).map(to => ({ to, name: names.get(to) }));
    const renames = renamesOf(line);
    if (at === null) return [...targets.map(({ to, name }) => ({ label: 'Go to ' + formatAddressShort(to), code: 'hint' as const, hint: name, run: () => follow(to) })), ...renamesEntry(renames), copy, ...select ? [select] : []];
    return menu(at, {
      first: { label: 'Open instruction', keys: targets.length ? undefined : 'Enter', run: () => onSeek(at) },
      targets, follow, beside: phone ? undefined : { label: besideTitle, open: onBeside }, renames, copy, select,
    });
  };
  // a menu acts on its own line, which becomes the current one.
  const openMenu = (line: number, x: number, y: number) => {
    const before = current >= 0 && current !== line ? current : undefined;
    if (line !== current && (line < from || line > to)) go(line);
    const at = addresses[line];
    setOpen({ x, y, label: at === null ? 'Line ' + (line + 1) : formatAddressShort(at), entries: entriesFor(line, before), back: box.current });
  };
  const input = useRowInput({
    box, height, rowHeight, rows: lines.length, rowOf: itself, lineAt: itself, lines: lines.length, current, several, go, tell, act, openMenu,
    openMenuBelow: line => {
      const { left: edge, top: ceiling } = box.current!.getBoundingClientRect();
      openMenu(line, edge + codeStart * character, ceiling + (line + 1) * rowHeight - top.current);
    },
    select: (start, end) => {
      setRange({ from: start, to: end });
      moveTo(end, true);
    },
  });
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!lines.length || event.altKey || ownEvent(event) || input.step(event)) return;
    const { key } = event;
    const beside = opensBeside(event);
    const link = (event.target as HTMLElement).closest<HTMLElement>('[role=link]');
    if (!['Shift', 'Control', 'Meta'].includes(key)) flushSync(tell);
    if (key === 'Enter' && link) act(link, input.lineOf(link), beside);
    else if (key === 'Enter' && current >= 0) {
      // what the line leads to, or its instruction.
      const [leads = addresses[current]] = targetsOf(current);
      if (leads !== null) (beside ? onBeside : leads === addresses[current] ? onSeek : follow)(leads);
    } else if (beside && !event.shiftKey && latinKey(event) === 'a') setRange({ from: 0, to: lines.length - 1 });
    else if (beside && !event.shiftKey && latinKey(event) === 'c' && current >= 0 && !window.getSelection()?.toString()) copyLines(from, to);
    else if (key === 'Escape' && several) setRange(null);
    else return;
    event.preventDefault();
  };

  const latest = useRef(entriesFor);
  useLayoutEffect(() => { latest.current = entriesFor; });
  useRowActions(useMemo(() => {
    const at = addresses[current];
    return phone && at !== undefined ? { label: at === null ? 'Line ' + (current + 1) : formatAddressShort(at), entries: () => latest.current(current) } : null;
  }, [phone, addresses, current]));

  const head = useRef<HTMLDivElement>(null);
  const wide = useWiderThan(head, WIDE);
  const middle = useWiderThan(head, ROOM);
  const available = listingEngines(rizin.getCommandCatalog());
  const engines = (['auto', ...available, 'pseudo'] as const);
  // without a plugin there is only rizin's own listing, and the title of the view says so.
  const single = !available.length;
  const choose = (choice: DecompilerChoice) => store.setState({ engine: choice });
  const save = (content: string, suffix: string) =>
    downloadBytes(new TextEncoder().encode(content), 'function-' + requireAddress(shown!.start).slice(2) + '-' + result!.engine + suffix);
  const retry = () => setAttempt(count => count + 1);
  const actions: MenuItem[] = [
    ...lines.length ? [
      { label: 'Copy all', run: () => void copyText(result!.code, `${lines.length.toLocaleString()} lines`) },
      { label: 'Save text', run: () => save(result!.code, '.txt') },
      { label: 'Save JSON', hint: 'with addresses', run: () => save(JSON.stringify({ address: requireAddress(shown!.start), ...result }, null, 2), '.json') },
    ] : [],
    { label: 'Retry', run: retry },
  ];
  const problem = lost ?? error;
  const name = visibleText(shown?.name || requireAddress(shown?.start ?? address));
  const finder = lines.length > 0 && <FindLine field={field} query={query} hits={hits.length} hit={hits.indexOf(current)} onChange={search} onStep={turn}
    onLeave={() => { search(''); box.current!.focus({ preventScroll: true }); }}
    className={middle ? 'max-w-64 flex-[1_0_9rem] border-l border-rule' : 'h-[26px] shrink-0 border-b border-rule pointer-coarse:h-10'} />;

  const shownLines = character && lines.length ? Array.from({ length: Math.max(0, last - first) }, (_, i) => first + i) : [];
  if (character && current >= 0 && current < lines.length && (current < first || current >= last)) shownLines.push(current);
  return (
    <div className="flex h-full min-w-0 flex-col bg-sheet" onKeyDown={event => {
      if (!findKey(event) || !field.current) return;
      event.preventDefault();
      event.stopPropagation();
      field.current.select();
    }}>
      <div ref={head} data-head="" className={cn(headLine, 'pl-3')}>
        <span title={name} translate="no" className="min-w-0 truncate font-mono text-xs leading-[inherit]">{name}</span>
        <span className="ml-3 mr-auto shrink-0 pr-3 tabular-nums text-ink-3">
          <span role="status">{lines.length ? `${lines.length.toLocaleString()} ${lines.length === 1 ? 'line' : 'lines'}${single || middle && engine === result!.engine ? '' : ', ' + decompilerNames[result!.engine]}` : !problem && loading && 'Rendering function'}</span>
          {lines.length > 0 && loading && <span className="late">, updating</span>}
        </span>
        {middle && !single && <select aria-label="Listing engine" value={engine} className="shrink-0 bg-transparent px-2 text-ink-2 hover:bg-line hover:text-ink focus-visible:-outline-offset-2" onChange={event => choose(event.target.value as DecompilerChoice)}>
          {engines.map(id => <option key={id} value={id}>{decompilerNames[id]}</option>)}
        </select>}
        {middle && finder}
        <HeadActions wide={wide} actions={actions} first={middle || single ? [] : [
          { label: 'Listing engine', items: () => engines.map(id => ({ label: decompilerNames[id], choice: true, checked: id === engine, run: () => choose(id) })) }, null,
        ]} />
      </div>
      {!middle && finder}
      {problem && lines.length > 0 && <CodeProblem text={problem} onRetry={retry} />}
      {result?.notice && !(single && result.pseudo) && lines.length > 0 && <p className="shrink-0 border-b border-rule px-3 py-1 text-ink-2 [overflow-wrap:anywhere]">{result.notice}</p>}
      <div className="pane relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <span ref={ruler} aria-hidden="true" className="code invisible absolute">{'0'.repeat(100)}</span>
        <div ref={box} role="grid" translate="no" tabIndex={lines.length ? 0 : -1} aria-label="Function listing" aria-busy={loading} aria-multiselectable="true" aria-rowcount={lines.length} aria-activedescendant={current < 0 || current >= lines.length ? undefined : id + current}
          data-scroll="" dir="ltr" className={cn('code min-h-0 flex-1 cursor-default overflow-auto overscroll-contain outline-none pointer-coarse:select-none', input.dragging && 'select-none')}
          {...input.handlers} onScroll={() => { input.cancel(); onScroll(); }} onKeyDown={onKeyDown} onBlur={tell}>
          <div role="presentation" className="relative min-w-full" style={{ height: lines.length * rowHeight, width: lines.length && width > room ? width + 'ch' : undefined }}>
            {shownLines.map(line => <CodeLine key={line} text={lines[line]} index={line} address={addresses[line]} look={look}
              current={line === current} picked={several && line >= from && line <= to} marked={addresses[line] !== null && addresses[line] === addresses[home]} />)}
          </div>
        </div>
        {!lines.length && <div className="absolute inset-0 flex flex-col bg-sheet">
          {problem || (result && !loading) ? (
            <NoCode failed={!!problem} text={problem ?? 'No listing at this address. Select an analyzed function.'}>
              <Button size="sm" variant="outline" onClick={retry}>Retry</Button>
              <Button size="sm" variant="outline" onClick={() => onSeek(address)}>Open instruction</Button>
            </NoCode>
          ) : <WaitingRows />}
        </div>}
      </div>
      <ContextMenu menu={open} onClose={() => setOpen(null)} />
    </div>
  );
}
