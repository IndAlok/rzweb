import { useEffect, useMemo, useState } from 'react';
import { runInTurns, runNow } from '@/lib/idle';
import type { Selection, Sort, TableIndex } from '@/lib/rizin/tableData';

// the most rows that are filtered and sorted within one frame.
const AT_ONCE = 3000;

export interface Shown<T> {
  index: TableIndex<T>;
  term: string;
  sort: Sort | null;
  chosen: Selection;
}

// the rows that a filter leaves, in order. a long list answers a moment later and shows what it had until then.
export function useSelection<T>(index: TableIndex<T>, term: string, sort: Sort | null): { shown: Shown<T> | null; working: boolean } {
  const quick = index.rows.length <= AT_ONCE || (!term && !sort);
  const now = useMemo(() => quick ? { index, term, sort, chosen: runNow(index.select(term, sort)) } : null, [quick, index, term, sort]);
  const [last, setLast] = useState<Shown<T> | null>(now);
  if (now && now !== last) setLast(now);

  useEffect(() => {
    if (!quick) return runInTurns(index.select(term, sort), chosen => setLast({ index, term, sort, chosen }));
  }, [quick, index, term, sort]);
  useEffect(() => {
    if (index.rows.length > AT_ONCE) return runInTurns(index.prepare(), () => {}, true);
  }, [index]);

  const shown = now ?? last;
  return { shown, working: shown?.index !== index || shown.term !== term || shown.sort !== sort };
}
