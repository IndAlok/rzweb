import { useLayoutEffect, type RefObject } from 'react';

let hadFocus = false;

export function useHandedFocus(box: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = box.current;
    if (hadFocus && document.activeElement === document.body) element?.focus({ preventScroll: true });
    return () => { hadFocus = !!element?.contains(document.activeElement); };
  }, [box]);
}
