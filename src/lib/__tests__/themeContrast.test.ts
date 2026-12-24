import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { THEMES } from '../themes';

const css = readFileSync(new URL('../../styles/themes.css', import.meta.url), 'utf8');
type Color = [number, number, number];

function tokens(theme: string) {
  const start = css.indexOf(`[data-theme='${theme}'] {`);
  if (start < 0) throw new Error('No colours for ' + theme);
  return new Map([...css.slice(start, css.indexOf('}', start)).matchAll(/--([\w-]+): (\d+) (\d+) (\d+);/g)]
    .map(([, name, ...rgb]) => [name, rgb.map(Number) as Color]));
}

function contrast(a: Color, b: Color) {
  const [light, dark] = [a, b].map(color => {
    const [r, g, blue] = color.map(v => v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * blue;
  }).sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const grounds = ['sheet', 'chrome', 'raised', 'line'];
const inks = ['ink', 'ink-2', 'ink-3', 'func', 'lib', 'text', 'data', 'ext', 'flow', 'danger'];

describe.each(THEMES)('$id', ({ id, appearance }) => {
  const colors = tokens(id);
  const between = (a: string, b: string) => {
    const [one, two] = [a, b].map(name => {
      const value = colors.get(name);
      if (!value) throw new Error('Missing --' + name);
      return value;
    });
    return contrast(one, two);
  };
  const enough = id.startsWith('contrast-') ? 7 : 4.5;

  it('keeps text readable on every ground', () => {
    const faint = grounds.flatMap(ground => inks.map(ink => ({ ink, ground, ratio: between(ink, ground) })))
      .filter(({ ratio }) => ratio < enough).map(({ ink, ground, ratio }) => `${ink} on ${ground}: ${ratio.toFixed(2)}`);
    expect(faint).toEqual([]);
  });

  it('keeps the edges of fields and the focus visible', () => {
    for (const ground of grounds) {
      expect(between('edge', ground), 'edge on ' + ground).toBeGreaterThanOrEqual(3);
      expect(between('ink', ground), 'ink on ' + ground).toBeGreaterThanOrEqual(7);
    }
  });

  it('says whether it is dark', () => {
    const start = css.indexOf(`[data-theme='${id}'] {`);
    expect(css.slice(start, css.indexOf('}', start))).toContain(`color-scheme: ${appearance};`);
  });
});
