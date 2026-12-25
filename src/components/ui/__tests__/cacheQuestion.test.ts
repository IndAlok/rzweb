import { expect, it } from 'vitest';
import { cacheQuestion } from '../cacheQuestion';

const asked = (...input: Parameters<typeof cacheQuestion>) => Object.values(cacheQuestion(...input)).join(' ');

const entry = (hash: string, fileName = hash, hasProject = true) =>
  ({ hash, fileName, fileSize: 2048, timestamp: 0, dataSize: 1, hasOriginal: true, hasProject });

it('warns that an analysis without a project can be the only copy', () => {
  const text = asked([entry('tiny')], new Set());
  expect(text).toMatch(/^Delete the cached analysis of “tiny”\? This cannot be undone\./);
  expect(text).toContain('belongs to no saved project');
  expect(text).toContain('Project storage on the home page');
});

it('does not warn when every analysis has a project', () => {
  expect(asked([entry('tiny')], new Set(['tiny']))).toBe('Delete the cached analysis of “tiny”? This cannot be undone.');
  expect(asked([entry('a'), entry('b')], new Set(['a', 'b']))).toBe('Delete all 2 cached analyses? This cannot be undone.');
});

it('does not warn about an analysis that holds no project to recover', () => {
  expect(asked([entry('tiny', 'tiny', false)], new Set())).toBe('Delete the cached analysis of “tiny”? This cannot be undone.');
});

it('names only the analyses that belong to no project', () => {
  const text = asked([entry('kept'), entry('lost.bin'), entry('other')], new Set(['kept']));
  expect(text).toContain('all 3 cached analyses');
  expect(text).toContain('2 of them belong to no saved project');
  expect(text).toContain('lost.bin (2 KiB)\nother (2 KiB)');
  expect(text).not.toContain('kept (');
});

it('keeps the question readable for many or crafted names', () => {
  const many = Array.from({ length: 30 }, (_, i) => entry('file' + i));
  const text = asked([entry('x\n\n\u001b[2Jevil' + 'y'.repeat(300)), ...many], new Set());
  expect(text).toContain('x [2Jevily');
  expect(text).toContain('and 21 more');
  expect(text).not.toContain('file15');
  expect(text.split('\n')).toHaveLength(16);
  expect(text.length).toBeLessThan(900);
});
