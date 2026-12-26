import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useStore } from 'zustand';
import type { LineActions } from '@/components/shell/menus';
import { ContextMenu, type ContextMenuState, type MenuEntry } from '@/components/ui';
import { useCodeWindow, useHandedFocus, useKept, useMedia, useRowHeight } from '@/hooks';
import { copyText } from '@/lib/copy';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { jumpLanes } from '@/lib/rizin/jumpLanes';
import { leadsTo, rowAt, rowsByAddress } from '@/lib/rizin/listing';
import { originalsOf } from '@/lib/rizin/originals';
import { ARROWS, columnsFor, lineAt, listingRows, widestText, type Sources } from '@/lib/rizin/listingRows';
import { listingText, searchedText, type RowText } from '@/lib/rizin/listingText';
import { useRowActions } from '@/lib/rowActions';
import { SMALL } from '@/lib/screens';
import { draftAt, keepDraft, type Draft, type Drafts } from '@/lib/commentDrafts';
import { reasonOf } from '@/lib/reasons';
import { codeCommand, latinKey, opensBeside } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { formatAddressShort } from '@/lib/utils/format';
import { useSettingsStore } from '@/stores';
import type { RzDisasmLine, RzFunction } from '@/types/rizin';
import type { SourceLine } from '../../../mcp/src/sourceLines';
import { CommentField } from './CommentField';
import { copyEntries } from './copyEntries';
import { FindLine } from './FindLine';
import { highlightEntries } from './highlightEntries';
import { JumpArrows, JumpEdges } from './JumpArrows';
import { ListingLine } from './ListingLine';
import { codeStart, EDGE, notesStart, type ListingLook } from './listingLook';
import { useListingCursor } from './useListingCursor';
import { ownEvent, useRowInput } from './useRowInput';

export interface DisassemblyViewProps {
  lines: RzDisasmLine[];
  address: Address;
  // changes with every jump, also with one to the same address.
  jump: unknown;
  // by the address where they start.
  functions: ReadonlyMap<Address, RzFunction>;
  names: ReadonlyMap<Address, string>;
  strings: ReadonlyMap<Address, string>;
  highlights?: ReadonlyMap<Address, string>;
  // what can be done at an address, together with what its row adds.
  menu: (address: Address, line: LineActions) => MenuEntry[];
  // the listing stays, only the current address moves.
  onSelect: (address: Address, byKey: boolean) => void;
  onNavigate: (address: Address) => void;
  // opens a target on the other side of the split.
  onBeside: (address: Address) => void;
  besideTitle?: string;
  // refuses with the reason.
  onComment: (address: Address, text: string) => Promise<void>;
  // an empty colour removes the highlight.
  onHighlight: (address: Address, color: string) => void;
  onRead: (address: Address, length: number) => Promise<Uint8Array>;
  onXrefs: (address: Address) => void;
  onFlags: (address: Address) => void;
  // the name under which the tab keeps the search and the field of a comment.
  keepAs: string;
  drafts: Drafts;
  // the place of the search, and what it says when nothing matches.
  finder: HTMLElement | null;
  nowhere: string;
  // the rows are read again after a change.
  busy?: boolean;
  sourceLines?: Sources;
  onSource?: (at: SourceLine) => void;
}

// a listing that comes back stands where it was left.
const places = new WeakMap<RzDisasmLine[], { jump: unknown; top: number; height: number }>();
// rows that stay visible around the target of a jump.
const AROUND = 6;
// the least width of the field for a comment, in characters.
const FIELD = 64;


const same = (address: Address) => address;

