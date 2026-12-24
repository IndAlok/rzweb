import { useEffect, useRef, type ReactNode } from 'react';
import { Splitter } from '@/components/ui';
import { useCloseRequest } from '@/hooks/useCloseRequest';
import { focusPane } from '@/lib/panes';

interface DockProps {
  id: string;
  side: 'left' | 'right';
  // names the line that changes its width.
  label: string;
  width: number;
  min: number;
  max: number;
  onWidth: (width?: number) => void;
  // without room it lies over the view and closes when it is left.
  over: boolean;
  // on a small screen it takes the place of the view.
  full?: boolean;
  close: () => void;
  children: ReactNode;
}

export function Dock({ id, side, label, width, min, max, onWidth, over, full, close, children }: DockProps) {
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!over) return;
    const before = document.activeElement as HTMLElement | null;
    // a filter with the focus would bring the keyboard of a phone up at once.
    if (full) box.current!.focus({ preventScroll: true });
    else focusPane(box.current!);
    return () => {
      // only when nothing else took the focus.
      if (document.activeElement === document.body) before?.focus({ preventScroll: true });
    };
  }, [over, full]);
  useCloseRequest(over, close);

  const size = Math.min(Math.max(width, min), max);
  const splitter = !over && (
    <Splitter label={label} size={size} min={min} max={max} pane={side} onSize={onWidth} onReset={() => onWidth()} controls={id} />
  );
  return (
    <>
      {side === 'right' && splitter}
      {over && !full && <div className="absolute inset-0 z-30 bg-ink/20" onPointerDown={() => latest.current()} />}
      <div ref={box} id={id} data-pane="" tabIndex={full ? -1 : undefined} className={full ? 'absolute inset-0 z-30 bg-sheet outline-none' : over
        ? 'absolute inset-y-0 z-30 w-[min(360px,calc(100%-40px))] border-edge bg-sheet shadow-md ' + (side === 'left' ? 'left-0 border-r' : 'right-0 border-l')
        : 'min-h-0 shrink-0 overflow-hidden'} style={over ? undefined : { width: size }}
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
