import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { useState, useEffect, useMemo } from 'react';
import { createStore, useStore } from 'zustand';
import { useEngineData } from '@/hooks';
import { GraphView } from './GraphView';
import type { CallGraphMode, RizinInstance } from '@/lib/rizin';
import { emptyGraph, type GraphElements } from '@/lib/rizin/graphs';
import { tabState } from '@/lib/utils/tabState';
import { Button } from '@/components/ui';

interface CallGraphViewProps {
  rizin: RizinInstance;
  revision: number;
  address: Address;
  onSeek: (address: Address) => void;
  className?: string;
}

interface CallGraphState {
  mode: CallGraphMode;
  center?: Address;
  expanded: Address[];
  graph: GraphElements;
  // the mode of this graph, and the function that was open when it was read.
  drawn: CallGraphMode;
  seen?: Address;
}

const NONE: Address[] = [];
const stateOf = tabState(() => createStore<CallGraphState>(() => (
  { mode: 'neighborhood', expanded: NONE, graph: emptyGraph(), drawn: 'neighborhood' })));

const MODES: [CallGraphMode, string][] = [
  ['neighborhood', 'Neighborhood'], ['callers', 'Callers'], ['callees', 'Callees'], ['global', 'Global (capped)'],
];

export function CallGraphView({ rizin, revision, address, onSeek, className }: CallGraphViewProps) {
  const store = useMemo(() => stateOf(rizin), [rizin]);
  const { mode, graph, drawn, seen, ...kept } = useStore(store);
  const owner = useEngineData(rizin, address, revision,
    async rz => addressValue((await rz.describeFunction(address))?.address) ?? address);
  const [reading, setReading] = useState(true);
  const [error, setError] = useState('');

  // a graph stays while its functions are visited. another function gets its own one.
  const stays = owner.value === seen || graph.nodes.some(node => node.offset === owner.value);
  const center = stays ? kept.center : owner.value;
  const expanded = stays ? kept.expanded : NONE;

  useEffect(() => {
    if (center == null) return;
    let cancelled = false;
    setReading(true);
    setError('');
    rizin
      .getCallGraph(center, mode, expanded)
      .then((graph) => {
        if (!cancelled) store.setState({ graph, drawn: mode, center, expanded, seen: owner.value });
      })
      .catch((error) => {
        if (!cancelled) setError(error instanceof Error ? error.message : 'Unable to read the call graph.');
      })
      .finally(() => {
        if (!cancelled) setReading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rizin, store, owner.value, center, mode, expanded, revision]);

  const failure = owner.error ?? error;
  const loading = !failure && (owner.loading || reading);
  if (loading && !(stays && graph.nodes.length)) {
    return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Building call graph...</div>;
  }

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-2 py-1 text-xs">
        {MODES.map(([id, label]) => (
          <Button key={id} size="sm" variant={mode === id ? 'secondary' : 'ghost'} aria-pressed={mode === id}
            className="h-7 px-2" onClick={() => store.setState({ mode: id })}>
            {label}
          </Button>
        ))}
        {mode !== 'global' && expanded.length > 0 &&
          <button className="underline" onClick={() => store.setState({ expanded: NONE })}>Collapse all</button>}
        <span role="status">{failure || (loading && 'Loading…')}</span>
      </div>
      <div className="min-h-0 flex-1">
      {!failure && <GraphView
        key={drawn}
        rizin={rizin}
        graph={graph}
        onExpand={mode === 'global' ? undefined : target => {
          if (!expanded.includes(target)) store.setState({ expanded: [...expanded, target] });
        }}
        onCenter={target => store.setState({ center: target, expanded: NONE, mode: mode === 'global' ? 'neighborhood' : mode })}
        currentAddress={owner.value}
        onSeek={onSeek}
        className={className}
        variant="call"
        emptyHint="Select a function to view callers and callees. The global program graph is never dumped in full."
      />}
      </div>
    </div>
  );
}