export function DisassemblyView(props: DisassemblyViewProps) {
  const { lines: read, address, jump, functions, names, strings, highlights, onSelect, onNavigate, onBeside, besideTitle = 'Open in second pane', onComment, onHighlight, onRead, onXrefs, onFlags, keepAs, drafts, finder, nowhere, busy, sourceLines, onSource } = props;
  const showAddress = useSettingsStore(state => state.showLineNumbers);
  const showBytes = useSettingsStore(state => state.showBytes);
  const rowHeight = useRowHeight();
  const phone = useMedia(SMALL);
  const touch = useMedia('(pointer: coarse)');
  const id = useId();
  // the row whose comment is asked for. what was typed waits in the tab while another function or view is open.
  const [opened, setOpened] = useState<Address | null>(null);
  const typed = useStore(drafts);
  const [saving, setSaving] = useState(false);
  // a long function takes a while to read again, and until then the row shows what was saved.
  const [saved, setSaved] = useState<{ read: RzDisasmLine[]; at: Address; text: string } | null>(null);
  const lines = useMemo(() => saved?.read !== read ? read
    : read.map(line => line.offset === saved.at ? { ...line, comment: saved.text || undefined } : line), [read, saved]);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);

  const rows = useMemo(() => listingRows(lines, functions, sourceLines), [lines, functions, sourceLines]);
  const jumps = useMemo(() => jumpLanes(lines), [lines]);
  const known = useMemo(() => ({ names, strings, originals: originalsOf(functions) }), [names, strings, functions]);
  const total = rows.starts[lines.length];
  const { box, ruler, first, last, top, cursor, leave, comeBack, height, room, character, onScroll, scrollTo, reveal } = useCodeWindow(total, rowHeight);
  const columns = useMemo(() => columnsFor(lines, room - EDGE, { address: showAddress, bytes: showBytes, phone }), [lines, room, showAddress, showBytes, phone]);
  // long lines scroll sideways, all of them together.
  const widest = useMemo(() => widestText(lines, touch ? strings : null, known.originals), [lines, strings, touch, known]);
  const width = Math.max(room, codeStart(columns) + columns.mnemonic + widest + 1);
  // a search belongs to the function or the page where it was typed.
  const [search, setSearch] = useKept(keepAs + '/search', { start: lines[0].offset, text: '' });
  const query = search.start === lines[0].offset ? search.text : '';
  const term = query.toLowerCase();
  const withBytes = columns.bytes > 0;
  const texts = useMemo(() => {
    let made: string[] | undefined;
    return () => made ??= searchedText(lines, rows, known, withBytes);
  }, [lines, rows, known, withBytes]);
  const look = useMemo<ListingLook>(() => ({ id, known, columns, room, rowHeight, phone, term, touch }), [id, known, columns, room, rowHeight, phone, term, touch]);

  const lineOf = useCallback((place: Address) => rowAt(lines, place), [lines]);
  const { at, current, from, to, range, setRange, moveTo, tell } = useListingCursor(address, onSelect, { placeOf: same, addressOf: same, lineOf });
  const several = range !== null && from < to;
  // the address of the comment that is edited, and its row.
  const { editing, edited } = useMemo(() => {
    if (opened !== null && rowAt(lines, opened) >= 0) return { editing: opened, edited: rowAt(lines, opened) };
    for (const [place, { text, view }] of typed) {
      const edited = view === keepAs ? rowAt(lines, addressValue(place)!) : -1;
      if (edited >= 0 && text !== (lines[edited].comment ?? '')) return { editing: lines[edited].offset, edited };
    }
    return { editing: null, edited: -1 };
  }, [lines, opened, typed, keepAs]);
  const stored = lines[edited]?.comment ?? '';
  const text = editing === null ? '' : draftAt(typed, editing)?.text ?? stored;
  const go = (index: number, { extend = false, byKey = false } = {}) => {
    // a second line at the same address is no place of its own.
    while (byKey && index > current && index < lines.length - 1 && lines[index].offset === at) index++;
    const next = lines[index].offset;
    if (extend) setRange({ from: range?.from ?? at, to: next });
    else if (range) setRange(null);
    moveTo(next, byKey);
    if (byKey) reveal(rows.starts[index], rows.starts[index + 1]);
  };
  const showLine = (index: number) => {
    moveTo(lines[index].offset, true);
    if (range) setRange(null);
    reveal(rows.starts[index], rows.starts[index + 1], AROUND);
  };

  useLayoutEffect(() => { cursor.current = { from: rows.starts[current] ?? -1, to: rows.starts[current + 1] ?? -1 }; }, [cursor, rows, current]);

  // follows a jump, and keeps what is on screen in its place when the same listing is read again or its rest arrives.
  const followed = useRef<unknown>(null);
  const drawn = useRef({ lines, rows, rowHeight, current });
  useLayoutEffect(() => {
    const old = drawn.current;
    drawn.current = { lines, rows, rowHeight, current };
    if (followed.current === jump) {
      if (old.rows === rows && old.rowHeight === rowHeight || !old.lines.length) return;
      const y = (index: number) => (old.rows.starts[index] + old.rows.lead[index]) * old.rowHeight - top.current;
      const kept = old.current >= 0 && y(old.current) >= 0 && y(old.current) < height ? old.current : lineAt(old.rows, Math.floor(top.current / old.rowHeight));
      const now = rowAt(lines, old.lines[kept].offset);
      if (now >= 0) scrollTo((rows.starts[now] + rows.lead[now]) * rowHeight - y(kept));
    } else if (current >= 0) {
      const place = followed.current === null ? places.get(lines) : undefined;
      followed.current = jump;
      if (place && place.jump === jump) comeBack(place);
      else reveal(rows.starts[current], rows.starts[current + 1], AROUND);
    }
  }, [lines, rows, rowHeight, current, jump, height, top, scrollTo, comeBack, reveal]);
  useLayoutEffect(() => () => { places.set(lines, { jump: followed.current, ...leave() }); }, [lines, leave]);

  useHandedFocus(box);

  // a comment that is still open keeps its text and gets the focus instead.
  const edit = (index: number) => {
    const row = editing === null ? index : edited;
    if (editing === null) flushSync(() => setOpened(lines[index].offset));
    const field = box.current!.querySelector('textarea')!;
    // behind the text. safari before 26 gives the keyboard to a field whose selection is set, so not before it is asked for.
    if (field !== document.activeElement) field.setSelectionRange(field.value.length, field.value.length);
    field.focus({ preventScroll: true });
    box.current!.scrollLeft = 0;
    reveal(rows.starts[row], rows.starts[row + 1]);
  };
  // the field takes the focus along when it goes, unless something else has it by then.
  const closeEditor = (at: Address, draft: Draft | null = null) => {
    flushSync(() => {
      setOpened(open => open === at ? null : open);
      keepDraft(drafts, at, draft);
    });
    if (document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  };
  const [refused, setRefused] = useState<{ at: Address; reason: string } | null>(null);
  const newest = useRef(read);
  useLayoutEffect(() => { newest.current = read; }, [read]);
  const submitComment = async (at: Address, text: string) => {
    if (saving) return;
    setSaving(true);
    try {
      setRefused(null);
      await onComment(at, text);
      setSaved({ read: newest.current, at, text });
      closeEditor(at);
    } catch (error) {
      setRefused({ at, reason: reasonOf(error) });
    } finally {
      setSaving(false);
    }
  };

  const copy = (start: number, end: number, form: RowText) => {
    const named = new Map(lines.slice(start, end + 1).map((line, i) => [line, rows.above.get(start + i)]));
    void copyText(listingText([...named.keys()], form, line => {
      const { head, labels = [] } = named.get(line) ?? {};
      return [...head?.address != null && !head.continues ? [head.name] : [], ...labels];
    }, line => named.get(line)?.source?.text), start < end ? `${(end - start + 1).toLocaleString()} instructions` : undefined);
  };
  const copies = (start: number, end: number): MenuEntry[] => {
    const text = window.getSelection()?.toString();
    return [
      ...text ? [{ label: 'Selected text', run: () => void copyText(text) }] : [],
      ...copyEntries(lines.slice(start, end + 1), form => copy(start, end, form), onRead),
    ];
  };

  const entriesFor = (index: number, before?: Address): MenuEntry[] => {
    const line = lines[index];
    const [start, end] = several && index >= from && index <= to ? [from, to] : [index, index];
    return props.menu(line.offset, {
      targets: leadsTo(line).map(target => ({ to: target, name: names.get(target) })),
      follow: onNavigate,
      beside: phone ? undefined : { label: besideTitle, open: onBeside },
      comment: phone ? undefined : () => edit(index),
      highlight: highlightEntries(highlights?.get(line.offset), color => onHighlight(line.offset, color)),
      copy: { label: start < end ? `Copy ${(end - start + 1).toLocaleString()} instructions` : 'Copy instruction', items: () => copies(start, end) },
      select: before === undefined ? undefined
        : { label: `Select from ${formatAddressShort(before)} to here`, run: () => setRange({ from: before, to: line.offset }) },
    });
  };
  // a menu acts on its own row, which becomes the current one.
  const openMenu = (index: number, x: number, y: number) => {
    const before = current >= 0 && current !== index ? at : undefined;
    if (index !== current && (index < from || index > to)) go(index);
    setMenu({ x, y, label: formatAddressShort(lines[index].offset), entries: entriesFor(index, before), back: box.current });
  };
  const openMenuBelow = (index: number) => {
    const { left, top: edge } = box.current!.getBoundingClientRect();
    openMenu(index, left + codeStart(columns) * character, edge + rows.starts[index + 1] * rowHeight - top.current);
  };

  const act = (link: HTMLElement, index: number, beside: boolean) => {
    const { to: target, more, references, flags, source } = link.dataset;
    if (more !== undefined) openMenuBelow(index);
    else if (references !== undefined) onXrefs(lines[index].offset);
    else if (flags !== undefined) onFlags(lines[index].offset);
    else if (source !== undefined) onSource?.(rows.above.get(index)!.source!.at);
    else (beside ? onBeside : onNavigate)(addressValue(target)!);
  };
  const input = useRowInput({
    box, height, rowHeight, rows: total, rowOf: line => rows.starts[line], lineAt: row => lineAt(rows, row), lines: lines.length, current, several,
    go, tell, act, openMenu, openMenuBelow,
    select: (start, end) => {
      setRange({ from: lines[start].offset, to: lines[end].offset });
      moveTo(lines[end].offset, true);
    },
  });

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!lines.length || event.altKey || ownEvent(event) || input.step(event)) return;
    const { key } = event;
    const beside = opensBeside(event);
    const link = (event.target as HTMLElement).closest<HTMLElement>('[role=link]');
    const line: RzDisasmLine | undefined = lines[current];
    // every other key acts on the row that the page knows.
    if (!['Shift', 'Control', 'Meta'].includes(key)) flushSync(tell);
    if (key === 'Enter' && link) act(link, input.lineOf(link), beside);
    else if (key === 'Enter' && beside && line && leadsTo(line).length) onBeside(leadsTo(line)[0]);
    else if (key === 'Enter' && !beside && line?.jump !== undefined) onNavigate(line.jump);
    else if (beside && !event.shiftKey && latinKey(event) === 'a') setRange({ from: lines[0].offset, to: lines[lines.length - 1].offset });
    else if (beside && !event.shiftKey && latinKey(event) === 'c' && line && !window.getSelection()?.toString()) copy(from, to, 'rows');
    else if (key === 'Escape' && several) setRange(null);
    else if (line && !phone && codeCommand(event.nativeEvent, 'disasm') === 'comment') edit(current);
    else return;
    event.preventDefault();
  };

  // the bar below the listing of a phone.
  const latest = useRef(entriesFor);
  useLayoutEffect(() => { latest.current = entriesFor; });
  useRowActions(useMemo(() => phone && current >= 0 ? { label: formatAddressShort(lines[current].offset), entries: () => latest.current(current) } : null, [phone, lines, current]));

  const [firstLine, lastLine] = total && character ? [lineAt(rows, first), lineAt(rows, last - 1)] : [0, -1];
  const shown = Array.from({ length: lastLine - firstLine + 1 }, (_, i) => firstLine + i);
  // the current row is named by the grid, and a comment being typed keeps the keyboard focus.
  if (character) for (const kept of new Set([current, edited])) if (kept >= 0 && (kept < firstLine || kept > lastLine)) shown.push(kept);
  // the field for a comment stands behind its instruction, or in the next row when that one is too long.
  const fieldFor = (index: number) => {
    const start = notesStart(lines[index], look);
    const left = Math.max(0, Math.min(start, room - FIELD));
    const down = left === start ? 0 : index < lines.length - 1 ? 1 : -1;
    return { left, top: (rows.lead[index] + down) * rowHeight };
  };
  // of two rows at one address the first has it.
  const waits = (line: RzDisasmLine) => {
    const draft = draftAt(typed, line.offset)?.text;
    return draft === (line.comment ?? '') ? undefined : draft;
  };
  const arrows = columns.arrows && lastLine >= firstLine && { jumps, rows, rowHeight, current, left: (EDGE + columns.address) * character, width: Math.floor(ARROWS * character) };

  return (
    <div className="pane relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <span ref={ruler} aria-hidden="true" className="code invisible absolute">{'0'.repeat(100)}</span>
      <div ref={box} role="grid" translate="no" tabIndex={0} aria-label="Instructions" aria-busy={busy} aria-multiselectable="true" aria-rowcount={lines.length} aria-activedescendant={current < 0 ? undefined : id + current}
        data-scroll="" dir="ltr" className={cn('code min-h-0 flex-1 cursor-default overflow-auto overscroll-contain outline-none pointer-coarse:select-none', input.dragging && 'select-none')}
        {...input.handlers} onScroll={() => { input.cancel(); onScroll(); }} onKeyDown={onKeyDown} onBlur={tell}>
        <div role="presentation" className="relative min-w-full" style={{ height: total * rowHeight, width: width > room ? width + 'ch' : undefined }}>
          {arrows && <JumpEdges box={box} height={height} {...arrows} />}
          {shown.map(index => (
            <ListingLine key={rowsByAddress(lines).get(lines[index].offset) === index ? lines[index].offset : 'again ' + index} line={lines[index]} index={index} top={rows.starts[index]} height={rows.starts[index + 1] - rows.starts[index]}
              lead={rows.lead[index]} above={rows.above.get(index)} look={look} current={index === current} picked={several && index >= from && index <= to}
              color={highlights?.get(lines[index].offset)} editor={index === edited && editing !== null ? (
                <CommentField value={text} changed={text !== stored} saving={saving} problem={refused?.at === editing ? refused.reason : undefined} {...fieldFor(index)} room={room} rowHeight={rowHeight}
                  onChange={value => { setRefused(null); keepDraft(drafts, editing, { text: value, view: keepAs }); }} onSave={() => void submitComment(editing, text)}
                  onDiscard={() => closeEditor(editing)} onClose={() => closeEditor(editing, text === stored ? null : { text })} />
              ) : undefined} draft={index === edited ? undefined : waits(lines[index])} />
          ))}
          {arrows && <JumpArrows {...arrows} firstLine={firstLine} lastLine={lastLine} />}
        </div>
      </div>
      {finder && createPortal(<FindLine label="Search instructions" query={query} texts={texts} current={current} nowhere={nowhere} className="flex-1"
        onChange={text => setSearch({ start: lines[0].offset, text })} onShow={showLine}
        onLeave={() => { setSearch({ ...search, text: '' }); box.current!.focus({ preventScroll: true }); }} />, finder)}
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </div>
  );
}
