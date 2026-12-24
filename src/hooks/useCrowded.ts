import { useLayoutEffect, useState, type RefObject } from 'react';

// whether all of a row needs more width than there is. parts names what it holds, and the rest goes behind a button while this is true.
export function useCrowded(row: RefObject<HTMLElement | null>, parts: string): boolean {
  const [need, setNeed] = useState({ parts, width: 0 });
  const crowded = need.parts === parts && need.width > 0;
  useLayoutEffect(() => {
    const element = row.current!;
    const look = () => setNeed(last => {
      const known = last.parts === parts ? last.width : 0;
      const { clientWidth, scrollWidth } = element;
      const width = clientWidth < known ? known : scrollWidth > clientWidth ? scrollWidth : 0;
      return last.parts === parts && last.width === width ? last : { parts, width };
    });
    look();
    const watch = new ResizeObserver(look);
    watch.observe(element);
    return () => watch.disconnect();
  }, [row, parts, crowded]);
  return crowded;
}
