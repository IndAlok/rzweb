import { fills } from '@/lib/webkit';
import { useMedia } from './useMedia';

export const useTabLimit = () => useMedia('(max-width: 767px), (orientation: portrait)') ? 3 : fills() ? 8 : 4;
