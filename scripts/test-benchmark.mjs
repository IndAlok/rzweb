// Measure the production worker and reject incorrect endpoint data on every run.
const log = text => fetch('/log?' + encodeURIComponent(text));
const requestLimit = 600000;
const now = () => performance.now();

function boot(url, notify, runtime) {
  const worker = new Worker(url);
  const requests = new Map();
  const events = [];
  let nextId = 0;
  let failed;
  let loaded;
  let ready;
  let failReady;
  const initial = new Promise((resolve, reject) => { ready = resolve; failReady = reject; });
  function stop(error) {
    if (failed) return;
    failed = error;
    failReady(error);
    for (const { reject, timer } of requests.values()) {
      clearTimeout(timer);
      reject(error);
    }
    requests.clear();
    worker.terminate();
  }
  const timer = setTimeout(() => stop(new Error('Benchmark worker initialization timed out')), requestLimit);
  worker.addEventListener('error', event => stop(new Error(event.message)));
  worker.addEventListener('messageerror', () => stop(new Error('Invalid worker reply.')));
  worker.addEventListener('message', ({ data }) => {
    if (data.event === 'ready') {
      clearTimeout(timer);
      ready();
    }
    if (data.event === 'runtime') loaded = data.runtime;
    if (data.event === 'job') {
      events.push([data.job.phase, now()]);
      notify?.(data.job);
    }
    if (data.event === 'progress' && data.phase === 'error') stop(new Error(data.message));
    const request = requests.get(data.id);
    if (!request) return;
    requests.delete(data.id);
    clearTimeout(request.timer);
    if (data.ok) request.resolve(data);
    else request.reject(new Error(data.error));
  });
  worker.postMessage({ control: 'init', runtime });
  return {
    initial,
    events,
    get runtime() { return loaded; },
    ask(method, args = {}) {
      if (failed) return Promise.reject(failed);
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        requests.set(id, {
          resolve, reject,
          timer: setTimeout(() => stop(new Error(method + ' timed out')), requestLimit),
        });
        worker.postMessage({ method, id, ...args });
      });
    },
    close() {
      clearTimeout(timer);
      worker.terminate();
      if (requests.size) stop(new Error('Worker stopped with pending requests'));
    },
  };
}

async function measure(task) {
  const start = now();
  const value = await task();
  return { duration: now() - start, value };
}

function validateFileSlice(result, expected) {
  const bytes = Array.from(result.result.bytes ?? []);
  if (bytes.length !== expected.length || bytes.some((byte, i) => byte !== expected[i])) {
    throw new Error('Native and browser file bytes differ.');
  }
}

function stats(rows) {
  const result = {};
  for (const name of Object.keys(rows[0])) {
    const values = rows.map(row => row[name]).filter(Number.isFinite).sort((a, b) => a - b);
    if (!values.length) continue;
    const center = (values.length - 1) / 2;
    result[name] = {
      runs: values.length,
      median: +(0.5 * (values[Math.floor(center)] + values[Math.ceil(center)])).toFixed(2),
      p95: +values[Math.ceil(values.length * 0.95) - 1].toFixed(2),
      max: +values[values.length - 1].toFixed(2),
    };
  }
  return result;
}

