import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input } from '@/components/ui';
import { DataTable, type DataColumn } from '@/components/ui/DataTable';
import { byteCount } from '../../../mcp/src/changeLog';
import { describeSide } from '../../../mcp/src/comparedSide';
import { useKept } from '@/hooks';
import { functionPartners, notCompared, type AnalysisDifference } from '../../../mcp/src/semanticComparison';
import { differenceColumns, differencesTable, withoutCommentText } from '../../../mcp/src/report';
import type { Address } from '@/lib/rizin/analysisModel';
import type { RizinInstance } from '@/lib/rizin';
import { listContexts, listRevisionMeta } from '@/lib/rizin/contextStore';
import { compareFunctions, compareProject } from '@/lib/rizin/compareProject';
import { chooseFunction, otherFunctions } from '@/lib/rizin/functionChoice';

export type Comparison = Awaited<ReturnType<typeof compareProject>>;
type Detail = Awaited<ReturnType<typeof compareFunctions>>;

type Side = Detail['rows'][number]['baseline'];
const instructionText = (side: Side) => side && [side.opcode,
  ...Object.values(side.targets).map(place => place.name)].join('  ');
const instructions: DataColumn<Detail['rows'][number]>[] = [
  { title: 'Status', value: row => row.status },
  { title: 'Baseline instruction', main: true, value: row => instructionText(row.baseline) },
  { title: 'Current instruction', main: true, value: row => instructionText(row.current) },
  { title: 'Baseline address', kind: 'address', value: row => row.baseline?.address },
  { title: 'Current address', kind: 'address', value: row => row.current?.address },
];
const withBytes: typeof instructions = [...instructions,
  { title: 'Baseline bytes', value: row => row.baseline?.bytes },
  { title: 'Current bytes', value: row => row.current?.bytes },
];
type Block = NonNullable<Detail['blocks'][number]['baseline']>;
const exits = (block?: Block) => block && [byteCount(block.size), block.jump && 'jumps to ' + block.jump.name,
  block.fail && 'or continues at ' + block.fail.name, block.cases && Object.keys(block.cases).length + ' cases'].filter(Boolean).join(', ');
const blockColumns: DataColumn<Detail['blocks'][number]>[] = [
  { title: 'Status', value: row => row.status },
  { title: 'Baseline address', kind: 'address', value: row => row.baseline?.address },
  { title: 'Baseline block', main: true, value: row => exits(row.baseline) },
  { title: 'Current address', kind: 'address', value: row => row.current?.address },
  { title: 'Current block', main: true, value: row => exits(row.current) },
  { title: 'Differences', value: row => row.changes?.join(', ') },
];
const differences: DataColumn<AnalysisDifference>[] = differenceColumns.map(column => / name$/.test(column.title) ? { ...column, main: true } : column);

interface Props {
  id: string;
  rizin: RizinInstance;
  seek: (address: Address) => void;
  openBeside?: () => void;
}

export function ComparisonDialog({ close, seek, ...props }: Props & { close: () => void }) {
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="max-h-[91dvh] w-[97vw] max-w-6xl grid-cols-[minmax(0,1fr)] overflow-auto">
        <DialogHeader>
          <DialogTitle>Compare analysis</DialogTitle>
          <DialogDescription>Compare this session with a saved revision or the original file of another project.</DialogDescription>
        </DialogHeader>
        <ProjectComparison {...props} seek={address => { seek(address); close(); }} />
      </DialogContent>
    </Dialog>
  );
}

