import { useEffect, useMemo, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { runtimeReport } from '@/lib/rizin/runtimeAssets';
import { downloadBytes } from '@/lib/utils/download';
import { Button } from './Button';
import { ProblemReport } from './ProblemReport';
import {
  dispositions, filterInventory, type Disposition, type RuntimeInventory,
} from '../../../mcp/src/runtimeInventory';

const pageSize = 25;
const field = 'min-w-0 rounded border border-border bg-background px-2 py-1.5 text-xs';
const base = import.meta.env.VITE_WASM_BASE_URL?.replace(/\/+$/, '');
const manifestPin = import.meta.env.VITE_RIZIN_MANIFEST_SHA256;
const inventoryPin = import.meta.env.VITE_RIZIN_INVENTORY_SHA256;
type Report = Awaited<ReturnType<typeof runtimeReport>>;

function Evidence({ inventory }: { inventory: RuntimeInventory }) {
  const [status, setStatus] = useState<Disposition | ''>('');
  const [family, setFamily] = useState('');
  const [search, setSearch] = useState('');
  const [start, setStart] = useState(0);
  const rows = useMemo(
    () => filterInventory(inventory, search, status || undefined, family),
    [inventory, search, status, family],
  );
  const counts = family ? inventory.coverage[family] : undefined;
  return (
    <section className="space-y-2">
      <h4 className="text-sm font-semibold">Native comparison</h4>
      <p className="text-xs text-muted-foreground">
        Verified results cover the listed fixtures and checks. Unverified entries have no behavior test.
        Partial results include missing reports and differences in declarations.
      </p>
      <input type="search" className={field + ' w-full'} value={search}
        aria-label="Search runtime inventory" placeholder="Find a command, setting, plugin or file"
        onChange={(event) => { setSearch(event.target.value); setStart(0); }} />
      <div className="flex gap-2">
        <select className={field + ' flex-1'} aria-label="Interface and family" value={family}
          onChange={(event) => { setFamily(event.target.value); setStart(0); }}>
          <option value="">All interfaces and families</option>
          {Object.keys(inventory.coverage).sort().map((name) => <option key={name}>{name}</option>)}
        </select>
        <select className={field} aria-label="Verification status" value={status}
          onChange={(event) => { setStatus(event.target.value as typeof status); setStart(0); }}>
          <option value="">All statuses</option>
          {dispositions.map((name) => <option key={name}>{name}</option>)}
        </select>
      </div>
      {counts && <p className="text-xs">
        {counts.verified} of {counts.applicable} applicable entries verified · {counts.partial} partial ·{' '}
        {counts.unverified} unverified · {counts.unsupported} unsupported · {counts.regression} regressions
      </p>}
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-xs tabular-nums" role="status">
          {rows.length ? (start + 1) + '–' + Math.min(start + pageSize, rows.length) + ' of ' + rows.length : 'No matches'}
        </span>
        <div className="flex gap-1">
          <Button size="sm" variant="outline" disabled={!start} onClick={() => setStart(start - pageSize)}>Previous</Button>
          <Button size="sm" variant="outline" disabled={start + pageSize >= rows.length}
            onClick={() => setStart(start + pageSize)}>Next</Button>
        </div>
      </div>
      <div className="divide-y divide-border border-y border-border text-xs">
        {rows.slice(start, start + pageSize).map(([id, row]) => (
          <details key={id} className="py-2 [overflow-wrap:anywhere]">
            <summary className="cursor-pointer">
              <span className="float-right pl-2 text-muted-foreground">{row.status}</span>
              <code>{id}</code>
            </summary>
            <div className="mt-2 space-y-1 pl-3">
              <p>{row.reason}</p>
              <p className="text-muted-foreground">{row.interface} · {row.family}</p>
              {row.checks?.map((test, i) => (
                <p key={i}>{[test.fixture, test.suite, test.stage, test.command, test.status].filter(Boolean).join(' · ')}</p>
              ))}
              {row.declaration && <pre className="whitespace-pre-wrap">{JSON.stringify(row.declaration, null, 2)}</pre>}
              {row.nativeDeclaration && <pre className="whitespace-pre-wrap">Native {JSON.stringify(row.nativeDeclaration, null, 2)}</pre>}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}

function PinnedReport() {
  const [data, setData] = useState<Report>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void runtimeReport(base, manifestPin, inventoryPin,
      (input, init) => fetch(input, { ...init, signal: abort.signal })
    ).then((result) => {
      if (!abort.signal.aborted) setData(result);
    }).catch((reason) => {
      if (!abort.signal.aborted) setError(String(reason));
    });
    return () => abort.abort();
  }, [retry]);
  if (error) return (
    <div className="space-y-2">
      <p role="alert" className="text-sm">{error}</p>
      <Button size="sm" variant="outline" onClick={() => { setError(''); setRetry(retry + 1); }}>
        <RefreshCw className="h-3.5 w-3.5" /> Retry
      </Button>
    </div>
  );
  if (!data) return <p role="status">Checking the runtime manifest…</p>;
  const { manifest: m, inventory, report } = data;
  const build = m.provenance;
  return (
    <>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs [overflow-wrap:anywhere]">
        <dt>Rizin</dt><dd>{m.version} · {m.variant}</dd>
        <dt>Source</dt><dd className="font-mono">{m.source}</dd>
        <dt>Manifest</dt><dd className="font-mono">{manifestPin}</dd>
        <dt>Session API</dt><dd>{m.sessionAbi ? 'v' + m.sessionAbi.version + ' · ' + m.sessionAbi.functions.length + ' functions' : 'Legacy'}</dd>
        <dt>Data</dt><dd>{m.databases?.length ?? 'Unknown'} installed files</dd>
        {build && <>
          <dt>Built with</dt><dd>Emscripten {build.compiler.version} · Meson {build.meson}</dd>
          <dt>Subprojects</dt><dd>{Object.keys(build.subprojects).length}</dd>
        </>}
        {inventory && <><dt>Fixtures</dt><dd>{Object.keys(inventory.fixtures).length}</dd></>}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => downloadBytes(new Uint8Array(data.raw), 'manifest.json')}>
          <Download className="h-3.5 w-3.5" /> Manifest
        </Button>
        {report && <Button size="sm" variant="outline" onClick={() => downloadBytes(new Uint8Array(report), 'inventory.json')}>
          <Download className="h-3.5 w-3.5" /> Native report
        </Button>}
      </div>
      {inventory ? <Evidence inventory={inventory} /> :
        <p className="text-xs text-muted-foreground">This package includes no native comparison report.</p>}
    </>
  );
}

export function RuntimeReport() {
  return (
    <section className="space-y-4">
      <h3 className="text-sm font-semibold">Rizin runtime</h3>
      <p className="text-xs text-muted-foreground">
        Browser sessions use a virtual file system. Host processes, system shells and native dynamic libraries are unavailable.
      </p>
      {manifestPin && base ? <PinnedReport /> :
        <p className="text-xs">This build has no pinned manifest. Runtime verification details are available in the offline package.</p>}
      <h3 className="text-sm font-semibold">Problem report</h3>
      <ProblemReport />
    </section>
  );
}
