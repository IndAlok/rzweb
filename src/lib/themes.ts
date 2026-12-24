export type ThemeId =
  | 'rizin-dark'
  | 'midnight'
  | 'nord'
  | 'dracula'
  | 'carbon'
  | 'contrast-dark'
  | 'rizin-light'
  | 'solarized-light'
  | 'contrast-light';

export type Appearance = 'light' | 'dark';

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  appearance: Appearance;
}

// the colours are in src/styles/themes.css.
export const THEMES: ThemeMeta[] = [
  { id: 'rizin-dark', name: 'Rizin Dark', appearance: 'dark' },
  { id: 'midnight', name: 'Midnight', appearance: 'dark' },
  { id: 'nord', name: 'Nord', appearance: 'dark' },
  { id: 'dracula', name: 'Dracula', appearance: 'dark' },
  { id: 'carbon', name: 'Carbon', appearance: 'dark' },
  { id: 'contrast-dark', name: 'High Contrast Dark', appearance: 'dark' },
  { id: 'rizin-light', name: 'Rizin Light', appearance: 'light' },
  { id: 'solarized-light', name: 'Solarized Light', appearance: 'light' },
  { id: 'contrast-light', name: 'High Contrast Light', appearance: 'light' },
];

const THEME_MAP = new Map(THEMES.map((t) => [t.id, t]));

export function isThemeId(value: string): value is ThemeId {
  return THEME_MAP.has(value as ThemeId);
}

export function getThemeMeta(id: ThemeId): ThemeMeta {
  return THEME_MAP.get(id)!;
}

export function systemTheme(dark: boolean, contrast: boolean): ThemeId {
  if (contrast) return dark ? 'contrast-dark' : 'contrast-light';
  return dark ? 'rizin-dark' : 'rizin-light';
}
