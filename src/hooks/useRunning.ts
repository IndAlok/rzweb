import { useCallback, useState } from 'react';

// what runs for each engine, so nothing is started twice, and a tab waits only for its own work.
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
