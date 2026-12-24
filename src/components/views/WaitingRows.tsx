import { useMemo } from 'react';
import { useRowHeight } from '@/hooks';

// lengths of the words in a row, in characters.
const words = [[10, 5, 14], [10, 4, 9], [10, 4, 21], [10, 5, 12], [10, 3, 6], [10, 4, 18], [10, 5, 8]];

// the place of the rows that are still read. it shows only when that takes a moment.
export function WaitingRows() {
  const rowHeight = useRowHeight();
  const rows = useMemo(() => Array.from({ length: 24 }, (_, i) => words[i % words.length]), []);
  return (
    <div aria-hidden="true" className="late code min-h-0 flex-1 overflow-hidden">
      {rows.map((row, i) => (
        <div key={i} className="flex items-center gap-[2ch] pl-[1ch]" style={{ height: rowHeight }}>
          {row.map((width, at) => <span key={at} className="h-[0.6em] bg-line" style={{ width: width + 'ch' }} />)}
        </div>
      ))}
    </div>
  );
}
