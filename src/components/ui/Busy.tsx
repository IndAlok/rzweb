import { cn } from '@/lib/utils';

// one byte after the other is read.
export function Busy({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn('busy', className)}><i /><i /><i /><i /></span>;
}
