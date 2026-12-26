// terminal, scripts, hex, search, palette, settings and tables of the production ui.
// run it with RZWEB_SUITE=scripts/test-panels.mjs npm run test:offline
import { answerQuestions, choice, command, functionList, goTo, mod, offers, openView } from '/suite/frame-kit.mjs';

const log = text => fetch('/log?' + encodeURIComponent(text));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const one = (query, root = document) => root.querySelector(query);
const all = (query, root = document) => [...root.querySelectorAll(query)];
const shown = item => item.getClientRects().length > 0;
const button = (name, root = document) => all('button', root).find(item =>
  (item.textContent.trim() || item.getAttribute('aria-label')) === name && !item.matches(':disabled, [aria-disabled=true]') && shown(item));
const says = text => document.body.innerText.toLowerCase().includes(text.toLowerCase());

function assert(value, problem) {
  if (!value) throw new Error(problem);
}

async function until(probe, title, limit = 60000) {
  const deadline = performance.now() + limit;
  do {
    const value = await probe();
    if (value) return value;
    await sleep(50);
  } while (performance.now() < deadline);
  throw new Error('no ' + title);
}

async function press(name, root) {
  (await until(() => button(name, root), 'button ' + name)).click();
}

function enter(control, value) {
  const view = control.ownerDocument.defaultView;
  const { prototype } = control.tagName === 'TEXTAREA' ? view.HTMLTextAreaElement : view.HTMLInputElement;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(control, value);
  control.dispatchEvent(new view.Event('input', { bubbles: true }));
}

function choose(control, value) {
  control.value = value;
  control.dispatchEvent(new Event('change', { bubbles: true }));
}

const codes = { Enter: 13, Backspace: 8, Escape: 27, Tab: 9, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 };
function key(target, name, options) {
  const code = codes[name] ?? name.toUpperCase().charCodeAt(0);
  const view = target.ownerDocument?.defaultView ?? window;
  const event = new view.KeyboardEvent('keydown', { key: name, keyCode: code, which: code, bubbles: true, cancelable: true, ...options });
  target.dispatchEvent(event);
  return event;
}

function openTab(tab) {
  tab.dispatchEvent(new (tab.ownerDocument.defaultView.MouseEvent)('mousedown', { bubbles: true, button: 0 }));
  tab.click();
}

const panel = (name, root = document) => openView(name, root);

// a message that goes by itself stands over the page for a moment.
const passing = root => all('[aria-live].bottom-full, [data-whole]', root).some(node => node.textContent);
async function closeToasts(root = document) {
  await until(() => {
    for (const item of all('[data-notice] [aria-label="Close message"]', root)) item.click();
    return !one('[data-notice]', root) && !passing(root);
  }, 'end of notifications');
}

async function attach(input, file) {
  const files = new DataTransfer();
  files.items.add(file);
  input.files = files.files;
  input.dispatchEvent(new (input.ownerDocument.defaultView.Event)('change', { bubbles: true }));
}

// replies the worker sends while their method is held wait here, or turn into an error.
const gates = new Map();
globalThis.Worker = class extends Worker {
  methods = new Map();
  constructor(...args) {
    super(...args);
    this.addEventListener('message', event => {
      const gate = gates.get(this.methods.get(event.data?.id));
      if (!gate || event.released) return;
      event.stopImmediatePropagation();
      const pass = data => this.dispatchEvent(Object.assign(new MessageEvent('message', { data }), { released: true }));
      if (gate.error) pass({ id: event.data.id, ok: false, error: gate.error, errorInfo: { code: 'rpc-error', message: gate.error } });
      else gate.waiting.push(() => pass(event.data));
    });
  }
  postMessage(message, ...rest) {
    if (message?.method) this.methods.set(message.id, message.method);
    return super.postMessage(message, ...rest);
  }
};
function hold(method) {
  const waiting = [];
  gates.set(method, { waiting });
  return () => {
    gates.delete(method);
    for (const pass of waiting.splice(0)) pass();
  };
}

const downloads = new Map();
HTMLAnchorElement.prototype.click = async function () {
  if (this.download) downloads.set(this.download, await (await fetch(this.href)).text());
};
async function download(name, start) {
  downloads.delete(name);
  start();
  return until(() => downloads.get(name), name);
}

const copied = [];
navigator.clipboard.writeText = async text => { copied.push(text); };
const questions = [];
let answer = true;
window.confirm = text => {
  questions.push(text);
  return answer;
};
answerQuestions();
const asked = () => until(() => questions.length && !one('[data-question]'), 'question');

async function withoutStorage(run) {
  const { setItem } = Storage.prototype;
  Storage.prototype.setItem = () => { throw new DOMException('Fixture quota', 'QuotaExceededError'); };
  try {
    await run();
  } finally {
    Storage.prototype.setItem = setItem;
  }
}

const problems = [];
async function check(name, run) {
  if (globalThis.only && !globalThis.only.some(part => name.includes(part))) return;
  const started = performance.now();
  try {
    await run();
    await log('ok ' + name + ' (' + Math.round(performance.now() - started) + ' ms)');
  } catch (error) {
    problems.push(name);
    await log('not ok ' + name + ': ' + (error.message ?? error));
  }
  for (const method of [...gates.keys()]) {
    const waiting = gates.get(method).waiting ?? [];
    gates.delete(method);
    for (const pass of waiting) pass();
  }
  answer = true;
  for (let i = 0; i < 3 && one('[role=dialog]'); i++) {
    key(document, 'Escape');
    await sleep(300);
  }
}

// terminal
const input = () => one('.xterm-helper-textarea');
const rows = () => all('.xterm-rows > div').map(row => row.textContent.replace(/\u00a0/g, ' ').trimEnd());
const screen = () => rows().join('\n').trimEnd();
const lastRow = () => screen().split('\n').pop();
const atPrompt = () => /^\[0x[0-9a-f]+\]>$/.test(lastRow());
function type(text) {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', text);
  input().dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true, dataType: 'text/plain', data: text }));
}
async function send(command) {
  type(command);
  await until(() => lastRow().endsWith('> ' + command), 'typed ' + command);
  key(input(), 'Enter');
}
async function run(command) {
  await send(command);
  await until(() => atPrompt() && !lastRow().includes(command), 'prompt after ' + command);
}
async function terminal() {
  await panel('Terminal');
  await until(() => input() && rows().some(Boolean), 'terminal');
  await until(atPrompt, 'prompt');
}
const transcript = () => download('terminal.txt', () => button('Save transcript').click());
const count = (text, part) => text.split(part).length - 1;

