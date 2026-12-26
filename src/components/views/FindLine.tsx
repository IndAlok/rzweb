import { ArrowDown, ArrowUp } from 'lucide-react';
import { useMemo, type RefObject } from 'react';
import { composes, KEYS, keyText } from '@/lib/shortcuts';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

interface Props {
  field?: RefObject<HTMLInputElement | null>;
  label: string;
  query: string;
  // all lines in small letters, asked for when there is something to find.
  texts: () => readonly string[];
  current: number;
  onChange: (query: string) => void;
  onShow: (line: number) => void;
  // back to the lines.
  onLeave: () => void;
  // what was searched without a match, as a sentence.
  nowhere: string;
  className?: string;
}

const button = 'grid w-6 shrink-0 place-items-center text-ink-2 hover:bg-line hover:text-ink active:bg-press disabled:text-ink-3 disabled:hover:bg-transparent focus-visible:-outline-offset-2 pointer-coarse:w-11';

// goes through the lines that have a text, also through those that are not drawn.
export function FindLine({ field, label, query, texts, current, onChange, onShow, onLeave, nowhere, className }: Props) {
  const hits = useMemo(() => {
    const term = query.toLowerCase();
    return term ? texts().flatMap((line, i) => line.includes(term) ? [i] : []) : [];
  }, [texts, query]);
  const hit = hits.indexOf(current);
  const search = (text: string) => {
    onChange(text);
    if (!text) return;
    // the next line from the cursor on, or the first one of all.
    const has = (line: string) => line.includes(text.toLowerCase());
    const lines = texts();
    const next = lines.findIndex((line, i) => i >= current && has(line));
    const line = next < 0 ? lines.findIndex(has) : next;
    if (line >= 0) onShow(line);
  };
  const step = (direction: 1 | -1) => {
    if (hits.length) onShow(direction > 0 ? hits.find(line => line > current) ?? hits[0] : [...hits].reverse().find(line => line < current) ?? hits[hits.length - 1]);
    else if (query) toast.info(`${nowhere} ${keyText(KEYS.workspace)} searches the whole program.`);
  };
  return (
    <span role="search" className={cn('flex min-w-0 items-stretch', className)}>
      <input ref={field} type="search" aria-label={label} placeholder="Find a line" value={query} spellCheck={false}
        className="min-w-0 flex-1 bg-transparent px-2 text-ink outline-none [&::-webkit-search-cancel-button]:hidden"
        onChange={event => search(event.target.value)}
        onKeyDown={event => {
          if (composes(event.nativeEvent)) return;
          if (event.key === 'Enter') step(event.shiftKey ? -1 : 1);
          else if (event.key === 'Escape') onLeave();
          else return;
          event.preventDefault();
          event.stopPropagation();
        }} />
      {query && <>
        <span role="status" className="shrink-0 px-2 tabular-nums text-ink-3">{!hits.length ? 'No matches' : hit < 0 ? hits.length.toLocaleString() + (hits.length === 1 ? ' line' : ' lines') : `${(hit + 1).toLocaleString()} / ${hits.length.toLocaleString()}`}</span>
        <button type="button" disabled={!hits.length} aria-label="Previous matching line" title="Previous (Shift+Enter)" className={button} onClick={() => step(-1)}><ArrowUp size={14} strokeWidth={1.5} aria-hidden="true" /></button>
        <button type="button" disabled={!hits.length} aria-label="Next matching line" title="Next (Enter)" className={button} onClick={() => step(1)}><ArrowDown size={14} strokeWidth={1.5} aria-hidden="true" /></button>
      </>}
    </span>
  );
}
