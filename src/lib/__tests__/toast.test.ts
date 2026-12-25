import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { holdNotices, toast, useMessages } from '../toast';

const state = () => useMessages.getState();

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  holdNotices(false);
  toast.dismiss();
  vi.useRealTimers();
});

it('puts what worked into the status line for five seconds', () => {
  toast.success('Copied 0xc7ab');
  expect(state().message?.text).toBe('Copied 0xc7ab');
  expect(state().notices).toEqual([]);
  vi.advanceTimersByTime(4999);
  expect(state().message).not.toBeNull();
  vi.advanceTimersByTime(1);
  expect(state().message).toBeNull();
});

it('gives a new message its full time', () => {
  toast.success('one');
  vi.advanceTimersByTime(4000);
  toast.info('two');
  vi.advanceTimersByTime(4000);
  expect(state().message?.text).toBe('two');
});

it('keeps work in progress until it is replaced or dismissed', () => {
  toast.loading('Saving a.elf…', { id: 'close' });
  vi.advanceTimersByTime(60_000);
  expect(state().message).toMatchObject({ busy: true, id: 'close' });
  toast.dismiss('close');
  expect(state().message).toBeNull();
});

it('keeps an error until it is closed and shows one entry per id', () => {
  toast.error('Bytes not loaded', { id: 'hex-bytes', description: 'first' });
  toast.error('Bytes not loaded', { id: 'hex-bytes', description: 'second' });
  toast.error('Search failed');
  vi.advanceTimersByTime(3_600_000);
  expect(state().notices.map(({ title, description }) => [title, description])).toEqual([['Bytes not loaded', 'second'], ['Search failed', undefined]]);
  toast.dismiss('hex-bytes');
  expect(state().notices).toHaveLength(1);
});

it('offers an undo for ten seconds', () => {
  const undo = vi.fn();
  toast('Deleted a.rz', { action: { label: 'Undo', onClick: undo } });
  expect(state().notices[0]).toMatchObject({ kind: 'plain', action: { label: 'Undo' } });
  vi.advanceTimersByTime(10_000);
  expect(state().notices).toEqual([]);
});

it('keeps an offer while someone is at it, and gives it its full time after that', () => {
  const undo = { action: { label: 'Undo', onClick: () => {} } };
  toast('Deleted a.rz', undo);
  vi.advanceTimersByTime(9000);
  holdNotices(true);
  toast('Deleted b.rz', undo);
  toast.success('Copied');
  vi.advanceTimersByTime(60_000);
  expect(state().notices).toHaveLength(2);
  expect(state().message).toBeNull();
  holdNotices(false);
  vi.advanceTimersByTime(9999);
  expect(state().notices).toHaveLength(2);
  vi.advanceTimersByTime(1);
  expect(state().notices).toEqual([]);
});

it('says an offer once, not again when a later one is closed', () => {
  const undo = { action: { label: 'Undo', onClick: () => {} } };
  const first = toast('Deleted a.rz', undo);
  expect(state().offer).toBe(first);
  toast.error('Search failed');
  expect(state().offer).toBe(first);
  const second = toast('Deleted b.rz', undo);
  toast.dismiss(second);
  expect(state().offer).toBe(second);
});

it('joins a title and its description into one line', () => {
  toast.success('Original bytes are back.', { description: 'Undo brings your edits back.' });
  expect(state().message?.text).toBe('Original bytes are back. Undo brings your edits back.');
});

it('shows the characters of a name that would turn its line around', () => {
  toast.error('Could not read invoice\u202efdp.exe', { description: 'line one\nline \x07two' });
  expect(state().notices[0]).toMatchObject({ title: String.raw`Could not read invoice\u202efdp.exe`, description: 'line one\n' + String.raw`line \x07two` });
  toast.success('Saved \u202ea');
  expect(state().message?.text).toBe(String.raw`Saved \u202ea`);
});
