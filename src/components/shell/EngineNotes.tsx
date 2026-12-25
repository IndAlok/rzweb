import { X } from 'lucide-react';
import { useRef } from 'react';
import { Button } from '@/components/ui';
import { useFocusBack } from '@/hooks';
import type { RizinNotice } from '@/lib/rizin';
import { cn } from '@/lib/utils';

function NoteList({ notes, close }: { notes: readonly RizinNotice[]; close: (id: RizinNotice['id']) => void }) {
  const list = useRef<HTMLUListElement>(null);
  useFocusBack(list);
  const closeIn = (row: Element, id: RizinNotice['id']) => {
    // the button that has the focus goes with its note.
    (row.nextElementSibling ?? row.previousElementSibling)?.querySelector('button')?.focus();
    close(id);
  };
  return (
    <ul ref={list} aria-label="Notes" className="max-h-[30vh] overflow-y-auto border-b border-rule bg-sheet">
      {notes.map(({ id, severity, message, detail }) => (
        <li key={id} className="flex items-start gap-3 border-b border-rule/60 py-1 pl-3 pr-1.5 last:border-0">
          <p className="min-w-0 flex-1 py-0.5 [overflow-wrap:anywhere]">
            <span className={cn('font-semibold', severity === 'error' && 'text-danger')}>{message}</span>
            {detail && <span className="text-ink-2"> {detail}</span>}
          </p>
          <Button variant="ghost" size="icon-sm" aria-label="Close note" onClick={event => closeIn(event.currentTarget.parentElement!, id)}><X size={14} strokeWidth={1.5} aria-hidden="true" /></Button>
        </li>
      ))}
    </ul>
  );
}

// what rizin said while it opened the file. closed notes come back with the button in the status line.
export function EngineNotes(props: { notes: readonly RizinNotice[]; close: (id: RizinNotice['id']) => void }) {
  // a reader says what comes into a log that was there before.
  return <div role="log" aria-live="polite" className="shrink-0">{props.notes.length > 0 && <NoteList {...props} />}</div>;
}
