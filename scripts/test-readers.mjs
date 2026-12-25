// the page of test-readers.py: one way through it with the keyboard alone. the keys come from outside, through the system.
const { keys } = globalThis;
const log = message => fetch('/log?' + encodeURIComponent(message));
const find = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function ask(what, value) {
  const hex = [...new TextEncoder().encode(JSON.stringify(value))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const answer = await fetch(`${keys}${what}?${hex}`);
  const data = await answer.json();
  if (!answer.ok) throw Error(data);
  return data;
}

// what has the keyboard, for the log.
function place() {
  const node = document.activeElement;
  const row = document.getElementById(node?.getAttribute('aria-activedescendant'));
  return !node || node === document.body ? 'page' : [node.getAttribute('role') ?? node.tagName.toLowerCase(),
    node.getAttribute('aria-label') ?? node.id ?? '', row ? 'at ' + (row.getAttribute('aria-label') ?? row.textContent).slice(0, 60) : (node.getAttribute('aria-label') ? '' : node.textContent.slice(0, 40))].filter(Boolean).join(' ');
}

async function until(probe, step, limit = 20000) {
  const end = performance.now() + limit;
  for (;;) {
    const value = probe();
    if (value) return value;
    if (performance.now() > end) throw Error('no ' + step);
    await pause(50);
  }
}

async function hear(what, quiet = 1) {
  const words = await ask('listen', quiet);
  await log(`  ${what} (${place()})${words.map(line => '\n      ' + line).join('') || '\n      nothing'}`);
  return words;
}
async function press(...stroke) {
  await ask('press', stroke);
  return hear(stroke.join('+'));
}
async function write(words) {
  await ask('type', words);
  return hear('types ' + words);
}
// with one key as often as it takes to get there.
async function go(there, key = ['Tab'], most = 40) {
  for (let i = 0; i < most; i++) {
    if (there(document.activeElement)) return;
    await press(...key);
  }
  throw Error(`not reached with ${most} times ${key.join('+')}`);
}
// escape until it is closed: a reader can keep the first one for itself.
async function leave(selector) {
  for (let i = 0; i < 3 && find(selector); i++) await press('Escape');
  if (find(selector)) throw Error('still open: ' + selector);
}
const reads = words => node => (node.getAttribute('aria-label') || node.textContent).trim().startsWith(words);
const inside = selector => node => node.closest(selector);

const steps = {
  'the start page': async () => { await until(() => document.hasFocus(), 'window in front'); await hear('opened', 4); },
  'the sample is chosen': async () => {
    // a private one asks before it is closed.
    await go(node => node.type === 'checkbox');
    await press('Space');
    await go(reads('Try a sample'), ['Shift', 'Tab']);
    await press('Enter');
    await until(() => find('footer[aria-label=Status]'), 'workspace', 120000);
    await hear('workspace', 2);
    await until(() => find('footer[aria-label=Status]').textContent.includes('Analysis complete'), 'end of the analysis', 120000);
    await hear('analysis', 3);
  },
  'the list of functions': async () => {
    await go(inside('[aria-label=Functions]'), ['Shift', 'F6'], 12);
    await go(node => node.getAttribute('aria-label') === 'Search functions');
    await write('main');
    await press('Down');
    await press('Down');
    await press('Up');
    await press('Enter');
  },
  'the listing': async () => {
    await go(inside('main'), ['F6'], 12);
    await go(node => node.getAttribute('aria-label') === 'Instructions');
    for (let i = 0; i < 3; i++) await press('Down');
    await press(';');
    await write('checked by ear');
    await press('Enter');
    await press('N');
    await write('ear_name');
    await press('Enter');
  },
  'the graph and its list': async () => {
    await press('Space');
    await until(() => find('main[aria-label=Graph]'), 'graph');
    await hear('graph', 2);
    for (let i = 0; i < 2; i++) await press('Down');
    await go(node => node.matches('[data-graph]'), ['Alt', '5'], 2);
    await go(reads('List'), ['Shift', 'Tab']);
    await press('Enter');
    for (let i = 0; i < 4; i++) await press('Tab');
  },
  'the bytes': async () => {
    await press('Alt', '3');
    await until(() => find('main[aria-label=Hex]'), 'bytes');
    await hear('bytes', 2);
    await press('Right');
    await write('9');
    await go(node => node.title === 'Unlock editing');
    await press('Enter');
    await go(node => node.getAttribute('aria-label') === 'File bytes', ['Alt', '3'], 2);
    await write('90');
    await press('Enter');
    await press('Ctrl', 'Z');
    await hear('undone', 2);
  },
  'the strings': async () => {
    await press('Ctrl', 'K');
    await write('strings');
    await press('Enter');
    await until(() => find('main[aria-label=Strings]'), 'strings');
    await hear('strings', 2);
    await press('Ctrl', 'F');
    await write('har');
    await press('Tab');
    for (let i = 0; i < 3; i++) await press('Down');
  },
  'the palette': async () => {
    await press('Ctrl', 'K');
    await write('main');
    await press('Down');
    await press('Down');
    await press('Escape');
  },
  'the settings': async () => {
    await press('Ctrl', ',');
    await until(() => find('[role=dialog]'), 'settings');
    await hear('settings', 2);
    for (let i = 0; i < 4; i++) await press('Tab');
    await leave('[role=dialog]');
    await press('Ctrl', ',');
    await write('screen reader');
    await go(reads('Screen reader mode'));
    await press('Enter');
    await go(node => node.type === 'checkbox' || node.getAttribute('role') === 'switch');
    await press('Space');
    await leave('[role=dialog]');
  },
  'a dialog and its end': async () => {
    await press('Ctrl', 'K');
    await write('run analysis');
    await press('Enter');
    await until(() => find('[role=dialog]'), 'dialog');
    await hear('dialog', 2);
    await press('Tab');
    await leave('[role=dialog]');
  },
  'the terminal': async () => {
    await press('Ctrl', '`');
    await until(() => find('.xterm-helper-textarea'), 'terminal');
    await hear('terminal', 2);
    await write('echo hello');
    await press('Enter');
    await write('afl~main');
    await press('Enter');
    await press('Ctrl', '`');
  },
  'the assistant without a key': async () => {
    await press('Ctrl', 'K');
    await write('assistant');
    await press('Enter');
    await hear('assistant', 2);
    for (let i = 0; i < 5; i++) await press('Tab');
  },
  'closed with unsaved work': async () => {
    await go(inside('header'), ['Shift', 'F6'], 12);
    await go(node => node.title === 'Close tab');
    await press('Enter');
    await until(() => find('[role=dialog], [role=alertdialog]'), 'question');
    await hear('question', 2);
    await press('Tab');
    await press('Tab');
    await leave('[role=dialog], [role=alertdialog]');
  },
  'a file that cannot be opened': async () => {
    await press('Ctrl', 'K');
    await write('back to home');
    await press('Enter');
    await go(reads('Discard'));
    await press('Enter');
    await until(() => find('[aria-label="File upload"]'), 'start page');
    await hear('start page', 2);
    // the window for files belongs to the system, not to the page.
    const choose = file => {
      const files = new DataTransfer();
      files.items.add(file);
      const field = find('[aria-label="File upload"]');
      field.files = files.files;
      field.dispatchEvent(new Event('change', { bubbles: true }));
    };
    choose(new File([], 'empty.bin'));
    await hear('an empty file', 2);
    choose(new File(['PK\x03\x04 cut off'], 'broken.zip'));
    await until(() => document.body.textContent.includes('is damaged'), 'word of the damage');
    await hear('a damaged file', 2);
  },
};

const failed = [];
for (const [name, step] of Object.entries(steps)) {
  await log('== ' + name);
  try {
    await step();
    await log('ok ' + name);
  } catch (error) {
    failed.push(name);
    await log(`not ok ${name}: ${error.message}, dialogs: ${all('[role=dialog], [role=alertdialog]').map(node => node.textContent.slice(0, 80))}`);
    if (error instanceof TypeError) break;
    await ask('press', ['Escape']).catch(() => undefined);
  }
}
await log(failed.length ? 'FAIL ' + failed.join('; ') : 'PASS readers');
