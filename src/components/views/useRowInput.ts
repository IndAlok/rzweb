import { useRef, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { useLongPress } from '@/hooks';
import { opensBeside } from '@/lib/shortcuts';
import { useRowDrag } from './useRowDrag';

interface Listing {
  box: RefObject<HTMLDivElement | null>;
  // in pixels.
  height: number;
  rowHeight: number;
  // a line can have several rows of that height.
  rows: number;
  rowOf: (line: number) => number;
  lineAt: (row: number) => number;
  lines: number;
  current: number;
  // more than the current line is selected.
  several: boolean;
  go: (line: number, how?: { extend?: boolean; byKey?: boolean }) => void;
  // a drag reached another line, and tell says that it ended.
  select: (from: number, to: number) => void;
  tell: () => void;
  act: (link: HTMLElement, line: number, beside: boolean) => void;
  openMenu: (line: number, x: number, y: number) => void;
  openMenuBelow: (line: number) => void;
}

// a field in a row keeps its own keys and clicks.
const OWN = '[data-field]';

// mouse, touch and keys in a listing. a click selects a line, shift and a drag select several, and links are followed.
export function useRowInput({ box, height, rowHeight, rows, rowOf, lineAt, lines, current, several, go, select, tell, act, openMenu, openMenuBelow }: Listing) {
  const touched = useRef(false);
  // the line was selected when the button went down, and the click that follows says nothing new.
  const pressed = useRef(false);

  const lineOf = (target: EventTarget) => {
    const row = (target as Element).closest('[aria-rowindex]');
    return row && box.current!.contains(row) ? Number(row.getAttribute('aria-rowindex')) - 1 : -1;
  };
  const press = useLongPress((x, y, target) => {
    const line = lineOf(target);
    if (line >= 0) openMenu(line, x, y);
  });
  const drag = useRowDrag(box, {
    rowAt: y => {
      const { top } = box.current!.getBoundingClientRect();
      return lineAt(Math.max(0, Math.min(rows - 1, Math.floor((y - top + box.current!.scrollTop) / rowHeight))));
    },
    select,
    done: tell,
  });

  const handlers = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      touched.current = event.pointerType === 'touch';
      pressed.current = false;
      press.handlers.onPointerDown(event);
      const target = event.target as Element;
      // on a mac, control and a click ask for the menu.
      if (touched.current || event.button !== 0 || event.ctrlKey || target.closest('button, ' + OWN)) return;
      const line = lineOf(target);
      if (line < 0) return;
      if (!event.shiftKey) drag.press(line, event.clientY);
      if (target.closest('[role=link]') || (line === current && !several && !event.shiftKey)) return;
      pressed.current = true;
      go(line, { extend: event.shiftKey });
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      press.handlers.onPointerMove(event);
      drag.onPointerMove(event);
    },
    onPointerUp: () => {
      press.handlers.onPointerUp();
      drag.release();
      // a link that was pressed gives the focus back, because its row can leave the page.
      if (document.activeElement?.matches('[role=link]')) box.current!.focus({ preventScroll: true });
    },
    onPointerCancel: () => {
      press.handlers.onPointerCancel();
      drag.release();
    },
    onMouseDown: (event: MouseEvent<HTMLElement>) => {
      // shift selects rows here, not text.
      if (!event.shiftKey || (event.target as Element).closest(OWN)) return;
      event.preventDefault();
      box.current!.focus({ preventScroll: true });
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      const target = event.target as Element;
      const line = lineOf(target);
      if (line < 0 || target.closest(OWN)) return;
      const link = target.closest<HTMLElement>('[role=link], [data-more]');
      // a finger selects the row first.
      if (!link || (touched.current && line !== current)) {
        if (!pressed.current) go(line, { extend: event.shiftKey });
        pressed.current = false;
      }
      // text that was selected with the mouse can end on a link.
      else if (window.getSelection()?.isCollapsed !== false) act(link, line, opensBeside(event));
    },
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if ((event.target as Element).closest(OWN)) return;
      event.preventDefault();
      if (press.done()) return;
      press.cancel();
      const line = lineOf(event.target);
      // the menu key gives no position.
      if (line >= 0 && (event.clientX || event.clientY)) openMenu(line, event.clientX + 1, event.clientY + 1);
      else if (current >= 0) openMenuBelow(current);
    },
  };

  // the keys that move the cursor. true when it was one of them.
  const step = (event: KeyboardEvent<HTMLElement>) => {
    const page = Math.max(1, Math.floor(height / rowHeight) - 1);
    const row = rowOf(Math.max(0, current));
    const steps: Record<string, () => number> = {
      ArrowDown: () => current + 1, ArrowUp: () => current - 1, Home: () => 0, End: () => lines - 1,
      PageDown: () => Math.max(current + 1, lineAt(Math.min(rows - 1, row + page))), PageUp: () => Math.min(current - 1, lineAt(Math.max(0, row - page))),
    };
    if (!lines || opensBeside(event) || !Object.prototype.hasOwnProperty.call(steps, event.key)) return false;
    box.current!.focus({ preventScroll: true });
    go(Math.max(0, Math.min(lines - 1, steps[event.key]())), { extend: event.shiftKey, byKey: true });
    event.preventDefault();
    return true;
  };

  return { dragging: drag.dragging, cancel: press.cancel, handlers, lineOf, step };
}

// the event belongs to a control in a row.
export const ownEvent = (event: { target: EventTarget }) => !!(event.target as Element).closest('button, ' + OWN);
