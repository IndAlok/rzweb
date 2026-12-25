import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { useState, useEffect, useMemo, useRef } from 'react';
import { createStore, useStore } from 'zustand';
import { useEngineData, useMedia } from '@/hooks';
import { GraphView, type GraphViewProps } from './GraphView';
import type { CallGraphMode, RizinInstance } from '@/lib/rizin';
import { emptyGraph, type GraphElements } from '@/lib/rizin/graphs';
import { tabState } from '@/lib/utils/tabState';
import { Button, Select } from '@/components/ui';
import { SMALL } from '@/lib/screens';

interface CallGraphViewProps extends Pick<GraphViewProps, 'functions' | 'names' | 'strings' | 'highlights' | 'menu' | 'onHighlight' | 'onRead' | 'onSelect' | 'onSeek' | 'onListing' | 'onBeside' | 'onRetry'> {
  rizin: RizinInstance;
  revision: number;
  address: Address;
}

interface CallGraphState {
  mode: CallGraphMode;
  center?: Address;
  expanded: Address[];
  graph: GraphElements;
  // the mode and the center of this graph, and the function that was open when it was read.
  drawn: CallGraphMode;
  around?: Address;
  seen?: Address;
}

const NONE: Address[] = [];
const NO_GRAPH = emptyGraph();
const stateOf = tabState(() => createStore<CallGraphState>(() => (
  { mode: 'neighborhood', expanded: NONE, graph: emptyGraph(), drawn: 'neighborhood' })));

const MODES: [CallGraphMode, string][] = [
  ['neighborhood', 'Neighborhood'], ['callers', 'Callers'], ['callees', 'Callees'], ['global', 'Global (capped)'],
];

export function CallGraphView({ rizin, revision, address, ...page }: CallGraphViewProps) {
  const store = useMemo(() => stateOf(rizin), [rizin]);
  const phone = useMedia(SMALL);
  const { mode, graph, drawn, around, seen, ...kept } = useStore(store);
  const asked = useEngineData(rizin, address, revision,
    async rz => addressValue((await rz.describeFunction(address))?.address) ?? address);
  // a function of the graph needs no question.
  const owner = graph.nodes.some(node => node.offset === address) ? address : asked.value;
  const [reading, setReading] = useState(true);
  const [error, setError] = useState('');

  // a graph stays while its functions are visited. another function gets its own one.
  const stays = owner === seen || graph.nodes.some(node => node.offset === owner);
  const center = stays ? kept.center : owner;
  const expanded = stays ? kept.expanded : NONE;

  const here = useRef(owner);
  useEffect(() => { here.current = owner; });
  useEffect(() => {
    if (center == null) return;
    let cancelled = false;
    setReading(true);
    setError('');
    rizin
      .getCallGraph(center, mode, expanded)
      .then((graph) => {
        if (!cancelled) store.setState({ graph, drawn: mode, center, around: center, expanded, seen: here.current });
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
  }, [rizin, store, center, mode, expanded, revision]);

  const failure = asked.error ?? error;
  const loading = !failure && (owner === undefined || reading);
  const shown = !failure && (stays || !loading);
  return (
    <GraphView {...page} rizin={rizin} variant="call" graph={shown ? graph : NO_GRAPH} scope={drawn + around} currentAddress={owner} loading={loading}
      problem={failure} emptyHint="Select a function to view callers and callees. The global program graph is never dumped in full."
      onExpand={mode === 'global' ? undefined : target => {
        if (!expanded.includes(target)) store.setState({ expanded: [...expanded, target] });
      }}
      onCenter={target => store.setState({ center: target, expanded: NONE, mode: mode === 'global' ? 'neighborhood' : mode })}
      modes={<span role="group" aria-label="Kind of call graph" className="-ml-2 flex min-w-0 flex-wrap items-center gap-1">
        {phone ? (
          <Select aria-label="Kind of call graph" className="sm" value={mode} onChange={event => store.setState({ mode: event.target.value as CallGraphMode })}>
            {MODES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </Select>
        ) : MODES.map(([id, label]) => (
          <Button key={id} size="sm" variant="ghost" className="px-2" aria-pressed={mode === id} onClick={() => store.setState({ mode: id })}>{label}</Button>
        ))}
        {mode !== 'global' && expanded.length > 0 && <Button size="sm" variant="link" className="px-2" onClick={() => store.setState({ expanded: NONE })}>Collapse all</Button>}
      </span>} />
  );
}
