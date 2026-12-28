import { expect, it } from 'vitest';
import { draftAt, keepDraft, noDrafts } from '../commentDrafts';

it('finds a draft by every way to write its address', () => {
  const drafts = noDrafts();
  keepDraft(drafts, 0x401000, { text: 'later' });
  expect(draftAt(drafts.getState(), '0x401000')).toEqual({ text: 'later' });
  keepDraft(drafts, '18446744073709547520', { text: 'high' });
  expect(draftAt(drafts.getState(), '0xfffffffffffff000')?.text).toBe('high');
  keepDraft(drafts, '4198400', null);
  expect(draftAt(drafts.getState(), 0x401000)).toBeUndefined();
});
