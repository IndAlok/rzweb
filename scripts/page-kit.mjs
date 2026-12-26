// drives the production ui like a user: files, tabs, views, terminal and projects.
// a suite imports it from /suite/page-kit.mjs, adds checks and ends with run('its name').
import { answerQuestions, choice, closeMenus, command as runCommand, field, goTo, offers, openView as view, recordType, rowChoice, savedProject, stroke, mod } from './frame-kit.mjs';
export { blocked, choice, details, libraryChoice, menuItem, offers, places, projectChoice, projectRow, recordType, rowChoice, savedProject, stroke, views, mod } from './frame-kit.mjs';
export { runCommand, view };

export const log = message => fetch('/log?' + encodeURIComponent(message));
export const find = selector => document.querySelector(selector);
export const all = selector => [...document.querySelectorAll(selector)];
export const button = (name, root = document) => [...root.querySelectorAll('button')]
  .find(node => (node.textContent.trim() || node.getAttribute('aria-label')) === name && node.getClientRects().length && !node.matches(':disabled, [aria-disabled=true]'));
export const says = words => {
  // firefox leaves out new text of a dialog that has no layout yet.
  document.body.getBoundingClientRect();
  return document.body.innerText.includes(words);
};
export const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
// the next frame, laid out, and the moment it is on the screen.
export const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(document.body.getBoundingClientRect())));
export const painted = () => new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
export const problems = [];
export const workers = [];
export const engines = new Map();
export const asked = [];
export const spoken = [];
const checks = [];
// with a reason a check is left out, and the log says so.
export const check = (name, run, without) => checks.push({ name, run, without });
// the answer to questions, a look at each worker message, the default file, and whether the disk of new engines can be full.
export const page = { answer: false, alter: null, tiny: null, fillable: false };

export function expect(ok, message) {
  if (!ok) throw Error(message);
}

export async function until(probe, step, limit = 60000) {
  const end = performance.now() + limit;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (performance.now() > end) throw Error('no ' + (typeof step === 'function' ? step() : step));
    await pause(25);
  }
}

// in the same moment as the page shows it, before anything else can run.
export const atOnce = (shown, act) => new Promise((resolve, reject) => {
  const watch = new MutationObserver(() => {
    if (!shown()) return;
    watch.disconnect();
    try { resolve(act()); } catch (error) { reject(error); }
  });
  watch.observe(document.body, { subtree: true, childList: true, attributes: true });
});

window.addEventListener('unhandledrejection', event => problems.push('unhandled ' + event.reason));
// a resize observer that ran out of time reports no error object.
window.addEventListener('error', event => event.error && problems.push('uncaught ' + event.error));
window.confirm = message => {
  asked.push(message);
  return page.answer;
};
window.prompt = () => null;
answerQuestions();

// what a screen reader is told: each change of the text in a live region.
const heard = new WeakMap();
new MutationObserver(() => {
  for (const region of all('[role=status], [role=alert], [aria-live]')) {
    const words = region.textContent.trim();
    const before = heard.get(region) ?? '';
    if (words !== before) spoken.push({ words, before });
    heard.set(region, words);
  }
}).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
export const announced = phrase => spoken.filter(({ words, before }) => words.includes(phrase) && !before.includes(phrase)).length;

const refuseWrites = () => {
  const { put, add } = IDBObjectStore.prototype;
  let full = false;
  self.addEventListener('message', event => {
    if (typeof event.data?.diskFull !== 'boolean') return;
    event.stopImmediatePropagation();
    full = event.data.diskFull;
  });
  const refuse = write => function (...args) {
    if (full) throw new DOMException('Full', 'QuotaExceededError');
    return write.apply(this, args);
  };
  Object.assign(IDBObjectStore.prototype, { put: refuse(put), add: refuse(add) });
};
const fillable = url => URL.createObjectURL(new Blob(
  [`(${refuseWrites})();\nimportScripts(${JSON.stringify(new URL(url, location.href).href)});`], { type: 'text/javascript' }));

