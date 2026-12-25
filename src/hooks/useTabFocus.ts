import { useLayoutEffect, type RefObject } from 'react';

// the focus on a tab goes along when a key, a menu or the search opens another view.
export function useTabFocus(row: RefObject<HTMLElement | null>, current: string) {
  useLayoutEffect(() => {
    const tab = document.activeElement;
    if (tab?.matches('[role=tab]:not([data-state=active])') && row.current!.contains(tab))
      row.current!.querySelector<HTMLElement>('[role=tab][data-state=active]')?.focus({ preventScroll: true });
  }, [row, current]);
}
