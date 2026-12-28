import type { RzFunction } from '@/types/rizin';
import { addressValue, type Address } from './analysisModel';
import type { GraphElements } from './graphs';

type Functions = ReadonlyMap<Address, RzFunction>;
const kept = new WeakMap<Functions, ReadonlyMap<Address, string>>();

export function originalsOf(functions: Functions): ReadonlyMap<Address, string> {
  let originals = kept.get(functions);
  if (!originals) kept.set(functions, originals = new Map([...functions].flatMap(([at, { original }]) => original ? [[at, original]] : [])));
  return originals;
}

export function withOriginals<Graph extends GraphElements>(graph: Graph, functions: Functions): Graph {
  const originals = originalsOf(functions);
  if (!originals.size) return graph;
  return { ...graph, nodes: graph.nodes.map(node => {
    const original = originals.get(addressValue(node.offset)!);
    // graph blocks are labelled by address.
    return original && addressValue(node.label) === null ? { ...node, original } : node;
  }) };
}