// a serial engine with a slow reply also holds back everything after that reply.
window.Worker = class extends Worker {
  constructor(url, options) {
    const engine = /rizin\.worker[-.]/.test(url);
    super(engine && page.fillable ? fillable(url) : url, options);
    if (!engine) return;
    this.fillable = page.fillable;
    // the engine that only looks at a file belongs to no tab, until it opens one.
    if (options?.name !== 'preview') this.watch();
    this.addEventListener('message', event => {
      if (!this.sent) return;
      const { data } = event;
      if (!event.released) {
        page.alter?.(data, this);
        if (this.holdFrom === '*' || (this.holdFrom && this.holdFrom === (this.sent.get(data.id) ?? data.event))) {
          this.held = [];
          this.holdFrom = null;
        }
        if (this.held) {
          this.held.push(data);
          event.stopImmediatePropagation();
          return;
        }
      }
      if (data.id == null || data.id >= 1e9) return;
      if (!this.sent.has(data.id)) problems.push('unexpected reply ' + data.id);
      this.done.push(this.sent.get(data.id));
      this.sent.delete(data.id);
    });
  }
  watch() {
    this.sent = new Map();
    this.done = [];
    this.commands = [];
    workers.push(this);
  }
  postMessage(message, ...rest) {
    if (!this.sent && message.method === 'open') this.watch();
    if (message.method === 'open') this.file = message.file.name;
    if (this.sent && message.method) this.sent.set(message.id, message.method);
    if (this.sent && message.command) this.commands.push(message.command);
    return super.postMessage(message, ...rest);
  }
  terminate() {
    this.ended = performance.now();
    super.terminate();
  }
  hold(from = '*') {
    this.holdFrom = from;
  }
  // each message is a task of its own, and later ones wait behind it.
  release() {
    this.holdFrom = null;
    const next = () => {
      if (!this.held?.length) {
        this.held = null;
        return;
      }
      this.dispatchEvent(Object.assign(new MessageEvent('message', { data: this.held.shift() }), { released: true }));
      setTimeout(next);
    };
    next();
  }
  count(method) {
    return this.done.filter(name => name === method).length;
  }
};

export const request = operation => new Promise((resolve, reject) => {
  operation.onsuccess = () => resolve(operation.result);
  operation.onerror = () => reject(operation.error);
});
export async function store(name, mode, use, database = 'rzweb-contexts') {
  const db = await request(indexedDB.open(database));
  try {
    return await use(db.transaction(name, mode).objectStore(name));
  } finally {
    db.close();
  }
}
// the browser has no room for another file or revision, or for anything at all, until the returned function is called.
export function fillDisk(whole = false) {
  const { put, add } = IDBObjectStore.prototype;
  const engines = diskFull => { for (const worker of workers) if (worker.fillable && !worker.ended) worker.postMessage({ diskFull }); };
  const refuse = write => function (...args) {
    if (whole || ['artifacts', 'revisions'].includes(this.name)) throw new DOMException('Full', 'QuotaExceededError');
    return write.apply(this, args);
  };
  Object.assign(IDBObjectStore.prototype, { put: refuse(put), add: refuse(add) });
  if (whole) engines(true);
  return () => {
    Object.assign(IDBObjectStore.prototype, { put, add });
    engines(false);
  };
}

export const project = async name => (await store('contexts', 'readonly', rows => request(rows.getAll())))
  .find(row => row.name === name);

