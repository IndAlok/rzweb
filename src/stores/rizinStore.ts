import { create } from 'zustand';
import type { LoadedBytes } from '@/lib/rizin/rizinProtocol';

// a failure keeps the phase in which it came.
export type LoadPhase = 'idle' | 'initializing' | 'downloading' | 'processing' | 'opening' | 'ready';

interface RizinState {
  isLoading: boolean;
  loadPhase: LoadPhase;
  loaded?: LoadedBytes;
  error: string | null;

  setLoading: (loading: boolean) => void;
  setLoadPhase: (phase: LoadPhase, loaded?: LoadedBytes) => void;
  setError: (error: string | null) => void;
}

export const useRizinStore = create<RizinState>()(set => ({
  isLoading: false,
  loadPhase: 'idle',
  error: null,

  setLoading: isLoading => set({ isLoading }),
  setLoadPhase: (loadPhase, loaded) => set({ loadPhase, loaded }),
  setError: error => set({ error }),
}));
