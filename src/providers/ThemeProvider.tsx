import { useLayoutEffect, useState, type ReactNode } from 'react';
import { useSettingsStore } from '@/stores';
import { applyAppearance, resolveTheme } from '@/lib/appearance';
import { getThemeMeta, type ThemeId } from '@/lib/themes';
import { cssVarHex } from '@/lib/utils/colors';
import { ThemeContext } from './theme-context';

const matches = (query: string) => window.matchMedia(query).matches;

export function ThemeProvider({ children }: { children: ReactNode }) {
  const theme = useSettingsStore(state => state.theme);
  const density = useSettingsStore(state => state.density);
  const codeSize = useSettingsStore(state => state.codeSize);
  const codeFont = useSettingsStore(state => state.codeFont);
  const setTheme = useSettingsStore(state => state.setTheme);
  const [resolvedThemeId, setResolvedThemeId] = useState<ThemeId>(() => resolveTheme(theme, matches));
  const { appearance: resolvedTheme } = getThemeMeta(resolvedThemeId);

  // before the first paint, so no view reads the colours of the theme before.
  useLayoutEffect(() => {
    const apply = () => {
      setResolvedThemeId(applyAppearance(document.documentElement, { theme, density, codeSize, codeFont }, matches));
      // the bar of the window around the page.
      document.querySelectorAll('meta[name=theme-color]').forEach(meta => meta.setAttribute('content', cssVarHex('--chrome')));
    };
    apply();
    if (theme !== 'system') return;
    const lists = ['(prefers-color-scheme: dark)', '(prefers-contrast: more)'].map(query => window.matchMedia(query));
    for (const list of lists) list.addEventListener('change', apply);
    return () => {
      for (const list of lists) list.removeEventListener('change', apply);
    };
  }, [theme, density, codeSize, codeFont]);

  return (
    <ThemeContext.Provider value={{ theme, resolvedThemeId, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}
