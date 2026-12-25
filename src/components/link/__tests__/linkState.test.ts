import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { Link } from '@/lib/link/links';

// a page that is drawn once shows what a store began with.
const links = vi.hoisted(() => ({ all: {} as Record<string, unknown> }));
vi.mock('@/lib/link/links', () => ({ endLink() {}, useLinks: (pick: (all: typeof links.all) => unknown) => pick(links.all) }));
const { LinkState } = await import('../LinkState');

afterEach(() => { links.all = {}; });
const seen = (link: Partial<Link> | undefined, row: boolean) => {
  links.all = { one: link };
  return renderToStaticMarkup(createElement(LinkState, { tab: 'one', open() {}, row })).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
};
const link: Link = { state: 'open', client: { name: 'Claude\u202e', version: '1' }, allowed: { changes: false, raw: false }, calls: [
  { id: 1, name: 'rename_function', args: {}, effect: 'changes', state: 'asks' },
] } as Link;

it('tells who works on the tab and what the last call does, also in the sheet of a small screen', () => {
  for (const row of [true, false]) {
    expect(seen(undefined, row)).toBe('');
    expect(seen(link, row)).toContain('rename_function waits for you');
    expect(seen(link, row)).not.toContain('\u202e');
    expect(seen(link, row)).toContain('End link');
    expect(seen({ ...link, calls: [] }, row)).toContain('no call yet');
  }
});

it('says why a link has ended and offers no second end', () => {
  const ended = { ...link, state: 'ended' as const, reason: 'The file was closed.' };
  expect(seen(ended, true)).toContain('The link has ended. The file was closed.');
  for (const row of [true, false]) expect(seen(ended, row)).not.toContain('End link');
});
