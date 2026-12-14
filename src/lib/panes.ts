const pane = '[data-pane]';
const reachable = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

const last = new WeakMap<Element, HTMLElement>();
const visible = (element: HTMLElement) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';

const takes = (element: HTMLElement) => element.tabIndex >= 0 && visible(element);
const rowsOf = (view: HTMLElement) => [...view.querySelectorAll<HTMLElement>('[role=grid], [role=listbox]')].find(takes);

export function focusPane(part: HTMLElement): boolean {
  const before = last.get(part);
  const wanted = before?.isConnected && part.contains(before) && visible(before) ? before
    : part.querySelector<HTMLElement>('[data-first]') ?? rowsOf(part) ?? [...part.querySelectorAll<HTMLElement>(reachable)].find(takes);
  (wanted ?? part).focus({ preventScroll: true });
  return part.contains(document.activeElement);
}

// a grid expecting rows but drawing none would have its first read whole.
const empty = (grid: HTMLElement) => grid.matches('[role=grid][aria-rowcount]:not([aria-rowcount="0"])') && !grid.querySelector('[role=row], tr');
const main = (view: HTMLElement) => {
  const found = rowsOf(view) ?? [...view.querySelectorAll<HTMLElement>('[tabindex="0"]')].find(takes);
  return found && !empty(found) ? found : undefined;
};

// focus target while a view loads. focusing the view would make a reader read it all.
export const waiting = (view: HTMLElement) => view.querySelector<HTMLElement>(':scope > [data-wait]') ?? view;

// focuses a view's content once ready, unless the person moved on.
export function enter(view: HTMLElement): () => void {
  const place = waiting(view);
  const wait = new MutationObserver(() => {
    const found = document.activeElement === place && main(view);
    if (found || document.activeElement !== place) wait.disconnect();
    if (found) found.focus({ preventScroll: true });
  });
  const there = main(view);
  (there ?? place).focus({ preventScroll: true });
  if (!there) wait.observe(view, { childList: true, subtree: true });
  return () => wait.disconnect();
}

// the page behind a dialog stays untouched.
export const covering = () => [...document.querySelectorAll('[role=dialog][data-state=open], [role=alertdialog]')].pop();

const searches = '[data-find], input[type=search], input[aria-label^="Filter "], input[aria-label^="Search "]';

export const finderOf = (view: ParentNode) => [...view.querySelectorAll<HTMLElement>(searches)].find(element => visible(element) && !element.matches(':disabled'));

export function findIn(view: ParentNode): boolean {
  const finder = finderOf(view);
  if (finder instanceof HTMLInputElement) finder.select();
  if (finder?.tagName === 'BUTTON') finder.click();
  else finder?.focus();
  return !!finder;
}

export const takeFocus = (element: HTMLElement | null) => { if (document.activeElement === document.body) element?.focus(); };

export function nextPane(by: 1 | -1): boolean {
  const parts = [...document.querySelectorAll<HTMLElement>(pane)].filter(visible);
  const focused = document.activeElement as HTMLElement | null;
  const here = parts.findIndex(part => part.contains(focused));
  if (here >= 0 && !focused!.matches('[data-wait]')) last.set(parts[here], focused!);
  for (let i = here < 0 ? (by > 0 ? 0 : parts.length - 1) : here + by; i >= 0 && i < parts.length; i += by) if (focusPane(parts[i])) return true;
  return false;
}
