import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

// rows are added in steps, a few before they come into view.
const STEP = 8;
const AHEAD = 12;

// a scrolling box with rows of code that all have one height. count is the number of rows, and only those of the window are drawn.
export function useCodeWindow(count: number, rowHeight: number) {
  const box = useRef<HTMLDivElement>(null);
  // a line of 100 digits, which tells how wide a character is.
  const ruler = useRef<HTMLSpanElement>(null);
  // zeros until the box was measured, and nothing is drawn before.
  const [size, setSize] = useState({ height: 0, room: 0, character: 0 });
  const [first, setFirst] = useState(0);
  const top = useRef(0);
  const height = useRef(0);

  const firstAt = useCallback((y: number) => Math.max(0, Math.floor((y / rowHeight - AHEAD) / STEP) * STEP), [rowHeight]);
  useLayoutEffect(() => {
    const measure = () => {
      const { clientWidth, clientHeight, scrollTop } = box.current!;
      const character = ruler.current!.getBoundingClientRect().width / 100;
      const room = character ? Math.floor(clientWidth / character) : 0;
      top.current = scrollTop;
      height.current = clientHeight;
      setSize(old => old.height === clientHeight && old.room === room && old.character === character ? old : { height: clientHeight, room, character });
      setFirst(firstAt(scrollTop));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box.current!);
    watch.observe(ruler.current!);
    return () => watch.disconnect();
  }, [firstAt]);

  // draws the new rows before the frame that shows them.
  const onScroll = useCallback(() => {
    top.current = box.current!.scrollTop;
    flushSync(() => setFirst(firstAt(top.current)));
  }, [firstAt]);

  const scrollTo = useCallback((y: number) => {
    top.current = Math.max(0, Math.min(count * rowHeight - height.current, Math.round(y)));
    box.current!.scrollTop = top.current;
    setFirst(firstAt(top.current));
  }, [count, rowHeight, firstAt]);

  // brings rows into view, with some more around them when the box has to move.
  const reveal = useCallback((from: number, to: number, around = 0) => {
    const [above, below] = [from * rowHeight, to * rowHeight];
    if (above >= top.current && below <= top.current + height.current) return;
    const space = Math.max(0, Math.min(around * rowHeight, (height.current - (below - above)) / 2));
    scrollTo(above < top.current || below - above > height.current ? above - space : below + space - height.current);
  }, [rowHeight, scrollTo]);

  const last = Math.min(count, first + (Math.ceil(size.height / rowHeight / STEP) + 1) * STEP + 2 * AHEAD);
  return { box, ruler, first, last, top, ...size, onScroll, scrollTo, reveal };
}
