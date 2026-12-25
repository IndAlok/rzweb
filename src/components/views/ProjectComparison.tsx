import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Busy, Button, Check, Dialog, DialogPanel, Field, Input, Select } from '@/components/ui';
import { asTyped } from '@/lib/asTyped';
import { DataTable, type DataColumn } from '@/components/ui/DataTable';
import { byteCount } from '../../../mcp/src/changeLog';
import { describeSide } from '../../../mcp/src/comparedSide';
import { useEngineState, useKept } from '@/hooks';
import { functionPartners, notCompared, type AnalysisDifference } from '../../../mcp/src/semanticComparison';
import { differenceColumns, differencesTable, withoutCommentText } from '../../../mcp/src/report';
import type { Address } from '@/lib/rizin/analysisModel';
import type { RizinInstance } from '@/lib/rizin';
import { listContexts, listRevisionMeta } from '@/lib/rizin/contextStore';
import { compareFunctions, compareProject } from '@/lib/rizin/compareProject';
import { chooseFunction, otherFunctions } from '@/lib/rizin/functionChoice';
import { reasonOf } from '@/lib/rizin/projectInfo';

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

// the table of functions fills the window, so the instructions of a pair come up below it.
const showResult = (node: HTMLElement | null) => node?.scrollIntoView({ block: 'start' });

interface Props {
  id: string;
  rizin: RizinInstance;
  seek: (address: Address) => void;
  openBeside?: () => void;
}

