export const SMALL = '(max-width: 699.98px)';
export const MEDIUM = '(min-width: 900px)';
export const LARGE = '(min-width: 1100px)';
export const ROOMY = '(min-width: 1280px)';
export const ROOMY_SPLIT = '(min-width: 1600px)';
// phone landscape or keyboard, or 400% zoom.
export const SHORT = '(max-height: 479.98px)';
// touch, whose keyboard covers half the screen.
export const COARSE = '(pointer: coarse)';

// ios lays the keyboard over the page, changing only the visual viewport.
export function coveredHeight(page: number, view: { height: number; scale: number }): number {
  const covered = Math.round(page - view.height);
  // pinch zoom shrinks it too, and browser bars are smaller than keyboards.
  return view.scale > 1.01 || covered < 100 ? 0 : covered;
}

// safari before 15.4 lacks dvh and counts its bars in vh.
export function watchHeight() {
  if (CSS.supports('height', '100dvh')) return;
  const follow = () => document.documentElement.style.setProperty('--window', window.innerHeight + 'px');
  follow();
  window.addEventListener('resize', follow);
  window.visualViewport?.addEventListener('resize', follow);
}
