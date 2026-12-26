// measures the built worker and refuses wrong results in every run.
const log = text => fetch('/log?' + encodeURIComponent(text));
const requestLimit = 600000;
const now = () => performance.now();
// the site of 0.9.1 has no offline copy, names less in its answers and takes addresses as numbers.
const published = globalThis.publishedWorker;
const address = text => published ? Number(text) : text;
const addressOf = row => published ? row.addr : row.address;

let kept;
function boot(url, notify, runtime = kept) {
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
    if (data.event === 'runtime') { loaded = data.runtime; if (!published) kept = loaded; }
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

async function offlineWorker() {
  await navigator.serviceWorker.ready;
  while (!navigator.serviceWorker.controller) await new Promise(resolve => setTimeout(resolve, 40));
  const cacheName = (await caches.keys()).find(key => key.startsWith('rzweb-offline-'));
  if (!cacheName) throw new Error('No verified offline cache.');
  const assets = await (await caches.open(cacheName)).keys();
  const url = assets.find(entry => /\/rizin\.worker-[^/]+\.js$/.test(new URL(entry.url).pathname))?.url;
  if (!url) throw new Error('No packaged Rizin worker.');
  return url;
}

// a fresh page in a frame, until it takes a file.
async function pageStart() {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%';
  frame.src = location.href;
  const { duration } = await measure(async () => {
    document.body.append(frame);
    while (!frame.contentDocument?.querySelector('input[type=file]')) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  });
  frame.remove();
  return duration;
}

// the project of a bundle of 0.9.1: magic, version, then name, program and project with their lengths.
function projectIn(bundle) {
  const view = new DataView(bundle.buffer, bundle.byteOffset, bundle.byteLength);
  let offset = 9;
  for (let part = 0; part < 2; part++) offset += 4 + view.getUint32(offset, true);
  return bundle.slice(offset + 4);
}

// how long the answer to a cancel takes, and the analysis after it.
async function cancelled(url, name, bytes) {
  let request;
  let sent;
  let answered;
  const core = boot(url, job => {
    if (job.phase !== 'aa' || request) return;
    sent = now();
    request = core.ask('cancelAnalysis', { jobId: job.id }).then(() => { answered = now(); });
  });
  try {
    await core.initial;
    await core.ask('open', {
      file: { name, data: new Uint8Array(bytes) },
      config: { deferAnalysis: true, noAnalysis: true, enableCache: false, analysisDepth: 3 },
    });
    const done = await core.ask('startAnalysis');
    const ended = now();
    await request;
    // 0.9.1 reads the request only after the last stage.
    if (!request || !published && (done.result.job?.phase !== 'cancelled' ||
        core.events.some(row => row[0] === 'aaa' || row[0] === 'aaaa'))) throw new Error('Cancellation crossed a stage boundary.');
    await core.ask('close');
    return { cancelAnswered: answered - sent, cancelStopped: ended - sent };
  } finally {
    core.close();
  }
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
  const url = published ?? await offlineWorker();
  const inputs = await (await fetch('/benchmark/inputs')).json();
  const measurements = { schema: 1, browser: navigator.userAgent, concurrency: navigator.hardwareConcurrency,
    initialInstallMs: +(now() - starting).toFixed(2), samples: [] };
  // the first engine of a new profile is cold. every later one starts from cached files, or like the engine of
  // a second tab from what another one loaded.
  const startEngine = async runtime => {
    const started = now();
    const core = boot(url, undefined, runtime);
    await core.initial.catch(error => { core.close(); throw error; });
    return { core, warmStart: now() - started };
  };
  const rest = () => new Promise(resolve => setTimeout(resolve, 3000));
  const garbage = async () => { for (let k = 0; k < 40; k++) { new Uint8Array(5e7).fill(k); await new Promise(resolve => setTimeout(resolve, 50)); } await rest(); };
  await rest(); await log('memory now page ');
  await pageStart(); await rest(); await log('memory now frame ');
  const cold = await startEngine();
  await rest(); await log('memory now engine ');
  cold.core.close();
  await rest(); await log('memory now closed ');
  await garbage(); await log('memory now collected ');
  measurements.coldStartMs = +cold.warmStart.toFixed(2);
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
      // browsers go on compiling the engine of the run before.
      if (run) await new Promise(resolve => setTimeout(resolve, 2000));
      const started = await pageStart();
      const start = now();
      const { core, warmStart } = await startEngine();
      let row;
      let project;
      try {
        const opened = await openFile(core);
        if (!published && opened.value.state.imageSize !== binary.byteLength) throw new Error('Wrong working image size.');
        const first = await measure(() => core.ask('readFileSlice', { offset: 0, length: 16 }));
        const last = await measure(() => core.ask('readFileSlice', { offset: binary.byteLength - 16, length: 16 }));
        validateFileSlice(first.value, expected.first);
        validateFileSlice(last.value, expected.last);
        const selection = opened.value.state.currentAddress;
        const disasm = await measure(() => core.ask('getFunctionDetails', { address: address(selection), linear: true }));
        // 0.9.1 has no instructions before the analysis.
        const listed = !!disasm.value.result.detail.disasm?.length;
        if (!published && !listed) throw new Error('No first instruction page.');
        const stages = await measure(() => core.ask('startAnalysis'));
        if (stages.value.result.job?.phase !== 'idle') throw new Error(stages.value.result.job?.message || 'Analysis failed.');
        const [basic, full, deep, completed] = ['aa', 'aaa', 'aaaa', 'idle']
          .map(phase => core.events.find(event => event[0] === phase)?.[1]);
        const lastRows = await measure(() => core.ask('listFunctions', { query: 'work', offset: expected.functions - 1, limit: 50 }));
        const functions = lastRows.value.result.total;
        if (functions !== expected.functions) throw new Error('Found ' + functions + ' of ' + expected.functions + ' functions.');
        const seek = await measure(() => core.ask('getFunctionDetails', { address: addressOf(lastRows.value.result.items[0]) }));
        if (!seek.value.result.detail.disasm?.ops.length) throw new Error('The last function has no instructions.');
        const search = await measure(() => core.ask('searchFileBytes', { needle: new Uint8Array(expected.last), caseInsensitive: false }));
        if (search.value.result.matches.at(-1) !== binary.byteLength - 16) throw new Error('The search missed the end of the file.');
        const comment = await measure(() => core.ask('executeCommand', { command: 'CCu a note @ ' + addressOf(lastRows.value.result.items[0]) }));
        const snap = published ? undefined : await measure(() => core.ask('exportProject', { format: 'raw' }));
        if (snap && !snap.value.result.data?.length) throw new Error('Missing native checkpoint.');
        const bundle = await measure(() => core.ask('exportProject', { format: 'bundle' }));
        if (bundle.value.result.data.length <= binary.byteLength) throw new Error('Missing binary in bundle.');
        await core.ask('setWriteMode', { enable: true });
        const patch = await measure(() => core.ask('patchFile', { offset: binary.byteLength - 16, hex: 'c3' }));
        const patched = await core.ask('readFileSlice', { offset: binary.byteLength - 16, length: 16 });
        validateFileSlice(patched, [0xc3, ...expected.last.slice(1)]);
        // until the browser could write it. 0.9.1 answers with bytes, which its page puts into a blob.
        const exported = await measure(async () => new Blob([(await core.ask('exportBinary')).result.data]).arrayBuffer());
        if (exported.value.byteLength !== binary.byteLength) throw new Error('The exported program has another size.');
        const shutdown = await measure(() => core.ask('close'));
        project = snap ? snap.value.result.data : projectIn(bundle.value.result.data);
        row = { pageStart: started, warmStart, open: opened.duration, firstBytes: first.duration,
          lastBytes: last.duration, page: listed ? disasm.duration : undefined, analysis: stages.duration,
          basicStage: full - basic, fullStage: deep - full, deepStageAndRefresh: completed - deep,
          functions, lastRows: lastRows.duration, seek: seek.duration,
          search: search.duration, comment: comment.duration, patch: patch.duration, exportFile: exported.duration,
          checkpoint: snap?.duration, checkpointBytes: project.length, bundle: bundle.duration,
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
      Object.assign(rows.at(-1), await cancelled(url, 'cancel-' + size, binary));
      if (sampled) {
        await new Promise(resolve => setTimeout(resolve, 3000));
        await log('benchmark memory after ' + label);
        await garbage(); await log('memory now collected after ' + label);
      }
      if ((run + 1) % 5 === 0) await log('completed ' + (run + 1) + ' runs at ' + size + ' MiB');
    }
    const summary = { sizeMiB: Number(size), bytes: binary.byteLength, stats: stats(rows) };
    measurements.samples.push(summary);
    await log('benchmark summary ' + JSON.stringify(summary));
  }
  await log('PASS ' + JSON.stringify(measurements));
} catch (error) {
  await log('FAIL ' + error);
}
