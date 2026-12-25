import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export type BadgeProps = HTMLAttributes<HTMLSpanElement>;

// a short state next to a name, such as "private".
export function Badge({ className, ...props }: BadgeProps) {
  return <span className={cn('inline-flex h-4 shrink-0 items-center rounded-sm border border-edge px-1 text-2xs text-ink-2', className)} {...props} />;
}
