import { useEffect, useMemo, useReducer } from 'react';
import { shifted, type BandView } from '@/lib/band';
import { samplesOf } from '@/lib/bandSamples';

type Bytes = Uint8Array | Blob;

const known = new WeakMap<Bytes, { view: BandView; values: Float32Array }>();

export function useBandProfile(bytes: Bytes | null, view: BandView, columns: number): Float32Array | null {
  const [, show] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!bytes || !columns) return;
    const stop = new AbortController();
    samplesOf(bytes, view, columns, stop.signal).then(values => {
      known.set(bytes, { view, values });
      show();
    }, () => undefined);
    return () => stop.abort();
  }, [bytes, view, columns]);

  const last = bytes ? known.get(bytes) : undefined;
  return useMemo(() => last && columns ? shifted(last.values, last.view, view, columns) : null, [last, view, columns]);
}
