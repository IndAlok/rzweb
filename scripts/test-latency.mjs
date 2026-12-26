// how fast the page answers, what it copies between page and worker, and what it stores.
// run it with RZWEB_LATENCY_RUNS=20 and RZWEB_NATIVE, npm run test:offline
import {
  log, all, find, button, says, frame, painted, workers, page, expect, until, type, tab, ready, address, launch, add, show, home,
  analyzed, settled, view, functions, line, go, longFunction, prepare, problems, openPalette, searching, offers, stroke, readTerminal, screen, saved, projectChoice, runCommand, engines,
} from '/suite/page-kit.mjs';
import { field } from '/suite/frame-kit.mjs';

const runs = globalThis.latencyRuns;
readTerminal();
// a frame of a graph that is moved takes 33 ms at most.
const budgets = { feedback: 100, again: 200, frame: 34 };

// what a structured clone holds. moved buffers count as well: a receiver cannot tell them apart.
function weigh(value, total) {
  if (typeof value === 'string') total.values += value.length;
  else if (typeof value === 'number' || typeof value === 'bigint') total.values += 8;
  else if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) total.buffers += value.byteLength;
  else if (value && typeof value === 'object' && !(value instanceof Blob))
    for (const [key, item] of Object.entries(value)) {
      if (!Array.isArray(value)) total.values += key.length;
      weigh(item, total);
    }
  return total;
}
let traffic = null;
const post = window.Worker.prototype.postMessage;
window.Worker.prototype.postMessage = function (message, ...rest) {
  if (traffic) weigh(message, traffic.sent);
  return post.call(this, message, ...rest);
};
page.alter = data => {
  if (traffic) weigh(data, traffic.received);
};

const summary = samples => {
  const values = [...samples].sort((a, b) => a - b);
  const middle = (values.length - 1) / 2;
  return {
    runs: values.length,
    median: Math.round((values[Math.floor(middle)] + values[Math.ceil(middle)]) / 2),
    p95: Math.round(values[Math.ceil(values.length * 0.95) - 1]),
    max: Math.round(values.at(-1)),
  };
};

async function shown(probe, step) {
  const end = performance.now() + 120000;
  while (!probe()) {
    if (performance.now() > end) throw Error('no ' + step);
    await painted();
  }
  await painted();
}

// the longest time without a frame.
function watch() {
  let last = performance.now();
  let longest = 0;
  let ended = false;
  const tick = () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
    if (!ended) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return () => {
    ended = true;
    return longest;
  };
}

const list = () => functions()[0].parentElement.parentElement;
const at = row => row.dataset.functionAddress;
// the rows a user sees. the list also holds a few outside its window.
function visible() {
  const { top, bottom } = list().getBoundingClientRect();
  return functions().filter(row => {
    const box = row.getBoundingClientRect();
    return box.bottom > top + 1 && box.top < bottom - 1;
  });
}
const terminalInput = () => find('.xterm-helper-textarea');
const lastLine = () => screen().trimEnd().split('\n').pop();
const served = async () => Number(await (await fetch('/benchmark/served')).text());
const press = row => row.querySelector('[aria-label^="Open function "]').click();
const seen = [];

// scrolls the function list until a row fits.
async function rowWhere(fits) {
  for (let step = 0; ; step++) {
    const row = visible().find(fits);
    if (row) return row;
    const before = list().scrollTop;
    list().scrollTop = step ? before + list().clientHeight : 0;
    await painted();
    expect(!step || list().scrollTop !== before, 'no such row in the function list');
  }
}

