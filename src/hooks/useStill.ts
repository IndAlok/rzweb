import { useEffect, useState } from 'react';

const STILL = 500;

// false briefly after a question appears, so a stray click does not answer it.
export function useStill(question: unknown) {
  const [seen, setSeen] = useState<unknown>();
  useEffect(() => { const timer = setTimeout(() => setSeen(question), STILL); return () => clearTimeout(timer); }, [question]);
  return seen === question;
}
