import { RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, MenuButton, Select, type MenuEntry, type MenuItem } from '@/components/ui';
import { DataTable, type DataColumn } from '@/components/ui/DataTable';
import { useEngineData, useKept, useMedia, useSteady, useWiderThan } from '@/hooks';
import { runInTurns } from '@/lib/idle';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { listContexts, rememberDebugCompanion } from '@/lib/rizin/contextStore';
import { debugRecords } from '@/lib/rizin/debugCompanion';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { describeRecords, fromHeaders, searchedIn, tables, tableSources, type Described, type Table } from '@/lib/rizin/records';
import type { ReportState } from '@/lib/rizin/rizinProtocol';
import type { ListedFile } from '@/lib/rizin/sessionFiles';
import { SMALL } from '@/lib/screens';
import type { RzExport } from '@/types/rizin';
import { moveRecords, type CompanionRecords } from '../../../mcp/src/elfCompanion';
import { debugFile } from '../../../mcp/src/projectFiles';
import { isStringTable } from '../../../mcp/src/records';
import type { FoundString } from '../../../mcp/src/stringGuesses';
import { AttachedFiles } from './AttachedFiles';
import { FindingsReport } from './FindingsReport';
import { nameTone, symbolTone } from './functionRows';
import { onlyGuesses, useGuesses } from './Guesses';
import { LibraryLink } from './LibraryLink';
import { MapRange, RangeActions, type OpenRange } from './MappedRanges';
import { RecordDetails } from './RecordDetails';
import { RecordTypeList } from './RecordTypeList';
import { recordGroups } from './recordTypes';
import { SourceText } from './SourceText';
import { TypedAddressForm } from './TypedAddressForm';
import { TypeWorkspace, type TypeSelection } from './TypeWorkspace';
import { useAttaching } from './useAttaching';

const noFiles: ListedFile[] = [];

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
  // asks for a debug file.
  onDebug: () => void;
  // asks a symbol server for it.
  onFindDebug: () => void;
  onOpen: (file: File) => void;
  onLibrary: (file: ListedFile) => void;
  onAnalyzeAgain: () => void;
  // of the headers.
  state?: ReportState;
  onReload: () => Promise<unknown>;
}

// where the list of the record types leaves enough room for the table.
const WIDE = 600;

const nothing: Partial<Record<Table, string>> = {
  tj: 'No records. Check the target and the installed Rizin databases.',
  tccj: 'No records. Check the target and the installed Rizin databases.',
  aslj: 'Rizin has no system calls for this target.',
  aoda: 'Rizin has no instruction descriptions for this processor.',
  aclj: 'No records. Only a full analysis (aaa) recovers classes.',
  avglj: 'No records. Preview a type at an address to keep it there.',
  CClj: 'No comments. To write one, point at an instruction in the disassembly and choose Comment.',
  ecHj: 'No highlights. To set one, point at an instruction in the disassembly and choose its color.',
  ahlj: 'No hints. To set one, inspect an instruction and open Decode overrides.',
  Cdlj: 'No data marks. To set one, inspect an address and open Decode overrides.',
  Cslj: 'No text marks. To set one, inspect an address and open Decode overrides.',
  Cflj: 'No record marks. To set one, inspect an address and open Decode overrides.',
};
const typeTables: readonly Table[] = ['tj', 'tsj', 'tuj', 'tej', 'ttj', 'tfj', 'tccj'];

