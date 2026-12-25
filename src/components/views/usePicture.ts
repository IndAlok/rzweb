import { useEffect, useMemo, useReducer, useState } from 'react';
import { codeFontFamily, rowFor } from '@/lib/appearance';
import { prepareLayout, startLayout } from '@/lib/graph/draw';
import type { Drawing } from '@/lib/graph/layout.worker';
import { layoutShape, metricsOf, sameShape, type Metrics, type Shape } from '@/lib/graph/picture';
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
  const [laid, setLaid] = useState<{ shape: T; picture: T & Drawing }>();
  const [failed, setFailed] = useState<T>();
  let shown = laid;
  // other names and colours leave every block where it is.
  if (laid && laid.shape !== shape && sameShape(laid.shape, shape)) {
    shown = { shape, picture: { ...laid.picture, ...shape } };
    setLaid(shown);
  }
  const ready = shown?.shape === shape;
  useEffect(() => {
    if (!ready && shape.blocks.length) return startLayout(layoutShape(shape, calls), drawing => setLaid({ shape, picture: { ...shape, ...drawing } }), () => setFailed(shape));
  }, [ready, shape, calls]);
  useEffect(prepareLayout, []);
  return { picture: shown?.picture ?? null, ready, failed: failed === shape };
}
