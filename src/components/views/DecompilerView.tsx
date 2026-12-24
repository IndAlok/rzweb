import { addressValue, requireAddress, type Address } from '@/lib/rizin/analysisModel';
import { listingLine } from '@/lib/rizin/listing';
import { useMemo, useEffect, useRef, useState, type ReactNode } from 'react';
import { createStore, useStore } from 'zustand';
import { useEngineData } from '@/hooks';
import { composes, opensBeside } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { tabState } from '@/lib/utils/tabState';
import { FileCode2, Copy, Check, ArrowDown, ArrowUp, RefreshCw, Download } from 'lucide-react';
import type { RizinInstance } from '@/lib/rizin';

import { toast } from 'sonner';
import { downloadBytes } from '@/lib/utils/download';
import { listingEngines, type DecompilerChoice } from '../../../mcp/src/decompiler';

interface DecompilerViewProps {
  onSeek: (address: string) => void;
  onBeside?: (address: string) => void;
  rizin: RizinInstance;
  revision: number;
  address: Address;
  // changes with every jump, also with one to the same address.
  jump: unknown;
  // has a place of its own in the second pane.
  pinned?: boolean;
  className?: string;
}

interface ListingState {
  engine: DecompilerChoice;
  // the function that was searched.
  start?: Address;
  query: string;
  match: number;
  // a page opened by hand, and what was selected then.
  opened?: { page: number; at: Address; jump: unknown };
}

const create = () => createStore<ListingState>(() => ({ engine: 'auto', query: '', match: 0 }));
const stateOf = tabState(create);
const pinnedStateOf = tabState(create);

const KEYWORDS = new Set([
  'if', 'else', 'while', 'for', 'return', 'goto', 'break', 'continue', 'switch', 'case', 'default',
  'do', 'sizeof', 'struct', 'union', 'enum', 'typedef', 'const', 'static', 'extern', 'void', 'int',
  'char', 'long', 'short', 'unsigned', 'signed', 'float', 'double', 'bool', 'volatile', 'register',
]);

const TOKEN_RE =
  /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(0[xX][0-9a-fA-F]+|\b\d+\b)|([A-Za-z_]\w*)|(\s+)|([^\sA-Za-z_]+)/g;

// Token highlighter; React escapes each span's text, so this stays injection-safe.
function highlightLine(line: string, lineKey: number): ReactNode[] {
  const parts: ReactNode[] = [];
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  let token = 0;
  while ((match = TOKEN_RE.exec(line)) !== null) {
    const [text, comment, str, num, ident, ws] = match;
    if (ws) {
      parts.push(text);
    } else if (comment) {
      parts.push(<span key={`${lineKey}-${token}`} className="italic text-muted-foreground">{text}</span>);
    } else if (str) {
      parts.push(<span key={`${lineKey}-${token}`} className="text-emerald-700 dark:text-emerald-400">{text}</span>);
    } else if (num) {
      parts.push(<span key={`${lineKey}-${token}`} className="text-amber-700 dark:text-amber-400">{text}</span>);
    } else if (ident && KEYWORDS.has(ident)) {
      parts.push(<span key={`${lineKey}-${token}`} className="text-purple-700 dark:text-purple-400">{text}</span>);
    } else {
      parts.push(text);
    }
    token++;
  }
  return parts;
}

const labels: Record<DecompilerChoice, string> = {
  auto: 'Automatic', pdg: 'Ghidra', pdd: 'jsdec', pdc: 'pdc', pseudo: 'Pseudo-disassembly',
};
const pageLength = 200;
const action = 'flex items-center gap-1 rounded px-2 py-1 hover:bg-accent disabled:opacity-40';

