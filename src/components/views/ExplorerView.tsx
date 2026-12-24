import { readDebugCompanion, rememberDebugCompanion } from '@/lib/rizin/contextStore';
import { loadDebugCompanion, privateCompanions } from '@/lib/rizin/debugCompanion';
import type { CompanionRecords } from '../../../mcp/src/elfCompanion';
import { TypeWorkspace, type TypeSelection } from './TypeWorkspace';
import type { Address } from '@/lib/rizin/analysisModel';
import {
  recordContent, selectRecords, sortedBy, type RecordSort, tables, tableSources, type Table, describe, offsetsIn, readTable, sourceWindow,
} from '@/lib/rizin/records';
import { exportFormats, exportTable, type ExportFormat } from '../../../mcp/src/exportManifest';
import { useEngineData, useKept, useSteady } from '@/hooks';
import { downloadBytes } from '@/lib/utils/download';
import { toast } from '@/lib/toast';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input } from '@/components/ui';
import type { RizinInstance } from '@/lib/rizin';
import { FindingsReport } from './FindingsReport';
import { RecordRow } from './RecordRow';
import { TypedAddressForm } from './TypedAddressForm';

const pageSize = 100;

interface ExplorerProps {
  // chosen in a menu: a table, or a file to attach.
  wanted?: { table: Table } | { debug: File };
  onWantedTaken: () => void;
  projectId: string;
  currentAddress: Address;
  rizin: RizinInstance;
  revision: number;
  inspect: (address: string) => void;
  onSeek: (address: Address) => void;
  onHex: (address: Address) => void;
  onPhysical: (offset: number) => void;
}

const nothing: Partial<Record<Table, string>> = {
  tj: 'No records. Check the target and the installed Rizin databases.',
  tccj: 'No records. Check the target and the installed Rizin databases.',
  aclj: 'No records. Only a full analysis (aaa) recovers classes.',
  avglj: 'No records. Preview a type at an address to keep it there.',
  ecHj: 'No highlights. To set one, point at an instruction in the disassembly and choose its color.',
  ahlj: 'No hints. To set one, inspect an instruction and open Decode overrides.',
  Cdlj: 'No data marks. To set one, inspect an address and open Decode overrides.',
  Cslj: 'No text marks. To set one, inspect an address and open Decode overrides.',
  Cflj: 'No record marks. To set one, inspect an address and open Decode overrides.',
};

