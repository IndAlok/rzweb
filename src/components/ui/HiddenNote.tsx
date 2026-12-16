import { hiddenIn } from '@/lib/visibleText';
import { cn } from '@/lib/utils';

export function HiddenNote({ text, className = 'mt-1' }: { text: string; className?: string }) {
  const found = hiddenIn(text);
  return found && <p role="status" className={cn('text-xs text-ink-2 [overflow-wrap:anywhere]', className)}>Has characters that the field cannot show: <span translate="no" className="font-mono">{found}</span></p>;
}
