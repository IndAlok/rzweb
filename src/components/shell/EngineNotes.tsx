import { X } from 'lucide-react';
import { Button } from '@/components/ui';
import type { RizinNotice } from '@/lib/rizin';
import { cn } from '@/lib/utils';

// what rizin said while it opened the file. closed notes come back with the button in the status line.
export function EngineNotes({ notes, close }: { notes: readonly RizinNotice[]; close: (id: RizinNotice['id']) => void }) {
  if (!notes.length) return null;
  return (
    <ul aria-label="Notes" className="max-h-[30vh] shrink-0 overflow-y-auto border-b border-rule bg-sheet">
      {notes.map(({ id, severity, message, detail }) => (
        <li key={id} role={severity === 'error' ? 'alert' : 'status'} className="flex items-start gap-3 border-b border-rule/60 py-1 pl-3 pr-1.5 last:border-0">
          <p className="min-w-0 flex-1 py-0.5 [overflow-wrap:anywhere]">
            <span className={cn('font-semibold', severity === 'error' && 'text-danger')}>{message}</span>
            {detail && <span className="text-ink-2"> {detail}</span>}
          </p>
          <Button variant="ghost" size="icon-sm" aria-label="Close note" onClick={() => close(id)}><X size={14} strokeWidth={1.5} aria-hidden="true" /></Button>
        </li>
      ))}
    </ul>
  );
}
