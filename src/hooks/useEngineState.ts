import { useLayoutEffect, useReducer, useRef } from 'react';
import type { RizinInstance } from '@/lib/rizin';

const same = <T extends object>(a: T, b: T) => (Object.keys(b) as (keyof T)[]).every(key => Object.is(a[key], b[key]));

// what is shown of an engine. every answer carries its state, but only a change of one of these values renders.
// they are read with each render, so nothing stays from the engine of another tab.
export function useEngineState<T extends object>(instance: RizinInstance | null, read: (instance: RizinInstance | null) => T): T {
  const [, update] = useReducer((count: number) => count + 1, 0);
  const shown = useRef<T>(undefined);
  const next = read(instance);
  if (!shown.current || !same(shown.current, next)) shown.current = next;
  const latest = useRef(read);
  latest.current = read;
  useLayoutEffect(() => instance?.onStateChanged(() => {
    if (!same(shown.current!, latest.current(instance))) update();
  }), [instance]);
  return shown.current;
}
