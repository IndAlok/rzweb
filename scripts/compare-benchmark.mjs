// node scripts/compare-benchmark.mjs <before.json> <after.json>
// lists what grew by more than 10 %. exit code 1: something did, 2: the results cannot be compared.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const growth = 0.1;
const enoughRuns = 20;
// below one frame a difference is noise.
const smallest = 16;

const mebibytes = text => Number.parseFloat(text);

export function compare(before, after) {
  const refused = ['schema', 'browser', 'concurrency', 'host']
    .filter(key => before[key] !== after[key])
    .map(key => 'different ' + key);
  const grown = [];
  const few = [];
  let compared = 0;
  const judge = (name, was, is, least) => {
    compared++;
    if (is > was * (1 + growth) && is - was >= least) grown.push({ name, was, is });
  };
  for (const sample of after.samples) {
    const size = sample.sizeMiB;
    const old = before.samples.find(row => row.sizeMiB === size);
    if (!old) continue;
    // the graph of the page has no file of a size.
    if (size && before.referenceFiles[size].sha256 !== after.referenceFiles[size].sha256) {
      refused.push('different file of ' + size + ' MiB');
      continue;
    }
    for (const [measure, now] of Object.entries(sample.stats)) {
      const then = old.stats[measure];
      if (!then) continue;
      const name = (size ? size + ' MiB ' : '') + measure;
      if (Math.min(then.runs, now.runs) < enoughRuns) {
        few.push(name);
        continue;
      }
      for (const value of ['median', 'p95']) judge(name + ' ' + value, then[value], now[value], smallest);
    }
  }
  for (const { step, ...now } of compared ? after.memory ?? [] : []) {
    const then = before.memory?.find(row => row.step === step);
    for (const value of then ? ['peak', 'afterClose'] : [])
      judge(step + ' memory ' + value, mebibytes(then[value]), mebibytes(now[value]), 1);
  }
  if (!compared && !refused.length) refused.push('no measure with ' + enoughRuns + ' runs in both');
  return { refused, grown, few, compared };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [before, after] = process.argv.slice(2, 4).map(path => JSON.parse(readFileSync(path, 'utf8')));
  const { refused, grown, few, compared } = compare(before, after);
  if (few.length) console.log('fewer than ' + enoughRuns + ' runs, not compared: ' + few.join(', '));
  for (const reason of refused) console.log('not comparable: ' + reason);
  if (!refused.length) {
    for (const { name, was, is } of grown) console.log(`${name}: ${was} → ${is} (+${Math.round((is / was - 1) * 100)} %)`);
    console.log(`${grown.length} of ${compared} values grew by more than ${growth * 100} %`);
  }
  process.exitCode = refused.length ? 2 : grown.length ? 1 : 0;
}
