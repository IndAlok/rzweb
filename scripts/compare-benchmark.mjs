// node scripts/compare-benchmark.mjs <before.json> <after.json> [<before.json> <after.json> of another round…]
// lists what grew by more than 10 %, in every round. exit code 1: something did, 2: the results cannot be compared.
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
      // more functions are no loss.
      if (!then || measure === 'functions') continue;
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

// what one round shows alone is noise.
export function compareRounds(pairs) {
  const rounds = pairs.map(([before, after]) => compare(before, after));
  const all = key => [...new Set(rounds.flatMap(round => round[key]))];
  const [first, ...others] = rounds;
  const everywhere = first.grown.filter(({ name }) => others.every(({ grown }) => grown.some(row => row.name === name)));
  const names = new Set(everywhere.map(row => row.name));
  return {
    refused: all('refused'), few: all('few'), compared: Math.min(...rounds.map(round => round.compared)), grown: everywhere,
    once: [...new Set(rounds.flatMap(({ grown }) => grown.map(row => row.name)))].filter(name => !names.has(name)),
  };
}

// what a table of these numbers has to name.
export function belongsTo({ day, build, host, concurrency, browser, samples }) {
  const runs = [...new Set(samples.flatMap(({ stats }) => Object.values(stats).map(row => row.runs)))].sort((a, b) => a - b);
  if (!build) return 'the result does not say which build it belongs to';
  const [[file, digest]] = Object.entries(build.engine);
  return [`rizin ${build.version}, ${file} ${digest.slice(0, 8)}`, build.commit ? 'page ' + build.commit : 'page with the digest ' + build.page.slice(0, 8),
    `${host}, ${concurrency} threads`, browser, runs.join(' or ') + ' runs', day].join('; ');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = process.argv.slice(2).map(path => JSON.parse(readFileSync(path, 'utf8')));
  const pairs = [];
  for (let k = 0; k < results.length; k += 2) pairs.push(results.slice(k, k + 2));
  if (!pairs.length || results.length % 2) throw new Error('Give a result before and one after for each round.');
  const { refused, grown, once, few, compared } = compareRounds(pairs);
  results.forEach((result, i) => console.log((i % 2 ? 'after: ' : 'before: ') + belongsTo(result)));
  if (few.length) console.log('fewer than ' + enoughRuns + ' runs, not compared: ' + few.join(', '));
  for (const reason of refused) console.log('not comparable: ' + reason);
  if (!refused.length) {
    if (once.length) console.log('grew in one round only: ' + once.join(', '));
    for (const { name, was, is } of grown) console.log(`${name}: ${was} → ${is} (+${Math.round((is / was - 1) * 100)} %)`);
    console.log(`${grown.length} of ${compared} values grew by more than ${growth * 100} %` + (pairs.length > 1 ? ` in all ${pairs.length} rounds` : ''));
  }
  process.exitCode = refused.length ? 2 : grown.length ? 1 : 0;
}