// the dialog and the second pane show the same comparison, also after another tab was open.
export function ProjectComparison({ id, rizin, seek, openBeside }: Props) {
  const [contexts, setContexts] = useState<Awaited<ReturnType<typeof listContexts>>>([]);
  const [revisions, setRevisions] = useState<Awaited<ReturnType<typeof listRevisionMeta>>>([]);
  const [project, setProject] = useKept('compared project', id);
  const [revision, setRevision] = useKept('compared revision', '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [comparison, setComparison] = useKept<Comparison | undefined>('comparison', undefined);
  const [detail, setDetail] = useKept<Detail | undefined>('compared instructions', undefined);
  const [filter, setFilter] = useKept('comparison filter', 'differences');
  const [domain, setDomain] = useKept('comparison scope', '');
  const [chosen, setChosen] = useState<AnalysisDifference | null>(null);
  const [partner, setPartner] = useState('');
  const [bytes, setBytes] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    void listContexts().then(items => { if (active) setContexts(items); }, error => {
      if (active) setError(String(error));
    });
    return () => { active = false; controller.current?.abort(); };
  }, []);
  useEffect(() => {
    let active = true;
    void listRevisionMeta(project).then(items => { if (active) setRevisions(items); }, error => {
      if (active) setError(String(error));
    });
    return () => { active = false; };
  }, [project]);

  function begin() {
    controller.current?.abort();
    const operation = new AbortController();
    controller.current = operation;
    setBusy(true);
    setError('');
    return operation;
  }

  function finish(operation: AbortController, error?: unknown) {
    if (controller.current !== operation) return;
    controller.current = null;
    if (error && !operation.signal.aborted) setError(error instanceof Error ? error.message : String(error));
    if (error) operation.abort();
    setBusy(false);
  }

  async function compare() {
    const operation = begin();
    setComparison(undefined);
    setDetail(undefined);
    setChosen(null);
    try {
      const result = await compareProject(rizin, { contextId: project, revisionId: revision || null, signal: operation.signal });
      operation.signal.throwIfAborted();
      setComparison(result);
      finish(operation);
    } catch (error) {
      finish(operation, error);
    }
  }

  async function compareInstructions(addresses: { baseline: Address; current: Address }) {
    if (!comparison) return;
    const operation = begin();
    setDetail(undefined);
    try {
      const { project, report } = comparison;
      const result = await compareFunctions(rizin, { ...comparison.source, signal: operation.signal }, addresses, project, functionPartners(report.rows));
      operation.signal.throwIfAborted();
      setDetail(result);
      finish(operation);
    } catch (error) {
      finish(operation, error);
    }
  }

  function changeBaseline() {
    controller.current?.abort();
    setComparison(undefined);
    setDetail(undefined);
    setChosen(null);
    setError('');
  }

  const report = comparison?.report;
  const scope = report?.reports.find(row => row.table === domain);
  const others = chosen && report && otherFunctions(report.rows, chosen);

  function compareChosen() {
    if (!others || !chosen) return;
    try {
      const other = chooseFunction(others.functions, partner);
      const own = (chosen.current ?? chosen.baseline)!.address!;
      void compareInstructions(others.side === 'baseline' ? { baseline: other, current: own } : { baseline: own, current: other });
    } catch (error) {
      setDetail(undefined);
      setError(String(error instanceof Error ? error.message : error));
    }
  }

  const visible = useMemo(() => (report?.rows ?? []).filter(row => (!domain || row.table === domain) &&
    (filter === 'all' || (filter === 'differences' ? row.status !== 'unchanged' : row.status === filter))), [report, domain, filter]);
  const shown = differencesTable(visible);
  const source = async () => {
    const { project, baseline, summary, warnings } = comparison!;
    return { project, baseline, summary, warnings };
  };
  const withoutBytes = ({ baseline, current, ...row }: Detail['rows'][number]) => ({ ...row,
    baseline: baseline && { ...baseline, bytes: undefined }, current: current && { ...current, bytes: undefined } });
  const compared = detail && { 'Baseline function': detail.baseline, 'Current function': detail.current, Show: filter };
  const changed = useMemo(() => {
    const differs = (row: { status: string }) => filter === 'all' || row.status !== 'unchanged';
    return { blocks: detail?.blocks.filter(differs) ?? [], rows: detail?.rows.filter(differs) ?? [] };
  }, [detail, filter]);
  return (
    <>
      <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
        event.preventDefault();
        void compare();
      }}>
        <label className="min-w-0 flex-1 text-xs">Baseline project
          <select className="block w-full rounded border bg-background p-1.5" value={project} disabled={busy}
            onChange={event => { setProject(event.target.value); setRevisions([]); setRevision(''); changeBaseline(); }}>
            {contexts.map(row => <option key={row.id} value={row.id}>
              {row.name} · {row.id.slice(0, 6)}{row.id === id ? ' · This project' : ''}
            </option>)}
          </select>
        </label>
        <label className="min-w-0 flex-1 text-xs">Baseline revision
          <select className="block w-full rounded border bg-background p-1.5" value={revision} disabled={busy}
            onChange={event => { setRevision(event.target.value); changeBaseline(); }}>
            <option value="">Original file · No saved analysis</option>
            {revisions.map(row => <option key={row.id} value={row.id}>
              {row.reason} · {new Date(row.createdAt).toLocaleString()} · {row.change?.slice(0, 80) ?? row.id.slice(0, 6)}
            </option>)}
          </select>
        </label>
        <Button type="submit" size="sm" disabled={busy || !contexts.length}>Compare</Button>
        {busy && <Button type="button" size="sm" variant="outline" onClick={() => controller.current?.abort()}>Cancel comparison</Button>}
        {openBeside && !busy && <Button type="button" size="sm" variant="outline" onClick={openBeside}>Open in second pane</Button>}
      </form>
      {busy && <p role="status" className="text-xs">Reading baseline and current analysis…</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {report && <div className="space-y-2">
        {comparison?.project.revision !== rizin.head &&
          <p role="status" className="text-xs text-warning">This project changed after the comparison. Compare again to see it as it is now.</p>}
        <p className="text-xs text-muted-foreground">Baseline · {describeSide(report.baseline, comparison!.baseline)}</p>
        <p className="text-xs text-muted-foreground">This project · {describeSide(report.current, comparison!.project)}</p>
        <p role="status" className="text-xs">{comparison!.summary}</p>
        {comparison!.warnings.length > 0 && <ul aria-label="Before you read this comparison" className="space-y-1 text-xs text-warning">
          {comparison!.warnings.map(text => <li key={text}>{text}</li>)}
        </ul>}
        <div className="flex flex-wrap gap-2 text-xs">
          <label>Scope{' '}
            <select value={domain} onChange={event => setDomain(event.target.value)} className="rounded border bg-background p-1">
              <option value="">All records</option>
              {report.reports.map(row => <option key={row.table} value={row.table}>{row.table}</option>)}
            </select>
          </label>
          <label>Show{' '}
            <select value={filter} onChange={event => setFilter(event.target.value)} className="rounded border bg-background p-1">
              <option value="differences">Differences and moves</option><option value="all">Everything</option>
              {['changed', 'moved', 'added', 'removed'].map(value => <option key={value}>{value}</option>)}
            </select>
          </label>
        </div>
        <div className="h-[41vh] min-h-44">
          <DataTable heading title={shown.table} noun={['difference', 'differences']} rows={visible} columns={differences} source={source} forExport={withoutCommentText}
            empty={scope && notCompared(scope) || (filter === 'all' ? 'Neither side has any.' : 'No differences of this kind.')}
            options={{ Scope: domain || 'All records', Show: filter }} leftOut={shown.leftOut}
            menu={row => {
              const { table, baseline, current } = row;
              const blocked = busy ? 'A comparison is running.' : undefined;
              return [
                ...current?.address ? [{ label: 'Go to current', run: () => seek(current.address!) }] : [],
                ...table === 'functions' && baseline?.address && current?.address
                  ? [{ label: 'Compare instructions', blocked, run: () => void compareInstructions({ baseline: baseline.address!, current: current.address! }) }] : [],
                ...table === 'functions' ? [{ label: 'Compare with…', blocked, run: () => { setChosen(row); setPartner(row.shared?.candidates[0] ?? ''); } }] : [],
              ];
            }} />
        </div>
        {others && <form aria-label="Compare with another function" className="flex flex-wrap items-end gap-2 text-xs"
          onSubmit={event => { event.preventDefault(); compareChosen(); }}>
          <label className="flex-1">
            Compare {(chosen!.current ?? chosen!.baseline)!.name} at {(chosen!.current ?? chosen!.baseline)!.address} with a function of {others.side === 'baseline' ? 'the baseline' : 'this project'}
            <Input autoFocus list="other-functions" className="h-8 text-xs" placeholder="Name or address" value={partner} onChange={event => setPartner(event.target.value)} />
          </label>
          <datalist id="other-functions">
            {others.functions.filter(entry => (entry.name + ' ' + entry.address).includes(partner.trim())).slice(0, 100)
              .map(entry => <option key={entry.address} value={entry.address!}>{entry.name}</option>)}
          </datalist>
          <Button type="submit" size="sm" disabled={busy || !partner.trim()}>Compare the two</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setChosen(null)}>Cancel</Button>
        </form>}
      </div>}
      {detail && <>
        <p role="status" className="text-xs">Control flow blocks {detail.blocksEqual ? 'match' : 'differ'} · {detail.baseline} → {detail.current}</p>
        {changed.blocks.length > 0 &&
          <div className="h-56"><DataTable heading title="Block differences" noun={['block', 'blocks']} rows={changed.blocks} columns={blockColumns}
            source={source} options={compared} /></div>}
        <div className="h-64"><DataTable heading title="Instruction differences" noun={['instruction', 'instructions']} rows={changed.rows} columns={bytes ? withBytes : instructions}
          source={source} options={compared} forExport={bytes ? undefined : withoutBytes} leftOut={bytes ? undefined : ['instruction bytes']}
          tools={<label className="flex items-center gap-1">
            <input type="checkbox" checked={bytes} onChange={event => setBytes(event.target.checked)} /> Include bytes
          </label>} /></div>
      </>}
    </>
  );
}
