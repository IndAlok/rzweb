import { askText } from '@/lib/ask';
import { useEffect, useRef, useState } from 'react';
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input } from '@/components/ui';
import { DataTable, type DataColumn } from '@/components/ui/DataTable';
import type { RizinInstance } from '@/lib/rizin';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { parseLocation } from '@/lib/rizin/navigation';
import { formatAddressShort } from '@/lib/utils/format';
import { getContext, saveSearch } from '@/lib/rizin/contextStore';
import { recordDomains, type RecordDomain, type SavedQuery, type SearchHit, type SearchResult, type WorkspaceQuery } from '../../../mcp/src/workspaceSearch';
import { automaticScanBytes } from '../../../mcp/src/stringScan';
import { bytePattern, PAGE_HITS, textEncodings, type ByteQuery, type TextEncoding } from '@/lib/rizin/fileSearch';

const columns: DataColumn<SearchHit>[] = [
  { title: 'Match', main: true, value: row => row.label },
  { title: 'Type', value: row => row.kind },
  { title: 'Virtual address', kind: 'address', value: row => row.address },
  { title: 'Destination', kind: 'address', value: row => row.destination },
  { title: 'File offset', kind: 'file', value: row => row.offset },
  { title: 'Source', value: row => row.source },
];
const inFunctions: DataColumn<SearchHit>[] = [...columns.slice(0, 2), { title: 'Function', value: row => row.function }, ...columns.slice(2)];
// every page is another scan of the file. a longer result is exported page by page.
const EXPORT_PAGES = 10;
// a search over all functions pauses after this many matches.
const PAUSE_HITS = 20000;
const sessionQueries = new WeakMap<RizinInstance, SavedQuery[]>();

interface Props {
  instance: RizinInstance;
  id: string;
  address: Address;
  functionAddress?: Address;
  // a search to start with.
  initial?: WorkspaceQuery;
  close: () => void;
  addressesOf: (offset: number) => string[];
  offsetOf: (address: Address) => number | null;
  seek: (address: Address) => void;
  showBytes: (offset: number) => void;
}

type Result = SearchResult & { query: WorkspaceQuery };

// the search as an exported file names it.
const asked = (query: WorkspaceQuery) => query.mode === 'records' ? { ...query.search }
  : { mode: query.mode, ...query.pattern, start: query.start, end: query.end, alignment: query.alignment, reverse: query.reverse };

