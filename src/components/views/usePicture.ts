import { useEffect, useMemo, useReducer, useState } from 'react';
import { codeFontFamily, rowFor } from '@/lib/appearance';
import { drawingOf, prepareLayout, startLayout } from '@/lib/graph/draw';
import type { Drawing } from '@/lib/graph/layout.worker';
import { layoutShape, metricsOf, type Metrics, type Shape } from '@/lib/graph/picture';
import { useSettingsStore } from '@/stores';

let ruler: CanvasRenderingContext2D | null = null;

function characterOf(font: string) {
  ruler ??= document.createElement('canvas').getContext('2d')!;
  ruler.font = font;
  return ruler.measureText('0'.repeat(100)).width / 100;
}

// the letters of the code font, measured again when the font is there.
export function useMetrics(): Metrics {
  const size = useSettingsStore(state => state.codeSize);
  const font = `${size}px ${codeFontFamily(useSettingsStore(state => state.codeFont))}`;
  const [, again] = useReducer((times: number) => times + 1, 0);
  useEffect(() => {
    let left = false;
    void document.fonts?.load(font).then(found => { if (!left && found.length) again(); }, () => undefined);
    return () => { left = true; };
  }, [font]);
  const character = characterOf(font);
  return useMemo(() => metricsOf(font, size, character, rowFor(size)), [font, size, character]);
}

// the last shape that has its places. the next one replaces it when it has them, so nothing on screen belongs to two graphs.
export function usePicture<T extends Shape>(shape: T, calls: boolean) {
  const graph = useMemo(() => layoutShape(shape, calls), [shape, calls]);
  const [laid, setLaid] = useState<{ shape: T; picture: T & Drawing }>();
  const [failed, setFailed] = useState<T>();
  let shown = laid;
  // the graph went away, and the next one is about something else.
  if (laid && !shape.blocks.length) setLaid(shown = undefined);
  // other names and colours leave every block where it is.
  const known = laid?.shape === shape ? undefined : drawingOf(graph);
  if (known) {
    shown = { shape, picture: { ...shape, ...known } };
    setLaid(shown);
  }
  const ready = shown?.shape === shape;
  useEffect(() => {
    if (!ready && shape.blocks.length) return startLayout(graph, drawing => setLaid({ shape, picture: { ...shape, ...drawing } }), () => setFailed(shape));
  }, [ready, shape, graph]);
  useEffect(prepareLayout, []);
  return { picture: shown?.picture ?? null, ready, failed: failed === shape };
}
