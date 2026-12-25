import { useEffect, useMemo, useRef, type PointerEvent } from 'react';

// as long as android waits for its own menu.
const WAIT = 500;
const SLOP = 10;
const AFTER = 300;

// a finger that rests on something. ios sends no contextmenu for it.
export function useLongPress(run: (x: number, y: number, target: Element) => void) {
  const latest = useRef(run);
  useEffect(() => { latest.current = run; });
  const press = useMemo(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let after: ReturnType<typeof setTimeout> | undefined;
    let from = { x: 0, y: 0 };
    // it already ran for the finger that is down, or was a moment ago.
    let done = false;
    const cancel = () => {
      clearTimeout(timer);
      timer = undefined;
    };
    // windows sends its contextmenu only when the finger is up.
    const lift = () => {
      cancel();
      after = setTimeout(() => { done = false; }, AFTER);
    };
    return {
      cancel: () => { cancel(); clearTimeout(after); },
      done: () => done,
      handlers: {
        onPointerDown: ({ pointerType, isPrimary, clientX: x, clientY: y, target }: PointerEvent) => {
          cancel();
          clearTimeout(after);
          done = false;
          if (pointerType !== 'touch' || !isPrimary) return;
          from = { x, y };
          timer = setTimeout(() => {
            done = true;
            // the tap that ends it would press what is below the finger by then.
            target.addEventListener('touchend', event => event.preventDefault(), { once: true });
            latest.current(x, y, target as Element);
          }, WAIT);
        },
        onPointerMove: ({ clientX, clientY }: PointerEvent) => {
          if (timer && Math.hypot(clientX - from.x, clientY - from.y) > SLOP) cancel();
        },
        onPointerUp: lift,
        onPointerCancel: lift,
      },
    };
  }, []);
  useEffect(() => press.cancel, [press]);
  return press;
}