export function DecompilerView({ rizin, revision, address, jump, pinned = false, onSeek, onBeside, className }: DecompilerViewProps) {
  const store = useMemo(() => (pinned ? pinnedStateOf : stateOf)(rizin), [rizin, pinned]);
  const engine = useStore(store, state => state.engine);
  const [attempt, setAttempt] = useState(0);
  const { value: owner, error } = useEngineData(rizin, address, revision, async rz => {
    const found = await rz.describeFunction(address);
    return { start: addressValue(found?.address) ?? address, name: found?.record.name };
  });
  // the listing stays until the function of the next address is known.
  const [shown, setShown] = useState(owner);
  if (owner && owner !== shown) setShown(owner);
  const available = listingEngines(rizin.getCommandCatalog());
  return (
    <div className={cn('flex h-full min-w-0 flex-col', className)}>
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/30 px-3 py-2 text-xs">
        <FileCode2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-mono">{shown?.name || requireAddress(shown?.start ?? address)}</span>
        <select aria-label="Listing engine" value={engine} className="max-w-full rounded border border-border bg-background p-1"
          onChange={(event) => store.setState({ engine: event.target.value as DecompilerChoice })}>
          <option value="auto">Automatic</option>
          {available.map((id) => <option key={id} value={id}>{labels[id]}</option>)}
          <option value="pseudo">{labels.pseudo}</option>
        </select>
        <button type="button" className={action} onClick={() => setAttempt((n) => n + 1)}>
          <RefreshCw size={13} /> Retry
        </button>
      </div>
      {error ? <p role="alert" className="p-4 text-sm">{error}</p>
        : !shown ? <p role="status" className="p-4 text-sm">Rendering function…</p>
        : <Listing key={[shown.start, engine, attempt].join('-')} rizin={rizin} revision={revision} address={address} jump={jump}
          onSeek={onSeek} onBeside={onBeside} selected={engine} start={shown.start} store={store} />}
    </div>
  );
}

interface ListingProps extends DecompilerViewProps {
  selected: DecompilerChoice;
  start: Address;
  store: ReturnType<typeof stateOf>;
}

