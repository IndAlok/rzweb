import { useMemo } from 'react';
import { Button } from '@/components/ui';
import { useKept } from '@/hooks';

export const onlyGuesses = 'Only guesses were found. Show them to look at them.';

// rizin reads code and tables as text too. such rows are counted and shown when somebody asks for them.
export function useGuesses<T>(rows: readonly T[], isGuess: (row: T) => boolean | undefined) {
  const [shown, setShown] = useKept('Guessed strings', false);
  const texts = useMemo(() => rows.filter(row => !isGuess(row)), [rows, isGuess]);
  const count = rows.length - texts.length;
  return {
    rows: shown ? rows : texts,
    hidden: shown ? 0 : count,
    control: count ? <span className="flex items-center gap-1.5">
      {count.toLocaleString()} {count === 1 ? 'guess' : 'guesses'} {shown ? 'shown' : 'hidden'}
      <Button variant="outline" size="sm" aria-label={shown ? 'Hide guessed strings' : 'Show guessed strings'}
        title="Rows that are probably code or tables read as text" onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</Button>
    </span> : null,
  };
}
