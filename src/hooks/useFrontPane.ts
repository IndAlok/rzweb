import { useEffect, useRef, useState } from 'react';
import type { Address } from '@/lib/rizin/analysisModel';

// keys, menus and inspector use the second pane's address if it had focus last and the main view has not moved.
export function useFrontPane(main: Address, second: Address | null) {
  const pane = useRef<HTMLElement>(null);
  const [front, setFront] = useState(false);
  useEffect(() => { if (!pane.current?.contains(document.activeElement)) setFront(false); }, [main]);
  const beside = front && second !== null;
  return { pane, front, beside, address: beside ? second : main, setFront };
}
