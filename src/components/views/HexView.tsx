import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { Button, ContextMenu, contextMenuAt, type ContextMenuState, type MenuEntry } from '@/components/ui';
import { useKept, useMedia, useSteady, useWiderThan } from '@/hooks';
import { askText } from '@/lib/ask';
import { copyRange, rangeFormats, type RangeFormat } from '@/lib/copyRange';
import { ByteBlocks } from '@/lib/hex/blocks';
import { byteNames, type ByteNames, type NamedParts } from '@/lib/hex/names';
import { at, inside, moveTo, rangeOf, selecting, type ByteSelection } from '@/lib/hex/selection';
import { columnChoices, type HexPart } from '@/lib/hex/shape';
import { spansOf } from '@/lib/hex/spans';
import { bytesFrom, countText, hexOf, parseOffset, pastedHex, rangeText } from '@/lib/hex/text';
import { VALUE_BYTES } from '@/lib/hex/values';
import { runInTurns } from '@/lib/idle';
import { findIn } from '@/lib/panes';
import type { RizinInstance } from '@/lib/rizin';
import { PAGE_HITS } from '@/lib/rizin/fileSearch';
import { reasonOf } from '@/lib/rizin/library';
import { useRowActions } from '@/lib/rowActions';
import { SMALL } from '@/lib/screens';
import { codeCommand, composes, findKey, keyText, MOD_KEY } from '@/lib/shortcuts';
import { useShowBytes } from '@/lib/shownBytes';
import { toast } from '@/lib/toast';
import { useSettingsStore, useUIStore } from '@/stores';
import { ByteChanges } from './ByteChanges';
import { Checksums } from './Checksums';
import { ByteField } from './hex/ByteField';
import { ByteValues } from './hex/ByteValues';
import { PatternForm, ResizeForm } from './hex/EditForms';
import { removeBytes } from './hex/edits';
import { HexGrid, type HexGridHandle, type Picked } from './hex/HexGrid';
import { HexTools } from './hex/HexTools';
import { searchEntries } from './hex/searchEntries';
import { useByteMarks } from './hex/useByteMarks';
import { useByteSearch } from './hex/useByteSearch';
import { useNews } from './hex/useNews';
import { useToldRange } from './hex/useToldRange';
import { useTyping } from './hex/useTyping';

interface HexViewProps {
  rizin: RizinInstance;
  size: number;
  writeMode?: boolean;
  discard?: () => Promise<void>;
  // the byte that the second pane follows.
  linkedOffset?: number;
  // the page goes along with the cursor.
  onCursor?: (offset: number, byKey: boolean) => void;
  addressesOf: (offset: number) => string[];
  onCode?: (address: string) => void;
  named: NamedParts;
  bigEndian?: boolean;
  // the inspector of the frame shows the values, and what closes it.
  valuesBeside?: () => void;
}

const place = (offset: number) => '0x' + offset.toString(16);

