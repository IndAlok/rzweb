const pane = '[data-pane]';
const reachable = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]';

const last = new WeakMap<Element, HTMLElement>();
const visible = (element: HTMLElement) => element.getClientRects().length > 0;

// what had the focus in a part of the page the last time, or else its first control.
export function focusPane(part: HTMLElement): boolean {
  const before = last.get(part);
  const wanted = before?.isConnected && part.contains(before) && visible(before) ? before
    : part.querySelector<HTMLElement>('[data-first]') ?? [...part.querySelectorAll<HTMLElement>(reachable)].find(element => element.tabIndex >= 0 && visible(element));
  (wanted ?? part).focus({ preventScroll: true });
  return part.contains(document.activeElement);
}

// moves the focus to the next part of the page. false after the last one, where the browser goes on.
export function nextPane(by: 1 | -1): boolean {
  const parts = [...document.querySelectorAll<HTMLElement>(pane)].filter(visible);
  const focused = document.activeElement as HTMLElement | null;
  const here = parts.findIndex(part => part.contains(focused));
  if (here >= 0) last.set(parts[here], focused!);
  for (let i = here < 0 ? (by > 0 ? 0 : parts.length - 1) : here + by; i >= 0 && i < parts.length; i += by) if (focusPane(parts[i])) return true;
  return false;
}
