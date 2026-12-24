import { expect, it } from 'vitest';
import { tabState } from '../tabState';

const open = () => ({ currentFile: { name: 'a.bin', tab: {} } });

it('follows a tab through an engine restart and a saved copy, but not into another tab', () => {
  const state = tabState(() => ({ text: '' }));
  const first = open();
  state(first).text = 'typed';
  expect(state({ ...first }).text).toBe('typed');
  const copy = { currentFile: { ...first.currentFile, name: 'copy' } };
  expect(state(copy).text).toBe('typed');
  expect(state(open()).text).toBe('');
});

it('gives a closed engine a state of its own', () => {
  const state = tabState(() => ({ text: '' }));
  state({ currentFile: null }).text = 'lost';
  expect(state({ currentFile: null }).text).toBe('');
});
