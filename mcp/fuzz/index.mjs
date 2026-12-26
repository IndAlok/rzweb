// node fuzz/index.mjs [readers|tools|protocol|orders] [--seconds 60] [--seed 1] [--only part of a name] [--out folder] [--again file --only name] [--keep file]
import { availableParallelism } from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { deflateRawSync } from 'node:zlib';

const { positionals: [part = 'readers'], values: { seconds, seed, only, out, again, keep } } = parseArgs({ allowPositionals: true, options: {
  seconds: { type: 'string', default: '60' }, seed: { type: 'string', default: String(Date.now() % 1e6) }, only: { type: 'string', default: '' }, out: { type: 'string', default: 'fuzz-found' }, again: { type: 'string' }, keep: { type: 'string' },
} });
const options = { seconds: Number(seconds), seed: Number(seed), only, out };
console.log(`${part}, seed ${seed}, ${seconds} seconds`);

async function readers() {
  const { fault, fuzz } = await import('./loop.mjs');
  const { targets } = await import('./readers.mjs');
  const names = Object.keys(targets).filter(name => name.includes(only));
  if (!names.length) throw new Error(`Nothing is called ${only}. There are: ${Object.keys(targets).join(', ')}.`);
  if (again) {
    try {
      await targets[names[0]].read(new Uint8Array(await readFile(again)));
      console.log('read');
    } catch (error) {
      console.log(fault(error) ?? 'refused: ' + error.message);
    }
    return 0;
  }
  const results = [];
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), names.length) }, async () => {
    for (let name; (name = names.shift());) results.push(await fuzz(new URL('./readers.mjs', import.meta.url), name, options));
  }));
  for (const { name, runs, refused, places, kept, found } of results) console.log(`${name}: ${runs} inputs, ${refused} refused, ${kept} reached something new, ${places} places of the code, ${found.length} faults`);
  // the shortest ones that reached something new. test/fuzz.test.mjs reads them again.
  if (keep) {
    const short = pool => [...new Set(pool.map(input => deflateRawSync(input, { level: 9 }).toString('base64')))].sort((a, b) => a.length - b.length).filter(({ length }, i) => i < 3 || length < 1200);
    const rows = results.map(({ name, pool }) => { const all = short(pool), step = Math.max(1, all.length / 16); return [name, Array.from({ length: Math.min(16, all.length) }, (_, i) => all[Math.floor(i * step)])]; });
    await writeFile(keep, JSON.stringify(Object.fromEntries(rows.sort(([a], [b]) => a < b ? -1 : 1)), null, 1) + '\n');
  }
  return results.reduce((sum, { found }) => sum + found.length, 0);
}

const parts = { readers, tools: async () => (await import('./tools.mjs')).toolRuns(options), protocol: async () => (await import('./protocol.mjs')).protocolRuns(options), orders: async () => (await import('./orders.mjs')).orderRuns(options) };
if (!parts[part]) throw new Error(`Nothing is called ${part}. There are: ${Object.keys(parts).join(', ')}.`);
process.exitCode = await parts[part]() ? 1 : 0;
