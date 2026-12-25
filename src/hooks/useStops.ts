import { useLayoutEffect, type FocusEvent, type KeyboardEvent, type RefObject } from 'react';

const STOP = '[data-stop]';

// a control on the next line, near the one before it.
function onNextLine(stops: HTMLElement[], from: HTMLElement, down: boolean) {
  const { top, bottom, left } = from.getBoundingClientRect();
  const at = stops.indexOf(from);
  const rest = (down ? stops.slice(at + 1) : stops.slice(0, at).reverse()).map(stop => ({ stop, box: stop.getBoundingClientRect() }));
  const first = rest.find(({ box }) => down ? box.top >= bottom - 2 : box.bottom <= top + 2);
  if (!first) return undefined;
  const away = ({ box }: typeof first) => Math.abs(box.left - left);
  return rest.filter(({ box }) => Math.abs(box.top - first.box.top) < 4).reduce((best, other) => away(other) < away(best) ? other : best, first).stop;
}

// for many small controls. the tab key goes from one part to the next, the arrows go through all controls.
// parts have data-stops, controls have data-stop and are out of the tab order.
export function useStops(box: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    for (const part of box.current?.querySelectorAll('[data-stops]') ?? []) {
      const stops = [...part.querySelectorAll<HTMLElement>(STOP)];
      if (stops.length && !stops.some(stop => stop.tabIndex === 0)) stops[0].tabIndex = 0;
    }
  });
  return {
    onFocus: ({ target }: FocusEvent<HTMLElement>) => {
      if (!target.matches(STOP)) return;
      for (const stop of target.closest('[data-stops]')?.querySelectorAll<HTMLElement>(STOP) ?? []) stop.tabIndex = stop === target ? 0 : -1;
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const from = event.target as HTMLElement;
      if (!from.matches(STOP) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const stops = [...box.current!.querySelectorAll<HTMLElement>(STOP)];
      const at = stops.indexOf(from);
      const { key } = event;
      const next = key === 'ArrowDown' || key === 'ArrowUp' ? onNextLine(stops, from, key === 'ArrowDown')
        : { ArrowRight: stops[at + 1], ArrowLeft: stops[at - 1], Home: stops[0], End: stops[stops.length - 1] }[key];
      if (!next) return;
      event.preventDefault();
      next.focus();
    },
  };
}
