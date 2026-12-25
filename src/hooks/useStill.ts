import { useEffect, useState } from 'react';

const STILL = 500;

// false for a moment after a question has come up, so that a click that was meant for something else does not answer it.
export function useStill(question: unknown) {
  const [seen, setSeen] = useState<unknown>();
  useEffect(() => { const timer = setTimeout(() => setSeen(question), STILL); return () => clearTimeout(timer); }, [question]);
  return seen === question;
}
