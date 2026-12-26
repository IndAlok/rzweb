import { cn } from '@/lib/utils';
import { quotedOriginal } from '@/lib/visibleText';

// the name in the file, behind the one that rizin gave.
export function OriginalName({ name, title = 'Original name', quiet = true }: { name?: string; title?: string; quiet?: boolean }) {
  return name ? <> <bdi title={title || undefined} className={cn(quiet && 'text-ink-3')}>{quotedOriginal(name)}</bdi></> : null;
}
