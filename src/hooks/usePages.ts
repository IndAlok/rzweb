import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { pageReader, type Pages, type PageSource } from '@/lib/pageReader';

const never = () => () => {};
const nothing = () => null;

// the pages of a long result, for a table. source stays the same object as long as the result does.
export function usePages<T>(source: PageSource<T> | null): Pages<T> | null {
  const reader = useMemo(() => source && pageReader(source), [source]);
  const here = useSyncExternalStore(reader?.listen ?? never, reader?.here ?? nothing);
  useEffect(() => {
    reader?.start();
    return reader?.stop;
  }, [reader]);
  return useMemo(() => source && reader && here && { total: source.total, size: source.size, here, want: reader.want, all: reader.all }, [source, reader, here]);
}
