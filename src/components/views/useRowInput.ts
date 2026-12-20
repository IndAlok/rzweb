import { useRef, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { useLongPress } from '@/hooks';
import { opensBeside } from '@/lib/shortcuts';
import { useRowDrag } from './useRowDrag';

interface Listing {
  box: RefObject<HTMLDivElement | null>;
  height: number;
  rowHeight: number;
  rows: number;
  rowOf: (line: number) => number;
  lineAt: (row: number) => number;
  lines: number;
  current: number;
  several: boolean;
  go: (line: number, how?: { extend?: boolean; byKey?: boolean }) => void;
  select: (from: number, to: number) => void;
  tell: () => void;
  act: (link: HTMLElement, line: number, beside: boolean) => void;
  openMenu: (line: number, x: number, y: number) => void;
  openMenuBelow: (line: number) => void;
}

// fields in rows keep their own keys and clicks.
const OWN = '[data-field]';

export function useRowInput({ box, height, rowHeight, rows, rowOf, lineAt, lines, current, several, go, select, tell, act, openMenu, openMenuBelow }: Listing) {
  const touched = useRef(false);
  // selected on press, so the following click adds nothing.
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
      // ctrl-click on a mac opens the menu.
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
      // a pressed link returns focus, as its row may be removed.
      if (document.activeElement?.matches('[role=link]')) box.current!.focus({ preventScroll: true });
    },
    onPointerCancel: () => {
      press.handlers.onPointerCancel();
      drag.release();
    },
    onMouseDown: (event: MouseEvent<HTMLElement>) => {
      // shift selects rows, not text.
      if (!event.shiftKey || (event.target as Element).closest(OWN)) return;
      event.preventDefault();
      box.current!.focus({ preventScroll: true });
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      const target = event.target as Element;
      const line = lineOf(target);
      if (line < 0 || target.closest(OWN)) return;
      const link = target.closest<HTMLElement>('[role=link], [data-more]');
      // a first tap only selects the row.
      if (!link || (touched.current && line !== current)) {
        if (!pressed.current) go(line, { extend: event.shiftKey });
        pressed.current = false;
      }
      // a mouse text selection can end on a link.
      else if (window.getSelection()?.isCollapsed !== false) act(link, line, opensBeside(event));
    },
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      if ((event.target as Element).closest(OWN)) return;
      event.preventDefault();
      if (press.done()) return;
      press.cancel();
      const line = lineOf(event.target);
      if (line >= 0 && (event.clientX || event.clientY)) openMenu(line, event.clientX + 1, event.clientY + 1);
      else if (current >= 0) openMenuBelow(current);
    },
  };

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

export const ownEvent = (event: { target: EventTarget }) => !!(event.target as Element).closest('button, ' + OWN);
