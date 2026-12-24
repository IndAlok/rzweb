import { cn } from '@/lib/utils';

export interface ProgressProps {
  value?: number;
  max?: number;
  label: string;
  className?: string;
}

export function Progress({ value = 0, max = 100, label, className }: ProgressProps) {
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}
      className={cn('h-1 w-full overflow-hidden bg-rule forced-colors:border', className)}>
      <div className="h-full origin-left bg-ink forced-colors:bg-[Highlight]" style={{ transform: `scaleX(${share})` }} />
    </div>
  );
}