// what the bytes behind the name are.
function toneOf(table: Table): DataColumn<Described>['tone'] {
  if (isStringTable(table)) return 'text-text';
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
const isGuess = (row: Described) => (row.value as FoundString & { guess?: true }).guess;

export function ExplorerView({
  wanted, onWantedTaken, rizin, revision, projectId, currentAddress, inspect, onSeek, onBeside, onHex, onPhysical, onDebug, onFindDebug, onOpen, onLibrary, onAnalyzeAgain, state: headers, onReload,
}: ExplorerProps) {
  const [read, setRead] = useState<{ of?: string; records: CompanionRecords | null }>();
  const [useCompanion, setUseCompanion] = useState(true);
  const [companionError, setCompanionError] = useState('');
  const attaching = useAttaching(rizin);
  const [typeSelection, setTypeSelection] = useState<TypeSelection>();
  const [table, setTable] = useKept<Table>('Explorer', 'tj');
  // a class that was opened from another one.
  const [filter, setFilter] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [report, setReport] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const wide = useWiderThan(root, WIDE);
  const small = useMedia(SMALL);

  const { value: known, error: unlisted, loading: listing } = useEngineData(rizin, 'files', revision, engine => engine.projectFiles());
  const files = known ?? noFiles;
  const ready = !!(known || unlisted);
  const { value: projects = [] } = useEngineData(rizin, 'projects', revision, () => listContexts(), table === 'ilj' && !rizin.temporary);
  const debug = debugFile(files);
  const debugKey = debug && debug.sha256 + debug.stored;
  // undefined until it is known whether there are any.
  const companion = read && read.of === debugKey ? read.records : undefined;
  const listed = useRef(files);
  listed.current = files;
  useEffect(() => {
    if (!ready) return;
    const operation = new AbortController();
    setCompanionError('');
    debugRecords(rizin, projectId, listed.current, operation.signal).then(records => {
      if (!operation.signal.aborted) setRead({ of: debugKey, records });
    }, error => {
      if (operation.signal.aborted) return;
      setRead({ of: debugKey, records: null });
      setCompanionError(reasonOf(error));
    });
    return () => operation.abort();
  }, [projectId, rizin, debugKey, ready]);

  const { ownBase, loadBase } = rizin;
  const inDebugFile = table === 'ixfj' || table === 'ixj' || table === 'isj';
  const debugRows = useMemo(() => companion && useCompanion && inDebugFile
    ? moveRecords(companion.reports[table], ownBase, loadBase) : undefined, [companion, useCompanion, inDebugFile, table, ownBase, loadBase]);
  const about = debugRows ?? table;
  // the engine of the tab would list what a debug file says once more, for nothing.
  const { value: loaded, error, loading } = useEngineData(rizin, about, revision + refresh, async engine =>
    debugRows ? { items: debugRows as unknown[], maps: (await engine.readRecords('omlj')).items } : engine.readRecords(table), !inDebugFile || (companion !== undefined && !listing && !attaching.busy));
  const [described, setDescribed] = useState<{ about: unknown; rows: Described[] }>();
  useEffect(() => {
    if (loaded) return runInTurns(describeRecords(loaded.items, table, loaded.maps, rizin.imageSize, !!rizin.currentFile?.target),
      rows => setDescribed({ about, rows }));
    // the table and the companion change what was loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);
  const rows = useMemo(() => described?.about === about ? described.rows : [], [described, about]);
  const { rows: listedRows, hidden, control } = useGuesses(rows, isGuess);
  const columns = useMemo(() => columnsOf(table), [table]);
  const classes = useMemo(() => new Set(table === 'icj' || table === 'aclj' ? rows.map(row => row.name) : []), [table, rows]);
  const outdated = headers?.status === 'stale' && !debugRows && fromHeaders(table);
  const state: ReportState = error ? { status: 'unavailable', command: table, message: `${tables[table]} could not be read. ${error}` }
    : described?.about === about ? outdated ? { ...headers!, command: table } : { status: 'ready', command: table } : { status: 'loading', command: table, message: 'Loading…' };

  function openTable(next: Table, name = '') {
    setTable(next);
    setFilter(name);
  }

  async function forgetRecords() {
    try {
      await rememberDebugCompanion(projectId, rizin.fileHash, null);
      setRead({ of: debugKey, records: null });
    } catch (error) {
      setCompanionError(reasonOf(error));
    }
  }

  const { take } = useSteady({
    take: (next: NonNullable<typeof wanted>) => {
      if ('debug' in next) void attaching.read([next.debug], 'debug').then(done => {
        if (!done) return;
        setUseCompanion(true);
        if (!inDebugFile) openTable('ixj');
      });
      else openTable(next.table);
      onWantedTaken();
    },
  });
  useEffect(() => { if (wanted) take(wanted); }, [wanted, take]);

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
    return (
      <RecordDetails key={table === 'avglj' ? exact : name + exact} row={row} table={table} inspect={inspect} onSeek={onSeek} onHex={onHex} onPhysical={onPhysical} onType={typeOf(row)}
        classLink={name => classes.has(name) ? () => openTable(table, name) : undefined}>
        {table === 'avglj' && exact && rizin.hasApplyProject && <div className="border-t border-rule px-3 py-2">
          <TypedAddressForm rizin={rizin} address={exact} type={detail} kept={{ name, type: detail }} />
        </div>}
        {table === 'ilj' && rizin.hasApplyProject && <LibraryLink rizin={rizin} name={name} files={files} projects={projects} onOpen={onLibrary} />}
        {table === 'omlj' && rizin.hasApplyProject && <RangeActions rizin={rizin} row={row.value as OpenRange} />}
        {source !== null && line !== null && <div className="border-t border-rule px-3 py-2">
          <SourceText rizin={rizin} projectId={projectId} files={files} at={{ file: source, line }} radius={4} />
        </div>}
      </RecordDetails>
    );
  };

  const others: MenuItem[] = [
    ...rizin.hasApplyProject ? [{ label: 'Import C header', run: () => setTypeSelection('import') }] : [],
    { label: 'Findings report', run: () => setReport(true) },
    ...rizin.currentFile?.target ? [] : [
      { label: debug ? 'Attach another debug file' : 'Attach debug file', blocked: attaching.busy || undefined, run: onDebug },
      { label: 'Find debug file', blocked: attaching.busy || undefined, run: onFindDebug },
    ],
  ];
  const tools = <>
    {control}
    <Button variant={small ? 'outline' : 'ghost'} size={small ? 'sm' : 'icon-sm'} aria-label="Refresh" title="Refresh" disabled={loading} onClick={() => setRefresh(count => count + 1)}>
      {small ? 'Refresh' : <RefreshCw size={14} strokeWidth={1.5} aria-hidden="true" />}
    </Button>
    {small ? others.map(({ label, run, blocked }) => <Button key={label} variant="outline" size="sm" disabled={!!blocked} onClick={run}>{label}</Button>)
      : <MenuButton label="More for records" entries={() => others}>
        {props => <Button variant="ghost" size="sm" {...props}>More</Button>}
      </MenuButton>}
  </>;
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
          <AttachedFiles rizin={rizin} projectId={projectId} files={files} attaching={attaching} companion={companion ?? null} companionError={companionError}
            withRecords={useCompanion} onWithRecords={setUseCompanion} onDebug={onDebug} onFindDebug={onFindDebug} onForget={() => void forgetRecords()} onSeek={onSeek} onOpen={onOpen} onAnalyzeAgain={onAnalyzeAgain} />
          <DataTable key={table + '/' + filter} className="min-h-0 flex-1" title={tables[table]} noun={['record', 'records']} rows={listedRows} columns={columns} search={searchText} forExport={recordOf}
            origin={debugRows ? 'Debug companion ' + companion!.fileName : tableSources[table]} filter={filter} filterName="Filter records"
            source={async () => ({ project: await rizin.exportedProject() })} state={state} onReload={outdated ? onReload : async () => setRefresh(count => count + 1)}
            onNavigate={onSeek} onBeside={onBeside} onFile={onPhysical} tools={tools} form={table === 'omlj' && rizin.hasApplyProject ? <MapRange rizin={rizin} /> : undefined} menu={menu} details={details}
            options={{ 'Hidden guesses': hidden || undefined }} empty={hidden ? onlyGuesses : nothing[table] ?? 'No records for this file.'} />
        </div>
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
