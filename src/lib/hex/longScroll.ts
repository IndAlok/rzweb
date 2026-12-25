// what a browser can lay out at any zoom.
export const MOST = 4_000_000;
const PART = MOST / 100;

// a list that is higher than MOST shows one part of itself at a time. inside of a part the box scrolls it pixel by pixel,
// so wheel, touch and keys move it like any other list. a jump of the scrollbar goes to the part that lies there.
export interface Space {
  // of the whole list, of its visible piece and of the box around it.
  full: number;
  view: number;
  height: number;
  parts: number;
}

export interface Place {
  // the pixels above the visible piece, in the list and in the box. base is the difference.
  top: number;
  scrolled: number;
  base: number;
}

export function scrollSpace(full: number, view: number): Space {
  const height = Math.min(full, MOST);
  return { full, view, height, parts: height === full ? 1 : Math.max(2, Math.floor((full - view) / PART)) };
}

const baseOf = ({ full, height, parts }: Space, part: number) => parts === 1 ? 0 : Math.round((full - height) / (parts - 1) * part);

export function placeFor(space: Space, wanted: number): Place {
  const top = Math.max(0, Math.min(wanted, space.full - space.view));
  const base = baseOf(space, Math.min(space.parts - 1, Math.floor(top / PART)));
  return { top, base, scrolled: top - base };
}

// after the box was scrolled. one that came from the wheel is never a jump, however far it went.
export function placeAfter(space: Space, last: Place, scrolled: number, byWheel = false): Place {
  if (space.parts === 1 || byWheel || Math.abs(scrolled - last.scrolled) < space.view) return placeFor(space, last.base + scrolled);
  const share = scrolled / (space.height - space.view);
  const base = baseOf(space, Math.min(space.parts - 1, Math.floor(share * (space.full - space.view) / PART)));
  return { top: scrolled + base, base, scrolled };
}
