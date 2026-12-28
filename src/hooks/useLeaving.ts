import { useLayoutEffect } from 'react';
import { useSteady } from './useSteady';

export function useLeaving(act: () => void) {
  const { leave } = useSteady({ leave: act });
  useLayoutEffect(() => leave, [leave]);
}
