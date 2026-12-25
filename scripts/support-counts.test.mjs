import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { countsOf, withCounts } from './support-counts.mjs';

const row = (verified, partial = 0) => ({ verified, partial, unverified: 1, unsupported: 0, regression: 0, applicable: verified + partial + 1 });
const report = { variant: 'stock', build: 'ab'.repeat(32), coverage: { 'session/command.a': row(3, 2), 'session/command.p': row(4), 'session/setting': row(5), 'session/abi': row(6) } };

test('the table of the support page gets the counts of the report, and nothing else changes', async () => {
  const page = await readFile(new URL('../docs/support.md', import.meta.url), 'utf8');
  const table = countsOf([report]);
  assert.match(table, /\| stock, `abababab` \| commands \| 7 \| 2 \| 2 \| 0 \|\n\| stock, `abababab` \| settings \| 5 \| 0 \| 1 \| 0 \|/);
  assert.match(table, /\| all \| 18 \| 2 \| 4 \| 0 \|\n$/);
  const next = withCounts(page, table);
  assert.equal(next.split(table).length, 2);
  assert.equal(next.replace(table, ''), withCounts(page, ''));
  assert.throws(() => withCounts('# no table\n', table), /has no table/);
});
