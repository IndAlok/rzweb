import { Copy } from 'lucide-react';
import type { ButtonHTMLAttributes } from 'react';
import { copyText } from '@/lib/copy';
import { cn } from '@/lib/utils';
import { visibleText } from '@/lib/visibleText';

// what a line with a copy button needs. for fingers the button has a column of its own, as high as the line.
export const COPIED = 'relative pointer-coarse:pb-2 pointer-coarse:pr-8';

// copies one value. shows with the pointer over its group/value, with the focus, and always where there is no pointer to rest.
export function CopyButton({ name, text, className, ...props }: { name: string; text: string } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'name'>) {
  return (
    <button type="button" aria-label={'Copy ' + visibleText(name.toLowerCase())} title="Copy" onClick={() => void copyText(text, visibleText(text))} {...props}
      className={cn('grid h-5 w-5 shrink-0 place-items-center rounded-sm text-ink-3 opacity-0 hover:bg-line hover:text-ink focus-visible:opacity-100 group-hover/value:opacity-100 pointer-coarse:absolute pointer-coarse:-right-2 pointer-coarse:-top-1 pointer-coarse:m-0 pointer-coarse:h-7 pointer-coarse:w-10 pointer-coarse:opacity-100', className)}>
      <Copy size={12} strokeWidth={1.5} aria-hidden="true" />
    </button>
  );
}
