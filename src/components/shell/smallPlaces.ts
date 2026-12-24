import type { ActivePanel } from '@/stores/uiStore';
import { VIEW_GROUPS } from './menus';

// the five places in the bottom bar of a small screen. each holds a group of views, only the function list is no view.
export type PlaceId = 'code' | 'functions' | 'data' | 'terminal' | 'more';

const [code, data, more, terminal] = VIEW_GROUPS;
export const PLACES: readonly { id: PlaceId; title: string; views: readonly ActivePanel[] }[] = [
  { id: 'code', title: 'Code', views: code },
  { id: 'functions', title: 'Functions', views: [] },
  { id: 'data', title: 'Data', views: data },
  { id: 'terminal', title: 'Terminal', views: terminal },
  { id: 'more', title: 'More', views: more },
];

export const placeOf = (view: ActivePanel) => PLACES.find(({ views }) => views.includes(view))!;

// the view that a place opens: the one it showed the last time.
export const viewIn = (place: PlaceId, last: Partial<Record<PlaceId, ActivePanel>>) =>
  last[place] ?? PLACES.find(({ id }) => id === place)!.views[0];
