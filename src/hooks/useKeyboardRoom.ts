import { useEffect } from 'react';
import { coveredHeight } from '@/lib/screens';

// keeps the page above the on-screen keyboard where that only lies over it.
export function useKeyboardRoom() {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const root = document.documentElement;
    const follow = () => {
      const covered = coveredHeight(window.innerHeight, view);
      root.style.setProperty('--window', window.innerHeight + 'px');
      root.style.setProperty('--covered', covered + 'px');
      root.toggleAttribute('data-covered', covered > 0);
      // the browser moves the page up to show the field, which has room now.
      if (covered) window.scrollTo(0, 0);
    };
    follow();
    view.addEventListener('resize', follow);
    return () => {
      view.removeEventListener('resize', follow);
      root.style.removeProperty('--window');
      root.style.removeProperty('--covered');
      root.removeAttribute('data-covered');
    };
  }, []);
}
