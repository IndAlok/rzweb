import { useEffect, useRef, useState } from 'react';
import { reasonOf } from '@/lib/reasons';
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

// the last answer of each place that has a name, for when its file is shown again.
const kept = new WeakMap<RizinInstance, Map<string, Answer<unknown>>>();

function keptAnswer<T>(rizin: RizinInstance | null, place: string | undefined, key: unknown) {
  const answer = rizin && place ? kept.get(rizin)?.get(place) : undefined;
  return answer?.key === key ? answer as Answer<T> | undefined : undefined;
}

// what a view shows of the engine, read again after each change of the project.
// the last answer for the same key stays until the next one arrives.
// read asks for everything at once. a later question would miss that the first one is older than a change.
// place is only for answers that change with the revision and with nothing else.
export function useEngineData<T>(
  rizin: RizinInstance | null, key: unknown, revision: number, read: (rizin: RizinInstance) => Promise<T>, visible = true, place?: string,
) {
  const [answer, setAnswer] = useState<Answer<T>>();
  const waiting = useRef<Answer<T> | null>(null);
  const reader = useRef(read);
  reader.current = read;
  const known = answer?.rizin === rizin && answer?.key === key ? answer : keptAnswer<T>(rizin, place, key);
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
      const before = keptAnswer<T>(rizin, place, key);
      // a question that failed is asked again.
      if (place && result.error === undefined) kept.set(rizin, (kept.get(rizin) ?? new Map()).set(place, { ...question, ...result }));
      setAnswer(old => {
        const shown = old?.rizin === rizin && old.key === key ? old : before;
        return { ...question, last: shown?.value ?? shown?.last, ...result };
      });
    };
    reader.current(rizin).then(value => finish({ value }),
      error => finish({ error: reasonOf(error) }));
  }, [rizin, key, revision, loading, place]);

  useEffect(() => () => { waiting.current = null; }, []);

  return { value: known?.value, last: known?.value ?? known?.last, error: known?.error, loading };
}
