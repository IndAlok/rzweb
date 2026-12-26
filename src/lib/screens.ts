// where the frame changes its layout. the width is the one of sm in tailwind.config.ts.
export const SMALL = '(max-width: 699.98px)';
// where the function list has a place beside the view. the width is the one of md.
export const MEDIUM = '(min-width: 900px)';
export const LARGE = '(min-width: 1100px)';
// where the inspector shows without being asked, alone and next to a second pane.
export const ROOMY = '(min-width: 1280px)';
export const ROOMY_SPLIT = '(min-width: 1600px)';
// a phone held sideways or with its keyboard on screen, or a page at 400 % zoom.
export const SHORT = '(max-height: 479.98px)';
// a finger, whose keyboard covers half of the screen.
export const COARSE = '(pointer: coarse)';

// what the on-screen keyboard covers. ios lays it over the page and changes only the visual viewport.
export function coveredHeight(page: number, view: { height: number; scale: number }): number {
  const covered = Math.round(page - view.height);
  // zooming by hand makes the visible part smaller, too. a bar of the browser is lower than any keyboard.
  return view.scale > 1.01 || covered < 100 ? 0 : covered;
}

// safari before 15.4 has no dvh and counts its own bars into vh.
export function watchHeight() {
  if (CSS.supports('height', '100dvh')) return;
  const follow = () => document.documentElement.style.setProperty('--window', window.innerHeight + 'px');
  follow();
  window.addEventListener('resize', follow);
  window.visualViewport?.addEventListener('resize', follow);
}
