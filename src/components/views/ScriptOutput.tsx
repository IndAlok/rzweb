import { useMemo } from 'react';
import { textBlocks } from '@/lib/utils';

const LINES = 400;
const LINE_HEIGHT = 16;
const outOfSight = { contentVisibility: 'auto', containIntrinsicHeight: `auto ${LINES * LINE_HEIGHT}px` } as const;
const MOST_BLOCKS = 2500;

function shownBlocks(text: string) {
  const blocks = textBlocks(text, LINES);
  const left = blocks.length - MOST_BLOCKS;
  // keep the end, which says why a script failed.
  return left <= 0 ? blocks
    : [...blocks.slice(0, MOST_BLOCKS - 1), `… ${(left * LINES).toLocaleString('en')} lines are left out here …\n`, blocks[blocks.length - 1]];
}

// laying out 100k lines takes seconds, so only visible blocks are laid out.
export function ScriptOutput({ text }: { text: string }) {
  const blocks = useMemo(() => shownBlocks(text), [text]);
  return (
    <pre tabIndex={0} role="region" aria-label="Script output"
      className="w-0 min-w-full whitespace-pre-wrap break-words code px-3 py-2 leading-normal focus-visible:-outline-offset-2">
      {blocks.map((block, i) => (
        <span key={i} className="block" style={i < blocks.length - 1 ? outOfSight : undefined}>{block}</span>
      ))}
    </pre>
  );
}
