import { useLayoutEffect, type RefObject } from 'react';
import { enter } from '@/lib/panes';

export function useFocusBack(box: RefObject<HTMLElement | null>, on = true) {
  useLayoutEffect(() => {
    if (!on) return;
    const pane = box.current!;
    return () => {
      if (!pane.contains(document.activeElement)) return;
      queueMicrotask(() => {
        const view = document.querySelector('main');
        if (view && document.activeElement === document.body) enter(view);
      });
    };
  }, [box, on]);
}
