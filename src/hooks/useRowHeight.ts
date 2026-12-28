import { rowHeight } from '@/lib/appearance';
import { COARSE } from '@/lib/screens';
import { useSettingsStore } from '@/stores';
import { useMedia } from './useMedia';

export function useRowHeight(): number {
  const density = useSettingsStore(state => state.density);
  const codeSize = useSettingsStore(state => state.codeSize);
  return rowHeight(density, codeSize, useMedia(COARSE));
}
