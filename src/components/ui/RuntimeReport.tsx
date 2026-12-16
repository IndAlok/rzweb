import { Fragment, useEffect, useMemo, useState } from 'react';
import { noteShown } from '@/lib/failures';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { runtimeReport } from '@/lib/rizin/runtimeAssets';
import { downloadBytes } from '@/lib/utils/download';
import { Button } from './Button';
import { OwnPlugins } from './OwnPlugins';
import { ProblemReport } from './ProblemReport';
import { installedData } from '../../../mcp/src/referenceData';
import { versionText } from '../../../mcp/src/runtimeManifest';
import {
  dispositions, filterInventory, type Disposition, type RuntimeInventory,
} from '../../../mcp/src/runtimeInventory';

const pageSize = 25;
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
  const counts = useMemo(() => {
    const chosen = family ? [inventory.coverage[family]] : Object.values(inventory.coverage);
    const sum = (key: keyof typeof chosen[number]) => chosen.reduce((all, row) => all + row[key], 0).toLocaleString('en');
    return { verified: sum('verified'), applicable: sum('applicable'), partial: sum('partial'), unverified: sum('unverified'), unsupported: sum('unsupported'), regression: sum('regression') };
  }, [inventory, family]);
  return (
    <section className="space-y-2">
      <h4 className="font-semibold">Comparison with Rizin outside of the browser</h4>
      <p className="text-ink-2">
        Verified results cover the listed fixtures and checks. Unverified entries have no behavior test.
        Partial results include missing reports and differences in declarations.
      </p>
      <input type="search" className="field sm w-full" value={search}
        aria-label="Search the comparison" placeholder="Find a command, setting, plugin or file"
        onChange={(event) => { setSearch(event.target.value); setStart(0); }} />
      <div className="flex gap-2">
        <select className="field sm min-w-0 flex-1" aria-label="Interface and family" value={family}
          onChange={(event) => { setFamily(event.target.value); setStart(0); }}>
          <option value="">All interfaces and families</option>
          {Object.keys(inventory.coverage).sort().map((name) => <option key={name}>{name}</option>)}
        </select>
        <select className="field sm" aria-label="Verification status" value={status}
          onChange={(event) => { setStatus(event.target.value as typeof status); setStart(0); }}>
          <option value="">All statuses</option>
          {dispositions.map((name) => <option key={name}>{name}</option>)}
        </select>
      </div>
      <p role="status">
        {counts.verified} of {counts.applicable} entries verified, {counts.partial} partial,{' '}
        {counts.unverified} unverified, {counts.unsupported} unsupported, {counts.regression} regressions
      </p>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="tabular-nums text-ink-2" role="status">
          {rows.length ? (start + 1) + '–' + Math.min(start + pageSize, rows.length) + ' of ' + rows.length : 'No matches'}
        </span>
        <div className="flex gap-1">
          <Button size="sm" variant="outline" disabled={!start} onClick={() => setStart(start - pageSize)}>Previous</Button>
          <Button size="sm" variant="outline" disabled={start + pageSize >= rows.length}
            onClick={() => setStart(start + pageSize)}>Next</Button>
        </div>
      </div>
      <div className="divide-y divide-rule border-y border-rule">
        {rows.slice(start, start + pageSize).map(([id, row]) => (
          <details key={id} className="py-2 [overflow-wrap:anywhere]">
            <summary>
              <span className="float-right pl-2 text-ink-2">{row.status}</span>
              <code translate="no" className="font-mono text-xs">{id}</code>
            </summary>
            <div className="mt-2 space-y-1 pl-3">
              <p>{row.reason}</p>
              <p className="text-ink-2">{row.interface}, {row.family}</p>
              {row.owner && <p className="text-ink-2">Owner {row.owner}{row.review && ', look at it again with Rizin ' + row.review}</p>}
              {row.checks?.map((test, i) => (
                <p key={i}>{[test.fixture ?? test.assertion, test.suite, test.stage, test.command, test.status].filter(Boolean).join(', ')}</p>
              ))}
              {row.declaration && <pre className="whitespace-pre-wrap font-mono text-xs">{JSON.stringify(row.declaration, null, 2)}</pre>}
              {row.nativeDeclaration && <pre className="whitespace-pre-wrap font-mono text-xs">Rizin outside of the browser {JSON.stringify(row.nativeDeclaration, null, 2)}</pre>}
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
      if (!abort.signal.aborted) {
        noteShown('runtime-report', reason);
        setError(reasonOf(reason));
      }
    });
    return () => abort.abort();
  }, [retry]);
  if (error) return (
    <div className="space-y-2">
      <p role="alert" className="text-danger">{error}</p>
      <Button size="sm" variant="outline" onClick={() => { setError(''); setRetry(retry + 1); }}>Retry</Button>
    </div>
  );
  if (!data) return <p role="status">Checking the engine files…</p>;
  const { manifest: m, inventory, report } = data;
  const build = m.provenance;
  return (
    <>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1 [overflow-wrap:anywhere] [&>dt]:text-ink-2">
        <dt>Rizin</dt><dd>{versionText(m)}</dd>
        <dt>Source</dt><dd className="font-mono text-xs leading-5">{m.source}</dd>
        <dt>Hash of the file list</dt><dd className="font-mono text-xs leading-5">{manifestPin}</dd>
        <dt>Calls of the page</dt><dd>{m.sessionAbi ? 'version ' + m.sessionAbi.version + ', ' + m.sessionAbi.functions.length + ' functions' : 'an earlier version'}</dd>
        <dt>Data</dt><dd>{m.databases?.length ?? 'Unknown'} installed files</dd>
        {build && <>
          <dt>Built with</dt><dd>Emscripten {build.compiler.version}, Meson {build.meson}</dd>
          <dt>Subprojects</dt><dd>{Object.keys(build.subprojects).length}</dd>
        </>}
        {m.plugins?.map(({ name, url, commit, license }) => <Fragment key={name}>
          <dt>{name}</dt><dd>{license}, {url.replace(/\.git$/, '')}<span className="block font-mono text-xs leading-5">{commit}</span></dd>
        </Fragment>)}
        {installedData(m.databases)?.map(({ name, files }) => <Fragment key={name}>
          <dt>{name}</dt><dd>{files ? files.toLocaleString('en') + (files === 1 ? ' file' : ' files') : 'None'}</dd>
        </Fragment>)}
        {inventory && <><dt>Fixtures</dt><dd>{Object.keys(inventory.fixtures).length}</dd></>}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => downloadBytes(new Uint8Array(data.raw), 'manifest.json')}>Save the list of engine files</Button>
        {report && <Button size="sm" variant="outline" onClick={() => downloadBytes(new TextEncoder().encode(report), 'inventory.json')}>Save the comparison</Button>}
      </div>
      {inventory ? <Evidence inventory={inventory} /> :
        <p className="text-ink-2">An engine can come with a list of the commands whose answers were compared with those of Rizin on a computer. There is no such list in this build.</p>}
    </>
  );
}

export function RuntimeReport() {
  return (
    <section className="space-y-4">
      <h3 className="font-semibold">Engine report</h3>
      <p className="text-ink-2">
        Rizin sees only the files that you open here. It cannot reach programs that run on this computer, its shell or its libraries.
      </p>
      {manifestPin && base ? <PinnedReport /> :
        <p>This build does not say from which engine files it was made. The offline package does.</p>}
      {manifestPin && base && <OwnPlugins />}
      <h3 className="font-semibold">Problem report</h3>
      <ProblemReport />
    </section>
  );
}