const actions = {
  async openFunction(times) {
    const row = await rowWhere(item => !seen.includes(at(item))).catch(() => rowWhere(() => true));
    const target = at(row);
    const start = performance.now();
    press(row);
    await frame();
    expect(says('Loading disassembly') || line(target), 'no feedback in the first frame');
    times.feedback = performance.now() - start;
    await shown(() => line(target), 'listing of ' + target);
    times.open = performance.now() - start;
    seen.push(target);
  },
  async openAgain(times) {
    const target = seen.at(-2);
    const row = await rowWhere(item => at(item) === target);
    const start = performance.now();
    press(row);
    await shown(() => line(target) && address() === target, 'listing again');
    times.again = performance.now() - start;
    seen.push(seen.splice(seen.indexOf(target), 1)[0]);
  },
  async goToAddress(times) {
    const target = seen[0];
    const start = performance.now();
    go(target);
    await shown(() => line(target) && address() === target, 'listing at an address');
    times.again = performance.now() - start;
    seen.push(seen.shift());
  },
  async changeView(times) {
    await view('Strings');
    await shown(() => find('[aria-label="Strings records"]'), 'strings');
    const start = performance.now();
    await view('Disasm');
    await shown(() => line(address()), 'listing after a view change');
    times.again = performance.now() - start;
  },
  async scrollList(times) {
    const before = visible();
    const { scrollTop, clientHeight, scrollHeight } = list();
    expect(scrollHeight > clientHeight + 1, 'the function list has nothing to scroll');
    const first = at(before[0]);
    const start = performance.now();
    list().scrollTop = scrollTop + 1 < scrollHeight - clientHeight ? scrollTop + clientHeight : 0;
    await shown(() => visible().length >= before.length - 1 && at(visible()[0]) !== first, 'scrolled list');
    times.feedback = performance.now() - start;
  },
  async filterList(times, run) {
    const field = find('[aria-label="Search functions"]');
    const words = 'work' + (run % 9 + 1);
    const start = performance.now();
    type(field, words);
    await shown(() => functions().length && functions().every(row => row.dataset.functionName.includes(words)), 'filtered list');
    times.feedback = performance.now() - start;
    type(field, '');
    await shown(() => functions().some(row => !row.dataset.functionName.includes(words)), 'whole list');
  },
  async palette(times, run) {
    let start = performance.now();
    const opened = openPalette();
    await shown(() => searching() && offers().length, 'palette');
    times.feedback = performance.now() - start;
    const words = 'work' + (run % 9 + 1);
    start = performance.now();
    type(await opened, words);
    await shown(() => offers().some(row => row.textContent.includes(words)), 'offers for ' + words);
    times.again = performance.now() - start;
    stroke(field(), 'Escape');
    await until(() => !searching(), 'closed palette');
  },
  async terminalKey(times) {
    if (!terminalInput()) {
      (await until(() => find('[aria-label="Show terminal drawer"]:enabled'), 'the button of the drawer')).click();
      await until(() => terminalInput() && lastLine().endsWith('>'), 'the prompt');
    }
    const key = (name, keyCode) => terminalInput().dispatchEvent(new KeyboardEvent('keydown', { key: name, keyCode, bubbles: true, cancelable: true }));
    const before = lastLine();
    const start = performance.now();
    key('p', 80);
    await shown(() => lastLine() === before + (before.endsWith('>') ? ' p' : 'p'), 'the letter in the terminal');
    times.feedback = performance.now() - start;
    key('Backspace', 8);
    await until(() => lastLine() === before, 'the empty prompt');
  },
};

async function repeat(names, count, prefix = '', before = () => {}) {
  const stats = {};
  for (const name of names) {
    const samples = {};
    for (let run = 0; run < count; run++) {
      const times = {};
      await before();
      await actions[name](times, run);
      for (const [kind, ms] of Object.entries(times)) (samples[kind] ??= []).push(ms);
    }
    for (const [kind, values] of Object.entries(samples)) stats[prefix + name + ' ' + kind] = summary(values);
  }
  return stats;
}

async function weighed(names) {
  const bytes = {};
  for (const name of names) {
    const [fetched, kept] = [await served(), await stored()];
    traffic = { sent: { values: 0, buffers: 0 }, received: { values: 0, buffers: 0 } };
    await actions[name]({}, 0);
    await settled(workers.at(-1));
    bytes[name] = { ...traffic, fetched: await served() - fetched, stored: await stored() - kept };
    traffic = null;
  }
  return bytes;
}

// a function of 3,001 blocks: the time until its diagram stands, and between the frames while it is moved.
async function graph() {
  await analyzed(await launch('graph', longFunction(1500)));
  go('0x401000');
  await until(() => line('0x401000'), 'the long function');
  const start = performance.now();
  await view('Graph');
  const diagram = () => find('[data-graph]');
  await shown(() => button('Map') && diagram().getAttribute('aria-busy') === 'false', 'the diagram');
  const stats = { 'openGraph open': summary([performance.now() - start]) };
  const capture = Element.prototype.setPointerCapture;
  Element.prototype.setPointerCapture = () => undefined;
  const { left, top, width, height } = diagram().getBoundingClientRect();
  const [x, y] = [left + width / 2, top + height / 2];
  const drag = (kind, step) => diagram().dispatchEvent(new PointerEvent('pointer' + kind, {
    pointerId: 1, pointerType: 'mouse', isPrimary: true, clientX: x + step % 40 * 5, clientY: y - step * 4, button: 0, buttons: kind === 'up' ? 0 : 1, bubbles: true,
  }));
  const wheel = (_, step) => diagram().dispatchEvent(new WheelEvent('wheel', { clientX: x, clientY: y, deltaY: step % 40 < 20 ? -60 : 60, bubbles: true, cancelable: true }));
  for (const [name, title] of [['whole', 'Fit graph'], ['read', 'Actual size']]) for (const [kind, move] of [['drag', drag], ['zoom', wheel]]) {
    find(`[title="${title}"]`).click();
    await painted();
    if (move === drag) drag('down', 0);
    const gaps = [];
    await frame();
    for (let step = 1, last = performance.now(); step <= 80; step++) {
      move('move', step);
      await frame();
      gaps.push(performance.now() - last);
      last = performance.now();
    }
    if (move === drag) drag('up', 80);
    stats[`${kind}Graph ${name} frame`] = summary(gaps);
  }
  Element.prototype.setPointerCapture = capture;
  return { blocks: 3001, stats };
}