export function type(control, value) {
  const { prototype } = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(control, value);
  control.dispatchEvent(new Event('input', { bubbles: true }));
}
export function choose(control, value) {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(control, value);
  control.dispatchEvent(new Event('change', { bubbles: true }));
}
export function give(input, data, name) {
  const files = new DataTransfer();
  files.items.add(new File([data], name));
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
export const fixture = async name => {
  const response = await fetch('/workbench/' + name);
  expect(response.ok, 'fixture ' + name);
  return response.blob();
};

// a program of these instructions at 0x401000.
export function program(code) {
  const file = new Uint8Array(0x1000 + code.length);
  const view = new DataView(file.buffer);
  const base = 0x400000;
  file.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]);
  view.setUint16(16, 2, true);
  view.setUint16(18, 62, true);
  view.setUint32(20, 1, true);
  // the upper halves of all addresses and sizes are 0.
  view.setUint32(24, base + 0x1000, true);
  view.setUint32(32, 64, true);
  view.setUint16(52, 64, true);
  view.setUint16(54, 56, true);
  view.setUint16(56, 1, true);
  view.setUint16(58, 64, true);
  view.setUint32(64, 1, true);
  view.setUint32(68, 5, true);
  view.setUint32(80, base, true);
  view.setUint32(88, base, true);
  view.setUint32(96, file.length, true);
  view.setUint32(104, file.length, true);
  view.setUint32(112, 0x1000, true);
  file.set(code, 0x1000);
  return new Blob([file]);
}
// one function made of blocks of eight instructions.
export function longFunction(blocks) {
  const block = [];
  for (let i = 0; i < 6; i++) block.push(0x83, 0xc0, i + 1);
  block.push(0x85, 0xc0, 0x74, 0x03);
  const code = new Uint8Array(blocks * block.length + 4);
  for (let i = 0; i < blocks; i++) code.set(block, i * block.length);
  code.set([0x83, 0xc0, 0x01, 0xc3], blocks * block.length);
  return program(code);
}
// functions that call the next one.
export function callChain(count) {
  const code = new Uint8Array(count * 16).fill(0xcc);
  for (let i = 0; i < count; i++) code.set(i < count - 1 ? [0xe8, 11, 0, 0, 0, 0xc3] : [0xc3], i * 16);
  return program(code);
}
// the title of a tab starts with the name of its file.
export const tabs = name => all('button[aria-pressed][title]').filter(node => node.title.split('\n')[0] === name);
export const tab = name => tabs(name)[0];
export const active = name => tab(name)?.getAttribute('aria-pressed') === 'true';
// nothing while the file of the tab is still opening.
export const address = () => /^0x/.exec(field()?.placeholder)?.input;
export const ready = name => active(name) && address();
// the cells of the rows that a table has on the screen, and of a few around them.
export const records = title => all(`[aria-label="${title} records"] tbody tr`).map(row => [...row.querySelectorAll('[data-column]')].map(cell => cell.textContent.trim()));
// what a row says, by the heads of its columns.
export const reads = row => Object.fromEntries([...row.querySelectorAll('[data-column]')].map((cell, i) => (
  [row.closest('table').tHead.rows[0].cells[i].textContent.trim(), cell.textContent.trim()])));
export const upload = () => find('[aria-label="File upload"]');
export const saved = savedProject;
export const question = () => find('[role=alertdialog]:not([data-question])');

export async function entered(name) {
  // the first engine takes a minute in safari on an old mac.
  await until(() => ready(name), 'workspace for ' + name, 180000).catch(error => {
    throw Error([error.message, ...all('[role=alert]').map(node => node.textContent)].join(': '));
  });
  // the dev server shows the tab before it has sent everything that the engine needs.
  await until(() => workers.length, 'engine for ' + name);
  engines.set(name, workers.at(-1));
  return engines.get(name);
}
// the name at the end gives each project its own bytes.
export async function launch(name, data = page.tiny) {
  give(await until(upload, 'home page'), new Blob([data, name]), name);
  await until(() => says('Header preview') && !says('Reading…'), 'header preview');
  (await until(() => button('Analyze'), 'analyze button')).click();
  return entered(name);
}
// the '+' asks how to open the file. this takes it as it is.
export async function add(name, data = page.tiny) {
  give(find('[aria-label="Add binary"]'), new Blob([data, name]), name);
  const options = await until(() => find('[role=dialog]'), 'opening options');
  (await until(() => button('Analyze', options), 'analyze button of ' + name)).click();
  // a file that was saved before is offered first.
  const again = await until(() => !options.isConnected || button('New project', options), 'a tab for ' + name);
  if (again !== true) again.click();
}
export async function resume(name) {
  type(await until(() => find('[aria-label="Search projects"]'), 'library'), name);
  (await until(() => saved(name), name + ' in the library')).click();
  return entered(name);
}
export async function show(name) {
  tab(name).click();
  await until(() => ready(name), name);
  return engines.get(name);
}
export async function home() {
  if (upload()) return;
  page.answer = true;
  find('[title="Back to home"]').click();
  await until(() => {
    if (question()?.textContent.includes('has unsaved text')) button('Close without saving', question())?.click();
    return upload();
  }, 'home page');
  page.answer = false;
}
export async function settled(engine) {
  let quiet = 0;
  await until(() => (quiet = engine.sent.size ? 0 : quiet + 1) > 3, 'quiet engine');
}
// a view is there with all that it shows, neither its code nor its data on the way.
export const complete = (name, limit) => until(() => !all('main [role=progressbar], main [aria-busy=true]').length
  && !all('main p').some(node => /^(Loading|Reading)\b.*…$/.test(node.textContent)), name + ' without a sign that it still works', limit);
