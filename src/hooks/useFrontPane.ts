import { useEffect, useRef, useState } from 'react';
import type { Address } from '@/lib/rizin/analysisModel';

// the address that keys, menus and the inspector mean: the one of the second pane, if that had the keyboard last and the main view has not moved since.
export function useFrontPane(main: Address, second: Address | null) {
  const pane = useRef<HTMLElement>(null);
  const [front, setFront] = useState(false);
  useEffect(() => { if (!pane.current?.contains(document.activeElement)) setFront(false); }, [main]);
  const beside = front && second !== null;
  return { pane, front, beside, address: beside ? second : main, setFront };
}
