import { useMemo } from 'react';
import { textBlocks } from '@/lib/utils';

const LINES = 400;
const LINE_HEIGHT = 16;
const outOfSight = { contentVisibility: 'auto', containIntrinsicHeight: `auto ${LINES * LINE_HEIGHT}px` } as const;
// a page cannot be much higher than a million lines.
const MOST_BLOCKS = 2500;

function shownBlocks(text: string) {
  const blocks = textBlocks(text, LINES);
  const left = blocks.length - MOST_BLOCKS;
  // the end says why a script failed.
  return left <= 0 ? blocks
    : [...blocks.slice(0, MOST_BLOCKS - 1), `… ${(left * LINES).toLocaleString()} lines are left out here …\n`, blocks[blocks.length - 1]];
}

// the browser takes seconds to lay out a hundred thousand lines, so it does that only for the blocks in sight.
export function ScriptOutput({ text }: { text: string }) {
  const blocks = useMemo(() => shownBlocks(text), [text]);
  return (
    // as wide as the pane, so a long word breaks instead of leaving it.
    <pre tabIndex={0} role="region" aria-label="Script output"
      className="w-0 min-w-full whitespace-pre-wrap break-words code px-3 py-2 leading-normal focus-visible:-outline-offset-2">
      {blocks.map((block, i) => (
        <span key={i} className="block" style={i < blocks.length - 1 ? outOfSight : undefined}>{block}</span>
      ))}
    </pre>
  );
}
