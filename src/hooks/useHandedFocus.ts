import { useLayoutEffect, type RefObject } from 'react';

let hadFocus = false;

// a view of code that takes the place of one with the focus gets the focus too.
export function useHandedFocus(box: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = box.current;
    if (hadFocus && document.activeElement === document.body) element?.focus({ preventScroll: true });
    return () => { hadFocus = !!element?.contains(document.activeElement); };
  }, [box]);
}
