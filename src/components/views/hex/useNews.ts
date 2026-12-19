import { useEffect, useRef, useState } from 'react';

// ms of rest after the last key before the page follows, at the latest after twice that.
const REST = 80;
const PATIENCE = 250;

// the page is told when the cursor rests, as each place shows in many parts.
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
