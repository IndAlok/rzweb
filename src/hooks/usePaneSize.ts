import { useLayoutEffect, useState, type RefObject } from 'react';

interface PaneSize { size: number; most: number }

// what a pane measures and the most it can get. without room it is smaller than asked for.
export function usePaneSize(pane: RefObject<HTMLElement | null>, asked: number, beside: (pane: HTMLElement) => HTMLElement | null, measure: (pane: HTMLElement, beside: HTMLElement) => PaneSize): PaneSize {
  const [known, setKnown] = useState<PaneSize>({ size: asked, most: Infinity });
  useLayoutEffect(() => {
    const element = pane.current;
    const other = element && beside(element);
    if (!element || !other) return;
    const look = () => {
      const next = measure(element, other);
      setKnown(last => last.size === next.size && last.most === next.most ? last : next);
    };
    look();
    const watch = new ResizeObserver(look);
    watch.observe(element);
    watch.observe(other);
    return () => watch.disconnect();
  }, [pane, asked, beside, measure]);
  return known;
}
