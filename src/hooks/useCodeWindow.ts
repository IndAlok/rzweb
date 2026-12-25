import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { rowsAt, steady } from '@/lib/rowWindow';

// a scrolling box with rows of code that all have one height. count is the number of rows, and only those of the window are drawn.
export function useCodeWindow(count: number, rowHeight: number) {
  const box = useRef<HTMLDivElement>(null);
  // a line of 100 digits, which tells how wide a character is.
  const ruler = useRef<HTMLSpanElement>(null);
  // zeros until the box was measured, and nothing is drawn before.
  const [size, setSize] = useState({ height: 0, room: 0, character: 0 });
  const [at, setAt] = useState(0);
  const top = useRef(0);
  const height = useRef(0);

  useLayoutEffect(() => {
    const measure = () => {
      const { clientWidth, clientHeight, scrollTop } = box.current!;
      const character = ruler.current!.getBoundingClientRect().width / 100;
      const room = character ? Math.floor(clientWidth / character) : 0;
      top.current = scrollTop;
      height.current = clientHeight;
      setSize(old => old.height === clientHeight && old.room === room && old.character === character ? old : { height: clientHeight, room, character });
      setAt(steady(scrollTop, rowHeight));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box.current!);
    watch.observe(ruler.current!);
    return () => watch.disconnect();
  }, [rowHeight]);

  // draws the new rows before the frame that shows them.
  const onScroll = useCallback(() => {
    top.current = box.current!.scrollTop;
    flushSync(() => setAt(steady(top.current, rowHeight)));
  }, [rowHeight]);

  const scrollTo = useCallback((y: number) => {
    top.current = Math.max(0, Math.min(count * rowHeight - height.current, Math.round(y)));
    box.current!.scrollTop = top.current;
    setAt(steady(top.current, rowHeight));
  }, [count, rowHeight]);

  // brings rows into view, with some more around them when the box has to move.
  const reveal = useCallback((from: number, to: number, around = 0) => {
    const [above, below] = [from * rowHeight, to * rowHeight];
    if (above >= top.current && below <= top.current + height.current) return;
    const space = Math.max(0, Math.min(around * rowHeight, (height.current - (below - above)) / 2));
    scrollTo(above < top.current || below - above > height.current ? above - space : below + space - height.current);
  }, [rowHeight, scrollTo]);

  return { box, ruler, top, ...rowsAt(at, count, rowHeight, size.height), ...size, onScroll, scrollTo, reveal };
}
