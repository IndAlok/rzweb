import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';

interface Rows {
  // the row at a height in the window.
  rowAt: (y: number) => number;
  select: (from: number, to: number) => void;
  done: () => void;
}

// the most pixels that the list scrolls in a frame while the pointer is outside.
const FASTEST = 60;

// a drag inside of a row selects its text, and one that leaves the row selects rows.
export function useRowDrag(box: RefObject<HTMLElement | null>, rows: Rows) {
  const [dragging, setDragging] = useState(false);
  const pressed = useRef<{ row: number; y: number; frame: number }>(undefined);
  const latest = useRef(rows);
  useLayoutEffect(() => { latest.current = rows; });
  useEffect(() => () => cancelAnimationFrame(pressed.current?.frame ?? 0), []);

  const step = () => {
    const [start, element] = [pressed.current, box.current];
    if (!start || !element) return;
    const { top, bottom } = element.getBoundingClientRect();
    const beyond = start.y < top ? start.y - top : Math.max(0, start.y - bottom);
    if (beyond) element.scrollTop += Math.sign(beyond) * Math.min(FASTEST, Math.ceil(Math.abs(beyond) / 4));
    latest.current.select(start.row, latest.current.rowAt(Math.max(top, Math.min(bottom - 1, start.y))));
    start.frame = beyond ? requestAnimationFrame(step) : 0;
  };

  return {
    dragging,
    press: (row: number, y: number) => { pressed.current = { row, y, frame: 0 }; },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const start = pressed.current;
      if (!start) return;
      if (!(event.buttons & 1)) { pressed.current = undefined; return; }
      start.y = event.clientY;
      if (!dragging) {
        if (latest.current.rowAt(event.clientY) === start.row) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      }
      window.getSelection()?.removeAllRanges();
      cancelAnimationFrame(start.frame);
      step();
    },
    release: () => {
      cancelAnimationFrame(pressed.current?.frame ?? 0);
      pressed.current = undefined;
      if (!dragging) return;
      setDragging(false);
      latest.current.done();
    },
  };
}
