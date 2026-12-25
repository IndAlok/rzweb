import { create } from 'zustand';

// the projects whose assistant waits for the person. the page reads only this, the rest loads with the view.
export const useAsking = create<Record<string, true | undefined>>()(() => ({}));
