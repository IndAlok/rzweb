import { expect, it } from 'vitest';
// @ts-expect-error a plain script
import { clientItem, count, resultsOf, testsOf } from '../../../scripts/inventory.mjs';

const tests = testsOf(`
test('it\\'s renamed', async () => { await call('rename_function', {}); });
check('the strings', async () => { await view('Strings'); });
test('left out', () => call('disasm'));
test('answers ' + flags, () => { if (/a/.test('b')) call('xrefs'); });`);

it('takes an item as verified only when a test that uses it passed', () => {
  const item = (log: string, name: string) =>
    clientItem({ family: 'tools', interface: 'mcp' }, 'mcp', new RegExp(name), tests, resultsOf(log, tests), 'build');
  const log = "ok 1 - it's renamed\nok the strings (12 ms)\nok 3 - left out # SKIP";
  expect(item(log, 'rename_function')).toMatchObject({
    status: 'verified', owner: 'rzweb', lastPassingBuild: 'build', checks: [{ assertion: "it's renamed", status: 'equal' }],
  });
  expect(item(log, 'disasm')).toMatchObject({ status: 'unverified', review: '0.10.0' });
  expect(item(log, 'disasm')).not.toHaveProperty('checks');
  expect(item('not ok the strings: no row\nok the strings (3 ms)', 'Strings')).toMatchObject({ status: 'regression', reason: '1 of 1 tests that use it failed' });
  expect(item('not ok the strings (1.5 s): no row, line 3', 'Strings')).toMatchObject({ status: 'regression' });
  expect(item('ok the strings (1.5 s)\nok 4 - answers by default', 'xrefs')).toMatchObject({ status: 'verified', checks: [{ assertion: 'answers ' }] });
  expect(count({ a: item(log, 'Strings'), b: item(log, 'disasm') })).toEqual({
    'mcp/tools': { verified: 1, unverified: 1, partial: 0, unsupported: 0, regression: 0, applicable: 2 },
  });
});
