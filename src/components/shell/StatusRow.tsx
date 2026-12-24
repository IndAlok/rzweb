import type { ReactNode } from 'react';

// one state in the status sheet of a small screen.
export function StatusRow({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-3 border-b border-rule px-4 py-1.5 last:border-b-0">
      <span className="w-24 shrink-0 text-ink-2">{name}</span>
      <div className="flex min-w-0 flex-1 items-center gap-3">{children}</div>
    </div>
  );
}
