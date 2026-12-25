import { RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, MenuButton, Select, type MenuEntry, type MenuItem } from '@/components/ui';
import { DataTable, type DataColumn } from '@/components/ui/DataTable';
import { useEngineData, useKept, useMedia, useSteady, useWiderThan } from '@/hooks';
import { runInTurns } from '@/lib/idle';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { readDebugCompanion, rememberDebugCompanion } from '@/lib/rizin/contextStore';
import { loadDebugCompanion, privateCompanions } from '@/lib/rizin/debugCompanion';
import { describeRecords, searchedIn, sourceWindow, tables, tableSources, type Described, type Table } from '@/lib/rizin/records';
import type { ReportState } from '@/lib/rizin/rizinProtocol';
import { SMALL } from '@/lib/screens';
import { toast } from '@/lib/toast';
import type { RzExport } from '@/types/rizin';
import type { CompanionRecords } from '../../../mcp/src/elfCompanion';
import { FindingsReport } from './FindingsReport';
import { nameTone, symbolTone } from './functionRows';
import { RecordDetails } from './RecordDetails';
import { RecordTypeList } from './RecordTypeList';
import { recordGroups } from './recordTypes';
import { TypedAddressForm } from './TypedAddressForm';
import { TypeWorkspace, type TypeSelection } from './TypeWorkspace';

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
  onBeside?: (address: Address) => void;
  onHex: (address: Address) => void;
  onPhysical: (offset: number) => void;
}

// where the list of the record types leaves enough room for the table.
const WIDE = 600;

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
const typeTables: readonly Table[] = ['tj', 'tsj', 'tuj', 'tej', 'ttj', 'tfj', 'tccj'];

// what the bytes behind the name are.
function toneOf(table: Table): DataColumn<Described>['tone'] {
  if (table === 'izj' || table === 'izzj') return 'text-text';
  if (table === 'iij' || table === 'ilj') return 'text-lib';
  if (table === 'tfj') return 'text-func';
  if (table === 'isj' || table === 'iEj') return ({ value }) => symbolTone(value as RzExport);
  return table === 'flj' ? ({ name }) => nameTone(name) : undefined;
}

const columnsOf = (table: Table): DataColumn<Described>[] => [
  { title: 'Name', main: true, tone: toneOf(table), value: row => row.name },
  { title: 'Detail', optional: true, value: row => row.detail },
  { title: 'Virtual address', kind: 'address', optional: true, value: row => row.exact },
  { title: 'Destination', kind: 'address', optional: true, value: row => row.destination },
  { title: 'File offset', kind: 'file', optional: true, value: row => row.physical },
];

function searchText(row: Described) {
  const { text, addresses } = searchedIn(row);
  return [text, ...addresses.flatMap(at => [at, BigInt(at)])].join('\n');
}
const recordOf = (row: Described) => row.value;

