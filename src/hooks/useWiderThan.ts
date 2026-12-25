import { useLayoutEffect, useState, type RefObject } from 'react';

// whether an element has at least this many pixels. for a pane, which can be narrow in a wide window.
export function useWiderThan(element: RefObject<HTMLElement | null>, width: number) {
  const [wider, setWider] = useState(true);
  useLayoutEffect(() => {
    const look = () => setWider(element.current!.clientWidth >= width);
    look();
    const watch = new ResizeObserver(look);
    watch.observe(element.current!);
    return () => watch.disconnect();
  }, [element, width]);
  return wider;
}
