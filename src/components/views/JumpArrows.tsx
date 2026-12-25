import { memo, useEffect, useMemo, useState, type RefObject } from 'react';
import { firstFrom, LANES, type JumpGroup, type JumpLanes } from '@/lib/rizin/jumpLanes';
import { lineAt, type ListingRows } from '@/lib/rizin/listingRows';

interface Props {
  jumps: JumpLanes;
  rows: ListingRows;
  rowHeight: number;
  // the column in pixels, at the left of the box.
  left: number;
  width: number;
  // the line of the cursor. its jumps stand out.
  current: number;
}

// the space of a dash and the gap behind it.
const DASH = 4;

// a drawing keeps its colours when the system chooses those of the page.
const OTHERS = 'text-ink-3 forced-colors:text-[CanvasText]';
const OWN = 'text-flow forced-colors:text-[Highlight]';

// the rows of a listing in pixels, from its first line.
const middleOf = ({ starts, lead }: ListingRows, line: number, rowHeight: number) => (starts[line] + lead[line]) * rowHeight + Math.floor(rowHeight / 2) + 0.5;

// where the lanes stand. a jump without a lane is drawn outside of the others while the cursor is on it.
function lanePlaces(width: number) {
  const end = width - 8;
  const step = Math.max(3, Math.min(7, Math.floor((end - 14) / LANES)));
  return { end: end + 0.5, at: (lane = LANES) => end - 9 - lane * step + 0.5 };
}

const arrow = (x: number, y: number, dx: number, dy: number) =>
  dx ? `M${x} ${y}l${-5 * dx} -3.5v7z` : `M${x} ${y}l-3.5 ${-5 * dy}h7z`;

type Strokes = Record<'plain' | 'dashed' | 'back' | 'backDashed' | 'heads', string>;

// the lines between two rows of the listing. jumps back are thicker, those with a condition dashed.
function draw(groups: JumpGroup[], { jumps, rows, rowHeight, width }: Pick<Props, 'jumps' | 'rows' | 'rowHeight' | 'width'>, firstLine: number, lastLine: number): Strokes {
  const strokes: Strokes = { plain: '', dashed: '', back: '', backDashed: '', heads: '' };
  const { end, at } = lanePlaces(width);
  const from = rows.starts[firstLine] * rowHeight;
  const to = rows.starts[lastLine + 1] * rowHeight;
  const kind = (back: boolean, dashed: boolean) => back ? dashed ? 'backDashed' : 'back' : dashed ? 'dashed' : 'plain';
  // a line that jumps and is a target has its two ends a little apart.
  const arrives = (group: JumpGroup, line: number) => (group.hub === line) !== group.fans;
  const shift = (line: number, comes: boolean) => {
    const others = jumps.at.get(line)!;
    return others.some(group => arrives(group, line)) && others.some(group => !arrives(group, line)) ? comes ? -3 : 3 : 0;
  };
  for (const { hub, fans, ends, top, bottom, solid, lane } of groups) {
    const x = at(lane);
    const y = (line: number, comes: boolean) => middleOf(rows, line, rowHeight) + shift(line, comes);
    const start = y(hub, !fans);
    const upright = (first: number, last: number, back: boolean, dashed: boolean) => {
      if (last <= first || last < from || first > to) return;
      // the dashes keep their place when the drawn part moves.
      const begin = first < from ? first + Math.floor((from - first) / DASH) * DASH : first;
      strokes[kind(back, dashed)] += `M${x} ${begin}V${Math.min(last, to)}`;
    };
    const reach = (line: number) => line === hub ? start : y(line, fans);
    upright(reach(top), reach(solid[0]), fans, true);
    upright(reach(solid[0]), start, fans, false);
    upright(start, reach(solid[1]), !fans, false);
    upright(reach(solid[1]), reach(bottom), !fans, true);
    const stub = (line: number, comes: boolean, back: boolean, dashed: boolean) => {
      if (line < firstLine || line > lastLine) return;
      strokes[kind(back, dashed)] += `M${x} ${y(line, comes)}H${comes ? end - 4 : end}`;
      if (comes) strokes.heads += arrow(end, y(line, true), 1, 0);
    };
    stub(hub, !fans, false, false);
    for (const { line, conditional } of ends) stub(line, fans, line > hub !== fans && line !== hub, conditional);
  }
  return strokes;
}

