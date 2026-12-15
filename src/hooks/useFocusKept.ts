import { useLayoutEffect, useRef } from 'react';

// a control disabled during a request loses focus, so give it back.
export function useFocusKept(busy: boolean) {
  const held = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (busy) held.current = document.activeElement as HTMLElement | null;
    else if (document.activeElement === document.body) held.current?.focus({ preventScroll: true });
  }, [busy]);
}
