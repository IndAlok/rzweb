import { useState } from 'react';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import type { GraphNode } from '@/lib/rizin/graphs';
import type { indexGraph } from '@/lib/rizin/graphIndex';
import { formatAddressShort } from '@/lib/utils/format';

export function NodeLink({ node, onSeek }: { node: GraphNode; onSeek: (address: Address) => void }) {
  const offset = addressValue(node.offset);
  return (
    <button className="text-primary disabled:text-muted-foreground" disabled={offset == null} onClick={() => onSeek(offset!)}>
      {node.label}
    </button>
  );
}

export function GraphList({ nodes, rows, picking, onStart, onEnd, onSeek, onExpand, onCenter }: {
  nodes: GraphNode[];
  rows: ReturnType<typeof indexGraph>;
  // the start of a path is chosen.
  picking: boolean;
  onStart: (address: Address) => void;
  onEnd: (address: Address) => void;
  onSeek: (address: Address) => void;
  onExpand?: (address: Address) => void;
  onCenter?: (address: Address) => void;
}) {
  const [limit, setLimit] = useState(50);
  return (
    <section aria-label="Graph connections" className="h-full overflow-auto bg-background p-4 text-sm">
      {nodes.slice(0, limit).map((node) => {
        const row = rows.get(node.id)!;
        const { offset } = node;
        return (
          <article key={node.id} className="my-2 border-t py-2">
            <NodeLink node={node} onSeek={onSeek} />
            {offset != null && node.label !== formatAddressShort(offset) &&
              <code className="ml-2 text-xs text-muted-foreground">{formatAddressShort(offset)}</code>}
            {node.external && <span className="ml-2 text-xs text-muted-foreground">Outside the function</span>}
            {offset != null && <>
              {node.expandable && onExpand &&
                <button className="ml-3 underline" onClick={() => onExpand(offset)}>Expand neighbors</button>}
              {onCenter && <button className="ml-3 underline" onClick={() => onCenter(offset)}>Center here</button>}
              <button className="ml-3 underline" onClick={() => onStart(offset)}>From here</button>
              {picking && <button className="ml-3 underline" onClick={() => onEnd(offset)}>To here</button>}
            </>}
            {node.body && <pre className="whitespace-pre-wrap text-xs">{node.body}</pre>}
            {(['incoming', 'outgoing'] as const).map((direction) => (
              <details key={direction}>
                <summary>
                  {direction} ({row[direction].length})
                </summary>
                {row[direction].map((edge, i) => (
                  <div key={i} className="pl-4">
                    {edge.label || edge.type || 'edge'} ·{' '}
                    <NodeLink node={rows.get(direction === 'incoming' ? edge.source : edge.target)!.node} onSeek={onSeek} />
                    {edge.site != null && <button className="ml-2 underline"
                      onClick={() => onSeek(edge.site!)}>Site {formatAddressShort(edge.site)}</button>}
                  </div>
                ))}
              </details>
            ))}
          </article>
        );
      })}
      {nodes.length > limit && (
        <button className="underline" onClick={() => setLimit(limit + 50)}>
          Show more
        </button>
      )}
    </section>
  );
}
