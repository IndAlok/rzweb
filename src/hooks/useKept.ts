import { createContext, useContext, useLayoutEffect, useState } from 'react';

// how the views of a tab were left. null where nothing is kept.
export const ViewMemory = createContext<Map<string, unknown> | null>(null);

// state that is still there when its view is opened again. without a name it starts over.
export function useKept<T>(name: string | null, initial: T) {
  const memory = useContext(ViewMemory);
  const [value, setValue] = useState<T>(() => name && memory?.has(name) ? memory.get(name) as T : initial);
  useLayoutEffect(() => { if (name) memory?.set(name, value); }, [memory, name, value]);
  return [value, setValue] as const;
}