const running = engine => [...engine.sent.values()].includes('startAnalysis');
const finished = engine => until(() => engine.count('startAnalysis'), 'finished analysis', 1200000);
// analyzes an open file again, as often as the actions need it, and then shows the first one.
const busy = (target, shownName) => async () => {
  const engine = engines.get(target);
  if (running(engine)) return;
  if (!ready(target)) await show(target);
  await settled(engine);
  await runCommand('Run analysis');
  (await until(() => button('Run analysis', find('[role=dialog]') ?? undefined), 'the plan of the analysis')).click();
  await until(() => running(engine) && !find('[role=dialog]'), 'another analysis of ' + target);
  if (shownName !== target) await show(shownName);
};
// webkitgtk cannot tell.
const stored = async () => (await navigator.storage?.estimate())?.usage;

// other files of the same size, once the engine is loaded: until the workspace stands, and until it shows code.
async function openings(size, data) {
  const [open, code] = [[], []];
  for (let run = 0; run < runs; run++) {
    await home();
    const start = performance.now();
    const name = `next-${size}-${run}`;
    await launch(name, data);
    open.push(performance.now() - start);
    await shown(() => all('[role=grid][aria-label=Instructions] [role=row]').length > 5, 'code of the next file');
    code.push(performance.now() - start);
    await home();
    // twenty files of 50 MiB are more than webkitgtk stores for a site.
    page.answer = true;
    await projectChoice(name, 'Delete project');
    await until(() => !saved(name), 'the end of ' + name);
    page.answer = false;
  }
  return { 'openNext open': summary(open), 'openNext code': summary(code) };
}

try {
  await prepare();
  const inputs = await (await fetch('/benchmark/inputs')).json();
  const sizes = Object.keys(inputs).map(Number).sort((a, b) => a - b);
  const every = Object.keys(actions);
  const result = { schema: 1, browser: navigator.userAgent, concurrency: navigator.hardwareConcurrency, budgets, samples: [], warnings: [] };
  const keep = async (sample, what) => {
    result.samples.push(sample);
    for (const [measure, { p95 }] of Object.entries(sample.stats)) {
      const limit = budgets[measure.split(' ').at(-1)];
      if (p95 > limit) result.warnings.push(`${what} ${measure}: p95 ${p95} ms, budget ${limit} ms`);
    }
    await log('latency ' + JSON.stringify(sample));
  };
  const binary = async size => (await fetch('/benchmark/' + size)).blob();
  for (const size of sizes) {
    const name = 'size-' + size;
    const before = await stored();
    const stats = {};
    let still = watch();
    const start = performance.now();
    const engine = await launch(name, await binary(size));
    stats['openFile open'] = summary([performance.now() - start]);
    stats['openFile longest gap'] = summary([still()]);
    still = watch();
    await finished(engine);
    stats['analysis longest gap'] = summary([still()]);
    await settled(engine);
    Object.assign(stats, await repeat(every, runs));
    const bytes = await weighed(every);
    const other = 'other-' + size;
    await add(other, await binary(sizes.at(-1)));
    await until(() => ready(other) && running(workers.at(-1)), 'analysis of a second file', 600000);
    const second = workers.at(-1);
    engines.set(other, second);
    const switches = [];
    for (let run = 0; run < runs; run++) {
      for (const target of [name, other]) {
        const pressed = performance.now();
        tab(target).click();
        await shown(() => ready(target), 'switch to ' + target);
        switches.push(performance.now() - pressed);
      }
    }
    stats['switchFile again'] = summary(switches);
    await finished(second);
    await settled(second);
    const storedBytes = await stored() - before;
    await show(name);
    Object.assign(stats, await repeat(every, runs, 'other file busy: ', busy(other, name)));
    await until(() => !running(second), 'the end of the last analysis', 600000);
    // the engine of this file answers only between two stages, everything else is up to the page.
    Object.assign(stats, await repeat(every, runs, 'same file busy: ', busy(name, name)));
    await until(() => !running(engine), 'the end of the last analysis', 600000);
    await settled(engine);
    seen.length = 0;
    Object.assign(stats, await openings(size, await binary(size)));
    await keep({ sizeMiB: size, bytes: size * 1024 * 1024, stats, traffic: bytes, storedBytes }, size + ' MiB');
  }
  await keep(await graph(), 'graph');
  expect(!problems.length, problems.join(', '));
  for (const warning of result.warnings) await log('over budget: ' + warning);
  await log('PASS ' + JSON.stringify(result));
} catch (error) {
  await log('FAIL ' + error);
}
