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

// the last answers of each place that has a name, for when its file or one of its keys is shown again.
const kept = new WeakMap<RizinInstance, Map<string, Map<string, Answer<unknown>>>>();

const keptAnswer = <T>(rizin: RizinInstance | null, place: string | undefined, key: unknown) =>
  (rizin && place ? kept.get(rizin)?.get(place)?.get(JSON.stringify(key)) : undefined) as Answer<T> | undefined;

function keep(place: string, answer: Answer<unknown>, most: number) {
  const places = kept.get(answer.rizin) ?? new Map<string, Map<string, Answer<unknown>>>();
  const answers = places.get(place) ?? new Map<string, Answer<unknown>>();
  const text = JSON.stringify(answer.key);
  answers.delete(text);
  answers.set(text, answer);
  for (const oldest of answers.keys()) {
    if (answers.size <= most) break;
    answers.delete(oldest);
  }
  kept.set(answer.rizin, places.set(place, answers));
}

// what a view shows of the engine, read again after each change of the project.
// the last answer for the same key stays until the next one arrives.
// read asks for everything at once. a later question would miss that the first one is older than a change.
// place is only for answers that change with the revision and with nothing else. it keeps the last ones, at most as many as said.
export function useEngineData<T>(
  rizin: RizinInstance | null, key: unknown, revision: number, read: (rizin: RizinInstance) => Promise<T>, visible = true, place?: string, most = 1,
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
      if (place && result.error === undefined) keep(place, { ...question, ...result }, most);
      setAnswer(old => {
        const shown = old?.rizin === rizin && old.key === key ? old : before;
        return { ...question, last: shown?.value ?? shown?.last, ...result };
      });
    };
    reader.current(rizin).then(value => finish({ value }),
      error => finish({ error: reasonOf(error) }));
  }, [rizin, key, revision, loading, place, most]);

  useEffect(() => () => { waiting.current = null; }, []);

  return { value: known?.value, last: known?.value ?? known?.last, error: known?.error, loading };
}
