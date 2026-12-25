import { expect, it } from 'vitest';
import { runNow } from '@/lib/idle';
import type { Address } from '@/lib/rizin/analysisModel';
import type { RzFunction, RzSection } from '@/types/rizin';
import { functionAt, functionOrder, sectionAt, sectionLabels, sliderStep } from '../bandView';

const section = (name: string, paddr: number, size: number) => ({ name, paddr, size, vaddr: paddr, vsize: size, perm: '-r-x' }) as unknown as RzSection;

it('names the sections that have room for it, the largest first', () => {
  const sections = [section('.text', 100, 600), section('.a', 700, 10), section('.rodata', 710, 90), section('.data', 800, 200), section('', 0, 100), section('.bss', 1000, 0)];
  const { edges, labels } = sectionLabels(sections, { from: 0, to: 1000 }, 500, 6);
  expect(edges).toEqual([50, 350, 355, 400]);
  expect(labels.map(({ text, x }) => [text, x])).toEqual([['.text', 50], ['.data', 400]]);
  // closer by, the smaller ones get their room, and a part that starts before the view starts at its left.
  const near = sectionLabels(sections, { from: 690, to: 810 }, 1200, 6);
  expect(near.labels.map(({ text, x }) => [text, x])).toEqual([['.text', 0], ['.a', 100], ['.rodata', 200], ['.data', 1100]]);
  expect(sectionLabels([section('.one', 0, 500), section('.two', 0, 400)], { from: 0, to: 500 }, 500, 6).labels.map(({ text }) => text)).toEqual(['.one']);
});

it('finds what lies at a place', () => {
  const rows = [{ offset: 0x2000, size: 16, name: 'b' }, { offset: 0x1000, size: 32, name: 'a' }, { offset: '18446744073709547520', size: 8, name: 'high' }] as unknown as RzFunction[];
  const functions = runNow(functionOrder(rows));
  expect(functions.rows.map(({ name }) => name)).toEqual(['a', 'b', 'high']);
  const name = (address: Address | null, order = functions) => functionAt(order, address)?.name ?? null;
  expect([name(0x1010), name(0x200f), name('18446744073709547527')]).toEqual(['a', 'b', 'high']);
  expect([name(0x1020), name(0xfff), name(null), name('18446744073709547528'), name(5, runNow(functionOrder([])))]).toEqual([null, null, null, null, null]);
  const sections = [section('.text', 100, 50)];
  expect([sectionAt(sections, 100)?.name, sectionAt(sections, 149)?.name, sectionAt(sections, 150)]).toEqual(['.text', '.text', undefined]);
});

it('steps through the file with the keys of a slider', () => {
  const view = { from: 0, to: 40_000 };
  expect(sliderStep('ArrowRight', 1000, view, 50_000, false)).toBe(1100);
  expect(sliderStep('ArrowLeft', 1000, view, 50_000, true)).toBe(999);
  expect(sliderStep('PageUp', 1000, view, 50_000, false)).toBe(5000);
  expect(sliderStep('ArrowLeft', 10, view, 50_000, false)).toBe(0);
  expect([sliderStep('Home', 9, view, 50_000, false), sliderStep('End', 9, view, 50_000, false), sliderStep('x', 9, view, 50_000, false), sliderStep('toString', 9, view, 50_000, false)]).toEqual([0, 49_999, null, null]);
});
