import { createContext, useContext, useLayoutEffect, useState } from 'react';

export const ViewMemory = createContext<Map<string, unknown> | null>(null);

export function useKept<T>(name: string | null, initial: T) {
  const memory = useContext(ViewMemory);
  const [value, setValue] = useState<T>(() => name && memory?.has(name) ? memory.get(name) as T : initial);
  useLayoutEffect(() => { if (name) memory?.set(name, value); }, [memory, name, value]);
  return [value, setValue] as const;
}
