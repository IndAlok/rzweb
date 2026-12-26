import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';

type Workflow = { jobs: Record<string, { uses?: string; with?: { commit?: string }; steps?: { id?: string; run?: string }[] }> };
const { load } = createRequire(import.meta.url)('js-yaml') as { load: (text: string) => Workflow };
const folder = '.github/workflows/';
const read = (name: string) => load(readFileSync(folder + name, 'utf8'));

// github shows a file that it cannot read only once somebody starts it.
it.each(readdirSync(folder))('%s can be read and names the engine of the suites', name => {
  const { jobs } = read(name);
  expect(Object.keys(jobs)).not.toHaveLength(0);
  const pin = jobs.pin?.steps?.find(({ id }) => id === 'pin')?.run;
  if (!pin) return;
  const said = execFileSync('bash', ['-c', pin.replace('>> "$GITHUB_OUTPUT"', '')], { encoding: 'utf8' });
  expect(said.trim()).toBe('commit=' + read('suites.yml').jobs.engine.with?.commit);
});
