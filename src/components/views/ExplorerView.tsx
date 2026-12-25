import { listContexts, rememberDebugCompanion } from '@/lib/rizin/contextStore';
import { debugRecords } from '@/lib/rizin/debugCompanion';
import type { ListedFile } from '@/lib/rizin/sessionFiles';
import { moveRecords, type CompanionRecords } from '../../../mcp/src/elfCompanion';
import { shortPaths } from '../../../mcp/src/sourceLines';
import { AttachedFiles } from './AttachedFiles';
import { LibraryLink } from './LibraryLink';
import { MapRange, RangeActions, type OpenRange } from './MappedRanges';
import { SourceText } from './SourceText';
import { TypeWorkspace, type TypeSelection } from './TypeWorkspace';
import type { Address } from '@/lib/rizin/analysisModel';
import { debugFile } from '../../../mcp/src/projectFiles';
import {
  commandOf, recordContent, selectRecords, sortedBy, type RecordSort, tables, tableSources, type Table, describe, offsetsIn, readTable,
} from '@/lib/rizin/records';
import { exportFormats, exportTable, type ExportFormat } from '../../../mcp/src/exportManifest';
import { useEngineData, useKept } from '@/hooks';
import { downloadBytes } from '@/lib/utils/download';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button, Input } from '@/components/ui';
import type { RizinInstance } from '@/lib/rizin';
import { FindingsReport } from './FindingsReport';
import { RecordRow } from './RecordRow';
import { TypedAddressForm } from './TypedAddressForm';

const pageSize = 100;
const noFiles: ListedFile[] = [];

interface ExplorerProps {
  projectId: string;
  currentAddress: Address;
  rizin: RizinInstance;
  revision: number;
  inspect: (address: string) => void;
  onSeek: (address: Address) => void;
  onHex: (address: Address) => void;
  onPhysical: (offset: number) => void;
  onOpen: (file: File) => void;
  onLibrary: (file: ListedFile) => void;
  onAnalyzeAgain: () => void;
}

const nothing: Partial<Record<Table, string>> = {
  tj: 'No records. Check the target and the installed Rizin databases.',
  tccj: 'No records. Check the target and the installed Rizin databases.',
  aslj: 'Rizin has no system calls for this target.',
  aoda: 'Rizin has no instruction descriptions for this processor.',
  aclj: 'No records. Only a full analysis (aaa) recovers classes.',
  avglj: 'No records. Preview a type at an address to keep it there.',
  ecHj: 'No highlights. To set one, point at an instruction in the disassembly and choose its color.',
  ahlj: 'No hints. To set one, inspect an instruction and open Decode overrides.',
  Cdlj: 'No data marks. To set one, inspect an address and open Decode overrides.',
  Cslj: 'No text marks. To set one, inspect an address and open Decode overrides.',
  Cflj: 'No record marks. To set one, inspect an address and open Decode overrides.',
};