export async function analyzed(engine) {
  await until(() => engine.count('startAnalysis'), 'finished analysis', 60000);
  await settled(engine);
  return engine;
}
// a project with finished analysis, alone in the workspace.
export async function workspace(name, data) {
  if (all('button[aria-pressed][title]').length === 1 && ready(name)) return engines.get(name);
  await home();
  if (await project(name)) {
    const engine = await resume(name);
    await settled(engine);
    return engine;
  }
  return analyzed(await launch(name, data));
}

export async function dialogTab(name) {
  const control = await until(() => all('[role=dialog] [role=tab]').find(node => node.textContent.trim() === name), name + ' in the dialog');
  control.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
  control.click();
}
// the records of one type, and the first of them with these words.
export async function explorer(kind, query = '') {
  await view('Explorer');
  const title = (await recordType(kind)).getAttribute('aria-label');
  type(find('[aria-label="Filter records"]'), query);
  // the filter also finds records that name it only in their details.
  const first = () => all(`[aria-label="${title}"] tbody [aria-rowindex]`).find(row => row.textContent.toLowerCase().includes(query.toLowerCase()));
  if (query) await until(first, kind + ' records for ' + query);
  return first;
}
export const listingName = () => all('[role=tablist][aria-label=Views] [role=tab]').some(node => node.textContent.trim() === 'Decompiler') ? 'Decompiler' : 'Pseudo-disassembly';
export const functions = () => all('[data-function-name]');
export const named = name => functions().find(row => row.dataset.functionName.split('.').pop() === name);
export const open = name => named(name).querySelector('[aria-label^="Open function "]').click();
export const line = at => find('[data-offset="' + BigInt(at) + '"]');
export const listing = () => all('[data-offset]').map(row => row.textContent).join('\n');
// the head of a listing: the function and how many instructions of it are there.
export const heading = (root = document) => {
  const [name, count = ''] = [...root.querySelector('[data-head]')?.children ?? []].map(node => node.textContent);
  return / instructions?\b/.test(count) ? name + ' · ' + count.replace(/(\d)[^\d ](?=\d{3})/g, '$1') : '';
};
// an action in the head of the listing. a narrow pane has them in a menu.
export async function listed(name) {
  const offered = await until(() => button(name) ?? find('[aria-label="More for the listing"]'), name + ' for the listing');
  if (offered === button(name)) return offered.click();
  await choice(() => offered, name);
}
// a link of a row by what it is: call 0x1139, DATA from 0x4010.
export const linkIn = (row, name) => row && [...row.querySelectorAll('[role=link]')].find(node => node.title === name || node.textContent === name);
// the text of a graph is in its list.
export const graph = () => {
  button('List and paths')?.click();
  return find('[aria-label="Graph connections"]')?.textContent ?? '';
};
// the selected bytes as 0x40 or 0x40 to 0x4f, 16 bytes. the byte under the cursor. the commands of the hex view.
export const bytesAt = () => find('[data-bytes]')?.textContent;
export const byteAtCursor = () => document.getElementById(find('[aria-label="File bytes"]')?.getAttribute('aria-activedescendant'))?.textContent;
export const byteCommand = name => choice(() => find('[aria-label="More for these bytes"]'), name);

