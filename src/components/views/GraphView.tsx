import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createStore } from 'zustand';
import type { LineActions } from '@/components/shell/menus';
import { Button, ContextMenu, OriginalName, type ContextMenuState, type MenuEntry } from '@/components/ui';
import { useHandedFocus, useKept, useMedia, useWiderThan } from '@/hooks';
import { blocksOf, rowText } from '@/lib/graph/blocks';
import { addressAt, lineFrom, shapeOf, spotOf, type Spot } from '@/lib/graph/picture';
import { graphSvg } from '@/lib/graph/svg';
import type { Size, View } from '@/lib/graph/viewport';
import type { RizinInstance } from '@/lib/rizin';
import { CALL_GRAPH_NODE_CAP, type Address } from '@/lib/rizin/analysisModel';
import type { FlowGraph } from '@/lib/rizin/flowGraph';
import { chooseGraph, graphShare, type GraphChoice } from '@/lib/rizin/graphIndex';
import { originalsOf, withOriginals } from '@/lib/rizin/originals';
import { cutGraph, graphSelection, type GraphElements } from '@/lib/rizin/graphs';
import { leadsTo } from '@/lib/rizin/listing';
import { listingText, type RowText } from '@/lib/rizin/listingText';
import type { Known } from '@/lib/rizin/operands';
import { copyText } from '@/lib/copy';
import { useRowActions } from '@/lib/rowActions';
import { SHORT, SMALL } from '@/lib/screens';
import { KEYS, keyText, MOD_KEY } from '@/lib/shortcuts';
import { downloadBytes } from '@/lib/utils/download';
import { formatAddressShort } from '@/lib/utils/format';
import { tabState } from '@/lib/utils/tabState';
import { nameTitle, visibleText } from '@/lib/visibleText';
import { useTheme } from '@/providers';
import { useSettingsStore } from '@/stores';
import type { RzDisasmLine, RzFunction } from '@/types/rizin';
import { CodeProblem, NoCode } from './CodeProblem';
import { copyEntries } from './copyEntries';
import { GraphCanvas, type GraphScreen, type Left } from './GraphCanvas';
import { GraphHead } from './GraphHead';
import { GraphList, NodeLink } from './GraphList';
import { GraphOverview } from './GraphOverview';
import { GraphRemarks } from './GraphRemarks';
import { GraphTool, GraphTools } from './GraphTools';
import { highlightEntries } from './highlightEntries';
import { useListingCursor } from './useListingCursor';
import { useMetrics, usePicture } from './usePicture';

export interface GraphViewProps {
  rizin: RizinInstance;
  graph: GraphElements & Partial<Pick<FlowGraph, 'texts'>>;
  variant?: 'cfg' | 'call';
  // the function of a flow graph, and its name.
  owner?: Address;
  name?: string;
  // a graph of calls has its choices in the place of the name, and what it was asked for.
  modes?: ReactNode;
  scope?: string;
  currentAddress?: Address;
  // by the address where they start.
  functions: ReadonlyMap<Address, RzFunction>;
  names: ReadonlyMap<Address, string>;
  strings: ReadonlyMap<Address, string>;
  highlights?: ReadonlyMap<Address, string>;
  menu: (address: Address, line?: LineActions) => MenuEntry[];
  onHighlight: (address: Address, color: string) => void;
  onRead: (address: Address, length: number) => Promise<Uint8Array>;
  // the graph stays, only the current address moves.
  onSelect: (address: Address, byKey: boolean) => void;
  // goes to an address and shows its graph, or its code.
  onSeek: (address: Address) => void;
  onListing: (address: Address) => void;
  onBeside: (address: Address) => void;
  besideTitle?: string;
  onExpand?: (address: Address) => void;
  onCenter?: (address: Address) => void;
  onCollapse?: () => void;
  // why there is nothing to see, or why it is an older state.
  problem?: string;
  emptyHint?: string;
  loading?: boolean;
  onRetry: () => void;
}

