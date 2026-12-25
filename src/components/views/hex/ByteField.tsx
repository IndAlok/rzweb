import { useEffect, useRef } from 'react';
import { composes } from '@/lib/shortcuts';
import type { Typing } from './useTyping';

// what is typed in, over the byte that it changes.
export function ByteField({ typing: { part, text }, change, commit, cancel, leave }: {
  typing: Typing;
  change: (text: string) => void;
  commit: (advance?: boolean) => void;
  cancel: () => void;
  leave: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current!.focus({ preventScroll: true }); }, [part]);
  return (
    <input ref={field} aria-label={part === 'text' ? 'Edit text' : 'Edit byte'} value={text} autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="done"
      className={part === 'text' ? 'byte-input w-full' : 'byte-input w-[2ch]'}
      onChange={({ target }) => change(target.value)} onBlur={() => commit()}
      onKeyDown={event => {
        if (composes(event.nativeEvent)) return;
        if (event.key === 'Enter') commit(true);
        else if (event.key === 'Escape') cancel();
        else return;
        event.preventDefault();
        leave();
      }} />
  );
}
