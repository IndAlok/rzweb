import { cn } from '@/lib/utils';
import { visibleText } from '@/lib/visibleText';

// the name in the file, behind the one that rizin gave. the signs stay outside, or a name that runs to the left would turn them around.
export function OriginalName({ name, title = 'Original name', quiet = true }: { name?: string; title?: string; quiet?: boolean }) {
  return name ? <> <span title={title || undefined} className={cn(quiet && 'text-ink-3')}>“<bdi>{visibleText(name)}</bdi>”</span></> : null;
}