export function ComparisonDialog({ close, seek, ...props }: Props & { close: () => void }) {
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogPanel title="Compare analysis" text="Compare this session with a saved revision or the original file of another project." width="xl" className="flex flex-col gap-3">
        <ProjectComparison {...props} seek={address => { seek(address); close(); }} />
      </DialogPanel>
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
  const { head } = useEngineState(rizin, () => ({ head: rizin.head }));
  const functionList = useId();
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    void listContexts().then(items => {
      if (!active) return;
      setContexts(items);
      setProject(chosen => items.some(row => row.id === chosen) ? chosen : id);
    }, error => { if (active) setError(reasonOf(error)); });
    return () => { active = false; controller.current?.abort(); };
  }, [id, setProject]);
  useEffect(() => {
    let active = true;
    void listRevisionMeta(project).then(items => {
      if (!active) return;
      setRevisions(items);
      setRevision(chosen => items.some(row => row.id === chosen) ? chosen : '');
    }, error => { if (active) setError(reasonOf(error)); });
    return () => { active = false; };
  }, [project, head, setRevision]);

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
      <form className="flex shrink-0 flex-wrap items-end gap-2" onSubmit={event => {
        event.preventDefault();
        void compare();
      }}>
        <Field label="Baseline project" className="flex-[1_1_15rem]">
          {props => <Select {...props} value={project} disabled={busy}
            onChange={event => { setProject(event.target.value); setRevisions([]); setRevision(''); changeBaseline(); }}>
            {contexts.map(row => <option key={row.id} value={row.id}>
              {row.name} · {row.id.slice(0, 6)}{row.id === id ? ' · This project' : ''}
            </option>)}
          </Select>}
        </Field>
        <Field label="Baseline revision" className="flex-[1_1_15rem]">
          {props => <Select {...props} value={revision} disabled={busy}
            onChange={event => { setRevision(event.target.value); changeBaseline(); }}>
            <option value="">Original file · No saved analysis</option>
            {revisions.map(row => <option key={row.id} value={row.id}>
              {row.reason} · {new Date(row.createdAt).toLocaleString()} · {row.change?.slice(0, 80) ?? row.id.slice(0, 6)}
            </option>)}
          </Select>}
        </Field>
        <Button type="submit" disabled={busy || !contexts.length}>Compare</Button>
        {busy && <Button type="button" variant="outline" onClick={() => controller.current?.abort()}>Cancel comparison</Button>}
        {openBeside && !busy && <Button type="button" variant="outline" onClick={openBeside}>Open in second pane</Button>}
      </form>
      {busy && <p role="status" className="flex shrink-0 items-center gap-2"><Busy />Reading baseline and current analysis…</p>}
      {error && <p role="alert" className="shrink-0 text-danger [overflow-wrap:anywhere]">{error}</p>}
      {report && <>
        <div className="grid shrink-0 gap-1 text-ink-2 [overflow-wrap:anywhere]">
          {comparison?.project.revision !== head &&
            <p role="status" className="font-semibold text-ink">This project changed after the comparison. Compare again to see it as it is now.</p>}
          <p>Baseline · {describeSide(report.baseline, comparison!.baseline)}</p>
          <p>This project · {describeSide(report.current, comparison!.project)}</p>
          <p role="status" className="text-ink">{comparison!.summary}</p>
          {comparison!.warnings.length > 0 && <ul aria-label="Before you read this comparison" className="grid list-disc gap-1 pl-4 text-ink">
            {comparison!.warnings.map(text => <li key={text}>{text}</li>)}
          </ul>}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Field label="Scope">
            {props => <Select {...props} value={domain} onChange={event => setDomain(event.target.value)}>
              <option value="">All records</option>
              {report.reports.map(row => <option key={row.table} value={row.table}>{row.table[0].toUpperCase() + row.table.slice(1)}</option>)}
            </Select>}
          </Field>
          <Field label="Show">
            {props => <Select {...props} value={filter} onChange={event => setFilter(event.target.value)}>
              <option value="differences">Differences and moves</option><option value="all">Everything</option>
              {['Changed', 'Moved', 'Added', 'Removed'].map(name => <option key={name} value={name.toLowerCase()}>{name}</option>)}
            </Select>}
          </Field>
        </div>
        <div className="flex min-h-[max(18rem,41vh)] flex-1 flex-col border border-rule">
          <DataTable heading className="flex-1" title={shown.table} noun={['difference', 'differences']} rows={visible} columns={differences} source={source} forExport={withoutCommentText}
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
        {others && <form aria-label="Compare with another function" className="flex shrink-0 flex-wrap items-end gap-2"
          onSubmit={event => { event.preventDefault(); compareChosen(); }}>
          <Field className="flex-[1_1_15rem]" label={<>Compare {(chosen!.current ?? chosen!.baseline)!.name} at {(chosen!.current ?? chosen!.baseline)!.address} with a function of {others.side === 'baseline' ? 'the baseline' : 'this project'}</>}>
            {props => <Input {...props} {...asTyped} autoFocus list={functionList} className="font-mono" placeholder="Name or address" value={partner} onChange={event => setPartner(event.target.value)} />}
          </Field>
          <datalist id={functionList}>
            {others.functions.filter(entry => (entry.name + ' ' + entry.address).includes(partner.trim())).slice(0, 100)
              .map(entry => <option key={entry.address} value={entry.address!}>{entry.name}</option>)}
          </datalist>
          <Button type="submit" disabled={busy || !partner.trim()}>Compare the two</Button>
          <Button type="button" variant="outline" onClick={() => setChosen(null)}>Cancel</Button>
        </form>}
      </>}
      {detail && <>
        <p role="status" ref={showResult} className="shrink-0 [overflow-wrap:anywhere]">Control flow blocks {detail.blocksEqual ? 'match' : 'differ'} · {detail.baseline} → {detail.current}</p>
        {changed.blocks.length > 0 &&
          <div className="h-56 shrink-0 border border-rule"><DataTable heading title="Block differences" noun={['block', 'blocks']} rows={changed.blocks} columns={blockColumns}
            source={source} options={compared} /></div>}
        <div className="h-72 shrink-0 border border-rule"><DataTable heading title="Instruction differences" noun={['instruction', 'instructions']} rows={changed.rows} columns={bytes ? withBytes : instructions}
          source={source} options={compared} forExport={bytes ? undefined : withoutBytes} leftOut={bytes ? undefined : ['instruction bytes']}
          tools={<Check label="Include bytes" checked={bytes} onChange={event => setBytes(event.target.checked)} />} /></div>
      </>}
    </>
  );
}
