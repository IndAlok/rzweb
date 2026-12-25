import type { ReactNode } from 'react';
import { Button } from '@/components/ui';

// above lines that stay readable while something about them failed.
export function CodeProblem({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex shrink-0 items-center gap-3 border-b border-rule px-3 py-1.5">
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{text}</span>
      <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>
    </div>
  );
}

// in the place of lines that are not there: why, and what can be done.
export function NoCode({ failed, text, children }: { failed: boolean; text: string; children: ReactNode }) {
  return (
    <div className="grid justify-items-start gap-3 p-3">
      <p role={failed ? 'alert' : 'status'} className="max-w-prose [overflow-wrap:anywhere]">{text}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}
