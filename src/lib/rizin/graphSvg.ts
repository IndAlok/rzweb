import type { Core } from 'cytoscape';
import { tinted } from './listing';

// Draw in model coordinates so pan and zoom do not crop the exported graph.
export function graphSvg(cy: Core, title: string) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const bounds = cy.elements().boundingBox();
  svg.setAttribute('viewBox', [bounds.x1 - 30, bounds.y1 - 30, bounds.w + 60, bounds.h + 60].join(' '));
  const draw = (
    tag: string,
    attributes: Record<string, string | number>,
    text?: string,
    parent: Element = svg,
  ) => {
    const element = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
    if (text != null) element.textContent = text;
    parent.appendChild(element);
    return element;
  };
  draw('title', {}, title);
  draw('rect', {
    x: bounds.x1 - 30,
    y: bounds.y1 - 30,
    width: bounds.w + 60,
    height: bounds.h + 60,
    fill: 'white',
  });
  const marker = draw('marker', {
    id: 'arrow',
    markerWidth: 8,
    markerHeight: 8,
    refX: 7,
    refY: 4,
    orient: 'auto',
  });
  draw('path', { d: 'M0 0 L8 4 L0 8 Z', fill: '#334155' }, undefined, marker);
  const font = { 'font-family': 'monospace', 'font-size': 11, fill: '#0f172a' };
  cy.edges().forEach((edge) => {
    const a = edge.sourceEndpoint();
    const b = edge.targetEndpoint();
    const points = edge.controlPoints() ?? [];
    const curve = points.length
      ? (points.length === 2 ? 'C' : 'Q') + points.map((p) => p.x + ' ' + p.y).join(' ')
      : 'L';
    const label = edge.data('label') || edge.data('type');
    draw('path', {
      d: 'M' + a.x + ' ' + a.y + ' ' + curve + ' ' + b.x + ' ' + b.y,
      fill: 'none',
      stroke: '#475569',
      'stroke-width': 1.5,
      'marker-end': 'url(#arrow)',
    });
    if (label)
      draw(
        'text',
        { ...font, ...edge.midpoint(), 'paint-order': 'stroke', stroke: 'white', 'stroke-width': 3 },
        label,
      );
  });
  cy.nodes().forEach((node) => {
    const { x, y } = node.position();
    const width = node.outerWidth();
    const height = node.outerHeight();
    draw('rect', {
      x: x - width / 2,
      y: y - height / 2,
      width,
      height,
      rx: 6,
      fill: node.data('highlight') ? tinted('#f8fafc', node.data('highlight')) : '#f8fafc',
      stroke: '#334155',
    });
    const lines = String(node.data('label')).split('\n');
    lines.forEach((line, i) => {
      const text = draw(
        'text',
        { ...font, x: x - width / 2 + 8, y: y + (i - (lines.length - 1) / 2) * 15 + 4 },
        line,
      );
      if (line.length * 7 > width - 16) {
        text.setAttribute('textLength', String(width - 16));
        text.setAttribute('lengthAdjust', 'spacingAndGlyphs');
      }
    });
  });
  return new XMLSerializer().serializeToString(svg);
}