export function ExplorerView({
  rizin, revision, projectId, currentAddress, inspect, onSeek, onHex, onPhysical, onOpen, onLibrary, onAnalyzeAgain,
}: ExplorerProps) {
  // undefined until it is known whether there are any.
  const [companion, setCompanion] = useState<CompanionRecords | null>();
  const [useCompanion, setUseCompanion] = useState(true);
  const [companionError, setCompanionError] = useState('');
  const [typeSelection, setTypeSelection] = useState<TypeSelection>();
  const [table, setTable] = useKept<Table>('Explorer', 'tj');
  const [sort, setSort] = useKept<RecordSort>('Explorer/sort', 'native');
  const [query, setQuery] = useKept('Explorer/query', '');
  const [page, setPage] = useKept('Explorer/page', 0);
  const [refresh, setRefresh] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [report, setReport] = useState(false);

  const { value: known, error: unlisted } = useEngineData(rizin, 'files', revision, engine => engine.projectFiles());
  const files = known ?? noFiles;
  const ready = !!(known || unlisted);
  const { value: projects = [] } = useEngineData(rizin, 'projects', revision, () => listContexts(), table === 'ilj' && !rizin.temporary);
  const debug = debugFile(files);
  const debugKey = debug && debug.sha256 + debug.stored;
  const listed = useRef(files);
  listed.current = files;
  useEffect(() => {
    if (!ready) return;
    const operation = new AbortController();
    setCompanionError('');
    debugRecords(rizin, projectId, listed.current, operation.signal).then(records => {
      if (!operation.signal.aborted) setCompanion(records);
    }, error => {
      if (operation.signal.aborted) return;
      setCompanion(null);
      setCompanionError(error instanceof Error ? error.message : String(error));
    });
    return () => operation.abort();
  }, [projectId, rizin, debugKey, ready]);

  const { ownBase, loadBase } = rizin;
  const inDebugFile = table === 'ixfj' || table === 'ixj' || table === 'isj';
  const debugRows = useMemo(() => companion && useCompanion && inDebugFile
    ? moveRecords(companion.reports[table], ownBase, loadBase) : undefined, [companion, useCompanion, inDebugFile, table, ownBase, loadBase]);
  const { value: loaded, error } = useEngineData(rizin, debugRows ?? table, revision + refresh, async engine => {
    const read = async (id: Table) => readTable(id, await engine.executeCommandDetailed(commandOf(id)), engine.currentFile?.target);
    const [items, maps] = await Promise.all([debugRows ?? read(table), read('omlj')]);
    return { items, maps };
  }, !inDebugFile || companion !== undefined);
  const rows = useMemo(() => {
    const offsetIn = offsetsIn(loaded?.maps ?? [], rizin.imageSize, !!rizin.currentFile?.target);
    const described = (loaded?.items ?? []).map(item => describe(item, table, offsetIn));
    if (table !== 'ixj') return described;
    const names = shortPaths(described.flatMap(({ source }) => source ?? []));
    return described.map(row => row.source ? { ...row, name: names.get(row.source) + ':' + row.line } : row);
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

  async function forgetRecords() {
    try {
      await rememberDebugCompanion(projectId, rizin.fileHash, null);
      setCompanion(null);
    } catch (error) {
      setCompanionError(String(error));
    }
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
      <AttachedFiles rizin={rizin} projectId={projectId} files={files} companion={companion ?? null} withRecords={useCompanion} onWithRecords={setUseCompanion}
        onForget={() => void forgetRecords()} onOpen={onOpen} onAnalyzeAgain={onAnalyzeAgain} />
      {companionError && <p role="alert" className="border-b px-3 py-1 text-destructive">{companionError}</p>}
      <div className="flex items-center gap-2 border-b px-3 py-1">
        <span role="status" className="mr-auto text-muted-foreground">{status || (filtered.length
          ? `${start + 1}–${Math.min(start + pageSize, filtered.length)} of ${filtered.length}`
          : 'No matches')}</span>
        <span className="text-muted-foreground">{origin} · <code>{table}</code></span>
        <Button variant="ghost" size="sm" disabled={!start} onClick={() => setPage(start / pageSize - 1)}>Previous</Button>
        <Button variant="ghost" size="sm" disabled={start + pageSize >= filtered.length} onClick={() => setPage(start / pageSize + 1)}>Next</Button>
      </div>
      {table === 'omlj' && rizin.hasApplyProject && <MapRange rizin={rizin} />}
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
              {table === 'ilj' && rizin.hasApplyProject && <LibraryLink rizin={rizin} name={name} files={files} projects={projects} onOpen={onLibrary} />}
              {table === 'omlj' && rizin.hasApplyProject && <RangeActions rizin={rizin} row={row.value as OpenRange} />}
              {source && line !== null && <div className="p-3">
                <SourceText rizin={rizin} projectId={projectId} files={files} at={{ file: source, line }} radius={4} />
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
