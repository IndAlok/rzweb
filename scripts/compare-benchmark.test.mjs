import assert from 'node:assert/strict';
import test from 'node:test';
import { belongsTo, compare, compareRounds } from './compare-benchmark.mjs';

const result = ({ open = 1000, p95 = 1200, runs = 20, peak = 400, ...rest } = {}) => ({
  schema: 1, browser: 'one', concurrency: 4, host: 'here',
  referenceFiles: { 1: { sha256: 'a' } },
  samples: [{ sizeMiB: 1, stats: { open: { runs, median: open, p95 } } }],
  memory: [{ step: '1 MiB run 1', peak: peak + '.0 MiB PSS across 7 processes', afterClose: '200.0 MiB PSS across 7 processes' }],
  ...rest,
});

test('a growth of 9 % passes, 11 % is listed', () => {
  assert.deepEqual(compare(result(), result({ open: 1090, p95: 1308, peak: 436 })).grown, []);
  assert.deepEqual(compare(result(), result({ open: 1110, p95: 1332, peak: 444 })).grown.map(row => row.name),
    ['1 MiB open median', '1 MiB open p95', '1 MiB run 1 memory peak']);
});

test('a difference below one frame is not a regression', () => {
  assert.deepEqual(compare(result({ open: 5, p95: 8 }), result({ open: 15, p95: 20 })).grown, []);
});

test('results that cannot be compared are refused', () => {
  for (const other of [{ browser: 'two' }, { host: 'there' }, { concurrency: 8 }, { runs: 19 }, { referenceFiles: { 1: { sha256: 'b' } } }])
    assert.equal(compare(result(), result(other)).refused.length, 1, JSON.stringify(other));
  assert.deepEqual(compare(result(), result({ runs: 5 })).few, ['1 MiB open']);
});

test('only what grew in every round is listed', () => {
  const slow = [result(), result({ open: 1200, p95: 1200 })];
  const calm = [result(), result({ p95: 1500 })];
  assert.deepEqual(compareRounds([slow, slow]).grown.map(row => row.name), ['1 MiB open median']);
  const { grown, once } = compareRounds([slow, calm]);
  assert.deepEqual(grown, []);
  assert.deepEqual(once, ['1 MiB open median', '1 MiB open p95']);
});

test('more functions are not slower', () => {
  const found = median => ({ ...result(), samples: [{ sizeMiB: 1, stats: { functions: { runs: 20, median, p95: median }, open: result().samples[0].stats.open } }] });
  assert.deepEqual(compare(found(300), found(600)).grown, []);
});

test('the frames of a graph are compared without a file', () => {
  const page = median => ({ ...result(), memory: [], samples: [{ blocks: 3001, stats: { 'dragGraph whole frame': { runs: 80, median, p95: 60 } } }] });
  assert.deepEqual(compare(page(17), page(40)).grown, [{ name: 'dragGraph whole frame median', was: 17, is: 40 }]);
});

test('a result names build, machine, browser, runs and day', () => {
  const day = '2026-12-26';
  const build = { commit: 'c'.repeat(40), version: '0.10.0', page: 'd'.repeat(64), engine: { 'manifest.json': 'f'.repeat(64) } };
  assert.equal(belongsTo(result({ day, build })), `rizin 0.10.0, manifest.json ffffffff; page ${'c'.repeat(40)}; here, 4 threads; one; 20 runs; 2026-12-26`);
  assert.match(belongsTo(result({ day, build: { ...build, commit: null } })), /; page with the digest dddddddd; /);
  assert.match(belongsTo(result()), /does not say which build/);
});
