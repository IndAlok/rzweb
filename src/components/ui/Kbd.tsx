import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export function Kbd({ keys, className, ...props }: { keys: readonly string[] } & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span translate="no" className={cn('inline-flex shrink-0 gap-1 font-mono text-2xs text-ink-3', className)} {...props}>
      {keys.map(key => <kbd key={key} className="rounded-sm border border-edge px-1">{key}</kbd>)}
    </span>
  );
}
