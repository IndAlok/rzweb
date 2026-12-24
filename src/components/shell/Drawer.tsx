import type { ReactNode } from 'react';
import { Splitter } from '@/components/ui';

// a pane below the view that keeps its height.
export function Drawer({ label, resize, height, onHeight, children }: {
  label: string;
  // names the line that changes its height.
  resize: string;
  height: number;
  onHeight: (height?: number) => void;
  children: ReactNode;
}) {
  return <>
    <Splitter label={resize} size={height} min={96} max={600} pane="below" onSize={onHeight} onReset={() => onHeight()} />
    <section aria-label={label} data-pane="" className="flex max-h-[70%] shrink-0 flex-col bg-sheet" style={{ height }}>{children}</section>
  </>;
}