export function WorkspaceSearch({ instance, id, address, functionAddress, initial, addressesOf, offsetOf, seek, showBytes, close }: Props) {
  const [scope, setScope] = useState<RecordDomain | 'bytes' | 'mapped'>('strings');
  const [query, setQuery] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [oneFunction, setOneFunction] = useState(false);
  const [func, setFunc] = useState(formatAddressShort(functionAddress ?? address));
  const [whole, setWhole] = useState(false);
  const [kind, setKind] = useState<ByteQuery['kind']>('hex');
  const [encoding, setEncoding] = useState<TextEncoding>('utf8');
  const [matchCase, setMatchCase] = useState(true);
  const [width, setWidth] = useState(4);
  const [alignment, setAlignment] = useState(1);
  const [bigEndian, setBigEndian] = useState(false);
  const [reverse, setReverse] = useState(false);
  const [exact, setExact] = useState(false);
  const [saved, setSaved] = useState<SavedQuery[]>(() => sessionQueries.get(instance) ?? []);
  const [savedName, setSavedName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'' | 'search' | 'export' | 'stopping'>('');
  const [result, setResult] = useState<Result>();
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    if (!instance.temporary) void getContext(id).then(project => {
      if (active) setSaved(project?.searches ?? []);
    }).catch(error => { if (active) setError(String(error)); });
    return () => { active = false; abort.current?.abort(); };
  }, [id, instance]);

  useEffect(() => {
    if (!initial) return;
    show(initial);
    void run(0, initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function makeQuery(): WorkspaceQuery {
    const physical = scope === 'bytes';
    const parse = physical ? parseLocation : (input: string) => addressValue(input.trim());
    const lo = start.trim() ? parse(start) : undefined;
    const hi = end.trim() ? parse(end) : undefined;
    if (lo === null || hi === null) throw new Error('Enter valid start and end locations.');
    if (physical || scope === 'mapped') {
      const pattern: ByteQuery = { text: query, kind, encoding, caseInsensitive: !matchCase,
        intWidth: width as ByteQuery['intWidth'], floatWidth: width as ByteQuery['floatWidth'], bigEndian };
      return physical ? { mode: 'bytes', pattern, start: lo as number | undefined, end: hi as number | undefined, reverse, alignment }
        : { mode: 'mapped', pattern, start: lo, end: hi, reverse, alignment };
    }
    const at = scope === 'instructions' && oneFunction ? addressValue(func.trim()) : undefined;
    if (at === null) throw new Error('Choose an exact function start address.');
    return { mode: 'records', search: { domain: scope, query, start: lo, end: hi, functionAddress: at,
      caseSensitive: matchCase, exact, reverse, whole } };
  }

  function fill(name: string) {
    setSavedName(name);
    const item = saved.find(row => row.name === name)?.query;
    if (item) show(item);
  }

  function show(item: WorkspaceQuery) {
    const { start: from, end: to, reverse: descending } = item.mode === 'records' ? item.search : item;
    setStart(from == null ? '' : formatAddressShort(from));
    setEnd(to == null ? '' : formatAddressShort(to));
    setReverse(!!descending);
    if (item.mode !== 'records') {
      setScope(item.mode);
      setQuery(item.pattern.text);
      setKind(item.pattern.kind);
      setEncoding(item.pattern.encoding ?? 'utf8');
      setWidth(item.pattern.kind === 'float' ? item.pattern.floatWidth ?? 32 : item.pattern.intWidth ?? 4);
      setMatchCase(!item.pattern.caseInsensitive);
      setBigEndian(!!item.pattern.bigEndian);
      setAlignment(item.alignment ?? 1);
    } else {
      setScope(item.search.domain);
      setQuery(item.search.query);
      setOneFunction(item.search.functionAddress != null);
      if (item.search.functionAddress != null) setFunc(formatAddressShort(item.search.functionAddress));
      setMatchCase(!!item.search.caseSensitive);
      setExact(!!item.search.exact);
      setWhole(!!item.search.whole);
    }
  }

  async function remember(name: string, value: WorkspaceQuery | null) {
    try {
      if (instance.temporary) {
        const next = saved.filter(item => item.name !== name);
        if (value) {
          if (next.length >= 50) throw new Error('Remove a saved search before adding another.');
          next.push({ name, query: value });
        }
        sessionQueries.set(instance, next);
        setSaved(next);
      } else setSaved(await saveSearch(id, name, value));
      setSavedName(value ? name : '');
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  }

  // one search or export at a time. a new one stops the last.
  async function work<R>(kind: 'search' | 'export', task: (signal: AbortSignal) => Promise<R>) {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setError('');
    setBusy(kind);
    try {
      const value = await task(controller.signal);
      return controller.signal.aborted ? null : value;
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : String(error));
      return null;
    } finally {
      if (abort.current === controller) setBusy('');
    }
  }

  async function load(query: WorkspaceQuery, page: number, signal: AbortSignal, continueFrom?: string): Promise<Result> {
    if (query.mode === 'records') return { ...await instance.searchRecords({ ...query.search, page, continueFrom }, signal), query };
    if (query.mode === 'mapped') return { ...await instance.searchMapped({ ...query, page }, signal), query };
    const pattern = bytePattern(query.pattern);
    if (!pattern) throw new Error('Enter a pattern for the selected encoding or number width.');
    const found = await instance.searchPage(pattern.needle, pattern.caseInsensitive, {
      mask: pattern.mask, encoding: pattern.encoding, start: query.start, end: query.end,
      alignment: query.alignment, reverse: query.reverse, page,
    }, signal);
    return { query, state: 'complete', total: found.count, page, pageSize: PAGE_HITS,
      hits: found.matches.map(offset => {
        const places = addressesOf(offset);
        return { label: query.pattern.text, kind: 'bytes', source: 'Working file', address: places.length === 1 ? places[0] : null, offset };
      }) };
  }

  // a search over all functions comes in parts. each part is shown when it is there, and stays when the search is cancelled.
  function run(page = 0, previous?: WorkspaceQuery, before?: Result) {
    setResult(before);
    return work('search', async signal => {
      const query = previous ?? makeQuery();
      const pause = (before?.total ?? 0) + PAUSE_HITS;
      let found = before;
      do {
        const part = await load(query, page, signal, found?.next);
        signal.throwIfAborted();
        found = found ? { ...part, total: found.total + part.total, hits: [...found.hits, ...part.hits] } : part;
        setResult(found);
        instance.markHits(found.hits.flatMap(({ offset, address }) => offset ?? (address === null ? null : offsetOf(address)) ?? []));
      } while (found.functions && !found.functions.unread && found.next && found.total < pause);
    });
  }

  function searchRest(result: Result) {
    if (result.query.mode === 'records') return run(0, result.query, result);
    const query = { ...result.query, [result.query.reverse ? 'end' : 'start']: result.next };
    show(query);
    return run(0, query);
  }

  function everyHit({ query, total }: Result, pages: number) {
    return work('export', async signal => {
      const hits: SearchHit[] = [];
      for (let page = 0; page < pages; page++) {
        const next = await load(query, page, signal);
        signal.throwIfAborted();
        if (next.total !== total) throw new Error('The matches changed since this search. Search again.');
        hits.push(...next.hits);
      }
      return hits;
    });
  }

  const pages = !result ? 0 : result.functions ? 1 : Math.ceil(result.total / result.pageSize);
  const bytes = scope === 'bytes' || scope === 'mapped';

  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="max-h-[90dvh] w-[96vw] max-w-5xl grid-cols-[minmax(0,1fr)] overflow-auto">
        <DialogHeader>
          <DialogTitle>Search workspace</DialogTitle>
          <DialogDescription>Search names, strings, references and instructions, the bytes of the file, or memory as Rizin maps it.</DialogDescription>
        </DialogHeader>
        <form className="flex flex-wrap items-end gap-2 text-xs" onSubmit={event => {
          event.preventDefault();
          void run();
        }}>
          <label>Search in
            <select className="block rounded border bg-background p-1.5" value={scope}
              onChange={event => {
                const next = event.target.value as typeof scope;
                setScope(next);
                if (next === 'bytes' && kind === 'regex') setKind('string');
              }}>
              {Object.keys(recordDomains).map(key => <option key={key}>{key}</option>)}
              <option value="bytes">File bytes</option><option value="mapped">Mapped bytes</option>
            </select>
          </label>
          <label className="min-w-36 flex-1">Search query
            <Input maxLength={4096} required className="h-8 font-mono" value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <label>{scope === 'bytes' ? 'Start file offset' : 'Start virtual address'}
            <Input className="h-8 w-36 font-mono" value={start} onChange={event => setStart(event.target.value)} />
          </label>
          <label>{scope === 'bytes' ? 'End file offset (exclusive)' : 'End virtual address (exclusive)'}
            <Input className="h-8 w-36 font-mono" value={end} onChange={event => setEnd(event.target.value)} />
          </label>
          {scope === 'instructions' && <label>Functions
            <select className="block rounded border bg-background p-1.5" value={Number(oneFunction)}
              onChange={event => setOneFunction(event.target.value === '1')}>
              <option value={0}>All functions</option><option value={1}>One function</option>
            </select>
          </label>}
          {scope === 'instructions' && oneFunction && <label>Function start
            <Input required className="h-8 w-40 font-mono" value={func} onChange={event => setFunc(event.target.value)} />
          </label>}
          {bytes ? <>
            <label>Format
              <select className="block rounded border bg-background p-1.5" value={kind} onChange={event => {
                const next = event.target.value as ByteQuery['kind'];
                setKind(next);
                setWidth(next === 'float' ? 32 : 4);
              }}>
                <option value="hex">Masked hex</option><option value="string">Encoded text</option>
                <option value="int">Integer</option><option value="float">Float</option>
                {scope === 'mapped' && <option value="regex">Regular expression</option>}
              </select>
            </label>
            {(kind === 'string' || kind === 'regex') && <label>Encoding
              <select className="block rounded border bg-background p-1.5" value={encoding}
                onChange={event => setEncoding(event.target.value as TextEncoding)}>
                {Object.entries(textEncodings).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select>
            </label>}
            {(kind === 'int' || kind === 'float') && <>
              <label>Width
                <select className="block rounded border bg-background p-1.5" value={width} onChange={event => setWidth(Number(event.target.value))}>
                  {(kind === 'int' ? [1, 2, 4, 8] : [32, 64]).map(n =>
                    <option key={n} value={n}>{kind === 'int' ? 8 * n : n} bits</option>)}
                </select>
              </label>
              <label><input type="checkbox" checked={bigEndian} onChange={event => setBigEndian(event.target.checked)} /> Big endian</label>
            </>}
            <label>Alignment
              <Input type="number" min={1} className="h-8 w-20" value={alignment} onChange={event => setAlignment(Number(event.target.value))} />
            </label>
          </> : <label><input type="checkbox" checked={exact} onChange={event => setExact(event.target.checked)} /> Exact match</label>}
          {scope === 'strings' && instance.imageSize > automaticScanBytes && <label>
            <input type="checkbox" checked={whole} onChange={event => setWhole(event.target.checked)} /> Scan the whole file
          </label>}
          {(!bytes || kind === 'string' || kind === 'regex') && <label>
            <input type="checkbox" checked={matchCase} onChange={event => setMatchCase(event.target.checked)} />
            {' '}{bytes && kind === 'string' ? 'Match ASCII letter case' : 'Match case'}
          </label>}
          <label><input type="checkbox" checked={reverse} onChange={event => setReverse(event.target.checked)} /> Reverse order</label>
          <Button size="sm" type="submit" disabled={!!busy}>Find</Button>
          {busy && <Button size="sm" type="button" variant="outline" disabled={busy === 'stopping'} onClick={() => {
            abort.current?.abort();
            setBusy('stopping');
          }}>{busy === 'export' ? 'Cancel export' : 'Cancel search'}</Button>}
        </form>
        <div className="flex flex-wrap items-end gap-2 text-xs">
          {saved.length > 0 && <>
            <label>Saved searches{' '}
              <select value={savedName} className="rounded border bg-background p-1" onChange={event => fill(event.target.value)}>
                <option value="">Choose a search</option>
                {saved.map(item => <option key={item.name}>{item.name}</option>)}
              </select>
            </label>
            {savedName && <Button size="sm" variant="outline" onClick={() => void remember(savedName, null)}>Remove search</Button>}
          </>}
          {result && <Button size="sm" variant="outline" onClick={async () => {
            const name = (await askText('Save search as', { value: savedName || query.trim().slice(0, 60), most: 80 }))?.trim();
            if (name) void remember(name, result.query);
          }}>Save search</Button>}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {busy && <p role="status" className="text-sm">
          {busy === 'stopping' ? 'Waiting for Rizin to finish this report…' : busy === 'export' ? 'Collecting all matches…' : 'Searching…'}
        </p>}
        {result && <>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span role="status">{result.state === 'not-analyzed' ? result.message
              : result.total + ' matches' + (result.message ? '. ' + result.message : ' across the search range')}</span>
            {result.next && !busy && <Button size="sm" variant="outline" onClick={() => void searchRest(result)}>Search the rest</Button>}
            <Button size="sm" variant="outline" disabled={!result.page}
              onClick={() => void run(result.page - 1, result.query)}>Previous result page</Button>
            <Button size="sm" variant="outline" disabled={result.page + 1 >= pages}
              onClick={() => void run(result.page + 1, result.query)}>Next result page</Button>
          </div>
          <div className="h-[42vh] min-h-44">
            <DataTable heading title="Workspace matches" noun={['match', 'matches']} rows={result.hits} columns={result.functions ? inFunctions : columns}
              source={async () => ({ project: await instance.exportedProject() })} options={{ ...asked(result.query), result: result.message }}
              pageName={pages > EXPORT_PAGES ? `page ${result.page + 1} of ${pages}` : result.state === 'partial' ? 'partial' : undefined}
              loadAll={pages > 1 && pages <= EXPORT_PAGES ? () => everyHit(result, pages) : undefined}
              onNavigate={value => { seek(value); close(); }}
              onFile={offset => {
                if (offset < instance.imageSize) { showBytes(offset); close(); }
              }} />
          </div>
        </>}
      </DialogContent>
    </Dialog>
  );
}
