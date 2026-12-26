// a file whose names, strings, members and edits mean something to html, svg, spreadsheets, terminals and rizin itself. all of it stays text.
// run it with RZWEB_SUITE=scripts/test-hostile.mjs npm run test:offline
import {
  find, all, button, says, check, expect, until, pause, problems, type, give, upload, home, workspace, settled, view, functions, listing, line, comment, unlock,
  pane, readTerminal, readDownloads, screen, command, explorer, choice, history, openPalette, offers, dismiss, run, stroke, page,
} from '/suite/page-kit.mjs';
import { views } from '/suite/frame-kit.mjs';
import { hostileElf, texts } from '/suite/hostile-elf.mjs';

const name = '"><b data-hostile onclick=hostile()>=1+1&amp;.elf';
const markup = '[data-hostile], [onerror], [onload], [onclick]';
window.hostile = () => { problems.push('a text of the file ran'); };
new MutationObserver(changes => {
  for (const { addedNodes } of changes) for (const node of addedNodes)
    if (node.nodeType === 1 && !node.closest('[data-planted]') && (node.matches(markup) || node.querySelector(markup))) problems.push('a text of the file became ' + node.outerHTML.slice(0, 200));
}).observe(document.documentElement, { subtree: true, childList: true });
let reported = [];
addEventListener('securitypolicyviolation', event => { reported.push(event.violatedDirective + ' ' + event.blockedURI); });
const asked = () => performance.getEntriesByType('resource').filter(({ name }) => name.includes('hostile.test'));
const quiet = () => {
  expect(!reported.length, 'the policy of the page was needed: ' + reported);
  expect(!asked().length, 'the page asked for ' + asked().map(({ name }) => name));
  expect(document.title && !document.title.includes('\u202e'), 'the title is ' + JSON.stringify(document.title));
};

const file = readDownloads();
readTerminal();
const opened = () => workspace(name, new Blob([hostileElf()]));
// all rows of a table pass by.
async function scrolled() {
  for (const box of all('main *').filter(node => node.scrollHeight > node.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(node).overflowY))) {
    for (let at = 0; at < Math.min(box.scrollHeight, 6000); at += box.clientHeight || 400) {
      box.scrollTop = at;
      await pause(30);
    }
    box.scrollTop = 0;
  }
}

check('the policy of the page runs no script that a text brings', async () => {
  const place = document.createElement('div');
  let ran = false;
  place.dataset.planted = '';
  window.planted = () => { ran = true; };
  place.innerHTML = '<img src="data:," onerror="planted()">';
  document.body.append(place);
  await until(() => reported.length, 'report of the policy', 5000);
  place.remove();
  reported = [];
  expect(!ran, 'the script ran');
});

check('names and strings of a file are text in every view', async () => {
  const engine = await opened();
  for (const title of await views()) {
    await view(title);
    await settled(engine);
    await scrolled();
    quiet();
  }
  await view('Imports');
  await until(() => says(texts[0]) && says(texts[6]), 'the names of the imports as they are');
});

check('functions with these names are listed, drawn and called', async () => {
  const engine = await opened();
  for (const title of ['Disasm', 'Graph', 'Call graph']) {
    await view(title);
    for (let i = 0; i < functions().length; i += 5) {
      functions()[i].querySelector('[aria-label^="Open function "]').click();
      await settled(engine);
      await pause(50);
    }
  }
  quiet();
});

check('every record type shows and exports them as text', async () => {
  const engine = await opened();
  await view('Explorer');
  const types = await until(() => find('[aria-label="Record type"]'), 'the types');
  for (const kind of [...types.querySelectorAll('[data-table], option')].map(node => node.dataset.table ?? node.value)) {
    await explorer(kind);
    await settled(engine);
    await scrolled();
    const save = () => all('[aria-label^="Export "]:not(:disabled)').find(node => node.closest('main') && node.textContent.trim() === 'Export');
    if (!save()) continue;
    const label = save().getAttribute('aria-label'), title = label.slice(7);
    const saved = {};
    for (const format of ['CSV', 'JSON']) {
      await choice(save, `${label} as ${format}`);
      saved[format] = new TextDecoder().decode(await file(title.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.' + format.toLowerCase()));
    }
    const cells = [...saved.CSV.matchAll(/(?:^\ufeff?|,|\r?\n)(?:"((?:[^"]|"")*)"|([^",\r\n]*))/g)].map(([, quoted, plain]) => quoted ?? plain);
    const formulas = cells.filter(cell => /^\s*[=+\-@\uff1d\uff0b\uff0d\uff20]/.test(cell) && !/^-?\d+$/.test(cell));
    expect(!formulas.length, title + ' has a formula: ' + JSON.stringify(formulas.slice(0, 3)));
    JSON.parse(saved.JSON);
  }
  quiet();
});

