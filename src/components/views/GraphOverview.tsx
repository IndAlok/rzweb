import { useMemo } from 'react';
import { useStore } from 'zustand';
import { blockBox, type Picture } from '@/lib/graph/picture';
import { held } from '@/lib/graph/viewport';
import type { GraphScreen } from './GraphCanvas';

// a small map of the whole graph with a frame around what is on screen.
export function GraphOverview({ picture, screen, current }: { picture: Picture; screen: GraphScreen; current?: number }) {
  const { x, y, zoom, width, height } = useStore(screen);
  const margin = Math.max(picture.width, picture.height) * 0.06;
  const blocks = useMemo(() => picture.blocks.map(({ node }, i) => {
    const { left, top, right, bottom } = blockBox(picture, i);
    return <rect key={node.id} x={left} y={top} width={right - left} height={bottom - top} className={i === current ? 'fill-ink' : undefined} />;
  }), [picture, current]);
  const move = (left: number, top: number) => screen.setState(held({ zoom, x: left, y: top }, picture, { width, height }));
  return (
    <svg aria-label="Graph overview" role="group" tabIndex={0}
      viewBox={[-margin, -margin, picture.width + 2 * margin, picture.height + 2 * margin].join(' ')}
      className="h-28 w-40 cursor-crosshair touch-none border border-edge bg-sheet short:h-20"
      onKeyDown={event => {
        const dx = Number(event.key === 'ArrowLeft') - Number(event.key === 'ArrowRight');
        const dy = Number(event.key === 'ArrowUp') - Number(event.key === 'ArrowDown');
        if (!dx && !dy) return;
        event.preventDefault();
        event.stopPropagation();
        move(x + (dx * width) / 4, y + (dy * height) / 4);
      }}
      onPointerDown={event => {
        event.currentTarget.setPointerCapture(event.pointerId);
        goTo(event.currentTarget, event.clientX, event.clientY);
      }}
      onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) goTo(event.currentTarget, event.clientX, event.clientY); }}>
      <title>Click or drag to center, or use arrow keys to pan</title>
      <g className="fill-edge">{blocks}</g>
      <rect x={-x / zoom} y={-y / zoom} width={width / zoom} height={height / zoom} className="fill-ink/10 stroke-ink" vectorEffect="non-scaling-stroke" />
    </svg>
  );

  function goTo(svg: SVGSVGElement, clientX: number, clientY: number) {
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    move(width / 2 - point.x * zoom, height / 2 - point.y * zoom);
  }
}
