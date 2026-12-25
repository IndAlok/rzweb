import { Minus, Plus } from 'lucide-react';
import type { ButtonHTMLAttributes } from 'react';
import { useStore } from 'zustand';
import { fitView, zoomAt, type Size } from '@/lib/graph/viewport';
import { cn } from '@/lib/utils';
import type { GraphScreen } from './GraphCanvas';

export function GraphTool({ className, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={cn('grid h-control min-w-control place-items-center whitespace-nowrap px-2.5 text-ink-2 hover:bg-line hover:text-ink active:bg-press aria-pressed:bg-line aria-pressed:text-ink focus-visible:-outline-offset-2', className)} {...props} />;
}

// how much of the graph is on screen.
export function GraphTools({ screen, picture, corner, overview, onOverview }: {
  screen: GraphScreen; picture: Size; corner: boolean; overview: boolean; onOverview: () => void;
}) {
  const zoom = useStore(screen, state => state.zoom);
  const by = (factor: number) => {
    const { width, height, ...view } = screen.getState();
    screen.setState(zoomAt(view, factor, width / 2, height / 2, picture, { width, height }));
  };
  return (
    <div role="group" aria-label="Zoom" className="flex divide-x divide-rule rounded border border-edge bg-raised">
      <GraphTool title="Fit graph" onClick={() => screen.setState(fitView(picture, { ...screen.getState(), corner }))}>Fit</GraphTool>
      <GraphTool title="Zoom out" aria-label="Zoom out" onClick={() => by(1 / 1.2)}><Minus size={14} strokeWidth={1.5} aria-hidden="true" /></GraphTool>
      <GraphTool title="Actual size" className="w-14 px-0 tabular-nums" onClick={() => by(1 / screen.getState().zoom)}>{Math.round(zoom * 100)} %</GraphTool>
      <GraphTool title="Zoom in" aria-label="Zoom in" onClick={() => by(1.2)}><Plus size={14} strokeWidth={1.5} aria-hidden="true" /></GraphTool>
      <GraphTool aria-pressed={overview} onClick={onOverview}>Map</GraphTool>
    </div>
  );
}
