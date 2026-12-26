import { useLayoutEffect, useState, type RefObject } from 'react';

// whether a row has more in it than fits. look again whenever content is another one.
export function useOverflow(row: RefObject<HTMLElement | null>, content: unknown) {
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return;
    const look = () => setOver(element.scrollWidth > element.clientWidth + 1);
    // it looks once by itself, after the layout. a look right here would make the page lay out twice.
    const watch = new ResizeObserver(look);
    watch.observe(element);
    return () => watch.disconnect();
  }, [row, content]);
  return over;
}
