import { startTransition, useEffect, useState, type ComponentType } from 'react';

interface Route { Page?: ComponentType; load?: () => Promise<ComponentType> }

interface Way {
  path: string;
  Page?: ComponentType;
  error?: unknown;
  next?: string;
  held?: { proceed: () => void; reset: () => void };
}

const base = import.meta.env.BASE_URL.replace(/\/$/, '');
const pathOf = () => location.pathname.slice(base.length).replace(/\/+$/, '').toLowerCase() || '/';

let routes: Record<string, Route> = {};
let way: Way = { path: '/' };
let index = 0;
let turn = 0;
let keeps: (() => boolean) | undefined;
let allowed = false;
let returned: (() => void) | undefined;
const listeners = new Set<(now: Way) => void>();

function change(part: Partial<Way>) {
  way = { ...way, ...part };
  startTransition(() => listeners.forEach(listener => listener(way)));
}

async function enter(path: string, arrive?: () => void) {
  const mine = ++turn;
  allowed = false;
  const route = routes[path];
  let error: unknown = route ? undefined : `Error: No route matches URL "${location.pathname}"`;
  if (route?.load && !route.Page) {
    change({ next: path });
    try {
      route.Page = await route.load();
    } catch (reason) {
      error = reason;
    }
    if (mine !== turn) return;
  }
  arrive?.();
  change({ path, Page: route?.Page, error, next: undefined, held: undefined });
}

function hold(proceed: () => void) {
  if (allowed || !keeps?.()) return false;
  const reset = () => change({ held: undefined });
  change({ held: { reset, proceed: () => { reset(); allowed = true; proceed(); } } });
  return true;
}

export const arrived = () => turn > 1;

export function navigate(path: string) {
  if (path === way.path) {
    turn++;
    return change({ next: undefined });
  }
  // a left workbench has no files: go home, and let the next one replace that entry.
  const go = () => void enter(path, () => path === '/' || history.state?.overHome
    ? history.replaceState(history.state, '', base + path)
    : history.pushState({ idx: ++index, overHome: true }, '', base + path));
  if (!hold(go)) go();
}

function moved() {
  if (returned) {
    returned();
    returned = undefined;
    return;
  }
  const to: unknown = history.state?.idx;
  // an entry the page did not make, such as a hash change.
  if (typeof to !== 'number') {
    history.replaceState({ ...history.state, idx: ++index }, '');
    return void enter(pathOf());
  }
  const delta = to - index;
  // the url already changed, so go back until the page agrees.
  let back = () => {};
  const isBack = new Promise<void>(resolve => { back = resolve; });
  if (delta && pathOf() !== way.path && hold(() => void isBack.then(() => history.go(delta)))) {
    returned = back;
    return history.go(-delta);
  }
  index = to;
  void enter(pathOf());
}

export function startRouter(pages: typeof routes) {
  routes = pages;
  index = history.state?.idx ?? 0;
  history.replaceState({ ...history.state, idx: index }, '');
  window.addEventListener('popstate', moved);
  void enter(pathOf());
}

export function useWay() {
  const [now, setNow] = useState(way);
  useEffect(() => {
    setNow(way);
    listeners.add(setNow);
    return () => { listeners.delete(setNow); };
  }, []);
  return now;
}

export function useBlocker(unsaved: () => boolean) {
  useEffect(() => {
    keeps = unsaved;
    return () => { keeps = undefined; };
  }, [unsaved]);
  return useWay().held;
}
