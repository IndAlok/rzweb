import { useEffect, useRef, useState } from 'react';
import type { RizinInstance } from '@/lib/rizin';

interface Answer<T> {
  rizin: RizinInstance;
  key: unknown;
  revision: number;
  value?: T;
  error?: string;
  // the value before an error.
  last?: T;
}

// what a view shows of the engine, read again after each change of the project.
// the last answer for the same key stays until the next one arrives.
// read asks for everything at once. a later question would miss that the first one is older than a change.
const kept = new WeakMap<RizinInstance, Map<string, Map<unknown, Answer<unknown>>>>();
export function useEngineData<T>(
  rizin: RizinInstance | null, key: unknown, revision: number, read: (rizin: RizinInstance) => Promise<T>, visible = true,
) {
  const [answer, setAnswer] = useState<Answer<T>>();
  const waiting = useRef<Answer<T> | null>(null);
  const reader = useRef(read);
  reader.current = read;
  const slot = read.toString();
  const known = answer?.rizin === rizin && answer?.key === key ? answer : rizin ? kept.get(rizin)?.get(slot)?.get(key) as Answer<T> | undefined : undefined;
  const loading = visible && !!rizin && known?.revision !== revision;

  useEffect(() => {
    const asked = waiting.current;
    const same = asked?.rizin === rizin && asked?.key === key;
    // an answer for something else would come too late.
    if (!same) waiting.current = null;
    if (!rizin || !loading) return;
    // the engine works in order, so an open question is answered after this change.
    if (asked && same) {
      asked.revision = revision;
      return;
    }
    const question: Answer<T> = { rizin, key, revision };
    waiting.current = question;
    const finish = (result: Pick<Answer<T>, 'value' | 'error'>) => {
      if (waiting.current !== question) return;
      waiting.current = null;
      const answers = kept.get(rizin) ?? new Map<string, Map<unknown, Answer<unknown>>>();
      kept.set(rizin, answers);
      answers.set(slot, new Map([[key, { ...question, ...result }]]));
      setAnswer(old => ({ ...question, last: old?.rizin === rizin && old.key === key ? old.value ?? old.last : undefined, ...result }));
    };
    reader.current(rizin).then(value => finish({ value }),
      error => finish({ error: error instanceof Error ? error.message : String(error) }));
  }, [rizin, key, revision, loading]);

  useEffect(() => () => { waiting.current = null; }, []);

  return { value: known?.value, last: known?.value ?? known?.last, error: known?.error, loading };
}
