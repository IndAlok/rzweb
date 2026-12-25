import { expect, it } from 'vitest';
import type { RzwebContext } from '@/lib/context/types';
import { KINDS } from '@/lib/band';
import { engineWords } from '@/lib/rizin/projectCard';
import { contentsText, detailsOf, fingerprint, formatOf, openedText, sortProjects, stateOf } from '../projectText';

const project = (more: Partial<RzwebContext>) => ({
  id: 'a', name: 'a', artifactHash: '', fileSize: 1, createdAt: 0, updatedAt: 0, currentRevisionId: 'one', analysisDepth: 3, runtimeVersion: '', ...more,
}) as RzwebContext;
const names = (projects: RzwebContext[]) => projects.map(({ name }) => name).join(' ');

it('sorts by every column, with pinned projects first and unknown values last', () => {
  const projects = [
    project({ id: '1', name: 'lib10', fileSize: 30, updatedAt: 5 }), project({ id: '2', name: 'lib9', fileSize: 10, updatedAt: 9 }),
    project({ id: '3', name: 'Pinned', fileSize: 20, updatedAt: 1, pinned: true }), project({ id: '4', name: 'Late', fileSize: 40, updatedAt: 2 }),
  ];
  const cards = new Map([['1', { functions: 7, format: ['PE', 'x86'] }], ['2', { functions: 12, format: ['ELF', 'ARM64'] }], ['4', { opened: 100 }]]);
  const sorted = (by: 'name' | 'format' | 'functions' | 'size' | 'opened', descending: boolean) => names(sortProjects(projects, cards, { by, descending }));
  expect(sorted('name', false)).toBe('Pinned Late lib9 lib10');
  expect(sorted('name', true)).toBe('Pinned lib10 lib9 Late');
  expect(sorted('functions', true)).toBe('Pinned lib9 lib10 Late');
  expect(sorted('functions', false)).toBe('Pinned lib10 lib9 Late');
  expect(sorted('size', false)).toBe('Pinned lib9 lib10 Late');
  expect(sorted('opened', true)).toBe('Pinned Late lib9 lib10');
  expect(sorted('format', false)).toMatch(/^Pinned (Late )?lib9 lib10/);
});

it('says when a project was opened', () => {
  const now = new Date(2026, 5, 15, 14, 30);
  const at = (...parts: [number, number, number, number, number]) => openedText(new Date(...parts).getTime(), now);
  expect(openedText(now.getTime() - 20_000, now)).toBe('just now');
  expect(at(2026, 5, 15, 9, 5)).toMatch(/9:05/);
  expect(at(2026, 5, 14, 23, 59)).toBe('yesterday');
  expect(at(2026, 5, 13, 0, 0)).toMatch(/13/);
  expect(at(2026, 5, 13, 0, 0)).not.toMatch(/2026/);
  expect(at(2024, 1, 2, 0, 0)).toMatch(/2024/);
  // a clock that was set back.
  expect(openedText(now.getTime() + 60_000, now)).toBe('just now');
});

it('says what a file is and how far its project is', () => {
  expect(formatOf(project({}), { format: ['ELF', 'x86-64', '64-bit', 'shared library'] })).toEqual(['ELF x86-64', 'shared library']);
  expect(formatOf(project({}), { format: ['ELF', 'ARM', '32-bit', 'executable'] })).toEqual(['ELF ARM', '32-bit, executable']);
  expect(formatOf(project({ target: { arch: 'arm', bits: 32, base: 0, bigEndian: false } }))[0]).toBe('Raw bytes');
  expect(formatOf(project({}))).toEqual(['', '']);
  expect(stateOf(project({}), { edits: 0 })).toEqual(['', false]);
  expect(stateOf(project({ pinned: true }), { edits: 1 })).toEqual(['1 edit, pinned', true]);
  expect(stateOf(project({}), { edits: null })).toEqual(['edited', true]);
  expect(stateOf(project({ currentRevisionId: null }))).toEqual(['not analyzed', false]);
  expect(stateOf(project({ job: 'analyzing' }))).toEqual(['analyzing', false]);
  expect(detailsOf(project({ job: 'analyzing' }))).toContain('The analysis runs in another window.');
  expect(detailsOf(project({}))).toEqual([]);
});

it('takes the words of the engine for a file whose first bytes say little', () => {
  const said = (format?: string, arch?: string, bits?: number) => {
    const words = engineWords({ overview: { core: { format } }, binaryInfo: { arch, bits } });
    return words && formatOf(project({}), { format: words });
  };
  expect(said('nes', '6502', 8)).toEqual(['Nintendo NES 6502', '8-bit']);
  expect(said('java', 'java', 32)).toEqual(['Java binary', '32-bit']);
  expect(said('any')).toBeUndefined();
  expect(engineWords(null)).toBeUndefined();
});

it('draws and names the parts of a file', () => {
  const kinds = Uint8Array.from((['meta', 'data', 'function', 'function'] as const).map(kind => KINDS.indexOf(kind)));
  const levels = Uint8Array.from([0, 128, 255, 255]);
  expect(contentsText({ kinds, levels })).toBe('functions 50 %, headers 25 %, data 25 %');
  expect(contentsText({ levels })).toBe('Its parts are known once it was opened');
  expect(contentsText()).toBe('Not read yet');
  expect(fingerprint()).toBeUndefined();
  const stops = fingerprint({ kinds, levels })!.match(/rgb\(var\(--[\w-]+\) \/ [\d.]+\) [\d.]+% [\d.]+%/g)!;
  expect(stops).toHaveLength(4);
  expect(stops[0]).toMatch(/ 0% 25%$/);
  expect(stops[3]).toMatch(/ 75% 100%$/);
});
