import { askText } from '@/lib/ask';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Busy, Button, Check, Dialog, DialogPanel, Field, Input, Select } from '@/components/ui';
import { asTyped } from '@/lib/asTyped';
import { DataTable, type DataColumn } from '@/components/ui/DataTable';
import { usePages } from '@/hooks/usePages';
import { useReading } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { visibleText } from '@/lib/visibleText';
import { reasonOf } from '@/lib/rizin/library';
import { parseLocation } from '@/lib/rizin/navigation';
import { formatAddressShort, formatPosition } from '@/lib/utils/format';
import { getContext, saveSearch } from '@/lib/rizin/contextStore';
import { recordDomains, type RecordDomain, type SavedQuery, type SearchHit, type SearchResult, type WorkspaceQuery } from '../../../mcp/src/workspaceSearch';
import { automaticScanBytes } from '../../../mcp/src/stringScan';
import { bytePattern, PAGE_HITS, textEncodings, type ByteQuery, type TextEncoding } from '@/lib/rizin/fileSearch';

const columns: DataColumn<SearchHit>[] = [
  { title: 'Match', main: true, value: row => row.label },
  { title: 'Type', value: row => row.guess ? row.kind + ', guess' : row.kind },
  { title: 'Virtual address', kind: 'address', value: row => row.address },
  { title: 'Destination', kind: 'address', value: row => row.destination },
  { title: 'File offset', kind: 'file', value: row => row.offset },
  { title: 'Source', value: row => row.source },
];
const inFunctions: DataColumn<SearchHit>[] = [...columns.slice(0, 2), { title: 'Function', value: row => row.function }, ...columns.slice(2)];
// every read is another scan of the file. a filter, an order and an export need all matches, so they come in large parts.
const TOGETHER = 200000;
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
  const [busy, setBusy] = useState<'' | 'search' | 'stopping'>('');
  const [result, setResult] = useState<Result>();
  const field = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const reading = useReading(instance);

  useEffect(() => {
    let active = true;
    if (!instance.temporary) void getContext(id).then(project => {
      if (active) setSaved(project?.searches ?? []);
    }).catch(error => { if (active) setError(reasonOf(error)); });
    return () => { active = false; abort.current?.abort(); };
  }, [id, instance]);

  useEffect(() => {
    if (!initial) return;
    show(initial);
    void run(initial);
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
      setError('');
      setSavedName(value ? name : '');
    } catch (error) {
      setError(reasonOf(error));
    }
  }

  const load = useCallback(async (query: WorkspaceQuery, page: number, signal: AbortSignal, { continueFrom, pages }: { continueFrom?: string; pages?: number } = {}): Promise<Result> => {
    if (query.mode === 'records') return { ...await instance.searchRecords({ ...query.search, page, pages, continueFrom }, signal), query };
    if (query.mode === 'mapped') return { ...await instance.searchMapped({ ...query, page, pages }, signal), query };
    const pattern = bytePattern(query.pattern);
    if (!pattern) throw new Error('Enter a pattern for the selected encoding or number width.');
    const found = await instance.searchPage(pattern.needle, pattern.caseInsensitive, {
      mask: pattern.mask, encoding: pattern.encoding, start: query.start, end: query.end,
      alignment: query.alignment, reverse: query.reverse, page, pages,
    }, signal);
    return { query, state: 'complete', total: found.count, page, pageSize: PAGE_HITS,
      hits: found.matches.map(offset => {
        const places = addressesOf(offset);
        return { label: query.pattern.text, kind: 'bytes', source: 'Working file', address: places.length === 1 ? places[0] : null, offset };
      }) };
  }, [instance, addressesOf]);

  // a search over all functions comes in parts. each part is shown when it is there, and stays when the search is cancelled.
  // one search at a time. a new one stops the last.
  async function run(previous?: WorkspaceQuery, before?: Result) {
    abort.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    abort.current = controller;
    setResult(before);
    setError('');
    setBusy('search');
    try {
      const query = previous ?? makeQuery();
      const pause = (before?.total ?? 0) + PAUSE_HITS;
      let found = before;
      do {
        const part = await load(query, 0, signal, { continueFrom: found?.next });
        signal.throwIfAborted();
        found = found ? { ...part, total: found.total + part.total, hits: [...found.hits, ...part.hits] } : part;
        setResult(found);
        instance.markHits(found.hits.flatMap(({ offset, address }) => offset ?? (address === null ? null : offsetOf(address)) ?? []));
      } while (found.functions && !found.functions.unread && found.next && found.total < pause);
    } catch (error) {
      if (!signal.aborted) setError(reasonOf(error));
    } finally {
      if (abort.current === controller) setBusy('');
    }
  }

  function searchRest(result: Result) {
    if (result.query.mode === 'records') return run(result.query, result);
    const query = { ...result.query, [result.query.reverse ? 'end' : 'start']: result.next };
    show(query);
    return run(query);
  }

  // the other pages are read when somebody comes near them.
  const source = useMemo(() => result && !result.functions && result.total > result.hits.length ? {
    total: result.total, size: result.pageSize, first: result.hits, together: Math.ceil(TOGETHER / result.pageSize),
    read: async (page: number, signal: AbortSignal, pages: number) => {
      try {
        const next = await load(result.query, page, signal, { pages });
        if (next.total !== result.total) throw new Error('The matches changed since this search. Search again.');
        setError('');
        return next.hits;
      } catch (error) {
        if (!signal.aborted) setError(reasonOf(error));
        throw error;
      }
    },
  } : null, [result, load]);
  const pages = usePages(source);
  const rows = pages ?? result?.hits ?? [];
  const bytes = scope === 'bytes' || scope === 'mapped';

  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogPanel title="Search workspace" text="Search names, strings, references and instructions, the bytes of the file, or memory as Rizin maps it."
        width="xl" tall focusFirst={field} className="flex flex-col gap-3">
        <form className="grid shrink-0 gap-3" onSubmit={event => {
          event.preventDefault();
          void run();
        }}>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Search in" className="max-sm:basis-full">
              {props => <Select {...props} value={scope} onChange={event => {
                const next = event.target.value as typeof scope;
                setScope(next);
                if (next === 'bytes' && kind === 'regex') setKind('string');
              }}>
                {Object.keys(recordDomains).map(key => <option key={key} value={key}>{key[0].toUpperCase() + key.slice(1)}</option>)}
                <option value="bytes">File bytes</option><option value="mapped">Mapped bytes</option>
              </Select>}
            </Field>
            <Field label="Search query" className="min-w-36 flex-1">
              {props => <Input ref={field} {...props} {...asTyped} maxLength={4096} required className="font-mono" value={query} onChange={event => setQuery(event.target.value)} />}
            </Field>
            <Button type="submit" disabled={!!busy}>Find</Button>
            {busy && <Button type="button" variant="outline" disabled={busy === 'stopping'} onClick={() => {
              abort.current?.abort();
              // the search may have ended before this button went away.
              setBusy(now => now && 'stopping');
            }}>Cancel search</Button>}
          </div>
          <div className="grid items-end gap-2 max-sm:grid-cols-2 sm:[grid-template-columns:repeat(auto-fill,minmax(min(100%,13rem),1fr))]">
            {bytes && <>
              <Field label="Format">
                {props => <Select {...props} value={kind} onChange={event => {
                  const next = event.target.value as ByteQuery['kind'];
                  setKind(next);
                  setWidth(next === 'float' ? 32 : 4);
                }}>
                  <option value="hex">Masked hex</option><option value="string">Encoded text</option>
                  <option value="int">Integer</option><option value="float">Float</option>
                  {scope === 'mapped' && <option value="regex">Regular expression</option>}
                </Select>}
              </Field>
              {(kind === 'string' || kind === 'regex') && <Field label="Encoding">
                {props => <Select {...props} value={encoding} onChange={event => setEncoding(event.target.value as TextEncoding)}>
                  {Object.entries(textEncodings).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                </Select>}
              </Field>}
              {(kind === 'int' || kind === 'float') && <Field label="Width">
                {props => <Select {...props} value={width} onChange={event => setWidth(Number(event.target.value))}>
                  {(kind === 'int' ? [1, 2, 4, 8] : [32, 64]).map(n =>
                    <option key={n} value={n}>{kind === 'int' ? 8 * n : n} bits</option>)}
                </Select>}
              </Field>}
              <Field label="Alignment">
                {props => <Input {...props} type="number" min={1} value={alignment} onChange={event => setAlignment(Number(event.target.value))} />}
              </Field>
            </>}
            {scope === 'instructions' && <Field label="Functions">
              {props => <Select {...props} value={Number(oneFunction)} onChange={event => setOneFunction(event.target.value === '1')}>
                <option value={0}>All functions</option><option value={1}>One function</option>
              </Select>}
            </Field>}
            {scope === 'instructions' && oneFunction && <Field label="Function start">
              {props => <Input {...props} {...asTyped} required className="font-mono" value={func} onChange={event => setFunc(event.target.value)} />}
            </Field>}
            <Field label={scope === 'bytes' ? 'Start file offset' : 'Start virtual address'}>
              {props => <Input {...props} {...asTyped} className="font-mono" value={start} onChange={event => setStart(event.target.value)} />}
            </Field>
            <Field label={scope === 'bytes' ? 'End file offset (exclusive)' : 'End virtual address (exclusive)'}>
              {props => <Input {...props} {...asTyped} className="font-mono" value={end} onChange={event => setEnd(event.target.value)} />}
            </Field>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            {!bytes && <Check label="Exact match" checked={exact} onChange={event => setExact(event.target.checked)} />}
            {bytes && (kind === 'int' || kind === 'float') && <Check label="Big endian" checked={bigEndian} onChange={event => setBigEndian(event.target.checked)} />}
            {scope === 'strings' && instance.imageSize > automaticScanBytes && <Check label="Scan the whole file" checked={whole} onChange={event => setWhole(event.target.checked)} />}
            {(!bytes || kind === 'string' || kind === 'regex') && <Check label={bytes && kind === 'string' ? 'Match ASCII letter case' : 'Match case'}
              checked={matchCase} onChange={event => setMatchCase(event.target.checked)} />}
            <Check label="Reverse order" checked={reverse} onChange={event => setReverse(event.target.checked)} />
          </div>
        </form>
        {saved.length > 0 && <div className="flex shrink-0 flex-wrap items-end gap-2">
          <Field label="Saved searches" className="min-w-36 max-w-full">
            {props => <Select {...props} value={savedName} onChange={event => fill(event.target.value)}>
              <option value="">Choose a search</option>
              {saved.map(item => <option key={item.name} value={item.name}>{visibleText(item.name)}</option>)}
            </Select>}
          </Field>
          {savedName && <Button variant="outline" onClick={() => void remember(savedName, null)}>Remove search</Button>}
        </div>}
        {error && <p role="alert" className="shrink-0 text-danger [overflow-wrap:anywhere]">{error}</p>}
        {busy && <p role="status" className="flex shrink-0 items-center gap-2">
          <Busy />{busy === 'stopping' ? 'Waiting for Rizin to finish this report…' : 'Searching…'}
        </p>}
        {busy && reading && <p className="text-xs tabular-nums">{formatPosition(reading)}</p>}
        {result && <>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <span role="status">{result.state === 'not-analyzed' ? result.message
              : `${result.total.toLocaleString()} ${result.total === 1 ? 'match' : 'matches'}` + (result.message ? '. ' + result.message : ' across the search range')}</span>
            {result.next && !busy && <Button size="sm" variant="outline" onClick={() => void searchRest(result)}>Search the rest</Button>}
            <Button size="sm" variant="outline" onClick={async () => {
              const name = (await askText('Save search as', { value: savedName || query.trim().slice(0, 60), most: 80 }))?.trim();
              if (name) void remember(name, result.query);
            }}>Save search</Button>
          </div>
          <div className="flex min-h-64 flex-1 flex-col border border-rule">
            <DataTable heading className="flex-1" title="Workspace matches" empty="Nothing matches this search." noun={['match', 'matches']} rows={rows} columns={result.functions ? inFunctions : columns}
              source={async () => ({ project: await instance.exportedProject() })} options={{ ...asked(result.query), result: result.message }}
              part={result.state === 'partial' ? 'partial' : undefined}
              onNavigate={value => { seek(value); close(); }}
              onFile={offset => {
                if (offset < instance.imageSize) { showBytes(offset); close(); }
              }} />
          </div>
        </>}
      </DialogPanel>
    </Dialog>
  );
}
