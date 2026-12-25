import { useId, useRef, type ReactNode } from 'react';
import { Splitter } from '@/components/ui';
import { useFocusBack, usePaneSize } from '@/hooks';

const [LEAST, MOST, SHARE] = [96, 600, 0.7];
const parent = (pane: HTMLElement) => pane.parentElement;
const room = (pane: HTMLElement, work: HTMLElement) => ({ size: pane.offsetHeight, most: Math.max(LEAST, Math.min(MOST, Math.floor(work.clientHeight * SHARE))) });

// a pane below the view that keeps its height. without one it takes half of the room.
export function Drawer({ label, resize, height, onHeight, children }: {
  label: string;
  // names the line that changes its height.
  resize: string;
  height?: number;
  onHeight: (height?: number) => void;
  children: ReactNode;
}) {
  const id = useId();
  const pane = useRef<HTMLElement>(null);
  const { size, most } = usePaneSize(pane, height ?? 0, parent, room);
  useFocusBack(pane);
  return <>
    <Splitter label={resize} size={size} min={LEAST} max={most} pane="below" onSize={onHeight} onReset={() => onHeight()} controls={id} />
    <section ref={pane} id={id} aria-label={label} data-pane="" className="flex max-h-[70%] shrink-0 flex-col bg-sheet" style={{ height: height ?? '50%' }}>{children}</section>
  </>;
}
