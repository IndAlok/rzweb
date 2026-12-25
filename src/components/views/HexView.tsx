import { bytePattern, PAGE_HITS, textEncodings, type TextEncoding } from '@/lib/rizin/fileSearch';
import { ByteChanges } from './ByteChanges';
import { CopyRange } from './CopyRange';
import { bytesAround, stepCursor } from './byteCursor';
import { downloadBytes } from '@/lib/utils/download';
import { useState, useMemo, useCallback, useId, useRef, useEffect, useLayoutEffect } from 'react';
import { useReading } from '@/hooks';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { useSettingsStore, useUIStore } from '@/stores';
import { composes } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { formatAddress, formatPosition } from '@/lib/utils/format';
import type { RizinInstance } from '@/lib/rizin';
import { Input } from '@/components/ui';
import { Search, ArrowUp, ArrowDown, ChevronDown, ChevronUp, Pencil, Binary } from 'lucide-react';

interface HexViewProps {
  rizin: RizinInstance;
  baseAddress: number;
  totalSize: number;
  className?: string;
  writeMode?: boolean;
  discard?: () => Promise<void>;
  // the byte that the second pane follows.
  linkedOffset?: number;
  // the page goes along with the cursor.
  onCursor?: (offset: number, byKey: boolean) => void;
  addressesOf?: (offset: number) => string[];
  onCode?: (address: string) => void;
}

interface MemWindow {
  start: number;
  length: number;
  bytes: Uint8Array;
  revision: number;
}

interface ByteEdit {
  addr: number;
  value: string;
}

const ROW_HEIGHT = 22;
const OVERSCAN = 10;

const EMPTY = new Uint8Array(0);
const EMPTY_WINDOW: MemWindow = { start: 0, length: 0, bytes: EMPTY, revision: -1 };

type SearchType = 'hex' | 'string' | 'int' | 'float';

