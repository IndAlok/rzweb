import type { RzFunction } from '@/types/rizin';
import { addressValue, type Address } from './analysisModel';
import type { GraphElements } from './graphs';

type Functions = ReadonlyMap<Address, RzFunction>;
const kept = new WeakMap<Functions, ReadonlyMap<Address, string>>();

// the names in the file of the functions whose names have lost signs.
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
    // the blocks of a function are called by their addresses.
    return original && addressValue(node.label) === null ? { ...node, original } : node;
  }) };
}
