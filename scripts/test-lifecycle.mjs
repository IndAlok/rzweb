// loaded by the test server in a throwaway profile, never shipped.
import { answerQuestions } from '/suite/frame-kit.mjs';

const live = new Map();
const kept = [];
const failures = [];
let created = 0;
let peak = 0;
let requests = 0;
let rejectNext = false;
const log = message => fetch('/log?' + encodeURIComponent(message));
const find = selector => document.querySelector(selector);
const button = label => [...document.querySelectorAll('button')].find(b => (b.textContent.trim() || b.getAttribute('aria-label')) === label);
const address = () => find('[aria-label="Go to virtual address"]:enabled');
const tab = name => [...document.querySelectorAll('button[aria-pressed][title]')].find(node => node.title.split('\n')[0] === name);
const active = name => tab(name)?.getAttribute('aria-pressed') === 'true' && address();

async function waitFor(check, step) {
  const deadline = performance.now() + 90000;
  while (performance.now() < deadline) {
    if (failures.length) throw Error(failures.join(', '));
    const value = check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw Error(step + ' timeout ' + document.body.innerText.slice(0, 340));
}

window.addEventListener('unhandledrejection', event => failures.push(String(event.reason)));
window.confirm = message => message.startsWith('Close private tab');
answerQuestions();
window.Worker = class extends Worker {
  constructor(url, options) {
    super(url, options);
    if (!String(url).includes('rizin.worker-') || options?.name === 'preview') return;
    created++;
    const pending = new Set();
    live.set(this, pending);
    peak = Math.max(peak, live.size);
    this.addEventListener('message', ({data}) => {
      if (data.id != null && !pending.delete(data.id)) failures.push('unexpected reply ' + data.id);
    });
  }
  postMessage(message, ...args) {
    if (live.has(this) && message.control === 'init' && rejectNext) {
      rejectNext = false;
      queueMicrotask(() => this.dispatchEvent(new Event('messageerror')));
      return;
    }
    if (live.has(this) && message.method) {
      requests++;
      live.get(this).add(message.id);
    }
    return super.postMessage(message, ...args);
  }
  terminate() {
    if (live.get(this)?.size) failures.push('pending requests on termination');
    // a deliberate leak only memory can show. firefox ends an unreferenced worker.
    if (live.delete(this) && globalThis.keepsWorkers) { kept.push(this); return; }
    super.terminate();
  }
};

try {
  const input = await waitFor(() => find('[aria-label="File upload"]'), 'file picker');
  await navigator.serviceWorker.ready;
  await waitFor(() => navigator.serviceWorker.controller, 'service worker');
  await log('cached lifecycle fixtures');
  find('input[type=checkbox]').click();
  await waitFor(() => document.body.innerText.includes('stay in memory'), 'private mode');
  const sample = await (await fetch('/tiny')).blob();
  function upload(target, name) {
    const files = new DataTransfer();
    files.items.add(new File([sample], name));
    target.files = files.files;
    target.dispatchEvent(new Event('change', { bubbles: true }));
  }
  upload(input, 'anchor');
  await waitFor(() => document.body.innerText.includes('ELF, x86-64, 64-bit'), 'preview');
  rejectNext = true;
  (await waitFor(() => button('Analyze'), 'analyze')).click();
  const retry = await waitFor(() => button('Retry opening'), 'failed load');
  // webkit asks the worker to end before terminating it.
  await waitFor(() => live.size === 0, 'the end of the failed worker');
  if (rejectNext) throw Error('failed worker still active');
  const coldStart = performance.now();
  retry.click();
  await waitFor(() => active('anchor'), 'recovered');
  const firstOpenMs = Math.round(performance.now() - coldStart);
  await log('recovered failed worker OK');

  const cycles = Number(globalThis.lifecycleCycles);
  if (!Number.isSafeInteger(cycles) || cycles < 1) throw Error('invalid cycle count');
  const timings = [], switches = [], closes = [];
  for (let i = 0; i < cycles; i++) {
    const name = 'cycle-' + i;
    const start = performance.now();
    upload(find('[aria-label="Add binary"]'), name);
    (await waitFor(() => [...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === 'Analyze'),
      'opening options of ' + name)).click();
    await waitFor(() => active(name) && live.size === 2, 'open ' + name);
    timings.push(performance.now() - start);
    const back = performance.now();
    tab(name).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await waitFor(() => active('anchor'), 'switch back');
    switches.push(performance.now() - back);
    const forward = performance.now();
    tab('anchor').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    await waitFor(() => active(name), 'switch forward');
    switches.push(performance.now() - forward);
    const close = performance.now();
    find('[aria-label="Close ' + name + '"]').click();
    await waitFor(() => !tab(name) && active('anchor') && live.size === 1, 'close ' + name);
    closes.push(performance.now() - close);
    if ((i + 1) % 5 === 0 || i + 1 === cycles) await log('completed ' + (i + 1) + ' tab cycles');
  }
  find('[aria-label="Close anchor"]').click();
  await waitFor(() => live.size === 0 && find('[aria-label="File upload"]'), 'final close');
  if (peak > 2 || created !== cycles + 2 || failures.length) throw Error('worker accounting ' + failures);
  const summary = samples => {
    samples.sort((a, b) => a - b);
    const n = samples.length;
    return {
      median: Math.round((samples[(n - 1) >> 1] + samples[n >> 1]) / 2),
      p95: Math.round(samples[Math.ceil(n * 0.95) - 1]),
      max: Math.round(samples[n - 1]),
    };
  };
  await log('PASS ' + JSON.stringify({
    browser: navigator.userAgent, cycles, created, peak, live: live.size, requests, firstOpenMs,
    openMs: summary(timings), switchMs: summary(switches), closeMs: summary(closes),
  }));
} catch (error) {
  await log('FAIL ' + error);
}
