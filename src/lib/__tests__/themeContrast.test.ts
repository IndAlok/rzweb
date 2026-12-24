import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { THEMES } from '../themes';

const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');
type Color = [number, number, number];

function tokens(theme: string) {
  const start = theme === THEMES[0].id ? css.indexOf(':root {') : css.indexOf(`:root[data-theme='${theme}'] {`);
  if (start < 0) throw new Error('No tokens for ' + theme);
  const found = new Map<string, Color>();
  for (const [, name, h, s, l] of css.slice(start, css.indexOf('}', start)).matchAll(/--([\w-]+):\s*([\d.]+) ([\d.]+)% ([\d.]+)%;/g)) {
    const [sat, light] = [Number(s) / 100, Number(l) / 100];
    const spread = sat * Math.min(light, 1 - light);
    const channel = (n: number) => {
      const k = (n + Number(h) / 30) % 12;
      return light - spread * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    found.set(name, [channel(0), channel(8), channel(4)]);
  }
  return found;
}

const over = (top: Color, alpha: number, base: Color) => top.map((v, i) => v * alpha + base[i] * (1 - alpha)) as Color;

function contrast(a: Color, b: Color) {
  const [light, dark] = [a, b].map(color => {
    const [r, g, blue] = color.map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * blue;
  }).sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const surfaces = ['background', 'card', 'popover', 'muted', 'secondary', 'accent'];
const pairs: [text: string, surface: string, tint?: string, strength?: number][] = [
  ...surfaces.flatMap(surface => [['foreground', surface], ['muted-foreground', surface]] as [string, string][]),
  ...['background', 'card', 'popover', 'muted'].map(surface => ['primary', surface] as [string, string]),
  ...['card', 'popover', 'secondary', 'accent'].map(name => [name + '-foreground', name] as [string, string]),
  ...['primary', 'destructive', 'success', 'warning'].flatMap(name => [
    [name + '-foreground', name], [name + '-foreground', 'background', name, 0.9], [name, 'background'], [name, 'card'],
    [name, 'background', name, 0.1],
  ] as [string, string, string?, number?][]),
  ...['keyword', 'string', 'number', 'comment', 'function', 'operator', 'register', 'address', 'instruction'].flatMap(name => [
    ['code-' + name, 'background'], ['code-' + name, 'card'], ['code-' + name, 'background', 'primary', 0.1],
  ] as [string, string, string?, number?][]),
];

describe.each(THEMES.map(({ id }) => id))('%s', theme => {
  const colors = tokens(theme);
  const color = (name: string) => {
    const value = colors.get(name);
    if (!value) throw new Error('Missing --' + name);
    return value;
  };

  it('keeps text readable on every surface it is used on', () => {
    const faint = pairs.flatMap(([text, surface, tint, strength = 0]) => {
      const base = tint ? over(color(tint), strength, color(surface)) : color(surface);
      const ratio = contrast(color(text), base);
      return ratio < 4.5 ? [`${text} on ${surface}${tint ? ' under ' + tint + '/' + strength * 100 : ''}: ${ratio.toFixed(2)}`] : [];
    });
    expect(faint).toEqual([]);
  });

  it('keeps the focus ring visible', () => {
    for (const surface of ['background', 'card', 'muted']) expect(contrast(color('ring'), color(surface))).toBeGreaterThanOrEqual(3);
  });
});
