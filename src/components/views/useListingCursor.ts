import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Address } from '@/lib/rizin/analysisModel';
import { rowAt } from '@/lib/rizin/listing';
import type { RzDisasmLine } from '@/types/rizin';

// the page draws all of its parts for another address. it hears of the keys when they rest, and a few times a second while one is held.
const REST = 80;
const PATIENCE = 250;

// the current row of a listing and the rows that are selected around it. it moves at once, and the page follows.
export function useListingCursor(lines: RzDisasmLine[], address: Address, onSelect: (address: Address, byKey: boolean) => void) {
  // told is the last address that the page heard from here.
  const [own, setOwn] = useState<{ at: Address; told?: Address }>();
  const [range, setRange] = useState<{ from: Address; to: Address } | null>(null);
  const [seen, setSeen] = useState(address);
  if (seen !== address) {
    setSeen(address);
    if (own?.told !== address) {
      setOwn(undefined);
      setRange(null);
    }
  }
  const at = own ? own.at : address;

  const page = useRef({ address, onSelect });
  useLayoutEffect(() => { page.current = { address, onSelect }; });
  const step = useRef<{ at: Address; since: number; timer: ReturnType<typeof setTimeout> }>(undefined);
  const forget = useCallback(() => {
    clearTimeout(step.current?.timer);
    step.current = undefined;
  }, []);
  const tell = useCallback(() => {
    const next = step.current?.at;
    if (next === undefined) return;
    forget();
    if (next === page.current.address) return;
    setOwn({ at: next, told: next });
    page.current.onSelect(next, true);
  }, [forget]);
  // the page went somewhere else.
  useEffect(() => { if (!own) forget(); }, [own, forget]);
  useEffect(() => forget, [forget]);

  const moveTo = (next: Address, byKey: boolean) => {
    // a click on the current row counts, because a view beside the listing comes back to it.
    if (byKey && next === at) return;
    const since = step.current?.since ?? performance.now();
    forget();
    if (byKey) {
      setOwn({ at: next, told: own?.told });
      step.current = { at: next, since, timer: setTimeout(tell, Math.max(0, Math.min(REST, since + PATIENCE - performance.now()))) };
    } else {
      setOwn({ at: next, told: next });
      onSelect(next, false);
    }
  };

  const current = useMemo(() => rowAt(lines, at), [lines, at]);
  // the first and the last selected row.
  const [from, to] = useMemo(() => {
    const ends = range ? [rowAt(lines, range.from), rowAt(lines, range.to)] : [-1];
    return ends.includes(-1) ? [current, current] : [Math.min(...ends), Math.max(...ends)];
  }, [lines, range, current]);

  return { at, current, from, to, range, setRange, moveTo, tell };
}
