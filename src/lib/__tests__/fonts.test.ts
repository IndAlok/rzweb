import { expect, it } from 'vitest';
import { fontProblem } from '../fonts';

const letters: Record<string, (letter: string) => number> = { monospace: () => 60, serif: letter => letter === 'i' ? 28 : 78, '"Mono"': () => 55, '"Script"': letter => letter === 'i' ? 20 : 90 };
const measure = (text: string, font: string) => {
  const known = font.split(', ').find(name => letters[name])!;
  return [...text].reduce((sum, letter) => sum + (letters[known] ?? letters.serif)(letter), 0);
};

it('accepts no name and a font of one width', () => {
  expect(fontProblem('', measure)).toBeUndefined();
  expect(fontProblem(' Mono ', measure)).toBeUndefined();
});

it('says when the font is missing or not of one width', () => {
  expect(fontProblem('Nowhere', measure)).toMatch(/no font/);
  expect(fontProblem('Script', measure)).toMatch(/width/);
});
