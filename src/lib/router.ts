import { startTransition, useEffect, useState, type ComponentType } from 'react';

// a page is there from the start, or its code comes when somebody goes to it.
interface Route { Page?: ComponentType; load?: () => Promise<ComponentType> }

interface Way {
  path: string;
  Page?: ComponentType;
  error?: unknown;
  // where the code is still on its way to.
  next?: string;
  // the way out that waits for the word of the page.
  held?: { proceed: () => void; reset: () => void };
}

const base = import.meta.env.BASE_URL.replace(/\/$/, '');
const pathOf = () => location.pathname.slice(base.length).replace(/\/+$/, '').toLowerCase() || '/';

let routes: Record<string, Route> = {};
let way: Way = { path: '/' };
// the place of the shown page in the history of the window.
let index = 0;
// only the newest way ends at its page.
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

// false for the page that the browser opened.
export const arrived = () => turn > 1;

export function navigate(path: string) {
  if (path === way.path) {
    turn++;
    return change({ next: undefined });
  }
  // a workbench that was left has no files, so the start page takes its place, and the next workbench the place of that one.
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
  // a new entry that the page did not make, for example of another hash.
  if (typeof to !== 'number') {
    history.replaceState({ ...history.state, idx: ++index }, '');
    return void enter(pathOf());
  }
  const delta = to - index;
  // the address has changed already, so it goes back until the page agrees.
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

// asks before each way out of the page. while the answer is true, the way waits in held.
export function useBlocker(unsaved: () => boolean) {
  useEffect(() => {
    keeps = unsaved;
    return () => { keeps = undefined; };
  }, [unsaved]);
  return useWay().held;
}
