import { afterEach, expect, it } from 'vitest';
import { askText, confirmed, useQuestions } from '../ask';

const open = () => useQuestions.getState().questions;
afterEach(() => useQuestions.setState({ questions: [] }));

it('waits for the answer to a question and takes it away', async () => {
  const sure = confirmed('Remove flag main?', { accept: 'Remove', danger: true });
  expect(open()).toMatchObject([{ title: 'Remove flag main?', accept: 'Remove', danger: true }]);
  expect(open()[0].field).toBeUndefined();
  open()[0].answer('');
  expect(await sure).toBe(true);
  expect(open()).toEqual([]);

  const unsure = confirmed('Close it?');
  open()[0].answer(null);
  expect(await unsure).toBe(false);
});

it('asks for a text, which can be empty or cancelled', async () => {
  const name = askText('Bookmark name', { value: '0x1000', text: 'Shown in the list.' });
  expect(open()[0]).toMatchObject({ title: 'Bookmark name', accept: 'Save', text: 'Shown in the list.', field: { label: 'Bookmark name', value: '0x1000' } });
  open()[0].answer('start');
  expect(await name).toBe('start');

  const empty = askText('Comment', { lines: true });
  open()[0].answer('');
  expect(await empty).toBe('');

  const none = askText('Comment');
  open()[0].answer(null);
  expect(await none).toBeNull();
});

it('keeps questions in order and answers the right one', async () => {
  const [first, second] = [confirmed('one'), confirmed('two')];
  expect(open().map(({ title }) => title)).toEqual(['one', 'two']);
  open()[1].answer(null);
  expect(await second).toBe(false);
  expect(open().map(({ title }) => title)).toEqual(['one']);
  open()[0].answer('');
  expect(await first).toBe(true);
});
