import { useEffect, useState, type KeyboardEvent, type RefObject } from 'react';
import { Button, OriginalName } from '@/components/ui';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import type { GraphNode } from '@/lib/rizin/graphs';
import type { indexGraph } from '@/lib/rizin/graphIndex';
import { cn } from '@/lib/utils';
import { formatAddressShort } from '@/lib/utils/format';
import { visibleLine, visibleText } from '@/lib/visibleText';

export function NodeLink({ node, onSeek, className }: { node: GraphNode; onSeek: (address: Address) => void; className?: string }) {
  const offset = addressValue(node.offset);
  return (
    <button type="button" translate="no" className={cn('max-w-full truncate text-left align-bottom font-mono text-xs underline-offset-2 enabled:hover:underline pointer-coarse:py-2', className)} disabled={offset == null} onClick={() => onSeek(offset!)}>
      {visibleText(node.label)}<OriginalName name={node.original} />
    </button>
  );
}

const PAGE = 50;

// the graph as text. it starts around the current block, and the arrows go from block to block.
export function GraphList({ box, nodes, rows, current, picking, onStart, onEnd, onSeek, onExpand, onCenter }: {
  box: RefObject<HTMLElement | null>;
  nodes: GraphNode[];
  rows: ReturnType<typeof indexGraph>;
  current?: string;
  // the start of a path is chosen.
  picking: boolean;
  onStart: (address: Address) => void;
  onEnd: (address: Address) => void;
  onSeek: (address: Address) => void;
  onExpand?: (address: Address) => void;
  onCenter?: (address: Address) => void;
}) {
  const at = nodes.findIndex(({ id }) => id === current);
  const [range, setRange] = useState({ first: 0, end: PAGE });
  // the current block is always among the shown ones.
  if (at >= 0 && (at < range.first || at >= range.end)) setRange({ first: Math.max(0, at - PAGE / 2), end: at + PAGE / 2 });
  else if (range.first && range.first >= nodes.length) setRange({ first: 0, end: PAGE });
  useEffect(() => { box.current!.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [box, current]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || event.altKey || event.ctrlKey || event.metaKey) return;
    const all = [...box.current!.querySelectorAll('article')];
    const here = (event.target as Element).closest('article');
    const next = here ? all[all.indexOf(here) + step] : all.find(article => article.hasAttribute('aria-current')) ?? all[0];
    next?.querySelector('button')?.focus();
    event.preventDefault();
  };
  const action = 'h-auto px-0';
  return (
    <section ref={box} tabIndex={-1} aria-label="Graph connections" className="absolute inset-0 overflow-auto overscroll-contain bg-sheet px-3 focus-visible:-outline-offset-2" onKeyDown={onKeyDown}>
      {range.first > 0 && <Button variant="link" size="sm" onClick={() => setRange({ ...range, first: Math.max(0, range.first - PAGE) })}>Show earlier</Button>}
      {nodes.slice(range.first, range.end).map(node => {
        const row = rows.get(node.id)!;
        const { offset } = node;
        return (
          <article key={node.id} aria-current={node.id === current || undefined} className="border-b border-rule py-2">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <NodeLink node={node} onSeek={onSeek} className={cn('px-1', node.id === current && 'block-cursor')} />
              {offset != null && node.label !== formatAddressShort(offset) && <code translate="no" className="font-mono text-xs text-ink-3">{formatAddressShort(offset)}</code>}
              {node.external && <span className="text-xs text-ink-3">Outside the function</span>}
              {node.kind && <span className="text-xs text-ink-3">{{ import: 'Import', data: 'Data', code: 'Code without a function' }[node.kind]}</span>}
              {offset != null && <>
                {node.expandable && onExpand && <Button variant="link" size="sm" className={action} onClick={() => onExpand(offset)}>Expand neighbors</Button>}
                {onCenter && <Button variant="link" size="sm" className={action} onClick={() => onCenter(offset)}>Center here</Button>}
                <Button variant="link" size="sm" className={action} onClick={() => onStart(offset)}>From here</Button>
                {picking && <Button variant="link" size="sm" className={action} onClick={() => onEnd(offset)}>To here</Button>}
              </>}
            </div>
            {node.body && <pre translate="no" className="code whitespace-pre-wrap px-1 leading-normal [overflow-wrap:anywhere]">{visibleLines(node.body)}</pre>}
            {(['incoming', 'outgoing'] as const).map(direction => (
              <details key={direction} className="px-1 text-xs text-ink-2">
                <summary className="w-fit pointer-coarse:py-2">{direction} ({row[direction].length})</summary>
                {row[direction].map((edge, i) => (
                  <div key={i} className="flex flex-wrap items-baseline gap-x-3 pl-4">
                    <span>{edge.label || edge.type || 'edge'}</span>
                    <NodeLink node={rows.get(direction === 'incoming' ? edge.source : edge.target)!.node} onSeek={onSeek} />
                    {edge.site != null && <Button variant="link" size="sm" className={cn(action, 'text-xs')} onClick={() => onSeek(edge.site!)}>Site {formatAddressShort(edge.site)}</Button>}
                  </div>
                ))}
              </details>
            ))}
          </article>
        );
      })}
      {nodes.length > range.end && <Button variant="link" size="sm" onClick={() => setRange({ ...range, end: range.end + PAGE })}>Show more</Button>}
    </section>
  );
}

const visibleLines = (body: string) => body.split('\n').map(visibleLine).join('\n');
