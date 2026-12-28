import type { ReactNode } from 'react';
import { Button } from '@/components/ui';

export function CodeProblem({ text, action = 'Retry', onRetry }: { text: string; action?: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex shrink-0 items-center gap-3 border-b border-rule px-3 py-1.5">
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{text}</span>
      <Button size="sm" variant="outline" onClick={onRetry}>{action}</Button>
    </div>
  );
}

export function NoCode({ failed, text, children }: { failed: boolean; text: string; children: ReactNode }) {
  return (
    <div className="grid justify-items-start gap-3 p-3">
      <p role={failed ? 'alert' : 'status'} className="max-w-prose [overflow-wrap:anywhere]">{text}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}