const NO_CHOICE: GraphChoice = { group: '', query: '' };
const NO_TEXTS: FlowGraph['texts'] = new Map();
// the blocks take the place of lines.
const itself = (address: Address) => address;
const PLACES = { placeOf: itself, addressOf: itself, lineOf: () => -1 };
// a larger graph shows the blocks around the current address.
const MOST = { cfg: 3000, call: CALL_GRAPH_NODE_CAP };
// a smaller pane has the zoom at its lower edge, where it covers less of the first block.
const ROOM = 700;
// the paths chosen in each function, and how its graph was left.
const keptOf = tabState(() => ({ paths: new Map<Address | undefined, [Address, Address][]>(), views: new Map<string, Left>() }));

const encoded = (text: string) => new TextEncoder().encode(text);

export function GraphView({
  rizin, graph, variant = 'cfg', owner, name, modes, scope, currentAddress, functions, names, strings, highlights, menu: entriesAt, onHighlight, onRead,
  onSelect, onSeek, onListing, onBeside, besideTitle = 'Open in second pane', onExpand, onCenter, onCollapse, problem, emptyHint, loading = false, onRetry,
}: GraphViewProps) {
  const calls = variant === 'call';
  const about = scope ?? owner;
  const { paths, views } = useMemo(() => keptOf(rizin), [rizin]);
  const [screen] = useState<GraphScreen>(() => createStore<View & Size>(() => ({ x: 0, y: 0, zoom: 1, width: 0, height: 0 })));
  const { resolvedThemeId } = useTheme();
  const addresses = useSettingsStore(state => state.showLineNumbers);
  const metrics = useMetrics();
  const root = useRef<HTMLDivElement>(null);
  const diagram = useRef<HTMLDivElement>(null);
  const covers = useRef<HTMLDivElement>(null);
  const connections = useRef<HTMLElement>(null);
  const low = useMedia(SHORT);
  const corner = useWiderThan(root, ROOM) && !low;
  const phone = useMedia(SMALL);
  const [list, setList] = useKept(variant + '/list', false);
  const [text, setText] = useKept(variant + '/text', true);
  const [overview, setOverview] = useKept(variant + '/overview', false);
  useHandedFocus(list ? connections : diagram);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [said, setSaid] = useState('');
  const { at, moveTo, tell } = useListingCursor(currentAddress ?? 0, onSelect, PLACES);
  const [center, setCenter] = useState(at);
  const [choice, setChoice] = useState<GraphChoice & { about?: Address }>({ ...NO_CHOICE, about });
  const choose = (change: Partial<GraphChoice>) => setChoice(choice => ({ ...choice, ...change }));
  const [query, setQuery] = useState('');

  // a choice ends with the graph it was made in.
  if (choice.about !== about) {
    setChoice({ ...NO_CHOICE, about });
    setQuery('');
    setCenter(at);
  }
  // a large graph takes a while to draw, so it waits for the end of a word.
  useEffect(() => {
    const timer = window.setTimeout(() => setChoice(choice => choice.query === query ? choice : { ...choice, query }), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  const { rows, sizes, matches, from, to, path, part } = useMemo(() => chooseGraph(withOriginals(graph, functions), choice), [graph, functions, choice]);

  // the diagram has room for the part around the current address.
  const drawn = useMemo(() => cutGraph(part, MOST[variant], graphSelection(part.nodes, center)?.id), [part, variant, center]);
  const current = useMemo(() => graphSelection(part.nodes, at)?.id, [part, at]);
  if (current && drawn.truncated && !drawn.nodes.some(node => node.id === current)) setCenter(at);

  const known = useMemo<Known>(() => ({ names, strings, originals: originalsOf(functions) }), [names, strings, functions]);
  const wanted = useMemo(() => {
    const blocks = blocksOf(drawn, graph.texts ?? NO_TEXTS, { calls, text, addresses, known });
    const { group, query, start, end } = choice;
    return { ...shapeOf(blocks, drawn.edges, metrics, owner), drawn, part, owner, viewKey: [variant, about, group, query, start, end].join('/') };
  }, [drawn, graph.texts, calls, text, addresses, known, metrics, owner, choice, part, about, variant]);
  const laid = usePicture(wanted, calls);
  // the diagram of one function never stands below the name of another.
  const picture = wanted.blocks.length && laid.picture?.owner === owner ? laid.picture : null;
  if (laid.failed && !list) setList(true);

  const spot = useMemo(() => picture && spotOf(picture, current, at), [picture, current, at]);
  const shown = list ? matches : picture?.drawn ?? drawn;
  const share = graphShare(shown, variant);
  const title = calls ? 'Call graph' : 'Control flow graph';

  // the list can be ahead of the diagram, and a file holds what the status says.
  const awaited = useRef<{ about: typeof about }>(null);
  const saveSvg = () => {
    awaited.current = picture && (!list || laid.ready) ? null : { about };
    if (picture && !awaited.current) downloadBytes(encoded(graphSvg(picture, `${title}, ${graphShare(picture.drawn, variant)}`, highlights)), variant + '.svg');
  };
  useEffect(() => {
    if (awaited.current && (awaited.current.about !== about || laid.failed)) awaited.current = null;
    if (awaited.current && laid.ready) saveSvg();
  });
  const saveJson = () => {
    const { nodes, edges, truncated, totals } = list || !picture ? part : picture.part;
    downloadBytes(encoded(JSON.stringify({ variant, truncated, totals, unresolved: graph.unresolved, outside: graph.outside, nodes, edges }, null, 2)), variant + '.json');
  };

  const nodeAt = (address: Address) => graphSelection(graph.nodes, address);
  const recent = (paths.get(owner) ?? []).flatMap(([start, end]) => {
    const [a, b] = [nodeAt(start), nodeAt(end)];
    return a && b ? [{ start, end, label: `${a.label} to ${b.label}` }] : [];
  });
  const startPath = (start: Address) => choose({ start, end: undefined });
  const finishPath = (end: Address) => {
    const start = choice.start!;
    paths.set(owner, [[start, end] as [Address, Address],
      ...(paths.get(owner) ?? []).filter(([a, b]) => a !== start || b !== end)].slice(0, 12));
    choose({ end });
  };

  // data has no graph, so it is shown in the listing.
  const follow = (address: Address) => (calls || nodeAt(address) || functions.has(address) ? onSeek : onListing)(address);
  const lineAt = ({ block, row }: Spot) => picture!.blocks[block].rows[row]?.line;
  const targetsAt = (spot: Spot): Address[] => {
    const { node } = picture!.blocks[spot.block];
    const line = lineAt(spot);
    return line ? leadsTo(line) : (node.external || calls) && node.offset != null ? [node.offset] : [];
  };
  const describe = ({ block, row }: Spot, entered: boolean) => {
    const { node, name, address, rows: own } = picture!.blocks[block];
    const ends = (direction: 'incoming' | 'outgoing') => {
      const found = [...new Set(rows.get(node.id)?.[direction].map(edge => direction === 'incoming' ? edge.source : edge.target))];
      return found.length > 3 ? found.length + (!calls ? ' blocks' : found.some(id => rows.get(id)!.node.kind) ? ' places' : ' functions') : found.map(id => rows.get(id)!.node.label).join(' and ') || 'nothing';
    };
    if (calls) return `${name}, calls ${ends('outgoing')}, called by ${ends('incoming')}`;
    return [entered && `Block ${address}, leads to ${ends('outgoing')}`, own[row] && rowText(own[row]).replace(/ +/g, ' ')].filter(Boolean).join('. ');
  };

  const select = (next: Spot, byKey: boolean) => {
    const address = addressAt(picture!, next);
    if (address === undefined) return;
    moveTo(address, byKey);
    if (byKey) setSaid(describe(next, next.block !== spot?.block));
  };
  const open = (spot: Spot, beside: boolean) => {
    const target = targetsAt(spot)[0] ?? (beside ? addressAt(picture!, spot) : undefined);
    if (target !== undefined) (beside ? onBeside : follow)(target);
  };

  const copy = (lines: RzDisasmLine[], form: RowText) => void copyText(listingText(lines, form), lines.length > 1 ? `${lines.length.toLocaleString()} instructions` : undefined);
  const copySpot = (spot: Spot) => {
    const line = lineAt(spot);
    const { node, address } = picture!.blocks[spot.block];
    if (line) copy([line], 'rows');
    else void copyText(address || visibleText(node.label));
  };
  const entriesOf = (spot: Spot): MenuEntry[] => {
    const { node, rows: own } = picture!.blocks[spot.block];
    const { offset } = node;
    if (offset == null) return [{ label: 'Copy name', run: () => copySpot(spot) }];
    const route: MenuEntry[] = [
      { label: 'Path from here', run: () => startPath(offset) },
      ...from ? [{ label: 'Path to here', run: () => finishPath(offset) }] : [],
    ];
    if (calls) return [
      { label: 'Open', keys: 'Enter', run: () => onSeek(offset) },
      ...phone ? [] : [{ label: besideTitle, keys: keyText([MOD_KEY, 'Enter']), run: () => onBeside(offset) }],
      null,
      ...node.expandable && onExpand ? [{ label: 'Expand neighbors', run: () => onExpand(offset) }] : [],
      ...onCenter ? [{ label: 'Center here', run: () => onCenter(offset) }] : [],
      ...route, null, ...entriesAt(offset),
    ];
    const address = addressAt(picture!, spot)!;
    const line = lineFrom(picture!, spot);
    const lines = own.flatMap(row => row.line ?? []);
    return [...entriesAt(address, {
      targets: targetsAt(spot).map(to => ({ to, name: names.get(to) })),
      follow,
      beside: phone ? undefined : { label: besideTitle, open: onBeside },
      highlight: highlightEntries(highlights?.get(address), color => onHighlight(address, color)),
      copy: { label: 'Copy instruction', ...line ? { items: () => copyEntries([line], form => copy([line], form), onRead) } : { blocked: 'No instruction is shown here.' } },
    }), null,
    ...lines.length > 1 ? [{ label: 'Copy block', items: () => copyEntries(lines, form => copy(lines, form), onRead) }] : [],
    ...route,
    { label: 'Show in listing', keys: keyText(KEYS.graph), run: () => onListing(address) }];
  };
  const openMenu = (spot: Spot, x: number, y: number, back: HTMLElement) => {
    select(spot, false);
    const address = addressAt(picture!, spot);
    setMenu({ x, y, label: address === undefined ? visibleText(picture!.blocks[spot.block].node.label) : formatAddressShort(address), entries: entriesOf(spot), back });
  };
  // the bar below the graph of a phone.
  const latest = useRef(entriesOf);
  useEffect(() => { latest.current = entriesOf; });
  const tapped = phone && !list ? spot : null;
  useRowActions(useMemo(() => tapped && { label: formatAddressShort(at), entries: () => latest.current(tapped) }, [tapped, at]));

  // a control can be gone after it was used.
  const act = (run: () => void) => {
    run();
    (list ? connections : diagram).current!.focus({ preventScroll: true });
  };
  const empty = !graph.nodes.length;
  const original = owner === undefined ? undefined : functions.get(owner)?.original;
  const picked = calls && !phone && spot ? picture!.blocks[spot.block].node : null;
  const waiting = empty ? calls ? 'Loading call graph' : 'Loading graph' : picture || list ? 'updating' : 'arranging';
  const unread = empty ? 'The graph is still loading.' : undefined;
  const busy = loading || (!empty && !list && !picture && wanted.blocks.length > 0);
  return (
    <div ref={root} className="flex h-full flex-col bg-sheet">
      <GraphHead lead={modes ?? (name && <span title={nameTitle(name, original)} translate="no" className="min-w-0 truncate font-mono text-xs leading-[inherit]">{visibleText(name)}<OriginalName name={original} title="" /></span>)}
        calls={calls} share={<>{!empty && !shown.truncated && share}{busy && <span className="late">{!empty && !shown.truncated && ', '}{waiting}</span>}</>} query={query} onQuery={setQuery}
        sizes={sizes} group={choice.group} onGroup={group => choose({ group, start: undefined, end: undefined })}
        list={list} bare={empty && !loading} blocked={laid.failed ? 'The diagram is unavailable.' : undefined} onList={() => setList(!list)} onCollapse={onCollapse && (() => act(onCollapse))}
        exports={[{ label: 'JSON', run: saveJson, blocked: unread }, { label: 'SVG', run: saveSvg, blocked: unread ?? (laid.failed ? 'There is no diagram.' : undefined) }]}
        more={[
          ...calls ? [] : [{ label: 'Block text', checked: text, run: () => setText(!text) }],
          ...recent.length ? [{ label: 'Recent graph paths', items: () => recent.map(({ label, start, end }) => ({ label, run: () => choose({ group: '', start, end }) })) }] : [],
        ]} />
      {problem && !empty && <CodeProblem text={problem} onRetry={onRetry} />}
      {laid.failed && <p role="status" className="shrink-0 border-b border-rule px-3 py-1.5">Diagram unavailable. Showing the accessible list.</p>}
      {!empty && shown.truncated && (
        <p role="status" className="shrink-0 border-b border-rule px-3 py-1.5">
          {share + (graph.truncated ? '. Paths only include these.' : (current ? ', nearest to the current address' : '') + '. The list has all of them.')}
        </p>
      )}
      <GraphRemarks graph={graph} names={names} onOpen={onListing} />
      {from && (
        <div className="max-h-40 shrink-0 overflow-auto border-b border-rule px-3 py-1.5">
          From <NodeLink node={from} onSeek={follow} />
          {to
            ? <> to <NodeLink node={to} onSeek={follow} />, {path.length ? path.length - 1 + (path.length === 2 ? ' edge' : ' edges') : 'no directed path in this graph'}</>
            : '. Select a destination.'}
          <Button variant="link" size="sm" className="ml-3 h-auto" onClick={() => choose({ start: undefined, end: undefined })}>Clear path</Button>
          {list && <ol className="list-inside list-decimal">
            {path.map(node => <li key={node.id}><NodeLink node={node} onSeek={follow} /></li>)}
          </ol>}
        </div>
      )}
      <div className="pane relative min-h-0 flex-1 overflow-hidden">
        <div hidden={list} className="absolute inset-0">
          <GraphCanvas box={diagram} label={title + ' diagram. List and paths has it as text.'} picture={picture} busy={loading || (!empty && !laid.ready)} screen={screen} corner={corner} covers={covers} views={views} viewKey={picture?.viewKey ?? ''} spot={spot} at={at} onRest={tell}
            tints={highlights} theme={resolvedThemeId} onSelect={select} onOpen={open} onCopy={copySpot} onMenu={openMenu} />
          {picture && (
            <div ref={covers} className="pointer-events-none absolute inset-2 flex flex-wrap content-end items-end gap-2 [&>*]:pointer-events-auto">
              {overview && <GraphOverview picture={picture} screen={screen} current={spot?.block} />}
              {picked?.offset != null && (
                <div role="group" aria-label="Selected function" className="flex min-w-0 items-center rounded border border-edge bg-raised pl-3">
                  <span translate="no" className="min-w-0 truncate font-mono text-xs">{visibleText(picked.label)}<OriginalName name={picked.original} /></span>
                  <span className="ml-3 flex shrink-0 divide-x divide-rule border-l border-rule">
                    <GraphTool onClick={() => onSeek(picked.offset!)}>Open</GraphTool>
                    {picked.expandable && onExpand && <GraphTool onClick={() => act(() => onExpand(picked.offset!))}>Expand neighbors</GraphTool>}
                    {onCenter && <GraphTool onClick={() => act(() => onCenter(picked.offset!))}>Center here</GraphTool>}
                  </span>
                </div>
              )}
              <div className={corner ? 'absolute right-0 top-0' : 'ml-auto'}>
                <GraphTools screen={screen} picture={picture} corner={corner} overview={overview} onOverview={() => setOverview(!overview)} />
              </div>
            </div>
          )}
        </div>
        {list && <GraphList key={choice.group + '/' + choice.query} box={connections} nodes={matches.nodes} rows={rows} current={current} picking={!!from} onSeek={follow}
          onExpand={onExpand} onCenter={onCenter} onStart={startPath} onEnd={finishPath} />}
        {empty ? !loading && (
          <div className="absolute inset-0 overflow-auto bg-sheet">
            <NoCode failed={!!problem} text={problem || 'No graph data available. ' + (emptyHint ?? 'Select a function to view its control flow graph.')}>
              {problem && <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>}
              {currentAddress !== undefined && <Button size="sm" variant="outline" onClick={() => onListing(currentAddress)}>Show in listing</Button>}
            </NoCode>
          </div>
        ) : !shown.nodes.length && <p role="status" className="absolute inset-0 bg-sheet p-3">Nothing matches this filter.</p>}
        <p aria-live="polite" className="sr-only">{said}</p>
      </div>
      <ContextMenu menu={menu} onClose={() => setMenu(null)} />
    </div>
  );
}
