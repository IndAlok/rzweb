// programs whose names are made to mislead: elements of html, marks that turn the line around, bytes that are no text, names of a megabyte.
// run it with RZWEB_SUITE=scripts/test-misleading.mjs npm run test:offline
import { all, analyzed, button, check, dismiss, entered, expect, find, fixture, functions, give, graph, home, offers, open, openPalette, pane, pause, recordType, run, runCommand, says, settled, stroke, type, until, upload, view, views } from '/suite/page-kit.mjs';
import { hostileElf } from '/suite/hostile-elf.mjs';

const element = '<img src=x onerror=globalThis.planted=1><s>', turned = '\u202e', unseen = '\u200b';
const encode = text => typeof text === 'string' ? new TextEncoder().encode(text) : text;

// the sample with other names. those of functions and sections get any length, `words` keep the one they have.
async function disguised(names, words = {}) {
  const file = new Uint8Array(await (await fixture('debug-pie')).arrayBuffer());
  const table = new DataView(file.buffer);
  const text = new TextDecoder('ascii').decode(file);
  for (const [from, to] of Object.entries(words)) {
    const name = encode(to);
    expect(name.length === from.length, `the new name of ${from} has ${name.length} bytes`);
    expect(text.includes(from + '\0'), 'the sample has no ' + from);
    for (let at = -1; (at = text.indexOf(from + '\0', at + 1)) >= 0;) file.set(name, at);
  }
  const long = at => Number(table.getBigUint64(at, true));
  const sections = Array.from({ length: table.getUint16(60, true) }, (_, index) => long(40) + index * 64);
  const parts = [file];
  let end = file.length;
  // the table of these names moves to the end of the file.
  const move = (strings, users) => {
    const from = long(strings + 24);
    let size = 1;
    const added = [new Uint8Array(1)];
    for (const at of users) {
      const start = from + table.getUint32(at, true), old = text.slice(start, text.indexOf('\0', start));
      const name = encode(names[old] ?? file.slice(start, start + old.length));
      table.setUint32(at, size, true);
      added.push(name, new Uint8Array(1));
      size += name.length + 1;
    }
    table.setBigUint64(strings + 24, BigInt(end), true);
    table.setBigUint64(strings + 32, BigInt(size), true);
    parts.push(...added);
    end += size;
  };
  const symbols = sections.find(at => table.getUint32(at + 4, true) === 2);
  move(sections[table.getUint32(symbols + 40, true)], Array.from({ length: long(symbols + 32) / 24 }, (_, index) => long(symbols + 24) + index * 24));
  move(sections[table.getUint16(62, true)], sections);
  return new Blob(parts);
}

