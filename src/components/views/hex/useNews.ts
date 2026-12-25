import { useEffect, useRef, useState } from 'react';

// so long after the last key the page goes along, and at the latest after the second time.
const REST = 80;
const PATIENCE = 250;

// the page hears of the cursor when it rests, because every place is shown in many parts of it.
export function useNews(tell: ((offset: number, byKey: boolean) => void) | undefined) {
  const latest = useRef(tell);
  latest.current = tell;
  const [news] = useState(() => {
    let [timer, since, waiting]: [ReturnType<typeof setTimeout> | undefined, number, number | null] = [undefined, 0, null];
    const flush = () => {
      clearTimeout(timer);
      if (waiting !== null) latest.current?.(waiting, true);
      waiting = null;
    };
    return {
      flush,
      forget: () => { clearTimeout(timer); waiting = null; },
      say: (offset: number, passing: boolean) => {
        clearTimeout(timer);
        if (!passing) {
          waiting = null;
          return latest.current?.(offset, false);
        }
        if (waiting === null) since = performance.now();
        waiting = offset;
        timer = setTimeout(flush, Math.max(0, Math.min(REST, since + PATIENCE - performance.now())));
      },
    };
  });
  useEffect(() => news.flush, [news]);
  return news;
}
