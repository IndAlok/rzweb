import { forwardRef, type HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export const ScrollArea = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div ref={ref} data-scroll="" className={cn('relative overflow-auto', className)} {...props} />
));
ScrollArea.displayName = 'ScrollArea';
