import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { rowSpace, rowsAt, steady, topFor } from '@/lib/rowWindow';

// rows in one block keep their drawn place while scrolling.
const BLOCK = 256;

// virtualises lists taller than a browser can lay out.
// body is the full height element, what is above it stays in view.
export function useRowWindow(scroller: RefObject<HTMLElement | null>, body: RefObject<HTMLElement | null>, count: number, rowHeight: number) {
  const [view, setView] = useState(400);
  const [top, setTop] = useState(0);
  const { full, height, scale } = rowSpace(count, rowHeight, view);
  const room = useRef(view);
  // the exact position, as a very long list's scrollbar only holds a rounded one.
  const exact = useRef(0);

  useLayoutEffect(() => {
    const element = scroller.current!;
    const look = () => {
      room.current = Math.max(rowHeight, element.clientHeight - (body.current?.offsetTop ?? 0));
      setView(room.current);
    };
    look();
    const watch = new ResizeObserver(look);
    watch.observe(element);
    if (body.current?.previousElementSibling) watch.observe(body.current.previousElementSibling);
    return () => watch.disconnect();
  }, [scroller, body, rowHeight]);

  const set = useCallback((next: number) => {
    exact.current = next;
    // at scale 1 the browser moves the rows itself.
    setTop(scale === 1 ? steady(next, rowHeight) : next);
  }, [scale, rowHeight]);

  // the current position, even with a scroll event pending. a hidden list reports nothing.
  const standing = useCallback(() => {
    const { scrollTop, clientHeight } = scroller.current!;
    return clientHeight && (scale === 1 || Math.abs(scrollTop * scale - exact.current) >= scale) ? scrollTop * scale : exact.current;
  }, [scroller, scale]);

  const onScroll = useCallback(() => {
    const next = standing();
    if (scale === 1 || next !== exact.current) flushSync(() => set(next));
  }, [standing, scale, set]);

  const scrollTo = useCallback((next: number) => {
    const to = Math.max(0, Math.min(next, full - room.current));
    set(to);
    scroller.current!.scrollTop = to / scale;
  }, [scroller, full, scale, set]);

  const show = useCallback((index: number) => {
    const next = topFor(index, exact.current, rowHeight, room.current);
    if (next !== null) scrollTo(next);
  }, [rowHeight, scrollTo]);

  const drawn = useRef(rowHeight);
  useLayoutEffect(() => {
    if (drawn.current !== rowHeight) scrollTo(exact.current / drawn.current * rowHeight);
    drawn.current = rowHeight;
  }, [rowHeight, scrollTo]);

  // on a scaled scrollbar one pixel is many rows, so the wheel moves rows itself.
  useEffect(() => {
    const element = scroller.current!;
    if (scale === 1) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.shiftKey || !event.deltaY) return;
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? rowHeight : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? view : 1;
      scrollTo(exact.current + event.deltaY * unit);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [scroller, scale, rowHeight, view, scrollTo]);

  const at = Math.min(top, Math.max(0, full - view));
  const { first, last } = rowsAt(at, count, rowHeight, view);
  const base = first - first % BLOCK;
  return {
    first, last, base, height, view, onScroll, scrollTo, show, standing, position: exact,
    shift: base * rowHeight - (scale === 1 ? 0 : at - at / scale),
  };
}
