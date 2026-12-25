import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { Splitter } from '@/components/ui';
import { useFocusBack, usePaneSize } from '@/hooks';
import { useCloseRequest } from '@/hooks/useCloseRequest';
import { enter, focusPane } from '@/lib/panes';
import { COARSE } from '@/lib/screens';

interface DockProps {
  id: string;
  side: 'left' | 'right';
  // names the line that changes its width.
  label: string;
  width: number;
  min: number;
  max: number;
  onWidth: (width?: number) => void;
  // without room it lies over the view. the list closes when it is left, and beside the inspector the view stays in use.
  over: boolean;
  // on a small screen it takes the place of the view.
  full?: boolean;
  close: () => void;
  children: ReactNode;
}

// the view between the docks keeps this much, whatever they had in a wider window.
const LEAST_VIEW = 360;
const view = (pane: HTMLElement) => pane.parentElement!.querySelector<HTMLElement>('[data-work]');
// what opens from the list belongs to it.
const OPENED = '[data-menu], [data-sheet], [role=dialog], [role=alertdialog]';

export function Dock({ id, side, label, width, min, max, onWidth, over, full, close, children }: DockProps) {
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(close);
  latest.current = close;
  const covers = over && side === 'left';
  useEffect(() => {
    if (!covers) return;
    const pane = box.current!;
    const main = (full ? pane.parentElement : view(pane))?.querySelector('main');
    const before = document.activeElement as HTMLElement | null;
    // a filter with the focus would bring the keyboard of a phone up at once.
    if (full || matchMedia(COARSE).matches) pane.focus({ preventScroll: true });
    else focusPane(pane);
    return () => {
      // only when nothing else took the focus. a tap leaves none on some phones.
      if (document.activeElement !== document.body) return;
      if (before && before !== document.body) before.focus({ preventScroll: true });
      if (main && document.activeElement === document.body) enter(main);
    };
  }, [covers, full]);
  useFocusBack(box, !covers);
  useCloseRequest(over, close);

  const asked = Math.min(Math.max(width, min), max);
  const room = useCallback((pane: HTMLElement, work: HTMLElement) => {
    const size = pane.offsetWidth;
    return { size, most: Math.max(min, Math.min(max, size + Math.max(0, work.offsetWidth - LEAST_VIEW))) };
  }, [min, max]);
  const { size, most } = usePaneSize(box, asked, view, room);
  const splitter = !over && (
    <Splitter label={label} size={size} min={min} max={most} pane={side} onSize={onWidth} onReset={() => onWidth()} controls={id} />
  );
  return (
    <>
      {side === 'right' && splitter}
      {covers && !full && <div className="absolute inset-0 z-30 bg-ink/20" onPointerDown={() => latest.current()} />}
      <div ref={box} id={id} data-pane="" tabIndex={covers ? -1 : undefined} className={full ? 'absolute inset-0 z-30 bg-sheet outline-none [&~*]:invisible' : over
        ? 'absolute bottom-0 z-30 border-edge bg-sheet shadow-md outline-none ' + (side === 'left' ? 'left-0 top-0 w-[min(360px,calc(100%-40px))] border-r' : 'right-0 top-8 w-[min(312px,calc(100%-40px))] border-l')
        : 'min-h-0 overflow-hidden'} style={over ? undefined : { width: asked, minWidth: min }}
        onBlur={({ relatedTarget: to, currentTarget }) => {
          if (covers && !full && to instanceof Element && !currentTarget.contains(to) && !to.closest(OPENED)) latest.current();
        }}
        onKeyDown={event => {
          if (!over || event.key !== 'Escape' || event.defaultPrevented) return;
          event.preventDefault();
          event.stopPropagation();
          close();
        }}>
        {children}
      </div>
      {side === 'left' && splitter}
    </>
  );
}