export async function select(name) {
  await until(() => named(name), name + ' in the function list');
  const at = named(name).dataset.functionAddress;
  open(name);
  await view('Disasm');
  await until(() => line(at) && address() === at, 'listing of ' + name);
  return at;
}
export const go = at => goTo(at);
const panes = {
  none: 'Single pane', disasm: 'Disasm', decompiler: listingName, hex: 'Hex', graph: 'Graph', terminal: 'Terminal', comparison: 'Comparison',
};
export async function pane(kind) {
  const name = panes[kind];
  await choice(() => find('[aria-label="Second pane"]:enabled'), typeof name === 'string' ? name : name());
  if (kind !== 'terminal') return;
  await until(() => find('.xterm-helper-textarea'), 'terminal pane');
  await pause(500);
}
// the rows of a terminal can be read where it is drawn without a graphics card. swiftshader stays: the app has to avoid it.
export function readTerminal() {
  const { getContext } = HTMLCanvasElement.prototype;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    const context = getContext.call(this, kind, ...rest);
    if (kind !== 'webgl2' || !context) return context;
    const { UNMASKED_RENDERER_WEBGL } = context.getExtension('WEBGL_debug_renderer_info') ?? {};
    return /swiftshader/i.test(context.getParameter(UNMASKED_RENDERER_WEBGL)) ? context : null;
  };
}
export const screen = () => all('.xterm-rows > div').map(row => row.textContent.replaceAll('\xa0', ' ').trimEnd()).join('\n');
// keeps what the page saves as files. the answer waits for the one of this name, or for any.
export function readDownloads() {
  const files = new Map();
  const { click } = HTMLAnchorElement.prototype;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.download) return click.call(this);
    files.set(this.download, fetch(this.href).then(async answer => new Uint8Array(await answer.arrayBuffer())));
  };
  return async name => {
    const [found, data] = await until(() => [...files].find(([file]) => !name || file === name), name ?? 'a file');
    files.delete(found);
    return data;
  };
}
export function insert(text) {
  const input = find('.xterm-helper-textarea');
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', text);
  // the last two are for firefox.
  input.dispatchEvent(new ClipboardEvent('paste', {
    clipboardData, bubbles: true, cancelable: true, dataType: 'text/plain', data: text,
  }));
  return input;
}
export const submit = text => insert(text)
  .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
