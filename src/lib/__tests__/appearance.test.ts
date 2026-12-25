import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { applyAppearance, codeFontFamily, codeSizes, densities, rowHeight, type Appearance } from '../appearance';
import { THEMES } from '../themes';
import tailwind from '../../../tailwind.config';

const read = (path: string) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');

function root() {
  const style = new Map<string, string>();
  const element = {
    dataset: {} as Record<string, string>,
    style: { setProperty: (name: string, value: string) => style.set(name, value) },
    classList: { toggle: () => true },
    setAttribute: (name: string, value: string) => { element.dataset[name.replace('data-', '')] = value; },
  };
  return { element, look: () => ({ ...element.dataset, ...Object.fromEntries(style) }) };
}

const browser = (...wanted: string[]) => (query: string) => wanted.includes(query);
const dark = '(prefers-color-scheme: dark)';
const contrast = '(prefers-contrast: more)';

function firstPaint(stored: string | null, matches: (query: string) => boolean) {
  const page = root();
  new Function('localStorage', 'window', 'document', read('public/theme.js'))(
    { getItem: () => stored }, { matchMedia: (query: string) => ({ matches: matches(query) }) }, { documentElement: page.element });
  return page.look();
}

function running(settings: Appearance, matches: (query: string) => boolean) {
  const page = root();
  applyAppearance(page.element as unknown as HTMLElement, settings, matches);
  const { '--code-font': font, ...look } = page.look() as Record<string, string>;
  expect(font).toContain('JetBrains Mono');
  return look;
}

const defaults: Appearance = { theme: 'system', density: 'normal', codeSize: 13, codeFont: '' };

it.each([[], [dark], [contrast], [dark, contrast]])('follows the system on a first visit (%s %s)', (...wanted) => {
  expect(firstPaint(null, browser(...wanted))).toEqual(running(defaults, browser(...wanted)));
});

it.each([[[], 'contrast-light'], [[dark], 'contrast-dark']])('draws with a contrast theme where the system chooses the colours (%s)', (scheme, theme) => {
  const system = browser('(forced-colors: active)', ...scheme);
  const settings = { ...defaults, theme: 'rizin-light' as const };
  expect(running(settings, system)).toMatchObject({ theme });
  expect(firstPaint(JSON.stringify({ state: settings, version: 1 }), system)).toEqual(running(settings, system));
});

it('paints the stored look first', () => {
  for (const { id } of THEMES) for (const density of densities) for (const codeSize of codeSizes) {
    const settings = { ...defaults, theme: id, density, codeSize };
    expect(firstPaint(JSON.stringify({ state: settings, version: 1 }), browser(dark))).toEqual(running(settings, browser(dark)));
  }
});

it('knows the settings of the first versions and survives damaged ones', () => {
  expect(firstPaint('{"state":{"theme":"light"},"version":0}', browser(dark))).toMatchObject({ theme: 'rizin-light' });
  expect(firstPaint('{"sta', browser(dark))).toMatchObject({ theme: 'rizin-dark', density: 'normal' });
});

it('has the row heights of the stylesheet', () => {
  const css = read('src/styles/base.css');
  const [fine, coarse] = css.split('@media (pointer: coarse)');
  const row = (part: string, density: string) => {
    const block = density === 'normal' ? /:root \{([^}]*)\}/ : new RegExp(`:root\\[data-density='${density}'\\] \\{([^}]*)\\}`);
    return Number(/--row: max\((\d+)px, var\(--row-min\)\)/.exec(block.exec(part)![1])![1]);
  };
  for (const density of densities) {
    expect(rowHeight(density, 11, false)).toBe(row(fine, density));
    expect(rowHeight(density, 11, true)).toBe(row(coarse, density));
  }
  expect(rowHeight('compact', 18, false)).toBe(26);
});

it('never lets the name of a font end the declaration', () => {
  expect(codeFontFamily(' Iosevka Term ')).toMatch(/^"Iosevka Term", 'JetBrains Mono'/);
  expect(codeFontFamily('x"; } body { color: red')).toMatch(/^"x\s+body\s+color: red", /);
  expect(codeFontFamily('  ')).toMatch(/^'JetBrains Mono'/);
});

it('animates only what the browser moves without drawing the page again', () => {
  const inside = [...read('src/index.css').matchAll(/@keyframes [\w-]+ \{\n(.*?)\n\}/gs)].flatMap(([, frames]) => [...frames.matchAll(/^\s+([\w-]+):/gm)].map(([, name]) => name));
  const shared = Object.values(tailwind.theme!.extend!.keyframes as Record<string, Record<string, object>>).flatMap(frames => Object.values(frames).flatMap(Object.keys));
  expect(new Set(inside)).toEqual(new Set(['opacity', 'visibility', 'transform']));
  expect(new Set(shared)).toEqual(new Set(['opacity', 'transform']));
});
