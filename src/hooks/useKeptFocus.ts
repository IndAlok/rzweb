import { useEffect, useRef, type RefObject } from 'react';
import { enter, waiting } from '@/lib/panes';

// keeps focus in a pane whose content changes, or moves it to the other when it closes.
export function useKeptFocus(pane: RefObject<HTMLElement | null>, content: string, other?: RefObject<HTMLElement | null>) {
  const inside = useRef(false);
  useEffect(() => {
    const look = ({ target }: FocusEvent) => { inside.current = !!pane.current?.contains(target as Node); };
    document.addEventListener('focusin', look);
    return () => document.removeEventListener('focusin', look);
  }, [pane]);
  useEffect(() => {
    const next = pane.current ?? other?.current;
    // focus falls to nothing when its element goes. on the pane it waits for content.
    if (inside.current && next && (document.activeElement === document.body || document.activeElement === waiting(next))) return enter(next);
  }, [pane, content, other]);
}