function Listing({ rizin, revision, selected, start, address, jump, onSeek, onBeside, store }: ListingProps) {
  const { value: result, error } = useEngineData(rizin, selected, revision, engine => engine.getDecompilation(start, selected));
  const [copied, setCopied] = useState(false);
  const kept = useStore(store);
  const { query, match, opened } = kept.start === start ? kept : { query: '', match: 0 };
  const matchLine = useRef<HTMLDivElement>(null);
  const currentLine = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => result?.code.split('\n') ?? [], [result]);
  const hits = useMemo(() => {
    const term = query.toLowerCase();
    return term ? lines.flatMap((line, i) => line.toLowerCase().includes(term) ? [i] : []) : [];
  }, [query, lines]);
  // a refreshed listing can be shorter.
  const hit = Math.min(match, Math.max(0, hits.length - 1));
  const active = hits[hit];
  const current = useMemo(() => result ? listingLine(result.addresses, address) : -1, [result, address]);

  // a page opened by hand stays until the next jump, also while another view or tab is open.
  const [since] = useState(jump);
  const byHand = opened?.at === address && (opened.jump === jump || since === jump) ? opened : undefined;
  const pageOf = (line: number) => Math.floor(Math.max(0, line) / pageLength);
  const page = Math.min(byHand?.page ?? pageOf(current), pageOf(lines.length - 1));
  const first = page * pageLength;
  const update = (change: Partial<ListingState>) => store.setState({ start, query, match, opened: byHand, ...change });
  const openPage = (page: number) => ({ opened: { page, at: address, jump } });

  useEffect(() => {
    if (opened !== byHand) store.setState({ opened: byHand });
  }, [store, opened, byHand]);

  const loaded = !!result;
  useEffect(() => {
    if (!byHand) currentLine.current?.scrollIntoView({ block: 'nearest' });
    else if (matchLine.current) matchLine.current.scrollIntoView({ block: 'nearest' });
    else scroll.current?.scrollTo(0, 0);
  }, [loaded, address, jump, byHand]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  function move(step: number) {
    if (!hits.length) return;
    const next = (hit + hits.length + step) % hits.length;
    update({ match: next, ...openPage(pageOf(hits[next])) });
  }

  if (error) return <p role="alert" className="p-4 text-sm">{error}</p>;
  if (!result) return <p role="status" className="p-4 text-sm">Rendering function…</p>;
  if (!result.code) return <p role="status" className="p-4 text-sm">No listing at this address. Select an analyzed function.</p>;

  const name = 'function-' + requireAddress(start).slice(2) + '-' + result.engine;
  const save = (content: string, suffix: string) => downloadBytes(new TextEncoder().encode(content), name + suffix);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(result.code);
      setCopied(true);
    } catch {
      toast.error('Clipboard unavailable. Select the text or download the listing.');
    }
  };
  return (
    <>
      {result.notice && <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground">{result.notice}</p>}
      <div className="flex flex-wrap items-center gap-1 border-b border-border px-2 py-1 text-xs">
        <span className="px-1 font-medium">{labels[result.engine]}</span>
        <input type="search" aria-label="Search listing" placeholder="Find a line" value={query}
          className="min-w-24 flex-1 rounded border border-border bg-background px-2 py-1"
          onChange={(event) => {
            const query = event.target.value;
            const found = lines.findIndex((line) => line.toLowerCase().includes(query.toLowerCase()));
            update({ query, match: 0, ...(query ? openPage(pageOf(found)) : { opened: undefined }) });
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !composes(event.nativeEvent)) { event.preventDefault(); move(event.shiftKey ? -1 : 1); }
          }} />
        {query && <>
          <span role="status">{hits.length ? (hit + 1) + ' / ' + hits.length : 'No matches'}</span>
          <button className={action} disabled={!hits.length} aria-label="Previous matching line" onClick={() => move(-1)}><ArrowUp size={14} /></button>
          <button className={action} disabled={!hits.length} aria-label="Next matching line" onClick={() => move(1)}><ArrowDown size={14} /></button>
        </>}
        <button className={action} onClick={copy}>{copied ? <Check size={13} /> : <Copy size={13} />}{copied ? 'Copied' : 'Copy'}</button>
        <button className={action} onClick={() => save(result.code, '.txt')}><Download size={13} /> Text</button>
        <button className={action} aria-label="Export listing with addresses" onClick={() => save(JSON.stringify({
          address: requireAddress(start), ...result,
        }, null, 2), '.json')}>JSON</button>
      </div>
      {lines.length > pageLength && <div className="flex items-center justify-between border-b border-border px-2 py-1 text-xs">
        <button className={action} disabled={!page} onClick={() => update(openPage(page - 1))}>Previous</button>
        {first + 1}–{Math.min(lines.length, first + pageLength)} of {lines.length}
        <button className={action} disabled={first + pageLength >= lines.length} onClick={() => update(openPage(page + 1))}>Next</button>
      </div>}
      <div ref={scroll} className="min-h-0 flex-1 overflow-auto" aria-label="Function listing" tabIndex={0}>
        <div className="min-w-max py-2 font-mono text-xs leading-5">
          {lines.slice(first, first + pageLength).map((line, local) => {
            const i = local + first;
            const target = result.addresses[i];
            const marked = target !== null && target === result.addresses[current];
            return (
              <div key={i} ref={node => {
                if (i === active) matchLine.current = node;
                if (i === current) currentLine.current = node;
              }} aria-current={marked || undefined}
                className={cn('flex gap-3 border-l-2 px-3', marked ? 'border-primary bg-primary/10' : 'border-transparent hover:bg-muted',
                  i === active && 'bg-warning/20 hover:bg-warning/20')}>
                <span aria-hidden className="w-8 select-none text-right text-muted-foreground">{i + 1}</span>
                <div className="w-[18ch] text-right">
                  {target && <button className="text-primary hover:underline" title={'Open instruction at ' + target}
                    onClick={event => (opensBeside(event) && onBeside || onSeek)(target)}>{target}</button>}
                </div>
                <code className="whitespace-pre">{highlightLine(line, i)}</code>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
