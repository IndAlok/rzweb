import { isThemeId, systemTheme, getThemeMeta, type ThemeId } from './themes';

export const densities = ['compact', 'normal', 'large'] as const;
export type Density = (typeof densities)[number];

export const codeSizes = [11, 12, 13, 14, 15, 16, 18];

export interface Appearance {
  theme: ThemeId | 'system';
  density: Density;
  codeSize: number;
  // the name of an installed font. empty means the one that comes with the page.
  codeFont: string;
}

// the same numbers as --row in base.css. a long list needs them before it is drawn.
const rows = {
  fine: { compact: 18, normal: 20, large: 24 },
  coarse: { compact: 28, normal: 32, large: 36 },
};

export const rowFor = (codeSize: number) => Math.ceil(codeSize * 1.4);

export function rowHeight(density: Density, codeSize: number, coarse: boolean): number {
  return Math.max(rows[coarse ? 'coarse' : 'fine'][density], rowFor(codeSize));
}

const fallbackFonts = "'JetBrains Mono', ui-monospace, 'Cascadia Mono', Menlo, Consolas, 'DejaVu Sans Mono', monospace";

export function codeFontFamily(name: string): string {
  const safe = name.replace(/["'\\;{}<>\n]/g, '').trim();
  return safe ? `"${safe}", ${fallbackFonts}` : fallbackFonts;
}

export function resolveTheme(theme: Appearance['theme'], matches: (query: string) => boolean): ThemeId {
  return isThemeId(theme) ? theme : systemTheme(matches('(prefers-color-scheme: dark)'), matches('(prefers-contrast: more)'));
}

// public/theme.js does the same before the first paint.
export function applyAppearance(root: HTMLElement, { theme, density, codeSize, codeFont }: Appearance, matches: (query: string) => boolean): ThemeId {
  const id = resolveTheme(theme, matches);
  root.dataset.theme = id;
  root.dataset.density = density;
  root.classList.toggle('dark', getThemeMeta(id).appearance === 'dark');
  root.style.setProperty('--code-size', codeSize + 'px');
  root.style.setProperty('--row-min', rowFor(codeSize) + 'px');
  root.style.setProperty('--code-font', codeFontFamily(codeFont));
  return id;
}
