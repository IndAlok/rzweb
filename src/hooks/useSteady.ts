import { useRef, useState } from 'react';

type Actions = Record<string, (...args: never[]) => unknown>;

export function useSteady<T extends Actions>(actions: T): T {
  const latest = useRef(actions);
  latest.current = actions;
  const [steady] = useState(() => Object.fromEntries(Object.keys(actions)
    .map(name => [name, (...args: never[]) => latest.current[name](...args)])) as T);
  return steady;
}