export function ExplorerView({ wanted, onWantedTaken, rizin, revision, projectId, currentAddress, inspect, onSeek, onBeside, onHex, onPhysical }: ExplorerProps) {
  const [companion, setCompanion] = useState<CompanionRecords | null>(() => privateCompanions.get(rizin) ?? null);
  const [useCompanion, setUseCompanion] = useState(true);
  const [attaching, setAttaching] = useState(false);
  const [companionError, setCompanionError] = useState('');
  const companionRequest = useRef<AbortController | null>(null);
  const debugFile = useRef<HTMLInputElement>(null);
  const [typeSelection, setTypeSelection] = useState<TypeSelection>();
  const [table, setTable] = useKept<Table>('Explorer', 'tj');
  // a class that was opened from another one.
  const [filter, setFilter] = useState('');
  const [sources, setSources] = useState(new Map<string, string[]>());
  const [refresh, setRefresh] = useState(0);
  const [report, setReport] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const wide = useWiderThan(root, WIDE);
  const small = useMedia(SMALL);

  useEffect(() => {
    let active = true;
    if (!rizin.temporary) void readDebugCompanion(projectId).then(result => {
      if (active && result) setCompanion(result);
    }).catch(error => { if (active) setCompanionError(String(error)); });
    return () => { active = false; companionRequest.current?.abort(); };
  }, [projectId, rizin]);

  const debugRows = companion && useCompanion && (table === 'ixfj' || table === 'ixj' || table === 'isj')
    ? companion.reports[table] : undefined;
  const about = debugRows ?? table;
  const { value: loaded, error, loading } = useEngineData(rizin, about, revision + refresh, async engine =>
    debugRows ? { items: debugRows as unknown[], maps: (await engine.readRecords('omlj')).items } : engine.readRecords(table));
  const [described, setDescribed] = useState<{ about: unknown; rows: Described[] }>();
  useEffect(() => {
    if (loaded) return runInTurns(describeRecords(loaded.items, table, loaded.maps, rizin.imageSize, !!rizin.currentFile?.target),
      rows => setDescribed({ about, rows }));
    // the table and the companion change what was loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);
  const rows = useMemo(() => described?.about === about ? described.rows : [], [described, about]);
  const columns = useMemo(() => columnsOf(table), [table]);
  const classes = useMemo(() => new Set(table === 'icj' || table === 'aclj' ? rows.map(row => row.name) : []), [table, rows]);
  const state: ReportState = error ? { status: 'unavailable', command: table, message: `Could not load ${tables[table]}. Check engine support and the output limit.` }
    : described?.about === about ? { status: 'ready', command: table } : { status: 'loading', command: table, message: 'Loading…' };

  function openTable(next: Table, name = '') {
    setTable(next);
    setFilter(name);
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

  async function attachSource(path: string, file: File) {
    if (file.size > 4 * 1024 * 1024) return toast.error('Choose a source file up to 4 MiB.');
    try {
      const lines = (await file.text()).split(/\r?\n/);
      setSources(previous => new Map(previous).set(path, lines));
    } catch { toast.error('Could not read source file.'); }
  }
  const detachSource = (path: string) => setSources(previous => {
    const next = new Map(previous);
    next.delete(path);
    return next;
  });

  const typeOf = ({ name }: Described) => typeTables.includes(table)
    ? () => setTypeSelection({ name, category: table === 'tccj' ? 'convention' : table === 'tfj' ? 'callable' : 'type' }) : undefined;
  const menu = (row: Described): MenuEntry[] => {
    const { address, exact, physical } = row;
    const onType = typeOf(row);
    return [
      ...onType ? [{ label: 'Type details', brief: 'Type', run: onType }] : [],
      ...exact ? [{ label: 'Mapped bytes', brief: 'Bytes', run: () => inspect(exact) }] : [],
      ...physical === null && address !== null ? [{ label: 'Show in hex', run: () => onHex(address) }] : [],
    ];
  };
  const details = (row: Described): ReactNode => {
    const { name, detail, exact, source, line } = row;
    const text = source === null ? undefined : sources.get(source);
    return (
      <RecordDetails key={name + exact} row={row} table={table} inspect={inspect} onSeek={onSeek} onHex={onHex} onPhysical={onPhysical} onType={typeOf(row)}
        classLink={name => classes.has(name) ? () => openTable(table, name) : undefined}>
        {table === 'avglj' && exact && rizin.hasApplyProject && <div className="border-t border-rule px-3 py-2">
          <TypedAddressForm key={name + detail} rizin={rizin} address={exact} type={detail} kept={{ name, type: detail }} />
        </div>}
        {source !== null && line !== null && <div className="border-t border-rule px-3 py-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <label>Match local source to <span className="font-mono text-xs [overflow-wrap:anywhere]">{source}</span> for this view{' '}
              <input type="file" className="max-w-full" onChange={event => {
                const file = event.target.files?.[0];
                if (file) void attachSource(source, file);
                event.target.value = '';
              }} />
            </label>
            {text && <Button size="sm" variant="outline" onClick={() => detachSource(source)}>Detach</Button>}
          </div>
          {text && (line < 1 || line > text.length ? <p className="pt-1.5 text-ink-2">Line outside the attached file.</p>
            : <pre className="mt-1.5 overflow-x-auto font-mono text-xs leading-5">{sourceWindow(text, line).map(({ number, content }) =>
              <div key={number} className={number === line ? 'bg-line font-semibold' : undefined}><span className="mr-3 inline-block w-[6ch] select-none text-right text-ink-3">{number}</span>{content}</div>
            )}</pre>)}
        </div>}
      </RecordDetails>
    );
  };

  const others: MenuItem[] = [
    ...rizin.hasApplyProject ? [{ label: 'Import C header', run: () => setTypeSelection('import') }] : [],
    { label: 'Findings report', run: () => setReport(true) },
    ...rizin.currentFile?.target ? [] : [{ label: companion ? 'Attach another debug file' : 'Attach debug file', blocked: attaching ? 'A debug file is being read.' : undefined, run: () => debugFile.current!.click() }],
  ];
  const tools = <>
    <Button variant={small ? 'outline' : 'ghost'} size={small ? 'sm' : 'icon-sm'} aria-label="Refresh" title="Refresh" disabled={loading} onClick={() => setRefresh(count => count + 1)}>
      {small ? 'Refresh' : <RefreshCw size={14} strokeWidth={1.5} aria-hidden="true" />}
    </Button>
    {small ? others.map(({ label, run, blocked }) => <Button key={label} variant="outline" size="sm" disabled={!!blocked} onClick={run}>{label}</Button>)
      : <MenuButton label="More for records" entries={() => others}>
        {props => <Button variant="outline" size="sm" {...props}>More</Button>}
      </MenuButton>}
  </>;
  const debug = (attaching || companion || companionError) && (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {attaching && <span role="status">Checking identity and reading debug records…</span>}
      {companion && <>
        <span className="[overflow-wrap:anywhere]" title={companion.identity.buildId ?? undefined}>
          Debug records of <span className="font-mono text-xs">{companion.fileName}</span>. Verified {companion.identity.source}.
        </span>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={useCompanion} onChange={event => setUseCompanion(event.target.checked)} />Show companion records</label>
        <Button variant="outline" size="sm" disabled={attaching} onClick={() => void detachDebug()}>Detach debug file</Button>
      </>}
      {companionError && <p role="alert" className="basis-full text-danger">{companionError}</p>}
    </div>
  );

  return (
    <div ref={root} className="flex h-full min-h-0 flex-col bg-sheet text-sm">
      <div className="flex min-h-0 flex-1">
        {wide && <RecordTypeList value={table} onChange={openTable} />}
        <div className="flex min-w-0 flex-1 flex-col">
          {!wide && <div className="shrink-0 border-b border-rule px-2 py-1.5">
            <Select aria-label="Record type" className="w-full" value={table} onChange={event => openTable(event.target.value as Table)}>
              {recordGroups.map(([name, types]) => <optgroup key={name} label={name}>
                {types.map(type => <option key={type} value={type}>{tables[type]}</option>)}
              </optgroup>)}
            </Select>
          </div>}
          <DataTable key={table + '/' + filter} className="min-h-0 flex-1" title={tables[table]} noun={['record', 'records']} rows={rows} columns={columns} search={searchText} forExport={recordOf}
            origin={debugRows ? 'Debug companion ' + companion!.fileName : tableSources[table]} filter={filter} filterName="Filter records"
            source={async () => ({ project: await rizin.exportedProject() })} state={state} onReload={async () => setRefresh(count => count + 1)}
            onNavigate={onSeek} onBeside={onBeside} onFile={onPhysical} tools={tools} form={debug || undefined} menu={menu} details={details}
            empty={nothing[table] ?? 'No records for this file.'} />
        </div>
      </div>
      <input ref={debugFile} type="file" aria-label="ELF debug companion" className="hidden" disabled={attaching} onChange={event => {
        const file = event.currentTarget.files?.[0];
        if (file) void attachDebug(file);
        event.currentTarget.value = '';
      }} />
      {report && <FindingsReport projectId={projectId} rizin={rizin} revision={revision} seek={onSeek} close={() => setReport(false)} />}
      {typeSelection && <TypeWorkspace
        key={typeSelection === 'import' ? 'import' : typeSelection.category + '/' + typeSelection.name}
        rizin={rizin} selection={typeSelection} address={currentAddress}
        close={() => setTypeSelection(undefined)}
        onEdit={setTypeSelection} />}
    </div>
  );
}