export async function command(engine, text) {
  const before = engine.count('executeCommand');
  submit(text);
  await until(() => engine.count('executeCommand') > before, 'answer to ' + text);
}
export async function rename(from, to) {
  await until(() => named(from), from + ' in the function list');
  await choice(() => named(from).querySelector('[title=More]'), 'Rename');
  type(await until(() => find('[aria-label="New function name"]'), 'rename box'), to);
  find('[aria-label="New function name"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}
export async function comment(at, text) {
  // an earlier comment that is being saved keeps its field.
  await until(() => !find('[aria-label="Instruction comment"]'), 'end of the last comment');
  await rowChoice(() => line(at), 'Comment');
  type(await until(() => find('[aria-label="Instruction comment"]'), 'comment box'), text);
}
export async function unlock() {
  if (find('[title="Lock editing"]')) return;
  (await until(() => find('[title="Unlock editing"]:not(:disabled)'), 'edit lock')).click();
  await until(() => find('[title="Lock editing"]'), 'unlocked editing');
}
export async function history() {
  await runCommand('Project history');
  await until(() => find('[role=dialog] article'), 'revisions');
}
// the files that a project can be saved as, behind the button of the open history.
export async function showExports() {
  (await until(() => button('Export', find('[role=dialog]')), 'the button for exports')).click();
  await until(() => button('Export project', find('[role=dialog]')), 'the exports');
}
export async function openSettings(section) {
  await runCommand('Settings');
  await until(() => find('[role=dialog] [role=tablist]'), 'settings');
  if (section) await dialogTab(section);
}
// a model that never leaves the page. it gives these answers one after another: text, or a tool with its arguments.
export async function pretendModel(...answers) {
  const real = globalThis.fetch, host = 'https://models.test/v1', heard = [];
  const said = (delta, finish_reason) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\ndata: [DONE]\n\n`;
  globalThis.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    if (!url.startsWith(host)) return real(input, init);
    if (url.endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'pretend' }] }));
    heard.push(JSON.parse(init.body));
    const next = answers.shift();
    return new Response(typeof next === 'string' ? said({ content: next }, 'stop')
      : said({ tool_calls: [{ index: 0, id: 'call_' + heard.length, type: 'function', function: { name: next[0], arguments: JSON.stringify(next[1]) } }] }, 'tool_calls'), { headers: { 'content-type': 'text/event-stream' } });
  };
  choose(await until(() => find('#assistant-provider'), 'the settings of the assistant'), 'other');
  type(await until(() => find('#assistant-address'), 'the address'), host);
  (await until(() => button('Read models')?.disabled === false && button('Read models'), 'an address')).click();
  choose(await until(() => find('select#assistant-model'), 'the models'), 'pretend');
  return { heard, end: () => { globalThis.fetch = real; } };
}
export const shortcut = (key, code) =>
  document.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, ...mod }));
// the address field finds everything else as well.
export const searching = () => field()?.getAttribute('aria-expanded') === 'true';
export async function openPalette() {
  if (!searching()) shortcut('k', 'KeyK');
  return until(() => searching() && field(), 'palette');
}
export const offer = name => offers().find(row => row.dataset.value === name || row.textContent.startsWith(name));
export async function dismiss() {
  if (find('[data-menu]')) closeMenus();
  if (searching()) stroke(field(), 'Escape');
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await until(() => !searching() && !find('[role=dialog], [role=alertdialog]'), 'closed dialog');
}
// the lines of the project state in the status line.
export const projectState = () => find('[title^="Project state"]').title.split('\n').slice(1);
// what stays on the screen until someone closes it.
export const notices = () => all('[data-notice]');
export async function closeNotices() {
  for (const node of notices()) node.querySelector('[aria-label="Close message"]').click();
  await until(() => !notices().length, 'closed messages');
}

// put the page back in order after a check failed halfway.
async function recover() {
  page.alter = null;
  page.answer = true;
  for (const worker of workers) if (!worker.ended) worker.release();
  await pause(200);
  button('Keep open')?.click();
  button('Keep waiting')?.click();
  await dismiss().catch(() => undefined);
  await home().catch(() => undefined);
  page.answer = false;
}

async function stored() {
  let count = 0;
  for (const name of await caches.keys())
    if (name.startsWith('rzweb-offline-')) count += (await (await caches.open(name)).keys()).length;
  return count;
}

// far from the server the engine alone can take a minute. it goes on as long as more files arrive.
async function controlled() {
  for (let had = await stored(); ;) {
    try {
      return await until(() => navigator.serviceWorker.controller, 'offline cache', 120000);
    } catch (error) {
      const has = await stored();
      if (has <= had) throw Error(error.message + ': ' + await uncached());
      had = has;
      await log('the offline cache holds ' + has + ' files');
    }
  }
}

// what the worker noted, how far it is, or why the browser refuses it.
async function uncached() {
  const base = new URL('./', document.querySelector('script[src$="register-offline.js"]').src).pathname;
  const noted = await (await caches.match(base + '.rzweb/offline-failure'))?.json();
  const found = await navigator.serviceWorker.getRegistration();
  const step = found && ['installing', 'waiting', 'active'].find(step => found[step]);
  return noted?.message ?? (step && step + ', ' + await stored() + ' files are there')
    ?? navigator.serviceWorker.register(base + 'offline.js').then(() => 'the first registration was lost', error => error.message);
}

export async function prepare() {
  await until(upload, 'home page');
  // the dev server and a place without service workers install nothing.
  const installs = Boolean(navigator.serviceWorker && document.querySelector('script[src$="register-offline.js"]'));
  if (installs && !page.uncontrolled) await controlled();
  page.tiny = await (await fetch('/tiny')).blob();
  // then the server has to stay.
  await log(installs && !page.uncontrolled ? 'cached page fixtures' : 'page fixtures');
}

export async function run(title) {
  try {
    await prepare();
    const failed = [];
    for (const { name, run, without } of checks) {
      if (globalThis.only && !globalThis.only.some(part => name.includes(part))) continue;
      if (without) {
        await log('left out ' + name + ': ' + without);
        continue;
      }
      const start = performance.now();
      const seconds = () => ((performance.now() - start) / 1000).toFixed(1) + ' s';
      try {
        await run();
        expect(!problems.length, problems.join(', '));
        await log('ok ' + name + ' (' + seconds() + ')');
      } catch (error) {
        failed.push(name);
        const line = /\/test-[^\s)]*:(\d+):\d+/.exec(error.stack)?.[1];
        await log('not ok ' + name + ' (' + seconds() + '): ' + error.message + (line ? ', line ' + line : '') + (problems.length ? ' [' + problems + ']' : ''));
        await recover();
      }
      problems.length = 0;
    }
    await log(failed.length ? 'FAIL ' + failed.join('; ') : 'PASS ' + title);
  } catch (error) {
    await log('FAIL ' + error);
  }
}
