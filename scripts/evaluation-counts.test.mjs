import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { moduleOf, sumsOf, tableOf, withTable } from './evaluation-counts.mjs';

const part = (target, part, right, stops = 0, bare = []) => ({ target, part, forms: right + stops + 1, names: 1, right, stops, unproven: 1, wrong: 0, faults: 0, cases: 9, bare, modelled: ['mov'] });

test('the parts of a target are added up, and one that is missing or there twice is no result', () => {
  const sums = sumsOf([part('x86-64', '2/2', 5, 0, ['aesenc', 'mov']), part('thumb', '1/1', 3), part('x86-64', '1/2', 7, 2, ['aesenc', 'rdrand'])]);
  assert.deepEqual(sums, {
    thumb: { against: 'QEMU', forms: 4, right: 3, stops: 0, unproven: 1, wrong: 0, without: 0 }, 'x86-64': { against: 'a processor', forms: 16, right: 12, stops: 2, unproven: 2, wrong: 0, without: 2 },
  });
  assert.match(tableOf(sums), /\| x86-64 \| a processor \| 16 \| 12 \| 2 \| 2 \| 2 \|\n$/);
  assert.throws(() => sumsOf([part('thumb', '1/2', 3)]), /thumb has 1 of 2 parts/);
  assert.throws(() => sumsOf([part('thumb', '1/1', 3), part('thumb', '1/1', 3)]), /there twice/);
});

test('the support page and the counts that the evaluation names are the same', async () => {
  const [page, code] = await Promise.all(['../docs/support.md', '../mcp/src/evaluatedForms.ts'].map(path => readFile(new URL(path, import.meta.url), 'utf8')));
  const rows = [...code.matchAll(/'([^']+)': \{ against: '([^']+)', forms: (\d+), right: (\d+), stops: (\d+), unproven: (\d+), without: (\d+) \}/g)];
  const sums = Object.fromEntries(rows.map(([, target, against, ...counts]) => [target, { against, ...Object.fromEntries(['forms', 'right', 'stops', 'unproven', 'without'].map((key, i) => [key, Number(counts[i])])) }]));
  assert.deepEqual(rows.map(([, target]) => target), ['6502', 'aarch64', 'arm', 'mips-32-be', 'mips-32-le', 'mips-32r6-be', 'mips-64-be', 'mips-64-le', 'mips-64r6-be', 'msp430',
    'ppc-32-be', 'ppc-64-be', 'ppc-64-le', 'riscv-32', 'riscv-64', 'thumb', 'thumb-it', 'x86-32', 'x86-64']);
  assert.equal(moduleOf(sums), code);
  assert.equal(withTable(page, tableOf(sums)), page);
});
