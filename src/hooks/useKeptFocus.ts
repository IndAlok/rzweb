import { useEffect, useRef, type RefObject } from 'react';
import { enter, waiting } from '@/lib/panes';

// the keyboard stays in a pane that shows something else now, and goes to the other one when its pane closes.
export function useKeptFocus(pane: RefObject<HTMLElement | null>, content: string, other?: RefObject<HTMLElement | null>) {
  const inside = useRef(false);
  useEffect(() => {
    const look = ({ target }: FocusEvent) => { inside.current = !!pane.current?.contains(target as Node); };
    document.addEventListener('focusin', look);
    return () => document.removeEventListener('focusin', look);
  }, [pane]);
  useEffect(() => {
    const next = pane.current ?? other?.current;
    // the focus is nowhere once its element is gone. on the pane itself it waits for the content.
    if (inside.current && next && (document.activeElement === document.body || document.activeElement === waiting(next))) return enter(next);
  }, [pane, content, other]);
}