async function settings(section) {
  await command('Settings');
  // a dialog closed before may still be fading out.
  const dialog = await until(() => all('[role=dialog]').find(item => one('[role=tab]', item)), 'settings');
  openTab(await until(() => all('[role=tab]', dialog).find(tab => tab.textContent.trim() === section), section));
  return dialog;
}
async function closeSettings() {
  await press('Close');
  await until(() => !one('[role=dialog]'), 'closed settings');
}
async function pick(dialog, label, option) {
  const list = await until(() => all('select', dialog).find(item => item.labels[0]?.textContent.trim() === label), label);
  choose(list, all('option', list).find(item => item.textContent === option).value);
  await until(() => list.selectedOptions[0].textContent === option, 'chosen ' + option);
}

const address = () => one('[aria-label="Go to virtual address"]');
async function go(to) {
  await goTo(to);
  await until(() => address().placeholder === to, 'address ' + to);
}
const functionRow = name => all('[data-function-name]').find(row => row.dataset.functionName.split('.').pop() === name);
const functionAddress = name => functionRow(name).dataset.functionAddress;
const fileTabs = () => all('[aria-label="Open binaries"] button[aria-pressed]');
async function open(name, bytes) {
  const file = new File([bytes], name);
  const adding = one('[aria-label="Add binary"]');
  await attach(adding ?? await until(() => one('[aria-label="File upload"]'), 'file picker'), file);
  await press('Analyze', adding ? await until(() => one('[role=dialog]'), 'opening options') : undefined);
  await until(() => fileTabs().find(tab => tab.getAttribute('aria-pressed') === 'true')?.textContent.includes(name.slice(0, 4)) && address(), 'tab for ' + name, 90000);
  await until(() => functionRow('main'), 'functions of ' + name, 60000);
}
const projectTab = name => fileTabs().find(tab => tab.title.startsWith(name));

// one row of the hex view as text, wherever its cells are.
const hexRow = offset => {
  const label = one(`[role=rowheader][data-at="${offset}"]`);
  return label && all('[role=gridcell][id]', label.parentElement).map(cell => cell.textContent).filter(text => /^[0-9a-f]{2}$/.test(text)).join(' ');
};
const firstOffset = () => {
  const grid = one('[aria-label="File bytes"]');
  const { bottom } = one('[data-ruler]', grid).getBoundingClientRect();
  return Number(all('[role=rowheader]', grid).find(item => item.getBoundingClientRect().bottom > bottom + 1)?.dataset.at);
};

const scriptNames = () => all('[aria-label="Saved scripts"] button').map(item => item.textContent.trim() || item.getAttribute('aria-label') || '')
  .filter(name => name && !name.startsWith('Delete'));
const editor = () => one('.cm-content');
const editorText = () => all('.cm-line').map(line => line.textContent).join('\n').trimEnd();
async function write(text) {
  editor().focus();
  document.execCommand('selectAll');
  document.execCommand('insertText', false, text);
  await until(() => editorText() === text, 'editor text');
}

// a part of the suite can begin with each of the checks that write.
async function unlock() {
  one('[title="Unlock editing"]')?.click();
  await until(() => one('[title="Lock editing"]'), 'unlocked');
}

const byteGrid = () => one('[aria-label="File bytes"]');
async function typeByte(value) {
  key(document.activeElement, 'Enter');
  const field = await until(() => one('[aria-label="Edit byte"]'), 'byte editor');
  enter(field, value);
  key(field, 'Enter');
  await until(() => !one('[aria-label="Edit byte"]') && document.activeElement === byteGrid(), 'focus back in the grid');
}

async function newScript() {
  one('[title="New script"]').click();
  await until(() => editorText() === '', 'empty editor');
}

// the ratio of every visible text to what is painted behind it.
function faintText(root) {
  const parse = color => {
    const [r, g, b, a = 1] = color.match(/[\d.]+/g).map(Number);
    return [r, g, b, a];
  };
  const mix = (top, alpha, base) => base.map((value, i) => top[i] * alpha + value * (1 - alpha));
  const light = color => {
    const [r, g, b] = color.map(value => value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const faint = [];
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const item = texts.currentNode.parentElement;
    const text = texts.currentNode.data.trim();
    if (!text || !shown(item) || item.closest(':disabled, option, svg, .xterm, .sr-only')) continue;
    let base = [255, 255, 255];
    let opacity = 1;
    const path = [];
    for (let parent = item; parent; parent = parent.parentElement) path.unshift(getComputedStyle(parent));
    for (const style of path) {
      opacity *= Number(style.opacity);
      const fill = parse(style.backgroundColor);
      base = mix(fill, fill[3] * opacity, base);
    }
    if (opacity < 0.05) continue;
    const ink = parse(path[path.length - 1].color);
    const [high, low] = [light(mix(ink, ink[3] * opacity, base)), light(base)].sort((a, b) => b - a);
    const ratio = (high + 0.05) / (low + 0.05);
    if (ratio < 4.49) faint.push(`"${text.slice(0, 24)}" ${ratio.toFixed(2)}`);
  }
  return faint;
}

// controls that take the focus but stay out of sight or under something else.
const webkit = /AppleWebKit/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent);
// the focus and a script also move a box that a user cannot scroll.
function moved(item) {
  const view = item.ownerDocument.defaultView;
  let found = false;
  for (let box = item.parentElement; box; box = box.parentElement) {
    const { overflowX, overflowY } = view.getComputedStyle(box);
    if ((!box.scrollLeft || overflowX !== 'hidden') && (!box.scrollTop || overflowY !== 'hidden')) continue;
    if (overflowX === 'hidden') box.scrollLeft = 0;
    if (overflowY === 'hidden') box.scrollTop = 0;
    found = true;
  }
  return found;
}
function hiddenControls(root) {
  const doc = root.ownerDocument;
  const hidden = [];
  for (const item of all('a[href], button, input, select, textarea, [role=grid]', root)) {
    if (item.matches(':disabled') || !shown(item) || item.type === 'file' || item.closest('[data-function-address], [role=tablist], details:not([open])')) continue;
    // the path in the footer goes away while the engine is busy.
    if (doc.defaultView.getComputedStyle(item).visibility === 'hidden') continue;
    item.focus();
    const look = () => {
      const box = item.getBoundingClientRect();
      const points = webkit ? [box.height / 4, box.height / 2] : [Math.min(box.height / 2, 10)];
      const hits = points.map(top => doc.elementFromPoint(box.left + box.width / 2, box.top + top));
      // the floating scroll bars of firefox before 100 cover the edges of their box while they show.
      if (hits.every(hit => hit !== item && hit?.contains(item))) hits.push(doc.elementFromPoint(box.left + 4, box.top + 2));
      return { box, hits, reached: hits.some(hit => hit && (item.contains(hit) || hit.closest('label')?.contains(item))) };
    };
    // webkit does not scroll for a focus that a script sets, and chromium leaves a control that shows in part where it is.
    item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const inside = !moved(item);
    let { box, hits, reached } = look();
    if (webkit && !reached) {
      // a floating scroll bar covers what stands at the edge.
      item.scrollIntoView({ block: 'center', inline: 'center' });
      moved(item);
      ({ box, hits, reached } = look());
    }
    // a grid that does not take the focus itself gives it to one of its cells.
    const focused = doc.activeElement === item || item.matches('[role=grid]:not([tabindex])') && item.querySelector('[role=gridcell] [tabindex="0"]');
    if (inside && reached && focused) continue;
    const name = node => node && (node.getAttribute('aria-label') || node.title || node.textContent.trim().slice(0, 40) || node.tagName);
    hidden.push(`${name(item)} at ${[box.left, box.top, box.width, box.height].map(Math.round)} ${!inside ? 'in a box that does not scroll' : reached ? 'without the focus' : 'under ' + name(hits[0])}`);
  }
  return hidden;
}

