// feeds changed samples to one reader and keeps those that reach new code. a thread reads them, so that an endless one can be ended.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { Session } from 'node:inspector';
import { join } from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { deflateRawSync } from 'node:zlib';
import { mutate, randomFrom } from './random.mjs';

const MOST = 1 << 22;
const own = new Set([Error, (await import('../dist/toolError.js')).ToolError]);

// what an error says that was not written for a person. nothing for a clear refusal.
export function fault(error) {
  if (!(error instanceof Error)) return 'threw ' + String(error);
  if (!own.has(error.constructor)) return error.stack ?? String(error);
  return /[^ ][.!?]$/.test(error.message) && error.message.length < 6000 ? undefined : 'unclear message: ' + error.message.slice(0, 300) + '\n' + error.stack.split('\n').slice(1, 4).join('\n');
}

function coverage() {
  const session = new Session();
  session.connect();
  const post = (method, params) => {
    let answer;
    session.post(method, params, (error, result) => { if (error) throw error; answer = result; });
    return answer;
  };
  post('Profiler.enable');
  post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  // the places that ran since the last time.
  return () => post('Profiler.takePreciseCoverage').result.filter(({ url }) => /\/mcp\/dist\/|\/fuzz\/bundle/.test(url))
    .flatMap(({ url, functions }) => functions.flatMap(({ functionName, ranges }) => ranges.filter(({ count }) => count)
      .map(({ startOffset, endOffset }) => `${url}:${functionName}:${startOffset}:${endOffset}`)));
}

async function read() {
  const { targets, name, seed, seconds, shared, sizes } = workerData;
  const target = (await import(targets)).targets[name];
  const random = randomFrom(seed);
  const samples = await target.samples();
  const place = new Uint8Array(shared);
  const state = new Int32Array(sizes);
  const reached = coverage();
  const seen = new Set();
  const pool = [];
  const known = new Set();
  let runs = 0, refused = 0;
  const tell = (kind, input, text) => {
    // one for each place that throws.
    const key = /\n +at [^]*?(?=\n|$)/.exec(text)?.[0] ?? text.replace(/\d+/g, '0');
    if (known.has(key)) return;
    known.add(key);
    parentPort.postMessage({ kind, text, input: Uint8Array.from(input) });
  };
  const once = async (input, first) => {
    if (input.length > MOST) return;
    place.set(input);
    Atomics.store(state, 1, input.length);
    Atomics.add(state, 0, 1);
    const before = process.memoryUsage().arrayBuffers;
    try {
      await target.read(input);
      Atomics.store(state, 3, runs);
    } catch (error) {
      refused++;
      const text = fault(error);
      if (text) tell('fault', input, text);
      else if (first) tell('sample', input, `A sample is refused: ${error.message}`);
    }
    const grown = process.memoryUsage().arrayBuffers - before;
    if (grown > (target.memory ?? 600 << 20)) tell('memory', input, `it held ${grown >> 20} MiB`);
    runs++;
  };
  // asking what ran takes longer than most inputs, so several go together, and the ones that reached something are looked for after that.
  const together = async (inputs, first) => {
    for (const input of inputs) await once(input, first);
    const fresh = new Set(reached().filter(place => !seen.has(place)));
    for (const input of inputs) {
      if (!fresh.size) return;
      if (inputs.length > 1) await once(input);
      const found = inputs.length > 1 ? reached().filter(place => fresh.has(place)) : [...fresh];
      if (!found.length) continue;
      pool.push(input);
      for (const place of found) { fresh.delete(place); seen.add(place); }
    }
    // what depends on the order or the time.
    for (const place of fresh) seen.add(place);
  };
  for (const input of samples) await together([input], true);
  if (!pool.length) pool.push(...samples);
  const change = target.change ?? ((random, input, others) => mutate(random, input, others));
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const inputs = [];
    for (let i = 0; i < 10; i++) {
      // the newest ones have the most left to find.
      const from = random.chance(0.5) ? pool[pool.length - 1 - random.few(Math.min(20, pool.length))] : random.pick(pool);
      inputs.push(await change(random, from, pool));
    }
    await together(inputs);
    await new Promise(setImmediate);
  }
  Atomics.store(state, 2, 1);
  parentPort.postMessage({ kind: 'end', runs, refused, places: seen.size, kept: pool.length, pool });
}

export async function fuzz(targets, name, { seconds, seed, out, limit = 20 }) {
  const found = [];
  const total = { name, runs: 0, refused: 0, places: 0, kept: 0, ended: 0, pool: [] };
  const keep = async (kind, text, input) => {
    const file = join(out, `${name.replace(/\W+/g, '-')}-${createHash('sha256').update(input).digest('hex').slice(0, 12)}`);
    await mkdir(out, { recursive: true });
    await writeFile(file, input);
    found.push({ kind, text, file });
    console.log(`${name}: ${kind} with ${file} (${input.length} bytes)\n  ${text.split('\n').slice(0, 7).join('\n  ')}`);
    // the log of another machine is all that stays of it.
    const packed = deflateRawSync(input, { level: 9 });
    if (process.env.CI && packed.length < 12000) console.log('  input ' + packed.toString('base64'));
  };
  const finish = Date.now() + seconds * 1000;
  for (let turn = 0; Date.now() < finish && turn < 20; turn++) {
    const shared = new SharedArrayBuffer(MOST), sizes = new SharedArrayBuffer(16);
    const state = new Int32Array(sizes);
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { targets: String(targets), name, seed: seed + turn * 7919, seconds: Math.max(1, (finish - Date.now()) / 1000), shared, sizes },
      resourceLimits: { maxOldGenerationSizeMb: 1024 },
    });
    let last = -1, since = Date.now(), done = false;
    const work = [];
    const timer = setInterval(() => {
      if (state[0] !== last) { last = state[0]; since = Date.now(); return; }
      if (Date.now() - since < limit * 1000 || !last || state[2]) return;
      done = true;
      clearInterval(timer);
      work.push(keep('endless', `no answer after ${limit} seconds`, Uint8Array.from(new Uint8Array(shared, 0, state[1]))));
      void worker.terminate();
    }, 500);
    worker.on('message', message => {
      if (message.kind !== 'end') return void work.push(keep(message.kind, message.text, message.input));
      done = true;
      total.pool.push(...message.pool);
      for (const key of ['runs', 'refused']) total[key] += message[key];
      for (const key of ['places', 'kept']) total[key] = Math.max(total[key], message[key]);
    });
    worker.on('error', error => {
      if (!done) work.push(keep(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : 'crash', error.stack ?? String(error), Uint8Array.from(new Uint8Array(shared, 0, state[1]))));
      done = true;
    });
    await new Promise(resolve => worker.on('exit', resolve));
    clearInterval(timer);
    await Promise.all(work);
    total.ended++;
  }
  // a sample that is refused is told, but may be right.
  return { ...total, found: found.filter(({ kind }) => kind !== 'sample') };
}

if (!isMainThread && workerData?.targets) await read();
