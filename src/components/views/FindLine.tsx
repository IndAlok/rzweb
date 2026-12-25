import { ArrowDown, ArrowUp } from 'lucide-react';
import type { RefObject } from 'react';
import { composes } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';

interface Props {
  field: RefObject<HTMLInputElement | null>;
  query: string;
  // how many lines have it, and which of them is the current one, from 0.
  hits: number;
  hit: number;
  onChange: (query: string) => void;
  onStep: (direction: 1 | -1) => void;
  // back to the lines.
  onLeave: () => void;
  className?: string;
}

const button = 'grid w-6 shrink-0 place-items-center text-ink-2 hover:bg-line hover:text-ink active:bg-press disabled:text-ink-3 disabled:hover:bg-transparent focus-visible:-outline-offset-2 pointer-coarse:w-11';

export function FindLine({ field, query, hits, hit, onChange, onStep, onLeave, className }: Props) {
  return (
    <span role="search" className={cn('flex min-w-0 items-stretch', className)}>
      <input ref={field} type="search" aria-label="Search listing" placeholder="Find a line" value={query} spellCheck={false}
        className="min-w-0 flex-1 bg-transparent px-2 text-ink outline-none [&::-webkit-search-cancel-button]:hidden"
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
          if (composes(event.nativeEvent)) return;
          if (event.key === 'Enter') onStep(event.shiftKey ? -1 : 1);
          else if (event.key === 'Escape') onLeave();
          else return;
          event.preventDefault();
          event.stopPropagation();
        }} />
      {query && <>
        <span role="status" className="shrink-0 px-2 tabular-nums text-ink-3">{!hits ? 'No matches' : hit < 0 ? hits.toLocaleString() + (hits === 1 ? ' line' : ' lines') : `${(hit + 1).toLocaleString()} / ${hits.toLocaleString()}`}</span>
        <button type="button" disabled={!hits} aria-label="Previous matching line" title="Previous (Shift+Enter)" className={button} onClick={() => onStep(-1)}><ArrowUp size={14} strokeWidth={1.5} aria-hidden="true" /></button>
        <button type="button" disabled={!hits} aria-label="Next matching line" title="Next (Enter)" className={button} onClick={() => onStep(1)}><ArrowDown size={14} strokeWidth={1.5} aria-hidden="true" /></button>
      </>}
    </span>
  );
}
