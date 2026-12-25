import '../compat';
import { layoutGraph, type GraphLayout, type GraphShape } from './layout';
import { strokesOf, type Strokes } from './strokes';

export type Drawing = GraphLayout & Strokes;

// the app's tsconfig knows the page, not workers.
const page = self as unknown as { onmessage: (event: MessageEvent<GraphShape>) => void; postMessage: (message: Drawing, transfer: Transferable[]) => void };

page.onmessage = ({ data }) => {
  const layout = layoutGraph(data);
  const kinds = Array.from({ length: data.edges.length / 3 }, (_, i) => data.edges[i * 3 + 2]);
  const drawing = { ...layout, ...strokesOf(layout, kinds) };
  page.postMessage(drawing, [drawing.places.buffer, drawing.corners.buffer, drawing.starts.buffer, drawing.lines.buffer, drawing.tips.buffer]);
};
