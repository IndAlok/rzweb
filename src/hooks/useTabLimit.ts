import { useMedia } from './useMedia';

// how many binaries can be open at once.
export const useTabLimit = () => useMedia('(max-width: 767px), (orientation: portrait)') ? 3 : 8;
