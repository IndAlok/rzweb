import { create } from 'zustand';

export const useAsking = create<Record<string, true | undefined>>()(() => ({}));
