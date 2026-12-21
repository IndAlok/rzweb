import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { linkTo } from '../../../../mcp/src/tabLink';
import { toast, useMessages } from '../../toast';
import { answered, useInvite, watchInvites } from '../invite';

const secret = 'x'.repeat(43);
const place = { hash: '', pathname: '/analyze', search: '' };
let changed = () => {};
const notices = () => useMessages.getState().notices.map(({ title }) => title);

beforeEach(() => {
  vi.stubGlobal('location', place);
  vi.stubGlobal('history', { state: null, replaceState: () => { place.hash = ''; } });
  vi.stubGlobal('window', { addEventListener: (_: string, run: () => void) => { changed = run; }, removeEventListener: () => {} });
});
afterEach(() => {
  toast.dismiss();
  answered();
  vi.unstubAllGlobals();
});

it('takes a link of an AI client out of the address', () => {
  place.hash = linkTo('', { way: 'near', port: 4000, secret });
  watchInvites();
  expect(useInvite.getState().invite).toEqual({ way: 'near', port: 4000, secret });
  expect([place.hash, notices()]).toEqual(['', []]);
});

it.each([
  '#link=', '#link=near.4000.' + secret.slice(1), `#link=near.99999.${secret}`, `#link=near.4000.${secret}x`, `#link=far.short.${secret}`,
  '#link=%00%ff', '#link=' + 'near.'.repeat(200000), '#link=near.\u202e4000.' + secret,
])('says that a damaged link cannot be used, and keeps none of it in the address, %#', hash => {
  watchInvites();
  place.hash = hash;
  changed();
  expect(useInvite.getState().invite).toBeNull();
  expect(place.hash).toBe('');
  expect(notices()).toEqual([expect.stringContaining('not complete')]);
});

it.each(['', '#', '#linked', '#share=abc', '#%'])('leaves every other address alone, %s', hash => {
  place.hash = hash;
  watchInvites();
  expect([place.hash, notices(), useInvite.getState().invite]).toEqual([hash, [], null]);
});