try {
  const starting = now();
  await navigator.serviceWorker.ready;
  while (!navigator.serviceWorker.controller) await new Promise(resolve => setTimeout(resolve, 40));
  const cacheName = (await caches.keys()).find(key => key.startsWith('rzweb-offline-'));
  if (!cacheName) throw new Error('No verified offline cache.');
  const assets = await (await caches.open(cacheName)).keys();
  const url = assets.find(entry => /\/rizin\.worker-[^/]+\.js$/.test(new URL(entry.url).pathname))?.url;
  if (!url) throw new Error('No packaged Rizin worker.');
  const inputs = await (await fetch('/benchmark/inputs')).json();
  const measurements = { schema: 1, browser: navigator.userAgent, concurrency: navigator.hardwareConcurrency,
    initialInstallMs: +(now() - starting).toFixed(2), samples: [] };
  // the first engine of a new profile is cold. every later one starts from cached files, or like the engine of
  // a second tab from what another one loaded.
  const startEngine = async runtime => {
    const started = now();
    const core = boot(url, undefined, runtime);
    await core.initial.catch(error => { core.close(); throw error; });
    const duration = now() - started;
    if (measurements.coldStartMs) return { core, warmStart: duration };
    measurements.coldStartMs = +duration.toFixed(2);
    return { core };
  };
  for (const [size, expected] of Object.entries(inputs)) {
    const binary = await (await fetch('/benchmark/' + size)).arrayBuffer();
    const openFile = (engine, extra) => measure(() => engine.ask('open', {
      file: { name: 'fixture-' + size, data: new Uint8Array(binary) },
      config: { deferAnalysis: true, noAnalysis: true, enableCache: false, analysisDepth: 3 },
      ...extra,
    }));
    const rows = [];
    for (let run = 0; run < globalThis.benchmarkRuns; run++) {
      const label = size + ' MiB run ' + (run + 1);
      const sampled = run === 0 || run + 1 === globalThis.benchmarkRuns;
      if (sampled) await log('benchmark memory before ' + label);
      const start = now();
      const { core, warmStart } = await startEngine();
      let row;
      let project;
      try {
        const opened = await openFile(core);
        if (opened.value.state.imageSize !== binary.byteLength) throw new Error('Wrong working image size.');
        const first = await measure(() => core.ask('readFileSlice', { offset: 0, length: 16 }));
        const last = await measure(() => core.ask('readFileSlice', { offset: binary.byteLength - 16, length: 16 }));
        validateFileSlice(first.value, expected.first);
        validateFileSlice(last.value, expected.last);
        const selection = opened.value.state.currentAddress;
        const disasm = await measure(() => core.ask('getFunctionDetails', { address: selection, linear: true }));
        if (!disasm.value.result.detail.disasm?.length) throw new Error('No first instruction page.');
        const stages = await measure(() => core.ask('startAnalysis'));
        if (stages.value.result.job?.phase !== 'idle') throw new Error(stages.value.result.job?.message || 'Analysis failed.');
        const [basic, full, deep, completed] = ['aa', 'aaa', 'aaaa', 'idle']
          .map(phase => core.events.find(event => event[0] === phase)?.[1]);
        const lastRows = await measure(() => core.ask('listFunctions', { query: 'work', offset: expected.functions - 1, limit: 50 }));
        const functions = lastRows.value.result.total;
        if (functions !== expected.functions) throw new Error('Found ' + functions + ' of ' + expected.functions + ' functions.');
        const seek = await measure(() => core.ask('getFunctionDetails', { address: lastRows.value.result.items[0].address }));
        if (!seek.value.result.detail.disasm?.ops.length) throw new Error('The last function has no instructions.');
        const snap = await measure(() => core.ask('exportProject', { format: 'raw' }));
        if (!snap.value.result.data?.length) throw new Error('Missing native checkpoint.');
        const bundle = await measure(() => core.ask('exportProject', { format: 'bundle' }));
        if (bundle.value.result.data.length <= binary.byteLength) throw new Error('Missing binary in bundle.');
        const shutdown = await measure(() => core.ask('close'));
        project = snap.value.result.data;
        row = { warmStart, open: opened.duration, firstBytes: first.duration,
          lastBytes: last.duration, page: disasm.duration, analysis: stages.duration,
          basicStage: full - basic, fullStage: deep - full, deepStageAndRefresh: completed - deep,
          functions, lastRows: lastRows.duration, seek: seek.duration,
          checkpoint: snap.duration, checkpointBytes: project.length, bundle: bundle.duration,
          bundleBytes: bundle.value.result.data.length, close: shutdown.duration };
      } finally {
        core.close();
      }
      const again = await startEngine(core.runtime);
      try {
        const reopened = await openFile(again.core, { restoreProjectData: project });
        const { total } = (await again.core.ask('listFunctions', { query: 'work', limit: 1 })).result;
        if (total !== row.functions) throw new Error('The reopened project has ' + total + ' of ' + row.functions + ' functions.');
        rows.push({ ...row, tabStart: again.warmStart, reopen: reopened.duration, total: now() - start });
        await again.core.ask('close');
      } finally {
        again.core.close();
      }
      if (sampled) {
        await new Promise(resolve => setTimeout(resolve, 3000));
        await log('benchmark memory after ' + label);
      }
      if ((run + 1) % 5 === 0) await log('completed ' + (run + 1) + ' runs at ' + size + ' MiB');
    }
    const summary = { sizeMiB: Number(size), bytes: binary.byteLength, stats: stats(rows) };
    measurements.samples.push(summary);
    await log('benchmark summary ' + JSON.stringify(summary));
  }

  let request;
  let cancelSent;
  let cancelAnswered;
  const cancel = boot(url, job => {
    if (job.phase !== 'aa' || request) return;
    cancelSent = now();
    request = cancel.ask('cancelAnalysis', { jobId: job.id }).then(() => { cancelAnswered = now(); });
  });
  try {
    await cancel.initial;
    const bytes = await (await fetch('/benchmark/1')).arrayBuffer();
    await cancel.ask('open', {
      file: { name: 'cancel-fixture', data: new Uint8Array(bytes) },
      config: { deferAnalysis: true, noAnalysis: true, enableCache: false, analysisDepth: 3 },
    });
    const done = await cancel.ask('startAnalysis');
    await request;
    const cancelled = cancel.events.find(row => row[0] === 'cancelled')?.[1];
    if (!request || !cancelled || done.result.job?.phase !== 'cancelled' ||
        cancel.events.some(row => row[0] === 'aaa' || row[0] === 'aaaa')) throw new Error('Cancellation crossed a stage boundary.');
    measurements.cancelAnsweredMs = +(cancelAnswered - cancelSent).toFixed(2);
    measurements.cancelStoppedMs = +(cancelled - cancelSent).toFixed(2);
    await cancel.ask('close');
  } finally {
    cancel.close();
  }
  await log('PASS ' + JSON.stringify(measurements));
} catch (error) {
  await log('FAIL ' + error);
}