export function HexView({ rizin, baseAddress, totalSize, className, writeMode = false, discard, linkedOffset, onCursor, addressesOf, onCode }: HexViewProps) {
  const { hexBytesPerRow } = useSettingsStore();
  const hexJumps = useUIStore((s) => s.hexJumps);
  const [resize, setResize] = useState(false);
  const [newSize, setNewSize] = useState('');
  const [fillByte, setFillByte] = useState('00');
  const [resizing, setResizing] = useState(false);
  const [showChanges, setShowChanges] = useState(false);
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState<number | null>(null);
  const [cursor, setCursor] = useState(linkedOffset ?? rizin.hexCursor);
  const places = addressesOf?.(cursor) ?? [];
  const pane = linkedOffset == null ? 'hexCursor' : 'paneCursor';
  // The parent can pin the displayed offset as soon as this render is visible.
  useLayoutEffect(() => { rizin[pane] = cursor; }, [cursor, rizin, pane]);
  const containerRef = useRef<HTMLDivElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);
  const editRef = useRef<ByteEdit | null>(null);
  // a range started with shift ends at the next plain move. one from the button stays.
  const shiftRef = useRef(false);
  const cellId = useId();
  // the exact position. the scrollbar of a large file only holds a rounded one.
  const scrollTopRef = useRef(0);
  const fetchSeqRef = useRef(0);
  const searchSeqRef = useRef(0);
  const [editing, setEditing] = useState<ByteEdit | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [containerHeight, setContainerHeight] = useState(600);
  const [memWindow, setMemWindow] = useState<MemWindow>(EMPTY_WINDOW);
  const searchAbort = useRef<AbortController | null>(null);
  const [alignment, setAlignment] = useState(1);
  const [reverse, setReverse] = useState(false);
  const [searchPage, setSearchPage] = useState(0);
  const [count, setCount] = useState(0);
  useEffect(() => () => searchAbort.current?.abort(), []);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchType, setSearchType] = useState<SearchType>('string');
  const [caseInsensitive, setCaseInsensitive] = useState(false);
  const [encoding, setEncoding] = useState<TextEncoding>('ascii');
  const [intWidth, setIntWidth] = useState<1 | 2 | 4 | 8>(4);
  const [floatWidth, setFloatWidth] = useState<32 | 64>(32);
  const [bigEndian, setBigEndian] = useState(false);
  const [searchResults, setSearchResults] = useState<number[]>([]);
  const [searchHitLen, setSearchHitLen] = useState(1);
  const [currentSearchIndex, setCurrentSearchIndex] = useState(0);
  const [searching, setSearching] = useState(false);
  const reading = useReading(rizin);
  const [hasSearched, setHasSearched] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
  const [inspectorBE, setInspectorBE] = useState(false);

  const bpr = hexBytesPerRow;
  const totalRows = Math.ceil(totalSize / bpr);
  // Keep the physical scrollbar below browser layout limits.
  const logicalHeight = totalRows * ROW_HEIGHT;
  const totalHeight = Math.min(logicalHeight, 8_000_000);
  const scale = totalHeight > containerHeight
    ? (logicalHeight - containerHeight) / (totalHeight - containerHeight)
    : 1;
  const addrBits = baseAddress + totalSize > 0xffffffff ? 64 : 32;
  const addrColClass = addrBits === 64 ? 'w-36' : 'w-20';

  const startRow = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endRow = Math.min(totalRows, Math.ceil((scrollTop + containerHeight) / ROW_HEIGHT) + OVERSCAN);
  const visibleRowCount = endRow - startRow;

  // bytes can change from the terminal, a script or another view.
  useEffect(() => rizin.onAnalysisChanged(() => setRevision((v) => v + 1)), [rizin]);

  // Drop any stale window when the binary or its mapped span changes.
  useEffect(() => {
    setMemWindow(EMPTY_WINDOW);
  }, [rizin, baseAddress, totalSize]);

  useEffect(() => {
    if (totalSize <= 0) return;

    const viewStartByte = startRow * bpr;
    const viewEndByte = Math.min(endRow * bpr, totalSize);
    const viewStartAddr = baseAddress + viewStartByte;
    const viewEndAddr = baseAddress + viewEndByte;

    const covered =
      memWindow.revision === revision &&
      memWindow.length > 0 &&
      memWindow.start <= viewStartAddr &&
      viewEndAddr <= memWindow.start + memWindow.length;
    if (covered) return;

    const { start: startByte, length } = bytesAround(viewStartByte, viewEndByte, totalSize, bpr);
    const startAddr = baseAddress + startByte;

    const seq = ++fetchSeqRef.current;
    rizin
      .readFileSlice(startAddr, length)
      .then((bytes) => {
        if (seq !== fetchSeqRef.current) return;
        setMemWindow({ start: startAddr, length, bytes, revision });
      })
      .catch((error) => {
        if (seq !== fetchSeqRef.current || rizin.closed) return;
        toast.error('Bytes not loaded', { id: 'hex-bytes', description: error instanceof Error ? error.message : String(error) });
      });
  }, [rizin, baseAddress, totalSize, bpr, startRow, endRow, memWindow, revision]);

  const visibleRows = useMemo(() => {
    const rows: Array<{ index: number; offset: number; bytes: (number | null)[] }> = [];
    for (let row = startRow; row < endRow; row++) {
      const rowStartByte = row * bpr;
      const addr = baseAddress + rowStartByte;
      const count = Math.min(bpr, totalSize - rowStartByte);
      const bytes: (number | null)[] = [];
      for (let i = 0; i < count; i++) {
        const idx = addr + i - memWindow.start;
        bytes.push(idx >= 0 && idx < memWindow.bytes.length ? memWindow.bytes[idx] : null);
      }
      rows.push({ index: row, offset: addr, bytes });
    }
    return rows;
  }, [startRow, endRow, bpr, baseAddress, totalSize, memWindow]);

  const highlightSet = useMemo(() => {
    const set = new Set<number>();
    const span = Math.max(1, searchHitLen);
    if (searchResults.length * span <= 20000) {
      for (const r of searchResults) for (let i = 0; i < span; i++) set.add(r + i);
    } else {
      for (const r of searchResults) set.add(r);
    }
    return set;
  }, [searchResults, searchHitLen]);

  // Interpret the bytes at the cursor as the common scalar types.
  const inspector = useMemo(() => {
    const offset = cursor - memWindow.start;
    if (!showInspector || offset < 0 || offset >= memWindow.bytes.length) return null;
    const slice = memWindow.bytes.subarray(offset, offset + 8);
    const n = slice.length;
    const buf = new Uint8Array(8);
    buf.set(slice);
    const dv = new DataView(buf.buffer);
    const le = !inspectorBE;
    const fmtFloat = (v: number) => (Number.isFinite(v) ? (Object.is(v, -0) ? '0' : Number(v.toPrecision(7)).toString()) : String(v));
    const rows: Array<{ label: string; value: string }> = [
      { label: 'int8', value: n >= 1 ? String(dv.getInt8(0)) : '—' },
      { label: 'uint8', value: n >= 1 ? String(dv.getUint8(0)) : '—' },
      { label: 'int16', value: n >= 2 ? String(dv.getInt16(0, le)) : '—' },
      { label: 'uint16', value: n >= 2 ? String(dv.getUint16(0, le)) : '—' },
      { label: 'int32', value: n >= 4 ? String(dv.getInt32(0, le)) : '—' },
      { label: 'uint32', value: n >= 4 ? String(dv.getUint32(0, le)) : '—' },
      { label: 'int64', value: n >= 8 ? dv.getBigInt64(0, le).toString() : '—' },
      { label: 'uint64', value: n >= 8 ? dv.getBigUint64(0, le).toString() : '—' },
      { label: 'float32', value: n >= 4 ? fmtFloat(dv.getFloat32(0, le)) : '—' },
      { label: 'float64', value: n >= 8 ? fmtFloat(dv.getFloat64(0, le)) : '—' },
      { label: 'char', value: n >= 1 && slice[0] >= 0x20 && slice[0] <= 0x7e ? `'${String.fromCharCode(slice[0])}'` : '—' },
      { label: 'binary', value: n >= 1 ? slice[0].toString(2).padStart(8, '0') : '—' },
    ];
    return rows;
  }, [showInspector, inspectorBE, cursor, memWindow]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerHeight(entry.contentRect.height);
      }
    });

    observer.observe(container);
    setContainerHeight(container.clientHeight);

    return () => observer.disconnect();
  }, []);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const top = e.currentTarget.scrollTop * scale;
    if (Math.abs(top - scrollTopRef.current) < scale) return;
    scrollTopRef.current = top;
    setScrollTop(top);
  }, [scale]);

  const scrollTo = useCallback((top: number) => {
    const next = Math.max(0, Math.min(top, logicalHeight - containerHeight));
    scrollTopRef.current = next;
    setScrollTop(next);
    if (containerRef.current) containerRef.current.scrollTop = next / scale;
  }, [containerHeight, logicalHeight, scale]);

  useLayoutEffect(() => {
    if (containerRef.current) containerRef.current.scrollTop = scrollTopRef.current / scale;
  }, [scale]);

  // one pixel of a scaled scrollbar is many rows of pixels, so wheel steps are taken in rows.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || scale === 1) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || !event.deltaY) return;
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? ROW_HEIGHT
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? containerHeight : 1;
      scrollTo(scrollTopRef.current + event.deltaY * unit);
    };
    container.addEventListener('wheel', onWheel, { passive: false });
    return () => container.removeEventListener('wheel', onWheel);
  }, [containerHeight, scale, scrollTo]);

  const scrollToRow = useCallback((row: number) => {
    scrollTo(row * ROW_HEIGHT - containerHeight / 2 + ROW_HEIGHT);
  }, [containerHeight, scrollTo]);

  const reveal = useCallback((addr: number) => {
    scrollToRow(Math.floor((addr - baseAddress) / bpr));
    setCursor(addr);
  }, [baseAddress, bpr, scrollToRow]);

  const moveTo = useCallback((addr: number, byKey = false) => {
    setCursor(addr);
    onCursor?.(addr, byKey);
  }, [onCursor]);

  const goToAddress = useCallback((addr: number) => {
    reveal(addr);
    moveTo(addr);
  }, [reveal, moveTo]);

  // the page went to another byte, or once more to the same one.
  const jump = linkedOffset == null ? hexJumps : 0;
  useEffect(() => {
    reveal(linkedOffset ?? Math.min(rizin.hexCursor, totalSize - 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump, linkedOffset, rizin]);

  const followed = useRef({ place: '', height: 0 });
  useEffect(() => {
    if (cursor < baseAddress || cursor >= baseAddress + totalSize) return;
    const rowTop = Math.floor((cursor - baseAddress) / bpr) * ROW_HEIGHT;
    const above = scrollTopRef.current - rowTop;
    const past = (height: number) => rowTop + ROW_HEIGHT - scrollTopRef.current - height;
    const place = [cursor, baseAddress, bpr].join();
    const last = followed.current;
    followed.current = { place, height: containerHeight };
    // a resized pane stays where it was scrolled to, unless it would hide a cursor that was in view.
    if (place === last.place && (above > 0 || past(last.height) > 0)) return;
    const below = past(containerHeight);
    if (above <= 0 && below <= 0) return;
    // stay close when a key moved the cursor past the edge.
    if (above > containerHeight || below > containerHeight) scrollToRow(rowTop / ROW_HEIGHT);
    else scrollTo(above > 0 ? rowTop : scrollTopRef.current + below);
  }, [cursor, baseAddress, totalSize, bpr, containerHeight, scrollTo, scrollToRow]);

  // Builds the byte pattern to search for over the raw file. Returns the needle
  // plus a case-insensitive flag (ASCII only). null when the query is incomplete.
  const buildNeedle = useCallback(() => bytePattern({
    text: searchQuery, kind: searchType, encoding, caseInsensitive, intWidth, floatWidth, bigEndian,
  }), [searchQuery, searchType, caseInsensitive, encoding, intWidth, floatWidth, bigEndian]);

  const handleSearch = useCallback(async (page = 0) => {
    const built = buildNeedle();
    setHasSearched(true);
    if (!built) {
      setHasSearched(false);
      toast.error("Enter a valid pattern for this encoding or numeric width.");
      setSearchResults([]);
      return;
    }
    searchAbort.current?.abort();
    const controller = new AbortController();
    searchAbort.current = controller;
    const seq = ++searchSeqRef.current;
    setSearching(true);
    try {
      const { matches, count } = await rizin.searchPage(built.needle, built.caseInsensitive, {
        alignment, reverse, mask: built.mask, encoding: built.encoding, page,
      }, controller.signal);
      if (seq !== searchSeqRef.current) return;
      setSearchResults(matches);
      rizin.markHits(matches);
      setSearchPage(page);
      setCount(count);
      setSearchHitLen(Math.max(1, built.needle.length));
      setCurrentSearchIndex(0);
      if (matches.length > 0) goToAddress(matches[0]);
    } catch (error) {
      if (seq !== searchSeqRef.current || controller.signal.aborted) return;
      setSearchResults([]);
      setHasSearched(false);
      toast.error('Search failed', { description: error instanceof Error ? error.message : String(error) });
    } finally {
      if (seq === searchSeqRef.current) setSearching(false);
    }
  }, [buildNeedle, rizin, goToAddress, alignment, reverse]);

  const navigateResult = useCallback((direction: 1 | -1) => {
    if (searchResults.length === 0) return;
    const next = (currentSearchIndex + direction + searchResults.length) % searchResults.length;
    setCurrentSearchIndex(next);
    goToAddress(searchResults[next]);
  }, [searchResults, currentSearchIndex, goToAddress]);

  const resetSearch = useCallback(() => {
    searchAbort.current?.abort();
    searchSeqRef.current++;
    setSearching(false);
    setSearchResults([]);
    setHasSearched(false);
  }, []);

  const setEdit = useCallback((edit: ByteEdit | null) => {
    editRef.current = edit;
    setEditing(edit);
  }, []);

  // Locking editing discards any in-progress byte edit.
  useEffect(() => {
    if (!writeMode) setEdit(null);
  }, [writeMode, setEdit]);

  const editedByte = editing?.addr;
  useEffect(() => {
    if (editedByte != null) editInputRef.current?.focus();
  }, [editedByte]);

  const beginEdit = useCallback((addr: number, current: number | null) => {
    if (writeMode && current !== null) setEdit({ addr, value: '' });
  }, [writeMode, setEdit]);

  const focusGrid = () => containerRef.current?.focus({ preventScroll: true });

  const commitEdit = useCallback(async (advance = false) => {
    // the blur of the closing input finds nothing left to write.
    const edit = editRef.current;
    if (!edit) return;
    setEdit(null);
    if (!edit.value) return;
    // the next byte can be typed before this one is written.
    const next = Math.min(edit.addr + 1, baseAddress + totalSize - 1);
    if (advance) moveTo(next, true);
    try {
      const result = await rizin.patchFile(edit.addr, edit.value);
      if (!result.ok) throw new Error(result.error ?? 'Write failed');
      resetSearch();
    } catch (error) {
      if (advance && rizin[pane] === next) moveTo(edit.addr, true);
      toast.error(`Byte at 0x${edit.addr.toString(16)} not changed`, { description: error instanceof Error ? error.message : String(error) });
    }
  }, [baseAddress, totalSize, rizin, pane, resetSearch, setEdit, moveTo]);

  const replay = async (direction: 'undo' | 'redo') => {
    try {
      const { offset } = await rizin.replayEdit(direction);
      resetSearch();
      setSelection(null);
      goToAddress(Math.min(offset, rizin.imageSize - 1));
    } catch (error) { toast.error(String(error)); }
  };
  const showAgain = () => {
    setSelection(null);
    setEdit(null);
    resetSearch();
    goToAddress(Math.min(cursor, rizin.imageSize - 1));
  };
  const changeSize = async () => {
    const size = Number(newSize);
    if (!/^(?:[0-9]+|0x[0-9a-f]+)$/i.test(newSize.trim()) || size < 1) return toast.error('Enter a size of at least 1 byte.');
    if (size === totalSize) return setResize(false);
    if (size > totalSize && !/^[0-9a-f]{2}$/i.test(fillByte)) return toast.error('Enter a two-digit hex fill byte.');
    const delta = Math.abs(size - totalSize);
    const [question, accept] = size < totalSize ? ['Remove the last ', 'Remove'] : ['Append ', 'Append'];
    const warning = delta > 8388608 ? 'This exceeds the undo budget and clears edit history.' : undefined;
    if ((size < totalSize || warning) && !await confirmed(question + delta + ' bytes?', { accept, danger: true, text: warning })) return;
    setResizing(true);
    try {
      await rizin.resizeFile(size, size > totalSize ? parseInt(fillByte, 16) : 0);
      setResize(false);
      showAgain();
    } catch (error) {
      toast.error(String(error));
    } finally {
      setResizing(false);
    }
  };
  const rangeStart = Math.min(selection ?? cursor, cursor);
  const rangeLength = Math.abs((selection ?? cursor) - cursor) + 1;
  const selected = (addr: number) => selection != null && addr >= rangeStart && addr < rangeStart + rangeLength;

  const pickByte = (addr: number, extend: boolean, byKey = extend) => {
    if (!extend && shiftRef.current) setSelection(null);
    if (extend && selection == null) {
      setSelection(cursor);
      shiftRef.current = true;
    }
    moveTo(addr, byKey);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.altKey) return;
    const page = Math.max(1, Math.floor(containerHeight / ROW_HEIGHT) - 1);
    const next = stepCursor(event.key, cursor - baseAddress, { size: totalSize, columns: bpr, page }, event.ctrlKey || event.metaKey);
    if (next != null) pickByte(baseAddress + next, event.shiftKey, true);
    else if (event.key === 'Enter') beginEdit(cursor, memWindow.bytes[cursor - memWindow.start] ?? null);
    else if (event.key === ' ') scrollTo(scrollTopRef.current + (event.shiftKey ? -page : page) * ROW_HEIGHT);
    else return;
    event.preventDefault();
  };

  if (totalSize <= 0) {
    return (
      <div className={cn('flex h-full items-center justify-center bg-background text-muted-foreground', className)}>
        No mapped data to display
      </div>
    );
  }

  return (
    <div className={cn('flex flex-col h-full bg-background font-mono overflow-x-hidden overflow-y-auto', className)}>
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b px-3 py-1 text-[11px]">
        <span>File 0x{rangeStart.toString(16)} · {rangeLength} B</span>
        {onCode && <button className="text-primary disabled:text-muted-foreground" disabled={places.length !== 1}
          onClick={() => onCode(places[0])}>
          {places.length === 1 ? 'Code at ' + places[0] : places.length ? 'Mapped more than once' : 'Not mapped'}
        </button>}
        <button className="text-primary" onClick={() => {
          shiftRef.current = false;
          setSelection(selection == null ? cursor : null);
        }}>
          {selection == null ? 'Start selection' : 'Clear selection'}
        </button>
        <CopyRange length={rangeLength} name={'range-' + rangeStart.toString(16)} read={() => rizin.readFileSlice(rangeStart, rangeLength)}
          file={async () => (await rizin.exportBinary(undefined, { offset: rangeStart, size: rangeLength })).data} />
        <select aria-label="Search alignment" className="rounded border bg-background p-1" value={alignment}
          onChange={e => { setAlignment(Number(e.target.value)); resetSearch(); }}>
          {[1,2,4,8,16].map(n => <option key={n} value={n}>Align {n}</option>)}
        </select>
        <label><input type="checkbox" checked={reverse} onChange={e => { setReverse(e.target.checked); resetSearch(); }} /> Reverse</label>
        {searchResults.length > 0 && <>
          {count > PAGE_HITS && <>
            <button disabled={searching || !searchPage} onClick={() => void handleSearch(searchPage - 1)}>Prev page</button>
            <button disabled={searching || (searchPage + 1) * PAGE_HITS >= count} onClick={() => void handleSearch(searchPage + 1)}>Next page</button>
          </>}
          <button onClick={() => downloadBytes(new TextEncoder().encode(JSON.stringify({
            offsets: searchResults, page: searchPage + 1, pageSize: PAGE_HITS, count, alignment, reverse, addressSpace: 'file',
          })), 'matches.json')}>Export page</button>
        </>}
        <button aria-pressed={showChanges} className="text-primary" onClick={() => setShowChanges(v => !v)}>Changes</button>
        {writeMode && <button aria-expanded={resize} disabled={resizing} onClick={() => {
          setNewSize(String(totalSize));
          setResize(!resize);
        }}>Resize</button>}
        {writeMode && (['undo', 'redo'] as const).map(action => <button key={action}
          disabled={!rizin.edits[action]} className="capitalize disabled:opacity-40" onClick={() => void replay(action)}>{action}</button>)}
      </div>
      {resize && writeMode && (
        <form className="flex flex-wrap items-center gap-2 border-b p-2 text-xs" onSubmit={e => {
          e.preventDefault();
          if (!resizing) void changeSize();
        }}>
          <label>New size in bytes <input className="w-28 rounded border bg-background p-1" value={newSize}
            disabled={resizing} onChange={e => setNewSize(e.target.value)} /></label>
          {Number(newSize) > totalSize && <label>Fill byte (hex) <input className="w-12 rounded border bg-background p-1"
            maxLength={2} disabled={resizing} value={fillByte} onChange={e => setFillByte(e.target.value)} /></label>}
          <button className="text-primary" disabled={resizing} type="submit">Apply size</button>
          <button disabled={resizing} type="button" onClick={() => setResize(false)}>Cancel</button>
          <span className="text-muted-foreground">Changes the end of the file. Existing headers and annotations stay in place.</span>
        </form>
      )}
      {showChanges && <ByteChanges rizin={rizin} seek={goToAddress} revision={revision} editable={writeMode} onReset={showAgain} discard={discard} />}
      <header className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-muted/30 px-3 py-1 shrink-0">
        <span className="hidden whitespace-nowrap text-[10px] font-medium text-muted-foreground sm:inline">
          {totalSize.toLocaleString()} bytes • {totalRows.toLocaleString()} rows
        </span>
        <span className="hidden text-[10px] text-muted-foreground lg:inline">
          Row {Math.floor(scrollTop / ROW_HEIGHT) + 1}
        </span>
        {writeMode && (
          <span
            className="inline-flex items-center gap-1 rounded-sm bg-warning/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-warning"
            title="Double-click a byte, or press Enter on it, to edit"
          >
            <Pencil className="h-2.5 w-2.5" />
            Edit
          </span>
        )}
        <div className="hidden gap-1 md:flex">
          <button onClick={() => scrollTo(0)} className="p-1 hover:bg-accent rounded" title="Jump to start">
            <ChevronUp className="h-3 w-3" />
          </button>
          <button onClick={() => scrollTo(logicalHeight)} className="p-1 hover:bg-accent rounded" title="Jump to end">
            <ChevronDown className="h-3 w-3" />
          </button>
        </div>
        <button
          onClick={() => setShowInspector((v) => !v)}
          className={cn('rounded p-1 hover:bg-accent', showInspector && 'text-primary')}
          title="Data inspector"
        >
          <Binary className="h-3.5 w-3.5" />
        </button>
        <div className="ml-auto flex flex-wrap items-center gap-1">
          <select
            value={searchType}
            onChange={(e) => { setSearchType(e.target.value as SearchType); resetSearch(); }}
            className="h-6 rounded border border-border bg-background px-1 text-[11px]"
            title="Search type"
          >
            <option value="hex">Hex</option>
            <option value="string">Text</option>
            <option value="int">Int</option>
            <option value="float">Float</option>
          </select>

          {searchType === 'string' && (
            <>
              <button
                onClick={() => { setCaseInsensitive((v) => !v); resetSearch(); }}
                aria-label="Match case"
                aria-pressed={!caseInsensitive}
                title={caseInsensitive ? 'Case-insensitive (click for case-sensitive)' : 'Case-sensitive (click to ignore case)'}
                className={cn('h-6 rounded border px-1.5 text-[11px] font-medium', caseInsensitive ? 'border-border text-muted-foreground' : 'border-primary text-primary')}
              >
                Aa
              </button>
              <select
                value={encoding}
                onChange={(e) => { setEncoding(e.target.value as TextEncoding); resetSearch(); }}
                className="h-6 rounded border border-border bg-background px-1 text-[11px]"
                title="Encoding"
              >
                {Object.entries(textEncodings).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select>
            </>
          )}
          {(searchType === 'int' || searchType === 'float') && (
            <>
              <select
                value={searchType === 'int' ? intWidth : floatWidth}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (searchType === 'int') setIntWidth(n as 1 | 2 | 4 | 8);
                  else setFloatWidth(n as 32 | 64);
                  resetSearch();
                }}
                className="h-6 rounded border border-border bg-background px-1 text-[11px]"
                title="Width"
              >
                {searchType === 'int'
                  ? [1, 2, 4, 8].map((w) => <option key={w} value={w}>{w}B</option>)
                  : [32, 64].map((w) => <option key={w} value={w}>{w}b</option>)}
              </select>
              <button
                onClick={() => { setBigEndian((v) => !v); resetSearch(); }}
                title={bigEndian ? 'Big-endian (click for little-endian)' : 'Little-endian (click for big-endian)'}
                className="h-6 rounded border border-border px-1.5 text-[11px] font-medium text-muted-foreground"
              >
                {bigEndian ? 'BE' : 'LE'}
              </button>
            </>
          )}

          <div className="relative flex items-center">
            <Search className="absolute left-2 h-3 w-3 text-muted-foreground" />
            <Input
              aria-label="Search bytes"
              placeholder={searchType === 'hex' ? '41 ?? 4f' : searchType === 'string' ? 'text…' : searchType === 'int' ? '0x1000' : '3.14'}
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); resetSearch(); }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || composes(e.nativeEvent)) return;
                if (searchResults.length > 0) navigateResult(e.shiftKey ? -1 : 1);
                else handleSearch();
              }}
              className="pl-7 h-6 text-[11px] w-32"
            />
          </div>

          <button onClick={() => void handleSearch()} className="rounded p-1 hover:bg-accent" title="Search (Enter)">
            <Search className="h-3 w-3" />
          </button>

          {searching && <button className="text-xs" onClick={resetSearch}>Cancel</button>}
          {searching && reading && <span className="whitespace-nowrap text-xs tabular-nums text-ink-2">{formatPosition(reading)}</span>}
          <span role="status" className="whitespace-nowrap text-[10px] tabular-nums text-muted-foreground">
            {!searching && hasSearched && (searchResults.length ? searchPage * PAGE_HITS + currentSearchIndex + 1 + '/' + count : 'No matches')}
          </span>
          {!searching && searchResults.length > 0 && (
            <>
              <button onClick={() => navigateResult(-1)} className="rounded p-0.5 hover:bg-accent" title="Previous (Shift+Enter)">
                <ArrowUp className="h-3 w-3" />
              </button>
              <button onClick={() => navigateResult(1)} className="rounded p-0.5 hover:bg-accent" title="Next (Enter)">
                <ArrowDown className="h-3 w-3" />
              </button>
            </>
          )}
        </div>
      </header>

      <div className="flex min-h-40 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-6 items-center border-b border-border bg-muted/20 px-3 text-[9px] font-medium text-muted-foreground uppercase tracking-wider shrink-0">
        <div className={cn(addrColClass, 'shrink-0')}>Offset</div>
        <div className="flex-1 text-center">Hex</div>
        <div className="w-36 text-center border-l border-border pl-2">ASCII</div>
      </header>

      <div
        ref={containerRef}
        tabIndex={0}
        role="grid" translate="no"
        aria-label="File bytes"
        aria-rowcount={totalRows}
        aria-readonly={!writeMode}
        aria-activedescendant={cellId + cursor}
        className="flex-1 overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-0"
        onScroll={handleScroll}
        onKeyDown={handleKeyDown}
      >
        <div role="presentation" style={{ height: totalHeight, position: 'relative' }}>
          {visibleRows.map((line) => {
            const isCurrentRow = line.offset <= cursor && cursor < line.offset + bpr;
            return (
              <div
                key={line.offset}
                role="row"
                aria-rowindex={line.index + 1}
                style={{
                  position: 'absolute',
                  top: line.index * ROW_HEIGHT - scrollTop + scrollTop / scale,
                  left: 0,
                  right: 0,
                  height: ROW_HEIGHT,
                }}
                className={cn(
                  'flex items-center px-3 text-xs hover:bg-accent/20',
                  isCurrentRow && 'bg-primary/10'
                )}
              >
                <div
                  role="rowheader"
                  className={cn(addrColClass, 'shrink-0 text-code-address cursor-pointer hover:underline')}
                  onClick={(event) => pickByte(line.offset, event.shiftKey)}
                >
                  {formatAddress(line.offset, addrBits)}
                </div>

                <div role="presentation" className="flex-1 flex gap-0.5 justify-center">
                  {line.bytes.map((byte, i) => {
                    const byteAddr = line.offset + i;
                    const isCurrent = byteAddr === cursor;
                    const isSearchHit = highlightSet.has(byteAddr);
                    const isSelected = selected(byteAddr);
                    if (editing && editing.addr === byteAddr) {
                      return (
                        <input
                          key={i}
                          ref={editInputRef}
                          aria-label="Edit byte"
                          value={editing.value}
                          onChange={(e) =>
                            setEdit({ addr: byteAddr, value: e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 2) })
                          }
                          onBlur={() => void commitEdit()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void commitEdit(true);
                            else if (e.key === 'Escape') setEdit(null);
                            else return;
                            focusGrid();
                          }}
                          className="w-5 text-center text-[11px] tabular-nums rounded-sm bg-primary text-primary-foreground outline-none ring-1 ring-primary-foreground/60 lowercase"
                        />
                      );
                    }
                    return (
                      <span
                        key={i}
                        id={cellId + byteAddr}
                        role="gridcell"
                        aria-selected={isSelected || isCurrent}
                        onClick={(event) => pickByte(byteAddr, event.shiftKey)}
                        onDoubleClick={() => beginEdit(byteAddr, byte)}
                        title={writeMode && byte !== null ? 'Double-click to edit' : undefined}
                        className={cn(
                          'w-5 text-center text-[11px] tabular-nums cursor-pointer rounded-sm',
                          byte ? 'text-foreground' : 'text-muted-foreground',
                          isSelected && 'bg-primary/25 text-foreground',
                          isCurrent && 'bg-primary text-primary-foreground font-semibold',
                          isSearchHit && !isCurrent && 'bg-yellow-400/80 text-black forced-colors:bg-[Mark] forced-colors:text-[MarkText]',
                          writeMode && byte !== null && !isCurrent && 'hover:bg-primary/30'
                        )}
                      >
                        {byte === null ? '··' : byte.toString(16).padStart(2, '0')}
                      </span>
                    );
                  })}
                  {line.bytes.length < bpr && Array(bpr - line.bytes.length).fill(0).map((_, i) => (
                    <span key={`pad-${i}`} className="w-5" />
                  ))}
                </div>

                <div role="gridcell" className="w-36 shrink-0 whitespace-pre border-l border-border/40 pl-2 text-[11px] tabular-nums tracking-tight">
                  {line.bytes.map((byte, i) => {
                    const byteAddr = line.offset + i;
                    const isCurrent = byteAddr === cursor;
                    const isSearchHit = highlightSet.has(byteAddr);
                    const printable = byte !== null && byte >= 0x20 && byte <= 0x7e;
                    return (
                      <span
                        key={i}
                        data-selected={selected(byteAddr) || isCurrent || undefined}
                        onClick={(event) => pickByte(byteAddr, event.shiftKey)}
                        className={cn(
                          'cursor-pointer',
                          printable ? 'text-foreground' : 'text-muted-foreground',
                          selected(byteAddr) && 'bg-primary/25 text-foreground',
                          isCurrent && 'bg-primary text-primary-foreground',
                          isSearchHit && !isCurrent && 'bg-yellow-400/80 text-black forced-colors:bg-[Mark] forced-colors:text-[MarkText]'
                        )}
                      >
                        {printable ? String.fromCharCode(byte as number) : '·'}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
        </div>

        {showInspector && inspector && (
          <aside aria-label="Inspector" className="w-44 shrink-0 overflow-auto border-l border-border bg-muted/20 p-2">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Inspector</span>
              <button
                onClick={() => setInspectorBE((v) => !v)}
                className="rounded border border-border px-1 text-[10px] font-medium text-muted-foreground hover:text-foreground"
                title={inspectorBE ? 'Big-endian (click for little-endian)' : 'Little-endian (click for big-endian)'}
              >
                {inspectorBE ? 'BE' : 'LE'}
              </button>
            </div>
            <table className="w-full text-[11px]">
              <tbody>
                {inspector.map((row) => (
                  <tr key={row.label} className="border-b border-border/40 last:border-0">
                    <td className="py-0.5 pr-2 text-muted-foreground">{row.label}</td>
                    <td className="break-all py-0.5 text-right font-mono tabular-nums text-foreground">{row.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </aside>
        )}
      </div>

      <footer className="flex h-5 items-center justify-between border-t border-border bg-muted/20 px-3 text-[9px] text-muted-foreground shrink-0">
        <span>Viewing {visibleRowCount} of {totalRows.toLocaleString()} rows</span>
        <span>Current: {formatAddress(cursor, addrBits)}</span>
      </footer>
    </div>
  );
}