export function HexView({ rizin, size, writeMode: writable = false, discard, linkedOffset, onCursor, addressesOf, onCode, named, bigEndian = false, valuesBeside }: HexViewProps) {
  const pane = linkedOffset == null ? 'main' : 'second';
  const kept = (name: string) => pane === 'main' ? 'hex:' + name : null;
  const { hexColumns, setHexColumns, hexText, setHexText } = useSettingsStore();
  const small = useMedia(SMALL);
  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<HexGridHandle>(null);
  const wide = useWiderThan(root, 640);

  const [wanted, setSelection] = useState(() => at(linkedOffset ?? rizin.hexCursor));
  const selection = inside(wanted, size);
  const { cursor, anchor } = selection;
  const { from, to } = rangeOf(selection);
  const latest = useRef(selection);
  latest.current = selection;
  // the parent can pin the displayed offset as soon as this render is visible.
  useLayoutEffect(() => { rizin[pane === 'main' ? 'hexCursor' : 'paneCursor'] = cursor; }, [cursor, rizin, pane]);
  useToldRange(rizin, from, to);
  const news = useNews(onCursor);
  const select = (next: ByteSelection, passing = false) => {
    latest.current = next;
    setSelection(next);
    news.say(next.cursor, passing);
  };

  // bytes can change from the terminal, a script or another view.
  const [revision, changed] = useReducer((count: number) => count + 1, 0);
  const [, arrived] = useReducer((count: number) => count + 1, 0);
  const [blocks] = useState(() => new ByteBlocks((offset, length) => rizin.readCompared(offset, length), size, arrived));
  const known = useRef({ size, revision });
  useEffect(() => rizin.onAnalysisChanged(changed), [rizin]);
  useEffect(() => {
    if (known.current.size !== size || known.current.revision !== revision) blocks.renew(size);
    known.current = { size, revision };
  }, [blocks, size, revision]);
  useEffect(() => {
    blocks.retry();
    return () => blocks.stop();
  }, [blocks]);

  // the page went to another byte, or once more to the same one.
  const hexJumps = useUIStore(state => state.hexJumps);
  const asked = pane === 'main' ? hexJumps : 0;
  const [jump, jumped] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    news.forget();
    setSelection(last => moveTo(last, linkedOffset ?? rizin.hexCursor));
    jumped();
  }, [asked, linkedOffset, rizin, news]);

  const [names, setNames] = useState<ByteNames>(() => new Map());
  useEffect(() => runInTurns(byteNames(named), setNames, true), [named]);

  const goTo = (offset: number) => {
    select(moveTo(latest.current, offset));
    jumped();
  };
  const search = useByteSearch(rizin, kept('search'), goTo);
  const { matches } = search;
  const found = useMemo(() => spansOf((matches?.offsets ?? []).map(offset => ({ from: offset, to: offset + matches!.length }))), [matches]);

  // on screen before the answer, and taken back when it is refused.
  const patch = async (offset: number, hex: string) => {
    const bytes = pastedHex(hex);
    if (bytes) blocks.put(offset, bytes);
    try {
      const result = await rizin.patchFile(offset, hex);
      if (!result.ok) throw new Error(result.error ?? 'Write failed');
    } catch (error) {
      blocks.renew(size);
      throw error;
    }
  };
  // the cursor goes on before the answer, so the next byte can be typed before this one is written.
  const write = async (offset: number, hex: string, next?: number) => {
    if (next !== undefined) select(moveTo(latest.current, next), true);
    try {
      await patch(offset, hex);
      return true;
    } catch (error) {
      if (next !== undefined && latest.current.cursor === next) select(moveTo(latest.current, offset), true);
      toast.error(`Byte at ${place(offset)} not changed`, { description: reasonOf(error) });
      return false;
    }
  };
  const { typing, ...typed } = useTyping({ writable, size, write });
  // where the last press was, which is where typing writes.
  const [part, setPart] = useState<HexPart>('bytes');
  const locked = writable ? undefined : 'Unlock editing first.';
  const edit = (run: () => void) => { if (locked) toast.info(locked); else run(); };
  const open = (offset: number, where: HexPart, text = '') => edit(() => {
    if (blocks.piece(offset, offset + 1)) typed.open(offset, where, text);
  });

  const paste = async (text: string, asText: boolean) => {
    const bytes = asText ? new TextEncoder().encode(text) : bytesFrom(text);
    if (!bytes.length) return;
    const start = from;
    if (start + bytes.length > size) throw new Error(`${countText(bytes.length)} do not fit before the end of the file.`);
    select(selecting(start, start + bytes.length));
    jumped();
    try {
      await patch(start, hexOf(bytes));
    } catch (error) {
      select(at(start));
      throw error;
    }
  };

  const showAgain = () => {
    typed.cancel();
    select(at(Math.min(latest.current.cursor, rizin.imageSize - 1)));
    jumped();
  };
  const replay = async (direction: 'undo' | 'redo') => {
    try {
      const { offset } = await rizin.replayEdit(direction);
      select(at(Math.min(offset, rizin.imageSize - 1)));
      jumped();
    } catch (error) { toast.error(reasonOf(error)); }
  };
  const remove = async () => {
    if (!await removeBytes(rizin, size, from, to)) return;
    select(at(Math.min(from, rizin.imageSize - 1)));
    jumped();
  };

  // one form at a time, below the tools.
  const [form, setForm] = useState<'resize' | 'fill' | 'insert' | null>(null);
  const [sums, setSums] = useState(false);
  const closeForm = () => {
    setForm(null);
    grid.current?.focus();
  };
  const [showChanges, setShowChanges] = useKept(kept('changes'), false);
  const [showValues, setShowValues] = useKept(kept('values'), false);
  const toggleValues = () => {
    valuesBeside?.();
    setShowValues(!valuesBeside && !showValues);
  };

  const addresses = useMemo(() => addressesOf(cursor), [addressesOf, cursor]);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const range = { length: to - from, name: 'range-' + from.toString(16), read: async () => blocks.piece(from, to)?.bytes ?? rizin.readFileSlice(from, to - from), save: () => rizin.exportRange(from, to - from) };
  const copy = (format: RangeFormat) => void copyRange(range, format);
  const goToOffset = async () => {
    await askText('Go to offset', {
      accept: 'Go', value: place(cursor), code: true, label: 'Offset in the file', hint: `Up to ${place(size - 1)}. +0x10 and -16 step from here.`,
      take: text => {
        const offset = parseOffset(text, cursor, size);
        if (offset === null) throw new Error(`Enter an offset from 0 to ${place(size - 1)}.`);
        goTo(offset);
      },
    });
  };

  const many = to - from > 1;
  const goToCode: MenuEntry[] = !onCode ? [] : addresses.length > 1
    ? [{ label: 'Code at', items: () => addresses.map(address => ({ label: address, run: () => onCode(address) })) }]
    : [{ label: addresses.length ? 'Code at ' + addresses[0] : 'Go to code', run: () => onCode(addresses[0]), blocked: addresses.length ? undefined : 'Not mapped' }];
  const copyHex = { label: 'Copy hex', run: () => copy('hex'), keys: keyText([MOD_KEY, 'C']), hint: countText(to - from) };
  const mark = { label: anchor === null ? 'Start selection' : 'Clear selection', run: () => select({ cursor, anchor: anchor === null ? cursor : null, held: anchor === null }, true) };
  const selectionEntries = (): MenuEntry[] => [
    { label: 'Copy or save range', items: () => rangeFormats.map(([format, label]) => ({ label, run: () => copy(format) })) },
    mark,
    { label: 'Checksums', run: () => setSums(true) },
    { label: 'Select all', run: () => select({ cursor: size - 1, anchor: 0, held: false }, true), keys: keyText([MOD_KEY, 'A']) },
  ];
  const editEntries = (): MenuEntry[] => [
    { label: 'Edit byte', run: () => open(cursor, 'bytes'), keys: part === 'bytes' ? 'Enter' : 'Shift+Enter', blocked: locked },
    { label: 'Edit text', run: () => open(cursor, 'text'), keys: part === 'text' ? 'Enter' : 'Shift+Enter', blocked: locked },
    { label: 'Paste bytes', run: () => void askText('Paste bytes at ' + place(from), { accept: 'Paste', lines: true, code: true, label: 'Bytes or text', hint: 'Hex digits become bytes, anything else is taken as UTF-8 text.', take: text => paste(text, false) }), blocked: locked, keys: keyText([MOD_KEY, 'V']) },
    { label: 'Fill range', run: () => setForm('fill'), blocked: locked ?? (many ? undefined : 'Select more than one byte.') },
    { label: 'Insert bytes', run: () => setForm('insert'), blocked: locked, keys: 'Insert' },
    { label: many ? 'Remove bytes' : 'Remove byte', run: () => void remove(), blocked: locked, keys: 'Delete' },
    { label: 'Undo', run: () => void replay('undo'), blocked: locked ?? (rizin.edits.undo ? undefined : 'There is no byte edit to undo.'), keys: keyText([MOD_KEY, 'Z']) },
    { label: 'Redo', run: () => void replay('redo'), blocked: locked ?? (rizin.edits.redo ? undefined : 'There is no byte edit to redo.'), keys: keyText(['Shift', MOD_KEY, 'Z']) },
  ];
  const shownText = hexText ?? !small;
  const entries = (): MenuEntry[] => [
    ...wide ? [] : searchEntries(search),
    ...[
      { label: 'Go to offset', run: () => void goToOffset(), keys: keyText([MOD_KEY, 'G']) },
      { label: 'Jump to start', run: () => goTo(0), keys: keyText([MOD_KEY, 'Home']) },
      { label: 'Jump to end', run: () => goTo(size - 1), keys: keyText([MOD_KEY, 'End']) },
      null,
      ...selectionEntries(),
      null,
      ...editEntries(),
      // the keyboard goes on in the bytes.
    ].map(entry => entry?.run ? { ...entry, run: () => { grid.current?.focus(); entry.run!(); } } : entry),
    { label: 'Resize', hint: countText(size), run: () => setForm(form === 'resize' ? null : 'resize'), checked: form === 'resize' && writable, blocked: locked },
    { label: 'Changes', run: () => setShowChanges(!showChanges), checked: showChanges },
    null,
    { label: 'Search alignment', hint: String(search.query.alignment), items: () => [1, 2, 4, 8, 16].map(alignment =>
      ({ label: 'Align ' + alignment, run: () => search.act.change({ alignment }), checked: alignment === search.query.alignment, choice: true })) },
    { label: 'Reverse', run: () => search.act.change({ reverse: !search.query.reverse }), checked: search.query.reverse },
    ...matches?.offsets.length ? [
      ...matches.count > PAGE_HITS ? [
        { label: 'Prev page', run: () => void search.act.find(matches.page - 1), blocked: matches.page ? undefined : 'This is the first page.' },
        { label: 'Next page', run: () => void search.act.find(matches.page + 1), blocked: (matches.page + 1) * PAGE_HITS < matches.count ? undefined : 'This is the last page.' },
      ] : [],
      { label: 'Export page', run: search.act.save },
    ] : [],
    null,
    { label: 'Columns', hint: hexColumns ? String(hexColumns) : 'by width', items: () => ([0, ...columnChoices] as const).map(columns =>
      ({ label: columns ? String(columns) : 'By the width', run: () => setHexColumns(columns), checked: columns === hexColumns, choice: true })) },
    { label: 'Text column', run: () => setHexText(!shownText), checked: shownText },
    { label: 'Data inspector', run: toggleValues, checked: showValues || !!valuesBeside },
  ];

  const on = useSteady({
    pick: (offset: number, { extend, passing, part: chosen }: Picked) => {
      select(moveTo(latest.current, offset, extend), passing);
      if (chosen) setPart(chosen);
    },
    range: (next: ByteSelection, { passing, part: chosen }: Picked) => {
      select(next, passing);
      if (chosen) setPart(chosen);
    },
    open: (offset: number, where: HexPart) => open(offset, where),
    menu: (event: MouseEvent<HTMLDivElement>, cell: Element | null) => {
      const box = cell?.getBoundingClientRect();
      setMenu({ ...contextMenuAt(event, rangeText(from, to), [...goToCode, copyHex, ...selectionEntries(), null, ...editEntries()]), ...box && { x: box.left, y: box.bottom } });
    },
    // the bar of a small screen shows the first three.
    row: (): MenuEntry[] => [
      { ...copyHex, label: many ? 'Copy ' + countText(to - from) : 'Copy byte' },
      ...!onCode ? [] : [{ label: 'Go to code', run: () => onCode(addresses[0]), blocked: addresses.length ? undefined : 'Not mapped' }],
      mark, null, ...addresses.length > 1 ? goToCode : [], ...selectionEntries().filter(entry => entry !== mark), null, ...editEntries(),
    ],
    write: (offset: number, bytes: Uint8Array) => write(offset, hexOf(bytes)),
    entries, goTo, values: toggleValues, again: showAgain,
    key: (event: KeyboardEvent<HTMLDivElement>) => {
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (event.ctrlKey || event.metaKey) {
        if (key === 'a') select({ cursor: size - 1, anchor: 0, held: false }, true);
        else if (key === 'c') copy(part === 'text' ? 'utf8' : 'hex');
        else if (key === 'g') void goToOffset();
        else if (writable && key === 'z') void replay(event.shiftKey ? 'redo' : 'undo');
        else if (writable && key === 'y') void replay('redo');
        else return;
      } else if (key === 'Enter') open(cursor, event.shiftKey === (part === 'bytes') ? 'text' : 'bytes');
      else if (key === 'Escape' && anchor !== null) select(at(cursor), true);
      else if (key === 'Insert') edit(() => setForm('insert'));
      else if (key === 'Delete') edit(() => void remove());
      else if (writable && !composes(event.nativeEvent) && (part === 'text' ? event.key.length === 1 : /^[0-9a-f]$/.test(key))) open(cursor, part, event.key);
      else if (locked && (part === 'text' ? event.key.length === 1 : /^[0-9a-f]$/.test(key)) && !codeCommand(event.nativeEvent, 'hex')) toast.info(locked);
      else return;
      event.preventDefault();
    },
  });
  useRowActions(useMemo(() => small && pane === 'main' ? { label: rangeText(from, to), entries: on.row, anchored: anchor !== null, addresses, writable } : null,
    [small, pane, from, to, anchor, addresses, writable, on]));

  useEffect(() => blocks.hold(cursor, cursor + VALUE_BYTES), [blocks, cursor]);
  const ahead = blocks.piece(cursor, Math.min(cursor + VALUE_BYTES, size))?.bytes ?? null;
  const marks = useByteMarks(rizin, revision, named, ahead !== null);
  // the same bytes stay the same array, so that nothing around the view renders for an answer that changed nothing.
  const values = useMemo(() => ahead && ahead.slice(), [cursor, ahead && hexOf(ahead)]); // eslint-disable-line react-hooks/exhaustive-deps
  useShowBytes(pane, useMemo(() => ({ cursor, from, to, size, bytes: values, big: bigEndian, addresses, open: onCode, write: writable ? on.write : null }),
    [cursor, from, to, size, values, bigEndian, addresses, onCode, writable, on]));

  // the same element as below, because its width is watched. an engine that closes has no bytes either.
  if (size <= 0) return <div ref={root} className="h-full bg-sheet p-3 text-ink-2">This file has no bytes.</div>;
  return (
    <div ref={root} className="flex h-full min-w-0 flex-col bg-sheet"
      onBlur={news.flush} onPaste={(event: ClipboardEvent) => {
        if ((event.target as Element).closest('input, textarea')) return;
        event.preventDefault();
        const text = event.clipboardData.getData('text/plain');
        edit(() => void paste(text, part === 'text').catch(error => toast.error('Bytes not pasted', { description: reasonOf(error) })));
      }} onKeyDown={event => {
        // the page finds only the search of the main view.
        if (!findKey(event) || !findIn(event.currentTarget)) return;
        event.preventDefault();
        event.stopPropagation();
      }}>
      <HexTools search={search} size={size} wide={wide} more={on.entries} values={showValues || !!valuesBeside} onValues={on.values} />
      {writable && form === 'resize' && <ResizeForm rizin={rizin} size={size} close={closeForm} done={showAgain} />}
      {writable && (form === 'fill' || form === 'insert') && <PatternForm key={form} kind={form} rizin={rizin} size={size} from={from} to={to} close={closeForm} done={(start, end) => {
        select(selecting(start, end));
        jumped();
      }} />}
      {showChanges && <ByteChanges rizin={rizin} seek={on.goTo} revision={revision} editable={writable} onReset={on.again} discard={discard} />}
      <div className={wide ? 'flex min-h-0 flex-1' : 'flex min-h-0 flex-1 flex-col'}>
        <div className="relative min-h-0 min-w-0 flex-1">
          <HexGrid ref={grid} size={size} columns={hexColumns} text={hexText ?? (small ? 'spare' : true)} selection={selection} jump={jump} blocks={blocks}
            names={names} found={found} marks={marks} writable={writable} onPick={on.pick} onRange={on.range} onOpen={on.open} onKey={on.key} onMenu={on.menu}
            field={typing && { at: typing.at, part: typing.part, content: <ByteField typing={typing} {...typed} leave={() => grid.current?.focus()} /> }} />
          {blocks.failure !== null && !rizin.closed && (
            <div role="alert" className="absolute inset-x-0 top-[var(--row)] flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule bg-sheet px-3 py-2">
              <span className="font-semibold">Bytes not loaded</span><span className="text-ink-2">{blocks.failure}</span>
              <Button variant="outline" size="sm" onClick={() => blocks.retry()}>Try again</Button>
            </div>
          )}
        </div>
        {showValues && !valuesBeside && <ByteValues pane={pane} below={!wide} />}
      </div>
      {sums && <Checksums rizin={rizin} revision={revision} from={from} to={to} size={size} close={() => setSums(false)} />}
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </div>
  );
}
