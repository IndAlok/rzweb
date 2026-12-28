import { useCallback, useState } from 'react';

export function useRunning<Task extends string>() {
  const [running, setRunning] = useState<readonly { engine: object; task: Task }[]>([]);
  const during = useCallback(async <T>(engine: object, task: Task, work: () => Promise<T>): Promise<T> => {
    const entry = { engine, task };
    setRunning(list => [...list, entry]);
    try {
      return await work();
    } finally {
      setRunning(list => list.filter(other => other !== entry));
    }
  }, []);
  const runs = (engine: object | null, task: Task) => running.some(entry => entry.engine === engine && entry.task === task);
  return { runs, during };
}
