import { useEffect, useRef } from 'react';
import type { RizinInstance } from '@/lib/rizin';

const REST = 80;

export function useToldRange(rizin: RizinInstance, from: number, to: number) {
  const told = useRef<{ from: number; to: number } | null>(null);
  useEffect(() => {
    const tell = (range: typeof told.current) => {
      if (range || (told.current && rizin.selected === told.current)) rizin.select(range);
      told.current = range;
    };
    const timer = setTimeout(() => tell(to - from > 1 ? { from, to } : null), REST);
    return () => clearTimeout(timer);
  }, [rizin, from, to]);
  useEffect(() => () => { if (told.current && rizin.selected === told.current) rizin.select(null); }, [rizin]);
}
