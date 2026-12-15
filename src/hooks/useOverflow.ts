import { useLayoutEffect, useState, type RefObject } from 'react';

export function useOverflow(row: RefObject<HTMLElement | null>, content: unknown) {
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const look = () => setOver(element.scrollWidth > element.clientWidth + 1);
    // the observer looks after layout. looking here would force a second layout.
    const watch = new ResizeObserver(look);
    watch.observe(element);
    return () => watch.disconnect();
  }, [row, content]);
  return over;
}