export function ExplorerView({ wanted, onWantedTaken, rizin, revision, projectId, currentAddress, inspect, onSeek, onHex, onPhysical }: ExplorerProps) {
  const [companion, setCompanion] = useState<CompanionRecords | null>(() => privateCompanions.get(rizin) ?? null);
  const [useCompanion, setUseCompanion] = useState(true);
  const [attaching, setAttaching] = useState(false);
  const [companionError, setCompanionError] = useState('');
  const companionRequest = useRef<AbortController | null>(null);
  const [typeSelection, setTypeSelection] = useState<TypeSelection>();
  const [table, setTable] = useKept<Table>('Explorer', 'tj');
  const [sort, setSort] = useKept<RecordSort>('Explorer/sort', 'native');
  const [sources, setSources] = useState(new Map<string, string[]>());
  const [query, setQuery] = useKept('Explorer/query', '');
  const [page, setPage] = useKept('Explorer/page', 0);
  const [refresh, setRefresh] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [report, setReport] = useState(false);

  useEffect(() => {
    let active = true;
    if (!rizin.temporary) void readDebugCompanion(projectId).then(result => {
      if (active && result) setCompanion(result);
    }).catch(error => { if (active) setCompanionError(String(error)); });
    return () => { active = false; companionRequest.current?.abort(); };
  }, [projectId, rizin]);

  const debugRows = companion && useCompanion && (table === 'ixfj' || table === 'ixj' || table === 'isj')
    ? companion.reports[table] : undefined;
  const { value: loaded, error } = useEngineData(rizin, debugRows ?? table, revision + refresh, async engine => {
    const read = async (id: Table) => readTable(id, await engine.executeCommandDetailed(id), engine.currentFile?.target);
    const [items, maps] = await Promise.all([debugRows ?? read(table), read('omlj')]);
    return { items, maps };
  });
  const rows = useMemo(() => {
    const offsetIn = offsetsIn(loaded?.maps ?? [], rizin.imageSize, !!rizin.currentFile?.target);
    return (loaded?.items ?? []).map(item => describe(item, table, offsetIn));
  }, [rizin, table, loaded]);
  const status = error ? `Could not load ${tables[table]}. Check engine support and the output limit.`
    : !loaded ? 'Loading…' : rows.length ? '' : nothing[table] ?? 'No records for this file.';
  const origin = debugRows ? 'Debug companion ' + companion!.fileName : tableSources[table];

  const filtered = useMemo(() => selectRecords(rows, query, sort), [rows, query, sort]);
  // the list can get shorter than the page that was open.
  const start = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1)) * pageSize;
  // an open row stays the same one when others come before it.
  const copies = new Map<string, number>();
  const shown = filtered.slice(start, start + pageSize).map(row => {
    const place = row.name + '/' + row.exact;
    const copy = copies.get(place) ?? 0;
    copies.set(place, copy + 1);
    return { key: place + '/' + copy, row };
  });
  const classes = useMemo(() => new Set(table === 'icj' || table === 'aclj' ? rows.map(row => row.name) : []), [table, rows]);

  function openTable(next: Table, filter = '') {
    setTable(next);
    setQuery(filter);
    setPage(0);
  }

  async function download(format: ExportFormat) {
    setExporting(true);
    try {
      const files = await exportTable(format, tables[table] + '.' + format, { project: await rizin.exportedProject() },
        { table: tables[table], command: table, origin, filter: query.trim() || undefined, sort: sortedBy(sort) }, recordContent(filtered));
      for (const [name, data] of Object.entries(files)) downloadBytes(data, name);
    } catch (error) {
      toast.error(tables[table] + ' not exported', { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setExporting(false);
    }
  }

  async function attachDebug(file: File) {
    companionRequest.current?.abort();
    const operation = new AbortController();
    companionRequest.current = operation;
    setAttaching(true);
    setCompanionError('');
    try {
      const result = await loadDebugCompanion(rizin, file, operation.signal);
      if (rizin.temporary) privateCompanions.set(rizin, result);
      else await rememberDebugCompanion(projectId, rizin.fileHash, result);
      operation.signal.throwIfAborted();
      setCompanion(result);
      setUseCompanion(true);
      openTable('ixj');
    } catch (error) {
      if (!operation.signal.aborted) setCompanionError(error instanceof Error ? error.message : String(error));
    } finally {
      if (companionRequest.current === operation) {
        companionRequest.current = null;
        if (!operation.signal.aborted) setAttaching(false);
      }
    }
  }

  async function detachDebug() {
    setCompanionError('');
    try {
      if (rizin.temporary) privateCompanions.delete(rizin);
      else await rememberDebugCompanion(projectId, rizin.fileHash, null);
      setCompanion(null);
    } catch (error) {
      setCompanionError(String(error));
    }
  }

  const { take } = useSteady({
    take: (next: NonNullable<typeof wanted>) => {
      if ('debug' in next) void attachDebug(next.debug);
      else openTable(next.table);
      onWantedTaken();
    },
  });
  useEffect(() => { if (wanted) take(wanted); }, [wanted, take]);

  async function attach(path: string, file: File) {
    if (file.size > 4 * 1024 * 1024) return toast.error('Choose a source file up to 4 MiB.');
    try {
      const lines = (await file.text()).split(/\r?\n/);
      setSources(previous => new Map(previous).set(path, lines));
    } catch { toast.error('Could not read source file.'); }
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto text-xs">
      <div className="flex flex-wrap items-center gap-2 border-b p-2">
        <select aria-label="Record type" className="h-8 rounded border bg-background px-2" value={table}
          onChange={event => openTable(event.target.value as Table)}>
          {Object.entries(tables).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <Input aria-label="Filter records" placeholder="Filter fields or address" className="h-8 min-w-32 flex-1"
          value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} />
        <select aria-label="Sort records" className="h-8 rounded border bg-background px-2" value={sort}
          onChange={event => { setSort(event.target.value as RecordSort); setPage(0); }}>
          <option value="native">Native order</option><option value="name">Name</option>
          <option value="address">Virtual address</option><option value="physical">File offset</option>
        </select>
        {rizin.hasApplyProject && <Button variant="outline" size="sm" onClick={() => setTypeSelection('import')}>Import C header</Button>}
        <Button variant="outline" size="sm" onClick={() => setReport(true)}>Findings report</Button>
        <Button variant="outline" size="sm" onClick={() => setRefresh(v => v + 1)}>Refresh</Button>
        {(Object.keys(exportFormats) as ExportFormat[]).map(format => <Button key={format} variant="outline" size="sm"
          disabled={exporting || !filtered.length} onClick={() => void download(format)}>Export {exportFormats[format]}</Button>)}
      </div>
      {!rizin.currentFile?.target && <div className="flex flex-wrap items-center gap-2 border-b px-3 py-1">
        <label>ELF debug companion{' '}
          <input type="file" aria-label="ELF debug companion" disabled={attaching} onChange={event => {
            const file = event.currentTarget.files?.[0];
            if (file) void attachDebug(file);
            event.currentTarget.value = '';
          }} />
        </label>
        {attaching && <span role="status">Checking identity and reading debug records…</span>}
        {companion && <>
          <span className="break-all" title={companion.identity.buildId ?? undefined}>
            {companion.fileName} · Verified {companion.identity.source}
          </span>
          <label><input type="checkbox" checked={useCompanion} onChange={event => setUseCompanion(event.target.checked)} /> Show companion records</label>
          <button className="underline" disabled={attaching} onClick={() => void detachDebug()}>Detach debug file</button>
        </>}
        {companionError && <p role="alert" className="basis-full text-destructive">{companionError}</p>}
      </div>}
      <div className="flex items-center gap-2 border-b px-3 py-1">
        <span role="status" className="mr-auto text-muted-foreground">{status || (filtered.length
          ? `${start + 1}–${Math.min(start + pageSize, filtered.length)} of ${filtered.length}`
          : 'No matches')}</span>
        <span className="text-muted-foreground">{origin} · <code>{table}</code></span>
        <Button variant="ghost" size="sm" disabled={!start} onClick={() => setPage(start / pageSize - 1)}>Previous</Button>
        <Button variant="ghost" size="sm" disabled={start + pageSize >= filtered.length} onClick={() => setPage(start / pageSize + 1)}>Next</Button>
      </div>
      <div key={`${table}-${start}-${query}`} className="min-h-32 flex-1 overflow-auto font-mono">
        {shown.map(({ key, row }) => {
          const { name, detail, exact, source, line } = row;
          return (
            <RecordRow key={key} row={row} table={table} inspect={inspect} onSeek={onSeek} onHex={onHex} onPhysical={onPhysical}
              classLink={name => classes.has(name) ? () => openTable(table, name) : undefined}
              onType={['tj', 'tsj', 'tuj', 'tej', 'ttj', 'tfj', 'tccj'].includes(table) ? () => setTypeSelection({
                name, category: table === 'tccj' ? 'convention' : table === 'tfj' ? 'callable' : 'type',
              }) : undefined}>
              {table === 'avglj' && exact && rizin.hasApplyProject && <div className="p-3">
                <TypedAddressForm key={name + detail} rizin={rizin} address={exact} type={detail} kept={{ name, type: detail }} />
              </div>}
              {source && line !== null && <div className="p-3">
                <label>Match local source to {source} for this view{' '}
                  <input type="file" onChange={e => {
                    const file = e.target.files?.[0];
                    if (file) void attach(source, file);
                    e.target.value = '';
                  }} />
                </label>
                {sources.has(source) && <>
                  <button className="underline" onClick={() => setSources(prev => {
                    const next = new Map(prev);
                    next.delete(source);
                    return next;
                  })}>Detach</button>
                  {line < 1 || line > sources.get(source)!.length ? <p>Line outside the attached file.</p>
                    : <pre className="overflow-auto">{sourceWindow(sources.get(source)!, line).map(row =>
                      <div key={row.number} className={row.number === line ? 'bg-accent font-bold' : ''}>{row.number}  {row.content}</div>
                    )}</pre>}
                </>}
              </div>}
            </RecordRow>
          );
        })}
      </div>
      {report && <FindingsReport projectId={projectId} rizin={rizin} revision={revision} seek={onSeek} close={() => setReport(false)} />}
      {typeSelection && <TypeWorkspace
        key={typeSelection === 'import' ? 'import' : typeSelection.category + '/' + typeSelection.name}
        rizin={rizin} selection={typeSelection} address={currentAddress}
        close={() => setTypeSelection(undefined)}
        onEdit={setTypeSelection} />}
    </div>
  );
}
