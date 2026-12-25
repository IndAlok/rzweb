import { useRef } from 'react';

// as wide as a finger.
const GRIP = 44;
const KNOB = 14;

// one end of a selection, for a finger. it hangs outside of the range, so both fit below a single byte.
export function RangeHandle({ end, left, top, height, width, below, start, pull, stop }: {
  end: 'from' | 'to';
  // the edge of the range and the row, in pixels.
  left: number;
  top: number;
  height: number;
  // of the pane.
  width: number;
  below: boolean;
  // gives the point that moves along with the finger.
  start: () => { x: number; y: number };
  pull: (x: number, y: number) => void;
  stop: () => void;
}) {
  const away = useRef({ x: 0, y: 0 });
  const from = end === 'from';
  const knob = Math.max(0, Math.min(from ? left - KNOB : left, width - KNOB));
  return (
    <span aria-hidden="true" data-handle={end} className="absolute z-[1] touch-none" style={{ left: knob - (GRIP - KNOB) / 2, top: below ? top + height : top - GRIP, width: GRIP, height: GRIP }}
      onPointerDown={event => {
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        const { x, y } = start();
        away.current = { x: x - event.clientX, y: y - event.clientY };
      }}
      onPointerMove={event => {
        event.stopPropagation();
        pull(event.clientX + away.current.x, event.clientY + away.current.y);
      }}
      onPointerUp={stop} onPointerCancel={stop} onClick={event => event.stopPropagation()}>
      {/* a border, because a contrast theme takes backgrounds away. */}
      <i className="absolute border-ink" style={{ left: (GRIP - KNOB) / 2, borderWidth: KNOB / 2, [below ? 'top' : 'bottom']: 0 }} />
    </span>
  );
}
