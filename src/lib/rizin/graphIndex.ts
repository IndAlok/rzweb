import type { Address } from './analysisModel';
import { graphSelection, partOfGraph, type GraphNode, type GraphEdge, type GraphElements } from './graphs';
import { formatAddressShort } from '@/lib/utils/format';

export function indexGraph(nodes: GraphNode[], edges: GraphEdge[]) {
  const rows = new Map(
    nodes.map((node) => [
      node.id,
      {
        node,
        incoming: [] as GraphEdge[],
        outgoing: [] as GraphEdge[],
      },
    ]),
  );
  for (const edge of edges) {
    rows.get(edge.source)?.outgoing.push(edge);
    rows.get(edge.target)?.incoming.push(edge);
  }
  return rows;
}

// Breadth-first search counts edges, including recursive and parallel calls.
export function shortestPath(rows: ReturnType<typeof indexGraph>, start: string, end: string) {
  if (!rows.has(start) || !rows.has(end)) return [];
  const queue = [start];
  const parents = new Map<string, string | null>([[start, null]]);
  for (const id of queue) {
    if (id === end) {
      const path: GraphNode[] = [];
      for (let key: string | null = id; key !== null; key = parents.get(key)!) {
        path.push(rows.get(key)!.node);
      }
      return path.reverse();
    }
    for (const { target } of rows.get(id)!.outgoing) {
      if (parents.has(target) || !rows.has(target)) continue;
      queue.push(target);
      parents.set(target, id);
    }
  }
  return [];
}

// groups what is connected. the direction for paths stays.
export function graphComponents(rows: ReturnType<typeof indexGraph>) {
  const membership = new Map<string, number>();
  const sizes: number[] = [];
  for (const root of rows.keys()) {
    if (membership.has(root)) continue;
    const group = sizes.length;
    const queue = [root];
    membership.set(root, group);
    function include(id: string) {
      if (!rows.has(id) || membership.has(id)) return;
      membership.set(id, group);
      queue.push(id);
    }
    for (const id of queue) {
      const row = rows.get(id)!;
      for (const edge of row.incoming) include(edge.source);
      for (const edge of row.outgoing) include(edge.target);
    }
    sizes.push(queue.length);
  }
  return { membership, sizes };
}

export interface GraphChoice {
  group: string;
  query: string;
  // both ends of a path.
  start?: Address;
  end?: Address;
}

// the nodes that a component and a text leave. a path between two nodes is shown instead of them.
export function chooseGraph(graph: GraphElements, { group, query, start, end }: GraphChoice) {
  const rows = indexGraph(graph.nodes, graph.edges);
  const { membership, sizes } = graphComponents(rows);
  const text = query.trim().toLowerCase();
  const only = (nodes: GraphNode[]) => partOfGraph(graph, new Set(nodes.map(node => node.id)));
  const matches = !group && !text ? graph : only(graph.nodes.filter(node => (!group || membership.get(node.id) === Number(group)) &&
    [node.label, node.original, node.id, node.body, node.offset == null ? '' : formatAddressShort(node.offset)]
      .some(field => field?.toLowerCase().includes(text))));
  const from = graphSelection(graph.nodes, start);
  const to = from && graphSelection(graph.nodes, end);
  const path = from && to ? shortestPath(rows, from.id, to.id) : [];
  return { rows, sizes, matches, from, to, path, part: path.length ? only(path) : matches };
}

const count = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's');

// how much of the whole graph is on screen.
export function graphShare({ nodes, edges, totals }: GraphElements, variant: 'cfg' | 'call') {
  if (variant === 'call') {
    const functions = nodes.filter(({ kind }) => !kind).length;
    const all = totals.functions ?? totals.nodes;
    const imports = nodes.filter(({ kind }) => kind === 'import').length;
    const places = nodes.length - functions - imports;
    const beside = [imports && count(imports, 'import'), places && count(places, 'other place')].filter(Boolean).map(part => ', ' + part).join('');
    return nodes.length === totals.nodes && edges.length === totals.edges
      ? count(functions, 'function') + beside + ', ' + count(edges.length, 'call')
      : `Showing ${functions} of ${count(all, 'function')}${beside} and ${edges.length} of ${count(totals.edges, 'call')}`;
  }
  return nodes.length === totals.nodes && edges.length === totals.edges
    // a target outside the function is none of its blocks.
    ? count(nodes.filter(({ external }) => !external).length, 'block') + ', ' + count(edges.length, 'edge')
    : `Showing ${nodes.length} of ${count(totals.nodes, 'block')} and ${edges.length} of ${count(totals.edges, 'edge')}`;
}
