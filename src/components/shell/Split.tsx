import { useRef, type ReactNode } from 'react';
import { Splitter } from '@/components/ui';
import { cn } from '@/lib/utils';

interface SplitProps {
  // below each other when the page is narrow.
  stacked: boolean;
  // the part of the second one in percent.
  size: number;
  onSize: (size?: number) => void;
  main: ReactNode;
  // null leaves all the room to the main view.
  second: ReactNode;
}

const LEAST = 25;

export function Split({ stacked, size, onSize, main, second }: SplitProps) {
  const box = useRef<HTMLDivElement>(null);
  const share = Math.min(Math.max(size, LEAST), 100 - LEAST);
  const scale = () => (stacked ? box.current!.clientHeight : box.current!.clientWidth) / 100;
  return (
    <div ref={box} className={cn('flex min-h-0 flex-1', stacked && 'flex-col')}>
      <div className="relative min-h-0 min-w-0 flex-1">{main}</div>
      {second && <>
        <Splitter label="Resize second pane" size={Math.round(share)} min={LEAST} max={100 - LEAST} pane={stacked ? 'below' : 'right'} scale={scale} step={2}
          onSize={onSize} onReset={() => onSize()} />
        <div className="min-h-0 min-w-0 shrink-0 overflow-hidden" style={{ flexBasis: share + '%' }}>{second}</div>
      </>}
    </div>
  );
}
