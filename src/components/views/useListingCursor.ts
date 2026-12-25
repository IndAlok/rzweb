import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Address } from '@/lib/rizin/analysisModel';

// the page draws all of its parts for another address. it hears of the keys when they rest, and a few times a second while one is held.
const REST = 80;
const PATIENCE = 250;

// the cursor stands at an address, or at a line of text that may have none.
interface Places<P> {
  placeOf: (address: Address) => P;
  addressOf: (place: P) => Address | null;
  lineOf: (place: P) => number;
}

// the current line of a listing and the lines that are selected around it. it moves at once, and the page follows.
// in another text the cursor stands at the address of the page.
export function useListingCursor<P>(address: Address, onSelect: (address: Address, byKey: boolean) => void, { placeOf, addressOf, lineOf }: Places<P>, text?: unknown) {
  // told is the last address that the page heard from here.
  const [own, setOwn] = useState<{ at: P; told?: Address }>();
  const [range, setRange] = useState<{ from: P; to: P } | null>(null);
  const [seen, setSeen] = useState({ address, text });
  if (seen.address !== address || seen.text !== text) {
    setSeen({ address, text });
    if (own?.told !== address || seen.text !== text) {
      setOwn(undefined);
      setRange(null);
    }
  }
  const at = own ? own.at : placeOf(address);

  const page = useRef({ address, onSelect });
  useLayoutEffect(() => { page.current = { address, onSelect }; });
  // where the last keys led, and where the page was then.
  const step = useRef<{ to: Address | null; from: Address; since: number; timer: ReturnType<typeof setTimeout> }>(undefined);
  const forget = useCallback(() => {
    clearTimeout(step.current?.timer);
    step.current = undefined;
  }, []);
  const tell = useCallback(() => {
    if (!step.current) return;
    const { to, from } = step.current;
    forget();
    // the page can have gone somewhere else by itself.
    if (to === null || to === from || page.current.address !== from) return;
    setOwn(old => old && { ...old, told: to });
    page.current.onSelect(to, true);
  }, [forget]);
  // the lines of another text are others, the address of the last step counts there too.
  useLayoutEffect(tell, [text, tell]);
  useEffect(() => forget, [forget]);

  const moveTo = (next: P, byKey: boolean) => {
    // a click on the current line counts, because a view beside the listing comes back to it.
    if (byKey && next === at) return;
    const since = step.current?.since ?? performance.now();
    forget();
    const told = own?.told;
    if (byKey) {
      setOwn({ at: next, told });
      step.current = { to: addressOf(next), from: address, since, timer: setTimeout(tell, Math.max(0, Math.min(REST, since + PATIENCE - performance.now()))) };
      return;
    }
    const to = addressOf(next);
    setOwn({ at: next, told: to ?? told });
    if (to !== null) onSelect(to, false);
  };

  const current = useMemo(() => lineOf(at), [lineOf, at]);
  // the first and the last selected line.
  const [from, to] = useMemo(() => {
    const ends = range ? [lineOf(range.from), lineOf(range.to)] : [-1];
    return ends.includes(-1) ? [current, current] : [Math.min(...ends), Math.max(...ends)];
  }, [lineOf, range, current]);

  return { at, current, from, to, range, setRange, moveTo, tell };
}
