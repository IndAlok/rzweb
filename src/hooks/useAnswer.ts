import { useEffect, useRef, useState } from 'react';
import { reasonOf } from '@/lib/reasons';
import type { TargetPreview } from '@/lib/rizin/targetPreview';

interface Answer<T> {
  value?: T;
  problem?: string;
}

// the answer to the newest question. an older one is dropped.
export function useAnswer<T>(
  preview: TargetPreview | null, question: string | null, ask: (preview: TargetPreview) => Promise<T>, delay = 0,
): Answer<T> | null {
  const [answer, setAnswer] = useState<Answer<T> & { preview: TargetPreview; question: string }>();
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => {
    if (!preview || question === null) return;
    let active = true;
    const timer = setTimeout(() => {
      latest.current(preview).then(
        value => ({ value }),
        (error: unknown) => ({ problem: reasonOf(error) }),
      ).then(result => { if (active) setAnswer({ ...result, preview, question }); });
    }, delay);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [preview, question, delay]);
  return answer?.preview === preview && answer?.question === question ? answer : null;
}
