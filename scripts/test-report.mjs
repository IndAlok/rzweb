// writes a small comparison report for an engine that was built without one, so the suites can look at it.
// node scripts/test-report.mjs <engine folder> <file>. what it says is made up: never for a build that somebody gets.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [folder, file] = process.argv.slice(2);
const raw = await readFile(join(folder, 'manifest.json'));
const { version, source, variant, databases = [], sessionAbi } = JSON.parse(raw);
const build = createHash('sha256').update(raw).digest('hex');
const item = (family, status, reason) => ({ family, interface: 'session', owner: 'rzweb', status, reason });
const verified = family => ({
  ...item(family, 'verified', 'Made for the tests'), lastPassingBuild: build, checks: [{ suite: 'smoke', fixture: 'tiny', status: 'equal' }],
});
const items = {
  ...Object.fromEntries(databases.map(name => ['data/' + name, verified('data')])),
  ...Object.fromEntries((sessionAbi?.functions ?? []).map(name => ['abi/' + name, verified('abi')])),
  'command/afn': verified('command'),
  'command/afl': item('command', 'partial', 'Made for the tests: one row differs'),
  'command/%r': item('command', 'unverified', 'Made for the tests: no sample'),
  'command/VV': item('command', 'unsupported', 'Made for the tests: needs a terminal'),
};
const coverage = {};
for (const { interface: place, family, status } of Object.values(items)) {
  const row = coverage[`${place}/${family}`] ??= { verified: 0, partial: 0, unverified: 0, unsupported: 0, regression: 0, applicable: 0 };
  row[status]++;
  if (status !== 'unsupported') row.applicable++;
}
await writeFile(file, JSON.stringify({ schema: 1, version, source, build, variant, items, coverage, fixtures: { tiny: createHash('sha256').update('tiny').digest('hex') } }));
