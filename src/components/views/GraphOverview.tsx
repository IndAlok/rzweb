import type cytoscape from 'cytoscape';
import { useEffect, useRef } from 'react';

export function GraphOverview({ cy }: { cy: cytoscape.Core }) {
  const map = useRef<SVGSVGElement>(null);
  const viewport = useRef<SVGRectElement>(null);
  useEffect(() => {
    const svg = map.current!;
    const rect = viewport.current!;
    const shapes = svg.querySelectorAll('g rect');
    const updateViewport = () => {
      const view = cy.extent();
      rect.setAttribute('x', String(view.x1));
      rect.setAttribute('y', String(view.y1));
      rect.setAttribute('width', String(view.w));
      rect.setAttribute('height', String(view.h));
    };
    const render = () => {
      // the diagram can be replaced before the next frame.
      if (cy.destroyed()) return;
      const box = cy.elements().boundingBox();
      updateViewport();
      const margin = Math.max(box.w, box.h) * 0.06;
      svg.setAttribute(
        'viewBox',
        [box.x1 - margin, box.y1 - margin, box.w + 2 * margin, box.h + 2 * margin].join(' '),
      );
      cy.nodes().forEach((node, index) => {
        const shape = shapes[index];
        if (!shape) return;
        const bounds = node.boundingBox({ includeLabels: false });
        shape.setAttribute('x', String(bounds.x1));
        shape.setAttribute('y', String(bounds.y1));
        shape.setAttribute('width', String(bounds.w));
        shape.setAttribute('height', String(bounds.h));
        shape.setAttribute('opacity', node.hasClass('current') ? '1' : '0.5');
      });
    };
    let frame = 0;
    const queue = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(render);
    };
    render();
    cy.on('viewport resize', updateViewport);
    cy.on('position class', queue);
    return () => {
      cancelAnimationFrame(frame);
      cy.off('viewport resize', updateViewport);
      cy.off('position class', queue);
    };
  }, [cy]);

  return (
    <svg
      ref={map}
      aria-label="Graph overview"
      role="group"
      tabIndex={0}
      className="absolute bottom-4 left-4 h-28 w-40 max-w-[40%] cursor-crosshair rounded border bg-background/90 text-primary"
      onKeyDown={(event) => {
        const dx = Number(event.key === 'ArrowLeft') - Number(event.key === 'ArrowRight');
        const dy = Number(event.key === 'ArrowUp') - Number(event.key === 'ArrowDown');
        if (!dx && !dy) return;
        event.preventDefault();
        event.stopPropagation();
        cy.panBy({ x: (dx * cy.width()) / 4, y: (dy * cy.height()) / 4 });
      }}
      onClick={(event) => {
        const matrix = event.currentTarget.getScreenCTM();
        if (!matrix) return;
        const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
        cy.pan({ x: cy.width() / 2 - p.x * cy.zoom(), y: cy.height() / 2 - p.y * cy.zoom() });
      }}
    >
      <title>Click to center or use arrow keys to pan</title>
      <g fill="currentColor">
        {cy.nodes().map((node) => (
          <rect key={node.id()} />
        ))}
      </g>
      <rect
        ref={viewport}
        fill="currentColor"
        fillOpacity=".12"
        stroke="currentColor"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