function Drawn({ strokes, className }: { strokes: Strokes; className: string }) {
  return (
    <g className={className} fill="none" stroke="currentColor">
      {strokes.plain && <path d={strokes.plain} />}
      {strokes.dashed && <path d={strokes.dashed} strokeDasharray={DASH / 2} />}
      {strokes.back && <path d={strokes.back} strokeWidth={2} />}
      {strokes.backDashed && <path d={strokes.backDashed} strokeWidth={2} strokeDasharray={DASH / 2} />}
      {strokes.heads && <path d={strokes.heads} fill="currentColor" stroke="none" />}
    </g>
  );
}

// the jumps between the lines that are drawn. they scroll with their rows.
export const JumpArrows = memo(function JumpArrows({ firstLine, lastLine, ...props }: Props & { firstLine: number; lastLine: number }) {
  const { jumps, rows, rowHeight, left, width, current } = props;
  const own = jumps.at.get(current);
  const others = useMemo(() => {
    const groups = jumps.lanes.flatMap(lane => {
      const shown: JumpGroup[] = [];
      for (let i = firstFrom(lane, firstLine); i < lane.length && lane[i].top <= lastLine; i++) shown.push(lane[i]);
      return shown;
    });
    return draw(groups, { jumps, rows, rowHeight, width }, firstLine, lastLine);
  }, [jumps, rows, rowHeight, width, firstLine, lastLine]);
  const mine = own && draw(own, { jumps, rows, rowHeight, width }, firstLine, lastLine);
  const top = rows.starts[firstLine] * rowHeight;
  const height = rows.starts[lastLine + 1] * rowHeight - top;
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute" style={{ left, top }} width={width} height={height} viewBox={`0 ${top} ${width} ${height}`} shapeRendering="crispEdges">
      <Drawn strokes={others} className={OTHERS} />
      {mine && <Drawn strokes={mine} className={OWN} />}
    </svg>
  );
});

// heads at the edges of the box for the jumps that lead further than it shows.
export function JumpEdges({ box, height, ...props }: Props & { box: RefObject<HTMLDivElement | null>; height: number }) {
  const { jumps, rows, rowHeight, left, width, current } = props;
  const [heads, setHeads] = useState({ others: '', own: '' });
  useEffect(() => {
    const element = box.current!;
    const { at } = lanePlaces(width);
    const mark = () => {
      const top = element.scrollTop;
      const total = rows.starts[rows.starts.length - 1];
      if (!total || !height) return;
      const [first, last] = [Math.ceil(top / rowHeight - 0.5), Math.floor((top + height) / rowHeight - 0.5)].map(row => lineAt(rows, Math.max(0, Math.min(total - 1, row))));
      const next = { others: '', own: '' };
      const own = jumps.at.get(current) ?? [];
      const add = (group: JumpGroup) => {
        const { hub, fans, lane } = group;
        const up = group.top < first && (fans ? hub >= first : hub < first && group.bottom >= first);
        const down = group.bottom > last && (fans ? hub <= last : hub > last && group.top <= last);
        next[own.includes(group) ? 'own' : 'others'] += (up ? arrow(at(lane), 1, 0, -1) : '') + (down ? arrow(at(lane), height - 1, 0, 1) : '');
      };
      const seen = new Set<JumpGroup>(own);
      for (const lane of jumps.lanes) for (const line of [first, last]) {
        const group = lane[firstFrom(lane, line)];
        if (group && group.top <= line) seen.add(group);
      }
      seen.forEach(add);
      setHeads(old => old.own === next.own && old.others === next.others ? old : next);
    };
    mark();
    element.addEventListener('scroll', mark, { passive: true });
    return () => element.removeEventListener('scroll', mark);
  }, [box, jumps, rows, rowHeight, width, current, height]);
  if (!heads.others && !heads.own) return null;
  return (
    <div aria-hidden="true" className="pointer-events-none sticky top-0 z-[1] h-0">
      <svg className="absolute top-0" style={{ left }} width={width} height={height}>
        <path d={heads.others} className={OTHERS} fill="currentColor" />
        <path d={heads.own} className={OWN} fill="currentColor" />
      </svg>
    </div>
  );
}
