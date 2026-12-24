import type { RizinInstance } from '@/lib/rizin';
import { cutGraph, graphSelection, type GraphElements } from '@/lib/rizin/graphs';
import { chooseGraph, graphShare, type GraphChoice } from '@/lib/rizin/graphIndex';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { GraphOverview } from './GraphOverview';
import { graphSvg } from '@/lib/rizin/graphSvg';
import { tinted } from '@/lib/rizin/listing';
import { downloadBytes } from '@/lib/utils/download';
import { tabState } from '@/lib/utils/tabState';
import { GraphList, NodeLink } from './GraphList';
import { useEffect, useLayoutEffect, useRef, useMemo, useCallback, useState } from 'react';
import cytoscape from 'cytoscape';
import dagre from 'cytoscape-dagre';
import { useTheme } from '@/providers';
import { cn, cssVarHex } from '@/lib/utils';
import { Share2, ZoomIn, ZoomOut, Maximize, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui';
import { CFG_BLOCK_CAP, CALL_GRAPH_NODE_CAP } from '@/lib/rizin/analysisModel';

cytoscape.use(dagre);

interface GraphViewProps {
  rizin: RizinInstance;
  graph: GraphElements;
  // the function of a flow graph.
  owner?: Address;
  currentAddress?: Address;
  onSeek: (address: Address) => void;
  onExpand?: (address: Address) => void;
  onCenter?: (address: Address) => void;
  className?: string;
  variant?: 'cfg' | 'call';
  emptyHint?: string;
  loading?: boolean;
}

const NO_CHOICE: GraphChoice = { group: '', query: '' };
// the paths chosen in each function, and in the call graph.
const pathsOf = tabState(() => new Map<Address | undefined, [Address, Address][]>());

function readPalette() {
  return {
    nodeBg: cssVarHex('--card'),
    nodeText: cssVarHex('--foreground'),
    nodeBorder: cssVarHex('--border'),
    edge: cssVarHex('--muted-foreground'),
    entry: cssVarHex('--success'),
    exit: cssVarHex('--warning'),
    current: cssVarHex('--primary'),
    fail: cssVarHex('--destructive'),
    call: cssVarHex('--code-function'),
    picked: cssVarHex('--accent'),
  };
}

// small nodes hold a name, the others a block of code.
function buildStylesheet(small: boolean): cytoscape.StylesheetStyle[] {
  const c = readPalette();
  return [
    {
      selector: 'node',
      style: {
        shape: 'round-rectangle',
        'background-color': c.nodeBg,
        label: 'data(label)',
        color: c.nodeText,
        'text-valign': 'center',
        'text-halign': 'center',
        'text-wrap': 'wrap',
        'text-max-width': small ? '120px' : '400px',
        width: small ? '140px' : '420px',
        height: 'data(h)',
        padding: small ? '8px' : '14px',
        'border-width': 2,
        'border-color': c.nodeBorder,
        'font-family': 'JetBrains Mono, Consolas, monospace',
        'font-size': small ? '11px' : '10px',
        'text-justification': small ? 'center' : 'left',
        'min-height': '32px',
      },
    },
    {
      selector: 'node[type="entry"]',
      style: { 'border-color': c.entry, 'border-width': 3 },
    },
    {
      selector: 'node[type="exit"]',
      style: { 'border-color': c.exit },
    },
    { selector: 'node[?external]', style: { 'border-style': 'dashed' } },
    { selector: 'node[?highlight]', style: { 'background-color': node => tinted(c.nodeBg, node.data('highlight')) } },
    {
      selector: 'node.current',
      style: { 'border-color': c.current, 'border-width': 4 },
    },
    { selector: 'node.picked', style: { 'background-color': c.picked } },
    {
      selector: 'edge',
      style: {
        width: 2,
        label: 'data(label)',
        color: c.nodeText,
        'font-size': '10px',
        'text-background-opacity': 1,
        'text-background-color': c.nodeBg,
        'line-color': c.edge,
        'target-arrow-color': c.edge,
        'target-arrow-shape': 'triangle',
        'curve-style': 'bezier',
      },
    },
    // wide enough to come out beside its node.
    { selector: 'edge:loop', style: { 'loop-direction': '90deg', 'loop-sweep': '-40deg', 'control-point-step-size': small ? 90 : 240 } },
    { selector: 'edge[type="jump"]', style: { 'line-color': c.entry, 'target-arrow-color': c.entry } },
    { selector: 'edge[type="fail"]', style: { 'line-color': c.fail, 'target-arrow-color': c.fail } },
    {
      selector: 'edge[type="call"]',
      style: { 'line-color': c.call, 'target-arrow-color': c.call, 'line-style': 'dashed' },
    },
  ];
}

export function GraphView({
  rizin,
  graph,
  owner,
  currentAddress,
  onSeek,
  onExpand,
  onCenter,
  className,
  variant = 'cfg',
  emptyHint,
  loading = false,
}: GraphViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);
  const [diagram, setDiagram] = useState<cytoscape.Core | null>(null);
  const place = useRef<{ blocks: string; zoom: number; pan: cytoscape.Position } | null>(null);
  const [overview, setOverview] = useState(false);
  const { resolvedThemeId } = useTheme();
  const [ready, setReady] = useState(false);
  const [list, setList] = useState(false);
  const [text, setText] = useState(true);
  const [layoutFailed, setLayoutFailed] = useState(false);
  const [picked, setPicked] = useState<Address>();
  const [center, setCenter] = useState(currentAddress);
  const [choice, setChoice] = useState<GraphChoice & { owner?: Address }>({ ...NO_CHOICE, owner });
  const choose = (change: Partial<GraphChoice>) => setChoice(choice => ({ ...choice, ...change }));
  const [query, setQuery] = useState('');
  const paths = useMemo(() => pathsOf(rizin), [rizin]);

  // a choice ends with the function it was made in.
  if (choice.owner !== owner) {
    setChoice({ ...NO_CHOICE, owner });
    setQuery('');
    setCenter(currentAddress);
  }
  // a large graph takes a while to draw, so it waits for the end of a word.
  useEffect(() => {
    const timer = window.setTimeout(() => setChoice(choice => choice.query === query ? choice : { ...choice, query }), 250);
    return () => window.clearTimeout(timer);
  }, [query]);
  const { rows, sizes, matches, from, to, path, part } = useMemo(() => chooseGraph(graph, choice), [graph, choice]);

  // the diagram has room for the part around the current address.
  const drawn = useMemo(() => cutGraph(part, variant === 'call' ? CALL_GRAPH_NODE_CAP : CFG_BLOCK_CAP,
    graphSelection(part.nodes, center)?.id), [part, variant, center]);
  const current = graphSelection(part.nodes, currentAddress)?.id;
  if (current && !drawn.nodes.some(node => node.id === current)) setCenter(currentAddress);

  const shown = list ? matches : drawn;
  const share = graphShare(shown, variant);
  const pick = variant === 'call' && !list ? graphSelection(drawn.nodes, picked) : undefined;
  const latest = useRef({ current, onTap: onSeek });
  latest.current = { current, onTap: variant === 'call' ? setPicked : onSeek };
  const small = variant === 'call' || !text;

  const known = (address: Address) => graphSelection(graph.nodes, address);
  const recent = (paths.get(owner) ?? []).flatMap(([start, end]) => {
    const [a, b] = [known(start), known(end)];
    return a && b ? [{ start, end, label: a.label + ' → ' + b.label }] : [];
  });
  const finishPath = (end: Address) => {
    const start = choice.start!;
    paths.set(owner, [[start, end] as [Address, Address],
      ...(paths.get(owner) ?? []).filter(([a, b]) => a !== start || b !== end)].slice(0, 12));
    choose({ end });
  };

  const elements = useMemo<cytoscape.ElementDefinition[]>(() => {
    const cyNodes = drawn.nodes.map((n) => {
      const { incoming, outgoing } = rows.get(n.id)!;
      const label = [n.label, n.external && 'outside the function', !small && n.body].filter(Boolean).join('\n');
      const lineCount = label.split('\n').length;
      return {
        data: {
          id: n.id,
          label,
          offset: n.offset,
          external: n.external,
          highlight: n.highlight,
          h: Math.max(32, lineCount * (small ? 16 : 15) + (small ? 16 : 28)),
          type: n.external ? 'default' : !incoming.length ? 'entry' : !outgoing.length ? 'exit' : 'default',
        },
      };
    });
    const cyEdges = drawn.edges.map((e, i) => ({
      data: { id: `e${i}`, source: e.source, target: e.target, label: e.label ?? e.type ?? '', type: e.type },
    }));
    return [...cyNodes, ...cyEdges];
  }, [drawn, rows, small]);

  const empty = !graph.nodes.length;
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setReady(el.clientWidth > 0 && el.clientHeight > 0);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [empty]);

  // before the page is painted, so the status and the exported file belong to the same diagram.
  useLayoutEffect(() => {
    if (!containerRef.current || !elements.length || !ready) return;

    const blocks = elements.map(({ data }) => data.offset ?? data.id).join() + small;
    let cy: cytoscape.Core;
    try {
      cy = cytoscape({
        container: containerRef.current,
        elements,
        style: buildStylesheet(small),
        layout: { name: 'dagre', rankDir: 'TB', nodeSep: small ? 24 : 40, rankSep: small ? 48 : 80 } as cytoscape.LayoutOptions,
      });
      const here = cy.getElementById(latest.current.current ?? '');
      // the same graph with new names or bytes stays where it was.
      if (place.current?.blocks === blocks) cy.viewport(place.current);
      // nothing can be told apart in a large graph that fits the view.
      else if (cy.zoom() < 0.25 && here.length) cy.zoom(1).center(here);
      else if (cy.zoom() > 1) cy.zoom(1).center();
      setLayoutFailed(false);
    } catch {
      setLayoutFailed(true);
      setList(true);
      return;
    }

    cy.on('tap', 'node', (evt) => {
      const offset = addressValue(evt.target.data('offset'));
      if (offset != null) latest.current.onTap(offset);
    });

    cyRef.current = cy;
    setDiagram(cy);
    return () => {
      setDiagram(null);
      place.current = { blocks, zoom: cy.zoom(), pan: { ...cy.pan() } };
      cy.destroy();
      cyRef.current = null;
    };
  }, [elements, ready, small]);

  useEffect(() => {
    cyRef.current?.style(buildStylesheet(small));
  }, [resolvedThemeId, small]);

  useEffect(() => {
    diagram?.nodes().removeClass('current');
    if (current) diagram?.getElementById(current).addClass('current');
  }, [diagram, current]);

  useEffect(() => {
    diagram?.nodes().removeClass('picked');
    if (pick) diagram?.getElementById(pick.id).addClass('picked');
  }, [diagram, pick]);

  const handleZoomIn = useCallback(() => cyRef.current?.zoom(cyRef.current.zoom() * 1.2), []);
  const handleZoomOut = useCallback(() => cyRef.current?.zoom(cyRef.current.zoom() * 0.8), []);
  const handleFit = useCallback(() => {
    const cy = cyRef.current?.fit(undefined, 30);
    if (cy && cy.zoom() > 1) cy.zoom(1).center();
  }, []);

  if (empty) {
    return (
      <div className={cn('flex flex-col h-full w-full items-center justify-center bg-background text-muted-foreground gap-4', className)}>
        <Share2 className="h-12 w-12 opacity-30" />
        <div className="max-w-md text-center space-y-2">
          <p className="text-sm">{loading ? 'Loading graph...' : 'No graph data available'}</p>
          {!loading && <p className="text-xs">
            {emptyHint ?? (variant === 'call' ? 'Select a function to view its call neighborhood.' : 'Select a function to view its control flow graph.')}
          </p>}
        </div>
      </div>
    );
  }

  const title = variant === 'call' ? 'Call Graph' : 'Control Flow Graph';
  const control = 'max-w-full rounded border border-border bg-background px-1 py-0.5';
  return (
    <div className={cn('flex h-full w-full flex-col bg-background', className)}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-3 py-2 text-xs">
        <Share2 className="h-3 w-3 text-primary" />
        <span className="font-semibold">{title}</span>
        {layoutFailed && <span role="status">Diagram unavailable. Showing the accessible list.</span>}
        <button disabled={layoutFailed} aria-pressed={list} className="underline" onClick={() => setList(!list)}>{list ? 'Diagram' : 'List and paths'}</button>
        {sizes.length > 1 && (
          <select aria-label="Connected component" className={control} value={choice.group}
            onChange={event => choose({ group: event.target.value, start: undefined, end: undefined })}>
            <option value="">All components ({sizes.length})</option>
            {sizes.map((size, i) => <option key={i} value={i}>Component {i + 1} ({size})</option>)}
          </select>
        )}
        <input type="search" aria-label="Filter graph nodes" placeholder="Name, address or instruction" value={query}
          className={cn(control, 'w-52')} onChange={event => setQuery(event.target.value)} />
        {recent.length > 0 && (
          <select aria-label="Recent graph paths" className={control} value=""
            onChange={event => {
              const { start, end } = recent[Number(event.target.value)];
              choose({ group: '', start, end });
            }}>
            <option value="" disabled>Recent paths</option>
            {recent.map(({ label }, index) => <option key={index} value={index}>{label}</option>)}
          </select>
        )}
        {variant === 'cfg' && !list && <label className="flex items-center gap-1">
          <input type="checkbox" checked={text} onChange={() => setText(!text)} /> Block text
        </label>}
        {!shown.truncated && <span role="status" className="text-muted-foreground">{share}</span>}
        <button className="ml-auto underline" onClick={() => {
          const { nodes, edges, truncated, totals } = part;
          downloadBytes(new TextEncoder().encode(JSON.stringify({ variant, truncated, totals, nodes, edges }, null, 2)), variant + '.json');
        }}>JSON</button>
        <button className="underline disabled:opacity-40" disabled={!diagram} onClick={() => {
          if (cyRef.current) downloadBytes(new TextEncoder().encode(
            graphSvg(cyRef.current, title + ' · ' + graphShare(drawn, variant))), variant + '.svg');
        }}>SVG</button>
      </div>
      {shown.truncated && (
        <p role="status" className="flex shrink-0 items-start gap-2 border-b border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {share + (graph.truncated ? '. Paths only include these.'
            : (current ? ', nearest to the current address' : '') + '. The list has all of them.')}
        </p>
      )}
      {from && (
        <div className="max-h-40 shrink-0 overflow-auto border-b border-border px-3 py-1.5 text-xs">
          From <NodeLink node={from} onSeek={onSeek} />{' '}
          {to
            ? <>to <NodeLink node={to} onSeek={onSeek} /> · {path.length ? path.length - 1 + ' edges' : 'No directed path in this graph'}</>
            : '· Select a destination'}
          <button className="ml-3 underline" onClick={() => choose({ start: undefined, end: undefined })}>Clear path</button>
          {list && <ol className="list-inside list-decimal">
            {path.map(node => <li key={node.id}><NodeLink node={node} onSeek={onSeek} /></li>)}
          </ol>}
        </div>
      )}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div ref={containerRef} role="img" aria-label={title + ' diagram. List and paths has it as text.'} aria-hidden={list}
          className="h-full w-full bg-background forced-color-adjust-none" />
        {!shown.nodes.length && <p className="absolute inset-0 z-10 p-4 text-sm text-muted-foreground">Nothing matches this filter.</p>}
        <div hidden={!list} className="absolute inset-0">
          <GraphList key={choice.group + '/' + choice.query} nodes={matches.nodes} rows={rows} picking={!!from} onSeek={onSeek} onExpand={onExpand}
            onCenter={onCenter} onStart={start => choose({ start, end: undefined })} onEnd={finishPath} />
        </div>
        {!list && <>
          {pick?.offset != null && (
            <div className="absolute inset-x-2 top-2 flex flex-wrap items-center gap-x-3 rounded border border-border bg-background/95 px-3 py-2 text-xs">
              <strong className="min-w-0 truncate font-mono">{pick.label}</strong>
              <button className="underline" onClick={() => onSeek(pick.offset!)}>Open</button>
              {pick.expandable && onExpand && <button className="underline" onClick={() => onExpand(pick.offset!)}>Expand neighbors</button>}
              {onCenter && <button className="underline" onClick={() => onCenter(pick.offset!)}>Center here</button>}
            </div>
          )}
          <div className="absolute bottom-4 right-4 flex flex-col gap-2 [@media(max-height:600px)]:flex-row [@media(orientation:portrait)]:flex-row">
            {diagram && <button className="rounded border bg-background p-1 text-xs" aria-pressed={overview} onClick={() => setOverview(!overview)}>Map</button>}
            <Button variant="secondary" size="icon-sm" onClick={handleZoomIn} title="Zoom in">
              <ZoomIn className="h-4 w-4" />
            </Button>
            <Button variant="secondary" size="icon-sm" onClick={handleZoomOut} title="Zoom out">
              <ZoomOut className="h-4 w-4" />
            </Button>
            <Button variant="secondary" size="icon-sm" onClick={handleFit} title="Fit graph">
              <Maximize className="h-4 w-4" />
            </Button>
          </div>
          {overview && diagram && <GraphOverview cy={diagram} />}
        </>}
      </div>
    </div>
  );
}