function record(db, store, value) {
  return new Promise((resolve, reject) => {
    const change = db.transaction(store, 'readwrite');
    change.objectStore(store).put(value);
    change.oncomplete = resolve;
    change.onerror = () => reject(change.error);
  });
}
function oldCache() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('rzweb-analysis-cache', 2);
    request.onupgradeneeded = () => {
      const { result: db } = request;
      if (!db.objectStoreNames.contains('analyses')) db.createObjectStore('analyses', { keyPath: 'hash' }).createIndex('timestamp', 'timestamp');
      if (!db.objectStoreNames.contains('binaries')) db.createObjectStore('binaries', { keyPath: 'hash' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
const digest = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
  .map(byte => byte.toString(16).padStart(2, '0')).join('');
const cached = (hash, fileName, fileSize) => ({
  hash, fileName, fileSize, timestamp: Date.now(), analysisDepth: 1, dataSize: 1024, schemaVersion: 1, complete: true,
  data: { functions: [], strings: [], imports: [], exports: [], sections: [], info: { bin: {} }, functionDetails: {} },
});

try {
  await navigator.serviceWorker.ready;
  await until(() => navigator.serviceWorker.controller, 'offline cache', 60000);
  await log('cached panels fixtures');
  const tiny = new Uint8Array(await (await fetch('/tiny')).arrayBuffer());
  const plain = tiny.slice();
  plain[plain.length - 1] ^= 1;

  await open('tiny\x1b]52;c;c3RvbGVu\x07\x1b]0;stolen\x07.elf', tiny);
  await check('a file name stays plain text in the terminal', async () => {
    await panel('Terminal');
    await until(input, 'terminal');
    await sleep(500);
    const text = await transcript();
    assert(!copied.length, 'the name wrote to the clipboard: ' + copied);
    assert(document.title === 'tiny]52;c;c3RvbGVu]0;stolen.elf - RzWeb', 'the title is ' + document.title);
    assert(text.includes('tiny]52;c;c3RvbGVu]0;stolen.elf'), 'hidden characters in ' + text.split('\n').find(line => line.includes('tiny')));
  });

  await check('the transcript button is not covered', async () => {
    await closeToasts();
    const save = button('Save transcript');
    const { left, top, width, height } = save.getBoundingClientRect();
    for (const y of [1, height / 2, height - 1]) {
      const hit = document.elementFromPoint(left + width / 2, top + y);
      assert(hit === save, `${y} px down it is under ${hit?.tagName}.${hit?.className}`);
    }
  });

  // from here the terminal draws rows that can be read.
  const { getContext } = HTMLCanvasElement.prototype;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    return kind === 'webgl2' ? null : getContext.call(this, kind, ...rest);
  };
  await panel('Disasm');
  await until(() => !input(), 'closed terminal');

  await check('output and errors wait for the terminal to come back', async () => {
    await terminal();
    const release = hold('executeCommand');
    await send('%v 0x1230+4');
    await panel('Disasm');
    await until(() => !input(), 'closed terminal');
    release();
    await sleep(500);
    await terminal();
    assert(rows().includes('0x1234'), 'lost output\n' + screen());
    await send('nosuchcommand');
    await panel('Disasm');
    await until(() => !input(), 'closed terminal');
    await sleep(700);
    await terminal();
    assert(screen().includes("Command 'nosuchcommand' does not exist"), 'lost error\n' + screen());
    assert(count(screen(), 'afl lists functions') === 1, 'second greeting');
  });

  await check('engine errors are red and shown once, warnings are yellow', async () => {
    await terminal();
    const before = count(screen(), 'does not exist');
    await run('nosuchthing');
    assert(count(screen(), 'does not exist') === before + 1, 'error shown ' + (count(screen(), 'does not exist') - before) + ' times');
    const colorOf = text => all('.xterm-rows span').find(cell => cell.textContent.includes(text))?.className;
    assert(colorOf("'nosuchthing' does not exist")?.includes('xterm-fg-1'), 'error color ' + colorOf("'nosuchthing' does not exist"));
    await run('pf nosuch');
    assert(screen().includes("unknown specifier 'n'"), 'hidden warning\n' + screen());
    assert(colorOf('unknown specifier')?.includes('xterm-fg-3'), 'warning color ' + colorOf('unknown specifier'));
    await run('/z GNU');
    assert(screen().includes('search.str.min_length'), 'an empty search without the reason\n' + screen());
  });

  await check('ctrl-c asks a running command to stop and waits for its end', async () => {
    await terminal();
    const release = hold('executeCommand');
    await send('%v 0x2220+2');
    await until(() => gates.get('executeCommand').waiting.length, 'the answer');
    key(input(), 'c', { ctrlKey: true });
    // without shared memory it can only ask about a restart.
    await until(() => rows().includes('^C') || button('Keep waiting'), 'word about the running command');
    button('Keep waiting')?.click();
    assert(!atPrompt(), 'a prompt while the command runs');
    type('next');
    release();
    await until(() => rows().includes('0x2222'), 'output on its own line');
    await until(() => lastRow().endsWith('> next'), 'typed text after the output');
    key(input(), 'c', { ctrlKey: true });
    await until(atPrompt, 'prompt');
  });

  await check('q and other keys end a long listing', async () => {
    await terminal();
    await send('pd 3300 @ 0x401000');
    await until(() => screen().includes('more lines'), 'pager');
    assert(!atPrompt(), 'a prompt while the pager waits');
    key(input(), 'a');
    key(input(), 'q');
    await until(atPrompt, 'prompt after q');
    await sleep(700);
    assert(atPrompt(), 'the listing went on');
    assert(count(await transcript(), '\n') < 2500, 'q did not stop the listing');
    await send('pd 260 @ 0x401000');
    await until(() => screen().includes('more lines'), 'pager');
    type('%v 0x3330+3');
    key(input(), 'Enter');
    await until(() => rows().includes('0x3333'), 'the command typed at the pager');
    await until(atPrompt, 'prompt');
  });

  await check('a late completion does not open over the next prompt', async () => {
    await terminal();
    const release = hold('getAutocomplete');
    type('af');
    await sleep(200);
    key(input(), 'Enter');
    await sleep(300);
    release();
    await sleep(500);
    assert(!all('[aria-label="Completions"]').some(shown), 'the list is open');
  });

  await check('editing a wrapped line leaves no copies', async () => {
    await run('%v 1');
    type('x'.repeat(400));
    await sleep(300);
    for (const name of ['ArrowLeft', 'ArrowLeft', 'Backspace', 'Backspace', 'Backspace']) key(input(), name);
    await sleep(300);
    assert(rows().filter(row => /^\[0x[0-9a-f]+\]> x+$/.test(row)).length === 1, 'copies\n' + screen());
    key(input(), 'c', { ctrlKey: true });
    await until(atPrompt, 'prompt');
  });

  await check('a changed setting keeps the typed line and its terminal', async () => {
    await terminal();
    const greetings = count(await transcript(), 'afl lists functions');
    type('%v 77');
    await until(() => lastRow().endsWith('> %v 77'), 'typed line');
    const before = input();
    const dialog = await settings('Terminal');
    await pick(dialog, 'Suggestions at once', '5');
    await closeSettings();
    await sleep(400);
    assert(lastRow().endsWith('> %v 77'), 'the typed line is gone\n' + screen());
    assert(count(await transcript(), 'afl lists functions') === greetings, 'second greeting');
    assert(input() === before, 'the terminal was opened again');
    key(input(), 'c', { ctrlKey: true });
    await until(atPrompt, 'prompt');
  });

  await check('the terminal can be read by a screen reader', async () => {
    const change = async () => {
      const dialog = await settings('Terminal');
      (await until(() => one('#terminal-screen-reader', dialog), 'setting')).click();
      await closeSettings();
    };
    await terminal();
    await change();
    await until(() => one('.xterm-accessibility')?.textContent.includes(']>'), 'readable rows');
    // the keys were said when they were pressed.
    const spoken = () => one('.xterm-accessibility .live-region').textContent;
    await terminal();
    for (const letter of 'echo') key(input(), letter);
    await until(() => lastRow().endsWith('> echo'), 'typed letters');
    await sleep(400);
    assert(!spoken(), 'the typed letters are read out again: ' + spoken());
    key(input(), 'c', { ctrlKey: true });
    await until(atPrompt, 'prompt');
    await change();
    await until(() => !one('.xterm-accessibility'), 'mode off');
  });

  await check('commands run while browser storage is full', async () => {
    await terminal();
    await withoutStorage(async () => {
      await send('%v 0x4440+4');
      await until(() => rows().includes('0x4444') && atPrompt(), 'output');
      await run('%v 0x4450+5');
      await panel('Disasm');
      await until(() => !input(), 'closed terminal');
      await terminal();
      for (const command of ['%v 0x4450+5', '%v 0x4440+4']) {
        key(input(), 'ArrowUp');
        await until(() => lastRow().endsWith('> ' + command), 'recalled ' + command);
      }
      key(input(), 'c', { ctrlKey: true });
      await until(atPrompt, 'prompt');
    });
  });

  await check('script text, name and output survive another view', async () => {
    await panel('Scripts');
    await until(editor, 'editor');
    await write('%v 0x5550+5');
    enter(one('[aria-label="Script name"], [placeholder="script.rz"]'), 'draft.rz');
    const release = hold('runScript');
    await press('Run');
    await panel('Disasm');
    await until(() => !editor(), 'closed scripts');
    release();
    await sleep(500);
    await panel('Scripts');
    await until(editor, 'editor');
    assert(editorText() === '%v 0x5550+5', 'the text became ' + editorText());
    assert(one('[placeholder="script.rz"]').value === 'draft.rz', 'the name is gone');
    await until(() => all('pre').some(item => item.textContent.includes('0x5555')), 'output');
  });

  await check('unnamed scripts do not replace each other', async () => {
    await panel('Scripts');
    await until(editor, 'editor');
    answer = true;
    await newScript();
    await write('first unnamed');
    await press('Save');
    await until(() => scriptNames().some(name => name.startsWith('Untitled')), 'saved script');
    await newScript();
    await write('second unnamed');
    await press('Save');
    await until(() => (localStorage.getItem('rzweb-scripts') ?? '').includes('second unnamed'), 'second script');
    assert(localStorage.getItem('rzweb-scripts').includes('first unnamed'), 'the first text was replaced');
    assert(new Set(scriptNames().filter(name => name.startsWith('Untitled'))).size === 2, 'names ' + scriptNames());
    await write('not saved');
    answer = false;
    questions.length = 0;
    one('[title="New script"]').click();
    await asked();
    assert(questions.length === 1 && editorText() === 'not saved', 'unsaved text was dropped without a question');
  });

  await check('an uploaded script counts as unsaved only after a change', async () => {
    await panel('Scripts');
    await until(editor, 'editor');
    answer = true;
    await attach(one('input[accept*=".js"]'), new File(['i\r\niS\r\n'], 'dos.rz'));
    await until(() => editorText() === 'i\niS', 'uploaded text');
    answer = false;
    questions.length = 0;
    one('[title="New script"]').click();
    await until(() => editorText() === '', 'empty editor');
    assert(!questions.length, 'it asks: ' + questions);
  });

  await check('a deleted script can be brought back', async () => {
    await panel('Scripts');
    await until(editor, 'editor');
    const names = scriptNames();
    const remove = one('[aria-label="Saved scripts"] [aria-label^="Delete "]');
    remove.focus({ focusVisible: true });
    await until(() => getComputedStyle(remove).opacity === '1', 'visible delete button with the focus on it');
    remove.click();
    await until(() => scriptNames().length === names.length - 1, 'shorter list');
    await press('Undo');
    await until(() => scriptNames().length === names.length, 'restored script');
  });

  await check('the name of a script shows what would turn its line around', async () => {
    await panel('Scripts');
    await until(editor, 'editor');
    answer = true;
    await newScript();
    await write('?v');
    enter(one('[placeholder="script.rz"]'), 'invoice\u202efdp.rz');
    await press('Save');
    const name = String.raw`invoice\u202efdp.rz`;
    const remove = await until(() => all('[aria-label="Saved scripts"] [aria-label^="Delete "]').find(node => node.getAttribute('aria-label') === 'Delete ' + name), 'the script by its shown name');
    assert(scriptNames().includes(name), 'the list has ' + scriptNames().join());
    remove.click();
    await until(() => says(`Deleted “${name}”`), 'the message with the shown name');
  });

  await check('a script that was not stored is not listed as saved', async () => {
    await panel('Scripts');
    await until(editor, 'editor');
    answer = true;
    await newScript();
    await write('no room for this');
    enter(one('[placeholder="script.rz"]'), 'large.rz');
    await withoutStorage(async () => {
      await press('Save');
      await until(() => says('Script not saved'), 'error message');
    });
    assert(!scriptNames().includes('large.rz'), 'it is listed');
    assert(editorText() === 'no room for this', 'the text is gone');
  });

  await check('scripts of another window are kept', async () => {
    const stored = JSON.parse(localStorage.getItem('rzweb-scripts'));
    const other = { id: 'other-window', name: 'other.rz', content: 'from the other window', updatedAt: Date.now() };
    stored.state.scripts = [other, ...stored.state.scripts];
    localStorage.setItem('rzweb-scripts', JSON.stringify(stored));
    await press('Save');
    await until(() => localStorage.getItem('rzweb-scripts').includes('no room for this'), 'saved script');
    assert(localStorage.getItem('rzweb-scripts').includes('from the other window'), 'the other script is gone');
  });

  await check('javascript is marked as trusted code', async () => {
    enter(one('[placeholder="script.rz"]'), 'tool.js');
    await until(() => says('JavaScript is trusted code here'), 'notice');
  });

  await check('instructions can be selected and followed from the keyboard', async () => {
    await go(functionAddress('main'));
    const grid = await until(() => one('[aria-label="Instructions"]'), 'listing that takes the focus');
    const lines = all('[role=row]', grid).map(row => row.dataset.offset);
    const last = lines.length - 1;
    const call = all('[role=row]', grid).findIndex(row => one('[title^="call 0x"]', row));
    const focused = () => document.getElementById(document.activeElement.getAttribute('aria-activedescendant'));
    const steps = [['ArrowDown', 1], ['End', last], ['ArrowDown', last], ['Home', 0], ['PageDown', last]];
    for (let line = last - 1; line >= call; line--) steps.push(['ArrowUp', line]);
    grid.focus();
    for (const [name, line] of steps) {
      key(document.activeElement, name);
      await until(() => focused()?.dataset.offset === lines[line], `line ${line} after ${name}`);
    }
    await until(() => Number(address().placeholder) === Number(lines[call]), 'the call in the address field');
    assert(all('button, [role=link]', grid).every(item => (item.tabIndex === 0) === focused().contains(item)), 'tab stops outside the selected row');
    key(document.activeElement, 'Enter');
    const onInc = () => focused()?.dataset.offset === String(Number(functionAddress('inc')));
    await until(onInc, 'the called function with the focus on it');
    await choice(() => one('[title=More]', focused()), 'Comment');
    const box = await until(() => one('[aria-label="Instruction comment"]'), 'comment box');
    enter(box, 'adds one');
    await sleep(100);
    key(box, 'Enter');
    await until(() => says('; adds one') && onInc(), 'the comment with the focus on its row');
    await choice(() => one('[title=More]', focused()), 'Comment');
    key(await until(() => one('[aria-label="Instruction comment"]'), 'comment box'), 'Escape');
    await until(() => !one('[aria-label="Instruction comment"]') && onInc(), 'the row after a closed box');
  });

  await check('the split hex pane follows a write in the terminal', async () => {
    await terminal();
    const main = functionAddress('main');
    const row = Number(main) & ~15;
    const bytes = () => hexRow(row - 0x400000);
    await go(main);
    await choice(() => one('[aria-label="Second pane"]:enabled'), 'Hex');
    await terminal();
    await until(bytes, 'bytes of main');
    await unlock();
    await run('wx abcdef @ ' + row);
    await until(() => bytes()?.startsWith('ab cd ef'), 'new bytes, still ' + bytes());
    await choice(() => one('[aria-label="Second pane"]:enabled'), 'Single pane');
  });

  await check('bytes can be selected and edited from the keyboard', async () => {
    await panel('Hex');
    await unlock();
    (await until(byteGrid, 'byte grid')).focus();
    key(byteGrid(), 'Home', { ctrlKey: true });
    await until(() => hexRow(0)?.startsWith('7f 45 4c 46'), 'bytes');
    for (let i = 0; i < 8; i++) {
      key(document.activeElement, 'ArrowRight');
      await sleep(0);
    }
    // the worker answers in order, so a move of the cursor waits behind the bytes.
    const releases = [hold('patchFile'), hold('seek')];
    await typeByte('5a');
    await typeByte('5b');
    for (const release of releases) release();
    await until(() => hexRow(0).startsWith('7f 45 4c 46 02 01 01 00 5a 5b'), 'two bytes edited one after the other');
    await typeByte('5');
    await until(() => says('Byte at 0xa not changed') && says('Enter an even number of hex digits.'), 'why one digit is refused');
    const range = () => one('[data-bytes]').textContent;
    await until(() => range() === '0xa', 'cursor on the refused byte');
    const cell = text => all('[role=gridcell]', byteGrid()).find(item => item.textContent === text);
    const click = (item, options) => item.dispatchEvent(new MouseEvent('click', { bubbles: true, ...options }));
    for (const [act, wanted] of [
      [() => key(byteGrid(), 'Home', { ctrlKey: true }), '0x0'],
      [() => key(byteGrid(), 'ArrowRight', { shiftKey: true }), '0x0 to 0x1, 2 bytes'],
      [() => key(byteGrid(), 'ArrowRight'), '0x2'],
      [() => click(cell('5b'), { shiftKey: true }), '0x2 to 0x9, 8 bytes'],
      [() => click(cell('7f')), '0x0'],
    ]) {
      act();
      await until(() => range() === wanted, wanted);
    }
  });

  await check('stale tables say so and can be read again', async () => {
    for (const name of ['Strings', 'Sections']) {
      await panel(name);
      await until(() => one(`table[aria-label="${name} records"] tbody tr`), 'rows in ' + name);
    }
    await panel('Hex');
    await unlock();
    await until(() => hexRow(0)?.startsWith('7f 45 4c 46'), 'bytes');
    byteGrid().focus();
    // padding, so that it stays an elf file.
    key(byteGrid(), 'Home', { ctrlKey: true });
    for (let i = 0; i < 8; i++) {
      key(document.activeElement, 'ArrowRight');
      await sleep(0);
    }
    await typeByte('5c');
    for (const name of ['Strings', 'Sections']) {
      await panel(name);
      const table = await until(() => one(`section[aria-label="${name}"]`), name);
      await until(() => all('[role=status]', table).some(item => item.textContent.includes('The file changed after this report was read')), 'stale note in ' + name);
      const release = hold('reloadReport');
      await press('Reload', table);
      await until(() => table.textContent.includes('Reading this report again'), 'busy state in ' + name);
      assert(!button('Reload', table), 'a second reload can start in ' + name);
      release();
      await until(() => !says('Reading this report again') && !table.textContent.includes('The file changed'), 'fresh ' + name);
      assert(!button('Reload', table), 'the reload button stays in ' + name);
      assert(one(`table[aria-label="${name} records"] tbody tr`), 'no rows in ' + name);
    }
  });

  await check('a failed byte search is not an empty result', async () => {
    await panel('Hex');
    enter(await until(() => one('[placeholder="text…"], [placeholder="41 ?? 4f"]'), 'search field'), 'ELF');
    gates.set('searchFileBytes', { error: 'Search stopped' });
    one('[title="Search (Enter)"]').click();
    await until(() => says('Search failed') && says('Search stopped'), 'error message');
    assert(!says('No matches'), 'it says that nothing matches');
  });

  await check('a search export has every match', async () => {
    await command('Search workspace');
    const dialog = await until(() => one('[role=dialog]'), 'search');
    const field = label => all('label', dialog).find(item => item.textContent.trim().startsWith(label));
    choose(one('select', field('Search in')), 'bytes');
    enter(await until(() => one('input', field('Search query')), 'query'), '00');
    await press('Find', dialog);
    const total = await until(() => /([\d,.]+) matches/.exec(dialog.textContent)?.[1].replace(/\D/g, ''), 'match count');
    assert(Number(total) > 10000, 'only ' + total + ' matches in the fixture');
    const { manifest, rows } = JSON.parse(await download('workspace-matches.json',
      () => choice(() => one('[aria-label="Export Workspace matches"]:not(:disabled)', dialog), 'Export Workspace matches as JSON')));
    assert(rows.length === Number(total) && manifest.rows === rows.length, `${rows.length} of ${total} matches in the file`);
    assert(manifest.options.text === '00' && manifest.options.mode === 'bytes', 'the file does not say what was searched');
  });

  const palette = async text => {
    key(document.body, 'k', { ...mod, code: 'KeyK' });
    const field = await until(() => address().getAttribute('aria-expanded') === 'true' && address(), 'open field');
    enter(field, text);
    await sleep(400);
    return field;
  };

  await check('a function with a name like a number opens with enter', async () => {
    await terminal();
    const [inc, main] = ['inc', 'main'].map(functionAddress);
    await run('afn add @ ' + inc);
    await until(() => functionRow('add'), 'renamed function');
    key(await palette('add'), 'Enter');
    await until(() => address().getAttribute('aria-expanded') === 'false', 'closed list');
    await until(() => address().placeholder === inc, 'function address, not ' + address().placeholder);
    // digits are decimal, as in the address field.
    key(await palette(String(Number(main))), 'Enter');
    await until(() => address().placeholder === main, 'bare address, not ' + address().placeholder);
  });

  await check('palette entries can be clicked and are found by their own name', async () => {
    await palette('main');
    const item = offers()[0];
    const box = item.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    assert(item.contains(top), 'a click goes to ' + top?.tagName);
    enter(address(), 'zq');
    await until(() => says('Strings are searched from three characters on'), 'why strings are missing');
    enter(address(), 'shortcut');
    await sleep(300);
    key(address(), 'Enter');
    const dialog = await until(() => one('[role=dialog]'), 'dialog');
    assert(dialog.textContent.includes('Keyboard shortcuts'), 'it opened ' + dialog.textContent.slice(0, 20));
  });

  await check('a list that begins with a filter leaves the keyboard of a phone down', async () => {
    const { matchMedia } = window;
    const begins = async name => {
      await command(name);
      const dialog = await until(() => one('[role=dialog]'), name);
      await until(() => dialog.contains(document.activeElement), 'the focus in ' + name);
      const field = document.activeElement.matches('input');
      await press('Close', dialog);
      await until(() => !one('[role=dialog]'), 'closed ' + name);
      return field;
    };
    try {
      for (const touch of [true, false]) {
        window.matchMedia = query => query === '(pointer: coarse)' ? Object.assign(new EventTarget(), { matches: touch, media: query }) : matchMedia.call(window, query);
        for (const name of ['Engine log', 'Settings', 'Keyboard shortcuts']) assert(await begins(name) !== touch, `${name} begins ${touch ? 'in its field on a phone' : 'outside its field'}`);
      }
    } finally {
      window.matchMedia = matchMedia;
    }
  });

  await check('old cached analyses are named before they are deleted', async () => {
    const db = await oldCache();
    await record(db, 'analyses', cached(await digest(tiny), 'tiny', tiny.length));
    await record(db, 'analyses', { ...cached('f'.repeat(64), 'only-copy.bin', 4096), projectData: new Uint8Array(1) });
    db.close();
    const dialog = await settings('Storage');
    await until(() => dialog.textContent.includes('2 cached binaries'), 'two entries');
    questions.length = 0;
    answer = false;
    await press('Clear all', dialog);
    await asked();
    assert(questions[0].includes('only-copy.bin'), 'the question does not name the analysis without a project: ' + questions[0]);
    assert(dialog.textContent.includes('2 cached binaries'), 'deleted without a yes');
    answer = true;
    const { clear } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.clear = () => { throw new DOMException('Fixture refusal', 'UnknownError'); };
    try {
      await press('Clear all', dialog);
      await until(() => says('Cached analysis not deleted'), 'error message');
    } finally {
      IDBObjectStore.prototype.clear = clear;
    }
    assert(dialog.textContent.includes('2 cached binaries'), 'it reports a clear that failed');
    const current = all('button', dialog).find(item => item.textContent.startsWith('Clear tiny'));
    assert(current, 'no button with the name of the open file');
    await until(() => !current.disabled, 'enabled button');
    current.click();
    await until(() => dialog.textContent.includes('1 cached binary'), 'one entry left');
    await press('Clear all', dialog);
    await until(() => dialog.textContent.includes('0 cached binaries'), 'empty cache');
  });

  await check('the runtime report names each plugin with its license, source and commit', async () => {
    const dialog = await settings('Engine report');
    const named = await until(() => all('dt', dialog).find(node => node.textContent === 'jsdec'), 'the plugin');
    assert(/^BSD-3-Clause, https:\/\/github\.com\/rizinorg\/jsdec[0-9a-f]{40}$/.test(named.nextElementSibling.textContent), named.nextElementSibling.textContent);
    await closeSettings();
  });

  await check('a problem report is shown before it is saved and leaves names out', async () => {
    const dialog = await settings('Engine report');
    const text = () => one('[aria-label="Problem report"]', dialog)?.textContent;
    const report = JSON.parse(await until(text, 'report'));
    assert(report.browser === navigator.userAgent && report.engine.manifest && report.page.isolated === !!globalThis.crossOriginIsolated, 'versions are missing');
    assert(!text().includes('tiny') && report.failures.every(row => Object.keys(row).join() === 'at,call'), 'it tells more than it says');
    one('input[type=checkbox]', dialog).click();
    await until(() => JSON.parse(text()).open?.file.startsWith('tiny'), 'the file name on request');
    assert(await download('rzweb-report.json', () => button('Save report', dialog).click()) === text(), 'the saved text differs');
    await closeSettings();
  });

  await check('text is readable in every theme', async () => {
    const still = document.createElement('style');
    still.textContent = '* { transition: none !important; animation: none !important }';
    document.head.append(still);
    const faint = [];
    for (const view of ['Hex', 'Strings', 'Scripts', 'Explorer', 'Disasm']) {
      await panel(view);
      await sleep(400);
      const themes = all('input[name=theme]', await settings('General'));
      assert(themes.length === 10, themes.length + ' themes');
      for (const theme of themes) {
        theme.click();
        await sleep(50);
        faint.push(...faintText(document.body).map(item => theme.value + ', ' + view + ': ' + item));
      }
      await closeSettings();
    }
    still.remove();
    assert(!faint.length, faint.length + ' faint texts\n' + faint.slice(0, 12).join('\n'));
  });

  const frame = document.createElement('iframe');
  Object.assign(frame.style, { position: 'fixed', inset: '0', width: '640px', height: '400px', zIndex: 999 });
  // mac keyboards type [ and | with option and a digit.
  async function openWindow() {
    const pretend = () => Object.defineProperty(frame.contentWindow.Navigator.prototype, 'platform', { configurable: true, get: () => 'MacIntel' });
    for (let tries = 0; tries < 20; tries++) {
      frame.src = '/';
      if (!frame.isConnected) document.body.append(frame);
      const old = frame.contentWindow.document;
      // the first page of a frame gets the window of the empty one, so this is there before its scripts.
      if (!tries) pretend();
      else frame.contentWindow.location.reload();
      await until(() => frame.contentWindow.document !== old && frame.contentWindow.location.href !== 'about:blank', 'second window');
      if (tries) pretend();
      const picker = await until(() => one('[aria-label="File upload"]', frame.contentDocument), 'file picker in the second window');
      if (frame.contentWindow.navigator.platform === 'MacIntel') return picker;
    }
    throw new Error('no second window');
  }

  const sizes = { 'at 200% zoom': [640, 400], 'on a phone': [360, 740], 'on a phone held sideways': [740, 360] };
  async function resize(size) {
    [frame.style.width, frame.style.height] = sizes[size].map(length => length + 'px');
    await sleep(300);
  }
  async function openFile(picker, look = () => {}) {
    const doc = frame.contentDocument;
    const other = tiny.slice();
    other[other.length - 1] ^= 2;
    await attach(picker, new frame.contentWindow.File([other], 'second'));
    await until(() => button('Analyze', doc), 'chosen file');
    await look('chosen file');
    await press('Analyze', doc);
    // on a small screen the functions are behind a button.
    await until(() => one('[aria-label=Places], [aria-label="Show function list"]', doc), 'workspace in the second window', 60000);
    await functionList(doc);
    await until(() => one('[data-function-name]', doc), 'analysis in the second window', 60000);
  }
  // a part of the suite can begin with each of the checks that use it.
  async function secondWindow() {
    if (!frame.isConnected) await openFile(await openWindow());
    return frame.contentDocument;
  }
  await check('every control of the home page can be reached in a small window', async () => {
    const picker = await openWindow();
    const doc = frame.contentDocument;
    const lost = [];
    const look = async part => {
      for (const size of Object.keys(sizes)) {
        await resize(size);
        lost.push(...hiddenControls(doc.body).map(name => part + ' ' + size + ': ' + name));
      }
    };
    await look('home page');
    await openFile(picker, look);
    assert(!lost.length, lost.join('\n'));
  });
  for (const size of Object.keys(sizes)) await check('every control can be reached ' + size, async () => {
    const doc = await secondWindow();
    await resize(size);
    enter(one('[aria-label="Search functions"]', await functionList(doc)), 'main');
    const row = await until(() => one('[data-function-name$="main"]', doc), 'main in the second window');
    one('button', row).click();
    const lost = [];
    const tabInView = when => {
      const [list, tab] = ['[role=tablist]', '[role=tab][data-state=active]'].map(name => one('[role=dialog] ' + name, doc).getBoundingClientRect());
      if (tab.left < list.left - 1 || tab.right > list.right + 1) lost.push(when + ': the open tab is out of sight');
    };
    const room = all('span', row).find(node => node.textContent === row.dataset.functionName).clientWidth;
    if (room < 80) lost.push('a function name has ' + room + ' px');
    for (const view of ['Terminal', 'Disasm', 'Hex', 'Strings', 'Scripts', 'Explorer', 'Sections', 'Graph', 'Call graph', 'Xrefs', 'Flags']) {
      await panel(view, doc);
      // a new terminal moves its input to the cursor with the first prompt.
      if (view === 'Terminal') await until(() => one('.xterm-helper-textarea', doc)?.style.left, 'prompt in the second window');
      await sleep(500);
      if (view.includes('Graph')) await until(() => button('Map', doc), 'diagram in ' + view);
      await closeToasts(doc);
      lost.push(...hiddenControls(doc.body).map(name => view + ': ' + name));
    }
    await command('Settings', doc);
    for (const section of ['General', 'Terminal', 'Analysis', 'Storage', 'Assistant', 'Engine report', 'Engine']) {
      openTab(await until(() => all('[role=dialog] [role=tab]', doc).find(tab => tab.textContent.trim() === section), section));
      await sleep(300);
      lost.push(...hiddenControls(one('[role=dialog]', doc)).map(name => section + ': ' + name));
      const { scrollWidth, clientWidth } = one('[role=dialog] [role=tabpanel][data-state=active]', doc).parentElement;
      if (scrollWidth > clientWidth) lost.push(section + ': ' + (scrollWidth - clientWidth) + ' px are cut off');
      tabInView(section);
    }
    await press('Close', doc);
    await until(() => !one('[role=dialog]', doc), 'closed settings');
    await command('Engine report', doc);
    await until(() => one('[role=dialog] [role=tab][data-state=active]', doc)?.textContent === 'Engine report', 'the report of the engine');
    await sleep(300);
    tabInView('Engine report');
    await press('Close', doc);
    await until(() => !one('[role=dialog]', doc), 'closed settings');
    for (const title of ['Search workspace', 'Run analysis', 'Compare analysis', 'Project history']) {
      await command(title, doc);
      const dialog = await until(() => one('[role=dialog]', doc), title);
      await sleep(300);
      lost.push(...hiddenControls(dialog).map(name => title + ': ' + name));
      if (dialog.scrollWidth > dialog.clientWidth) lost.push(title + ': ' + (dialog.scrollWidth - dialog.clientWidth) + ' px are cut off');
      key(doc.activeElement, 'Escape');
      await until(() => !one('[role=dialog]', doc), 'closed ' + title);
    }
    assert(!lost.length, lost.join('\n'));
  });

  await check('option and a digit still type symbols on a mac', async () => {
    const doc = await secondWindow();
    await panel('Strings', doc);
    const field = await until(() => one('[aria-label="Filter Strings"]', doc), 'filter');
    const views = () => all('[aria-label=Views] [aria-selected=true]', doc).map(tab => tab.textContent.trim()).join();
    field.focus();
    const typed = key(field, '|', { altKey: true, code: 'Digit7' });
    await sleep(300);
    assert(!typed.defaultPrevented && views() === 'Strings', 'the key opened ' + views());
    key(field, '¡', { altKey: true, code: 'Digit1' });
    await until(() => views() === 'Terminal', 'terminal from option and 1');
  });
  frame.remove();

  await check('history belongs to the project until it is shared', async () => {
    await terminal();
    await run('%v 0x6660+6');
    await open('plain.elf', plain);
    await terminal();
    key(input(), 'ArrowUp');
    await sleep(300);
    assert(atPrompt(), 'it offers a command of the other project: ' + lastRow());
    await pick(await settings('Terminal'), 'Command history', 'One list');
    await closeSettings();
    await run('%v 0x7770+7');
    projectTab('tiny').click();
    await until(() => projectTab('tiny').getAttribute('aria-pressed') === 'true', 'first project');
    await terminal();
    key(input(), 'ArrowUp');
    await until(() => lastRow().endsWith('> %v 0x7770+7'), 'shared command');
    key(input(), 'c', { ctrlKey: true });
  });

  await check('the cached analysis of the project in front is the one to clear', async () => {
    projectTab('plain').click();
    await until(() => projectTab('plain').getAttribute('aria-pressed') === 'true', 'second project');
    const db = await oldCache();
    for (const [name, bytes] of [['tiny', tiny], ['plain.elf', plain]]) {
      await record(db, 'analyses', cached(await digest(bytes), name, bytes.length));
    }
    const names = () => new Promise(resolve => {
      const request = db.transaction('analyses').objectStore('analyses').getAll();
      request.onsuccess = () => resolve(request.result.map(entry => entry.fileName));
    });
    const dialog = await settings('Storage');
    answer = true;
    (await until(() => all('button', dialog).find(item => /^Clear (?!all$)/.test(item.textContent.trim()) && !item.disabled), 'button for one analysis')).click();
    await until(async () => (await names()).length === 1, 'one entry left');
    assert((await names())[0] === 'tiny', 'the analysis of the other project was deleted');
    db.close();
    await press('Clear all', dialog);
    await until(() => dialog.textContent.includes('0 cached binaries'), 'empty cache');
    await closeSettings();
  });

  await check('two projects that both show scripts keep their own text', async () => {
    const scripts = async name => {
      projectTab(name).click();
      await until(() => projectTab(name).getAttribute('aria-pressed') === 'true', name);
      await panel('Scripts');
      await until(editor, 'editor');
    };
    await scripts('tiny');
    await write('from tiny');
    enter(one('[placeholder="script.rz"]'), 'tiny.js');
    await scripts('plain');
    assert(editorText() !== 'from tiny', 'the text of the other project');
    await write('from plain');
    enter(one('[placeholder="script.rz"]'), 'plain.rz');
    for (const [name, script] of [['tiny', 'tiny.js'], ['plain', 'plain.rz']]) {
      await scripts(name);
      await sleep(300);
      assert(editorText() === 'from ' + name, name + ' shows ' + editorText());
      assert(one('[placeholder="script.rz"]').value === script, name + ' shows ' + one('[placeholder="script.rz"]').value);
      assert(says('JavaScript is trusted code here') === (name === 'tiny'), 'the language of the other project');
    }
  });

  // hex opens at the address of the page.
  const firstByte = async () => key(await until(() => one('[aria-label="File bytes"]'), 'hex rows'), 'Home', { ctrlKey: true });

  await check('a tab closed while its bytes load reports no error', async () => {
    projectTab('plain').click();
    await panel('Strings');
    // the view asks for its first bytes when it opens.
    hold('readFileSlice');
    await panel('Hex');
    await until(() => gates.get('readFileSlice').waiting.length, 'bytes on their way');
    one('[aria-label="Close plain.elf"]').click();
    // the text of its script was never saved.
    await press('Close without saving');
    await until(() => !projectTab('plain'), 'closed tab');
    await sleep(500);
    assert(!says('Bytes not loaded'), 'an error for a closed tab');
  });

  await check('a large file scrolls row by row and lists all its strings on request', async () => {
    const large = new Uint8Array(50 * 1024 * 1024);
    large.set(tiny);
    large.set(new TextEncoder().encode('\0words behind the last section\0'), 40 * 1024 * 1024);
    await open('large.elf', large);
    await panel('Hex');
    await firstByte();
    await until(() => firstOffset() === 0, 'first row');
    await sleep(500);
    let last = 0;
    for (let i = 0; i < 12; i++) {
      // what a browser does with a wheel.
      // safari 14 scrolls for an event of a script as well.
      const box = one('[aria-label="File bytes"]');
      const to = box.scrollTop + 100;
      box.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
      box.scrollTop = to;
      await sleep(150);
      const at = firstOffset();
      assert(at > last && at - last <= 6 * 16, `one notch went from 0x${last.toString(16)} to 0x${at.toString(16)}`);
      // the cursor is far above by now. a pane that changes its height stays where it was scrolled to.
      if (i === 8) one('[aria-label="File bytes"]').style.marginBottom = '40px';
      last = at;
    }
    const grid = one('[aria-label="File bytes"]');
    key(grid, ' ');
    await sleep(150);
    const step = firstOffset() - last;
    assert(step > 0 && step <= grid.clientHeight / 20 * 16, `the space bar went ${step} bytes down`);
    await panel('Strings');
    const table = await until(() => one('section[aria-label="Strings"]'), 'strings');
    await until(() => button('Reload', table), 'reload button');
    assert(!table.textContent.includes('words behind the last section'), 'already complete');
    await press('Reload', table);
    enter(one('[aria-label="Filter Strings"]', table), 'behind the last');
    await until(() => table.textContent.includes('words behind the last section'), 'string outside the sections', 60000);
  });

  await log(problems.length ? 'FAIL ' + problems.length + ' checks: ' + problems.join('; ') : 'PASS terminal, scripts, hex, search, palette, settings and tables');
} catch (error) {
  await log('FAIL ' + error + '\n' + (error.stack || ''));
}