// characters that nobody sees, that turn a line around or that are half of a pair.
const raw = /[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u061c\u200b\u200e\u200f\u2028-\u202e\u2066-\u2069]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const shown = ['title', 'aria-label', 'aria-description', 'placeholder', 'alt'];
const wrong = new Set();
function look(where) {
  const add = (what, node) => wrong.add(`${where}: ${what} in ${node.closest('[aria-label]')?.getAttribute('aria-label').slice(0, 40)} ${node.outerHTML.slice(0, 200)}`);
  if (globalThis.planted) wrong.add(where + ': a name ran as a script');
  for (const node of all('s, img[src=x]')) add('a name became an element', node);
  for (const node of all('body, body *')) {
    if (['SCRIPT', 'STYLE'].includes(node.tagName) || node.closest('[data-hidden-text]')) continue;
    for (const text of [...[...node.childNodes].filter(part => part.nodeType === 3).map(part => part.data), ...shown.map(name => node.getAttribute(name) ?? ''), node.value ?? '']) {
      const found = raw.exec(text);
      if (found) add('\\u' + found[0].charCodeAt(0).toString(16) + ' in ' + JSON.stringify(text.slice(Math.max(0, found.index - 20), found.index + 20)), node);
      if (/\bundefined\b|\[object |\bNaN\b|TypeError|RangeError|SyntaxError/.test(text)) add(text.slice(0, 200), node);
      if (text.length > 20000) add(`a text of ${text.length} characters`, node);
    }
  }
  const { scrollWidth, scrollHeight } = document.documentElement;
  if (scrollWidth > innerWidth || scrollHeight > innerHeight) wrong.add(`${where}: the page has ${scrollWidth} x ${scrollHeight} in a window of ${innerWidth} x ${innerHeight}`);
}
function sound() {
  const found = [...wrong];
  wrong.clear();
  expect(!found.length, `${found.length} places\n` + found.join('\n'));
}

async function walk(engine) {
  const names = await views();
  expect(names.length > 5, 'the menu has only ' + names);
  for (const name of names) {
    await view(name);
    await settled(engine);
    await pause(300);
    look(name);
  }
  await view('Explorer');
  const types = await until(() => find('[aria-label="Record type"]'), 'types of records');
  for (const kind of [...types.querySelectorAll('[value], [data-table]')].map(node => node.dataset.table ?? node.getAttribute('value'))) {
    await recordType(kind);
    await settled(engine);
    await pause(100);
    look('records of ' + kind);
  }
  for (const kind of ['hex', 'graph']) {
    await pane(kind);
    await settled(engine);
    look('second pane with ' + kind);
  }
  await pane('none');
  for (const title of ['Search workspace', 'Run analysis', 'Compare analysis', 'Project history', 'Settings']) {
    await runCommand(title);
    const dialog = await until(() => find('[role=dialog]'), title);
    await settled(engine);
    await pause(200);
    look(title);
    for (const part of dialog.querySelectorAll('[role=tab]')) {
      part.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await settled(engine);
      await pause(200);
      look(title + ' ' + part.textContent);
    }
    await dismiss();
  }
}

check('names that turn lines around or look like html are only text in every view', async () => {
  const data = await disguised({
    sum: element + 'sum', other: 'txt' + turned + 'exe' + unseen, _start: new Uint8Array([0x61, 0xff, 0xed, 0xa0, 0x80, 0x1b, 0x5b, 0x33, 0x31, 0x6d]),
    frame_dummy: `_Z${element.length}${element}v`, 'sample.c': element + turned + '.c', '.data': element, '.rodata': '.r' + turned + 'o' + unseen, '.bss': '\n\r\x07\x7f', '.comment': '__proto__',
  }, {
    other: '<s>\x1bo', printf: '<s>' + unseen, 'libc.so.6': '<s>' + turned + '.so', '/fixture': '/<s>' + turned + 'f', 'sample.c': '<s>' + turned + '.c',
    'unsigned char': '<s>' + turned + '<i>char', 'GLIBC_2.34': '<s>' + turned + '_2.3', 'long int': '<s>' + unseen + '_t',
  });
  // the name of a file loses the mark.
  give(await until(upload, 'home page'), data, 'sum' + turned + 'gnp<s>.exe');
  (await until(() => says('Header preview') && !says('Reading…') && button('Analyze'), 'analyze button')).click();
  look('the header preview');
  const engine = await analyzed(await entered('sumgnp<s>.exe'));
  look('the first view');
  open('main');
  await settled(engine);
  await walk(engine);
  sound();
});

check('a name that rizin could not write whole stands beside its own in every place, and finds the function', async () => {
  await home();
  const name = '\u8a08\u7b97', quoted = `\u201c${name}\u201d`, right = '\u062d\u0633\u0627\u0628';
  give(await until(upload, 'home page'), new Blob([hostileElf([name, right, 'Foo<int>(char)', 'plain_name'])]), 'signs.elf');
  (await until(() => says('Header preview') && !says('Reading\u2026') && button('Analyze'), 'analyze button')).click();
  const engine = await analyzed(await entered('signs.elf'));
  const rows = () => functions().map(row => [row.dataset.functionName, /\u201c(.*)\u201d/.exec(row.textContent)?.[1]].join(' '));
  await until(() => rows().includes('sym. ' + name), 'the name in the list');
  expect(rows().some(row => row.endsWith(' ' + right)) && rows().includes('sym.Foo_int__char Foo<int>(char)') && rows().includes('sym.plain_name '), rows().join('\n'));
  const filter = find('[aria-label="Search functions"]');
  type(filter, name);
  await until(() => functions().length === 1 && rows()[0] === 'sym. ' + name, 'the function by its name in the file');
  type(filter, '');
  await settled(engine);
  await view('Disasm');
  await until(() => all('[data-offset]').some(row => /call *sym\. .*;/.test(row.textContent) && row.textContent.includes(quoted)), 'the name behind the call');
  type(await openPalette(), name);
  await until(() => offers()[0]?.textContent.includes('Original name ' + quoted), 'the function in the search');
  stroke(document.activeElement, 'Enter');
  await until(() => find('main [data-head]')?.textContent.startsWith('sym. ' + quoted) && find('[data-offset]')?.textContent.includes('sym. ' + quoted), 'the name above its listing');
  if (!find('aside[aria-label=Inspector]')) await runCommand('Inspector');
  await until(() => [...find('aside[aria-label=Inspector]')?.querySelectorAll('dl > div') ?? []].some(row => row.textContent === 'Original name' + name), 'the name in the inspector');
  await view('Graph');
  await until(() => find('main [data-graph-head]')?.textContent.startsWith('sym. ' + quoted), 'the name above the graph');
  // the blocks are called by their addresses there.
  await until(() => /0x401[0-9a-f]{3}/.test(graph()), 'the blocks as a list');
  expect(!graph().includes(name), 'the list has the name without the one of rizin: ' + graph());
  await view('Call graph');
  await until(() => graph().includes('sym. ' + quoted), 'the name in the call graph');
  sound();
});

check('names of a megabyte leave every view usable', async () => {
  await home();
  const long = 'A'.repeat(2 ** 20);
  const data = await disguised({ sum: long + '1', other: (element + ' ').repeat(20000), 'sample.c': long + '.c', '.data': '.' + long, '.comment': '\u4e2d'.repeat(2 ** 18) });
  give(await until(upload, 'home page'), data, long + '.exe');
  (await until(() => says('Header preview') && !says('Reading…') && button('Analyze'), 'analyze button')).click();
  look('the header preview');
  const engine = await analyzed(await entered('A'.repeat(255)));
  open('main');
  await settled(engine);
  await walk(engine);
  sound();
});

await run('hostile names');
