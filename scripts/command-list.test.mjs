import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countsOf, pageOf, sentence, withSentence } from './command-list.mjs';

const rows = [
  { command: 'afl', call: 'afl', file: 'tiny', verdict: 'works' }, { command: 'f', call: 'f here', after: 'fl~a|b', file: 'tiny', verdict: 'works' },
  { command: 'pfs', call: 'pfs head', before: ['pf.head d one'], step: 'pf.name', file: 'tiny', verdict: 'needs a step' },
  { command: 'dc', call: 'dc', file: 'tiny', verdict: 'not here' }, { command: 'oo', call: 'oo', file: 'tiny', only: 'page', reason: 'A server has rights.', verdict: 'works' }, { command: '/R', verdict: 'open', reason: 'Left out.' }, { command: '~?', call: 'afl~?', file: 'tiny', verdict: 'works' },
];

test('commands are counted, forms of the syntax apart', () => {
  assert.deepEqual(countsOf(rows), { all: 6, forms: 1, works: 3, 'needs a step': 1, 'not here': 1, open: 1 });
});

test('the page has each command once with its example, its step or its reason', () => {
  const page = pageOf(rows, () => 'No process runs here. `aec` does.');
  for (const line of ['| `f` | `f here` | `fl~a\\|b` |', '| `pfs` | pf.name | `pf.head d one`, then `pfs head` |', '| `dc` | No process runs here. `aec` does. |', '| `oo` | A server has rights. |', '| `oo` | `oo` |  |', '| `~?` | `afl~?` |  |']) assert.ok(page.includes('\n' + line + '\n'), line);
  assert.ok(page.includes(sentence(rows)) && page.includes('Left out.\n\n`/R`\n'));
});

test('the counts stand between their marks, and a page without them is an error', () => {
  assert.equal(withSentence('a <!-- commands -->old<!-- /commands --> b', rows, 'x'), `a <!-- commands -->${sentence(rows)}<!-- /commands --> b`);
  assert.throws(() => withSentence('nothing', rows, 'x'), /x has no place/);
});
