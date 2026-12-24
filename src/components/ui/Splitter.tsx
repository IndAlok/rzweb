import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { cn } from '@/lib/utils';

export interface SplitterProps {
  label: string;
  // the size of the pane that it changes, in pixels or another unit.
  size: number;
  min: number;
  max: number;
  // the side of the splitter on which that pane lies.
  pane: 'left' | 'right' | 'below';
  onSize: (size: number) => void;
  // back to the size the page chooses.
  onReset: () => void;
  controls?: string;
  // how many pixels one unit has.
  scale?: () => number;
  step?: number;
}

// the line between two panes. drag it, use the arrow keys, or double click for the usual size.
export function Splitter({ label, size, min, max, pane, onSize, onReset, controls, scale = () => 1, step = 16 }: SplitterProps) {
  const start = useRef<{ at: number; size: number } | null>(null);
  const across = pane === 'below';
  const sign = pane === 'left' ? 1 : -1;
  const set = (next: number) => onSize(Math.round(Math.min(max, Math.max(min, next))));

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    start.current = { at: across ? event.clientY : event.clientX, size };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (start.current) set(start.current.size + sign * ((across ? event.clientY : event.clientX) - start.current.at) / scale());
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const [less, more] = across ? ['ArrowDown', 'ArrowUp'] : pane === 'left' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowRight', 'ArrowLeft'];
    const by = event.shiftKey ? step * 4 : step;
    if (event.key === more) set(size + by);
    else if (event.key === less) set(size - by);
    else if (event.key === 'Home') set(min);
    else if (event.key === 'End') set(max);
    else if (event.key === 'Enter') onReset();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div role="separator" tabIndex={0} aria-label={label} aria-orientation={across ? 'horizontal' : 'vertical'} aria-controls={controls}
      aria-valuenow={size} aria-valuemin={min} aria-valuemax={max}
      className={cn('group relative z-10 shrink-0 touch-none bg-rule hover:bg-ink-3 focus-visible:outline-offset-0', across ? 'h-px cursor-row-resize' : 'w-px cursor-col-resize')}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => { start.current = null; }} onLostPointerCapture={() => { start.current = null; }}
      onDoubleClick={onReset} onKeyDown={onKeyDown}>
      <span className={cn('absolute', across ? '-inset-y-1 inset-x-0 pointer-coarse:-inset-y-3' : '-inset-x-1 inset-y-0 pointer-coarse:-inset-x-3')} />
    </div>
  );
}
