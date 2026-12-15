import { useLayoutEffect, useReducer, useRef } from 'react';
import type { RizinInstance } from '@/lib/rizin';

const same = <T extends object>(a: T, b: T) => (Object.keys(b) as (keyof T)[]).every(key => Object.is(a[key], b[key]));

// every answer carries engine state, but only changed values rerender.
// read on each render, so nothing leaks from another tab's engine.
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
