import { useLayoutEffect, useState, type RefObject } from 'react';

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
