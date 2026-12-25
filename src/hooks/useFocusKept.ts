import { useLayoutEffect, useRef } from 'react';

// a field or button that is off while a request runs loses the focus. it gets it back.
export function useFocusKept(busy: boolean) {
  const held = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (busy) held.current = document.activeElement as HTMLElement | null;
    else if (document.activeElement === document.body) held.current?.focus({ preventScroll: true });
  }, [busy]);
}
