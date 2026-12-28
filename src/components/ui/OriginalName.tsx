import { cn } from '@/lib/utils';
import { visibleText } from '@/lib/visibleText';

// the signs stay outside, or a right-to-left name would flip them.
export function OriginalName({ name, title = 'Original name', quiet = true }: { name?: string; title?: string; quiet?: boolean }) {
  return name ? <> <span title={title || undefined} className={cn(quiet && 'text-ink-3')}>“<bdi>{visibleText(name)}</bdi>”</span></> : null;
}