check('a saved graph is a picture without scripts, links and foreign parts', async () => {
  const engine = await opened();
  for (const [title, name] of [['Graph', 'cfg.svg'], ['Call graph', 'call.svg']]) {
    await view(title);
    functions()[0].querySelector('[aria-label^="Open function "]').click();
    await settled(engine);
    await until(() => button('Export') && find('[data-graph]')?.getAttribute('aria-busy') !== 'true', title);
    await choice(() => button('Export'), 'SVG');
    const text = new TextDecoder().decode(await file(name)), drawing = new DOMParser().parseFromString(text, 'image/svg+xml');
    expect(!drawing.querySelector('parsererror'), title + ' is no svg: ' + drawing.querySelector('parsererror')?.textContent);
    const wrong = [...drawing.querySelectorAll('*')].find(node => /^(script|foreignObject|image|a|b|img|iframe)$/i.test(node.localName) || [...node.attributes].some(({ name, value }) => /^on|^data-hostile/i.test(name) || /href$/i.test(name) && !value.startsWith('#') || /url\(\s*['"]?(https?:|\/\/)/i.test(value)));
    expect(!wrong, title + ' has ' + wrong?.outerHTML.slice(0, 200));
  }
});

check('the terminal prints the bytes of a file and does nothing that they say', async () => {
  const engine = await opened();
  await view('Disasm');
  await pane('terminal');
  await command(engine, 'echo before');
  await until(() => /^before$/m.test(screen()), 'the first answer');
  const { title } = document, at = '0x' + (0x404001 + texts.slice(0, 11).reduce((size, text) => size + new TextEncoder().encode(text).length + 1, 0)).toString(16);
  await command(engine, `pr 57 @ ${at}`);
  await command(engine, 'echo after');
  await until(() => /^.*after$/m.test(screen()), 'the answer after the bytes');
  await pause(300);
  expect(/^before$/m.test(screen()) && screen().includes('link'), 'the bytes changed the screen: ' + screen());
  expect(!/after\n.*\[\d+;\d+R/.test(screen()), 'the terminal typed an answer: ' + screen());
  expect(document.title === title, 'the bytes named the page ' + document.title);
  expect(!find('.xterm a, .xterm-hover'), 'the bytes made a link');
  // each of the names would set a flag at one of these places, if it was ever part of a command.
  await command(engine, 'fl~0x0000000');
  await command(engine, 'echo flags');
  await until(() => /^.*flags$/m.test(screen()), 'the flags');
  expect(!/0x0000000\d +\d+ +\w/.test(screen()), 'a name of the file ran as a command: ' + screen());
  await pane('none');
  quiet();
});

check('an address in the output opens only after a question', async () => {
  const engine = await opened();
  await view('Disasm');
  await pane('terminal');
  const address = 'http://hostile.test/' + 'long'.repeat(12), visited = [], { open, confirm } = window;
  await command(engine, 'echo ' + address);
  const row = () => all('.xterm-rows > div').findLast(row => row.textContent.startsWith('http'));
  await until(row, 'the address in the output');
  const press = async () => {
    const { left, top, height } = row().getBoundingClientRect();
    for (const kind of ['mousemove', 'mousedown', 'mouseup']) {
      find('.xterm-screen').dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true, view: window, clientX: left + 40, clientY: top + height / 2 }));
      await pause(100);
    }
  };
  try {
    let answer = false, wide;
    const words = [];
    window.open = (...given) => { visited.push(given); return null; };
    window.confirm = text => {
      const box = find('[data-question]');
      wide = box.scrollWidth > box.clientWidth;
      words.push(text);
      return answer;
    };
    await press();
    await until(() => words.length === 1 && !find('[data-question]'), 'the question');
    expect(words[0].includes(address), 'the question says ' + words[0]);
    expect(!wide, 'the address is wider than the question');
    expect(!visited.length, 'it was opened without a yes');
    answer = true;
    await press();
    await until(() => visited.length, 'the opened address');
    expect(visited.join() === [address, '_blank', 'noopener,noreferrer'].join(), 'it opened ' + visited);
  } finally {
    Object.assign(window, { open, confirm });
  }
  await pane('none');
  quiet();
});

check('comments, notes and the history show edits as text', async () => {
  const engine = await opened();
  await unlock();
  await view('Disasm');
  functions()[0].querySelector('[aria-label^="Open function "]').click();
  await until(() => line(0x401000), 'the first line');
  for (const [i, text] of [texts[0], texts[2], texts[14], texts[16], texts[24]].entries()) {
    await comment(0x401000 + i * 12, text);
    stroke(find('[aria-label="Instruction comment"]'), 'Enter');
    await until(() => !find('[aria-label="Instruction comment"]'), 'the saved comment');
    await settled(engine);
    await until(() => line(0x401000 + i * 12).getAttribute('aria-label').includes(text), 'the comment ' + text);
  }
  for (const title of ['Decompiler', 'Pseudo-disassembly', 'Graph']) if ((await views()).includes(title)) {
    await view(title);
    await settled(engine);
  }
  await history();
  await pause(300);
  await dismiss();
  type(await openPalette(), '"><b');
  await until(() => offers().length, 'what the search found');
  await pause(500);
  await dismiss();
  quiet();
});

check('members of an archive with these names are listed, and open under a safe one', async () => {
  await home();
  const block = text => { const data = new Uint8Array(512); data.set(new TextEncoder().encode(text)); return data; };
  const small = new Uint8Array(await page.tiny.arrayBuffer());
  const parts = [];
  for (const member of ['../../"><b data-hostile onclick=hostile()>', '/etc/=1+1', '\u202egnp.exe', '__proto__']) {
    const head = block(member);
    head.set(new TextEncoder().encode('0000644\x000000000\x000000000\x00' + small.length.toString(8).padStart(11, '0') + '\x0000000000000\x00        0'), 100);
    head.set(new TextEncoder().encode('ustar\x0000'), 257);
    head.set(new TextEncoder().encode(head.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\x00 '), 148);
    parts.push(head, small, new Uint8Array((512 - small.length % 512) % 512));
  }
  give(await until(upload, 'home page'), new Blob([...parts, new Uint8Array(1024)]), '</title><b data-hostile>\u202e.tar');
  await until(() => says('data-hostile onclick') && says('1+1'), 'the members');
  await pause(500);
  quiet();
});

await run('names of a file stay text');
