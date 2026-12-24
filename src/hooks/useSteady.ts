import { useRef, useState } from 'react';

type Actions = Record<string, (...args: never[]) => unknown>;

// the same functions for as long as the component is there, so what gets them renders only for something else.
// each does what it does in the last render.
export function useSteady<T extends Actions>(actions: T): T {
  const latest = useRef(actions);
  latest.current = actions;
  const [steady] = useState(() => Object.fromEntries(Object.keys(actions)
    .map(name => [name, (...args: never[]) => latest.current[name](...args)])) as T);
  return steady;
}
