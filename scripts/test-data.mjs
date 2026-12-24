// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-data.mjs npm run test:offline
import {
  page, find, all, button, says, pause, check, expect, until, type, choose, give, fixture, tab, upload, show, entered, workspace, add,
  home, settled, analyzed, view, go, line, address, bytesAt, byteAtCursor, byteCommand, pane, submit, command, named, unlock, dismiss, openPalette, run, runCommand,
  blocked, choice, rowChoice, offer, stroke, records, explorer, details, reads, frame, savedProject, mod, openSettings, resume, readTerminal, closeNotices, screen,
} from '/suite/page-kit.mjs';

readTerminal();
const files = new Map();
HTMLAnchorElement.prototype.click = async function () {
  files.set(this.download, new Uint8Array(await (await fetch(this.href)).arrayBuffer()));
};
async function download(name, start) {
  files.delete(name);
  start();
  return until(() => files.get(name), 'the file ' + name);
}
let copied = '';
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { copied = text; } } });
const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join(' ');

async function opened(name, file = name) {
  if (tab(name)) return show(name);
  const data = typeof file === 'string' ? await fixture(file) : file;
  if (!find('[aria-label="Add binary"]')) return workspace(name, data);
  // the oldest browsers hold four files at once.
  const tabs = all('[title="Close tab"]');
  if (tabs.length === 4) {
    tabs.find(close => close.getAttribute('aria-label') !== 'Close debug-pie').click();
    await until(() => all('[title="Close tab"]').length === 3, 'room for ' + name);
  }
  await add(name, data);
  return analyzed(await entered(name));
}
async function openedRaw(name, data) {
  await home();
  give(await until(upload, 'home page'), new Blob([data]), name);
  await until(() => says('Header preview') && !says('Reading…'), 'header preview');
  const profile = await until(() => find('[aria-label="Target profile"]'), 'target profile');
  choose(profile, [...profile.options].find(option => option.textContent.includes('x86, 64-bit')).value);
  type(await until(() => find('[aria-label="Raw base address"]'), 'base address'), '0x10000');
  (await until(() => button('Analyze'), 'analyze button')).click();
  const engine = await entered(name);
  await settled(engine);
  return engine;
}
const table = title => find('[aria-label="' + title + ' records"]');
const headings = title => [...table(title).tHead.rows[0].cells].map(cell => cell.textContent.trim());
const cell = (title, row, column) => row.cells[headings(title).indexOf(column)];
const rowOf = (title, text) => [...table(title).tBodies[0].rows].find(row => [...row.cells].some(cell => cell.textContent === text));

const leads = async row => [...(await details(row)).querySelectorAll('button')].map(node => node.textContent).filter(Boolean);

check('an import leads to its relocation, and names without a place lead nowhere', async () => {
  await opened('debug-pie');
  await view('Imports');
  const row = await until(() => table('Imports') && rowOf('Imports', '__libc_start_main'), 'the import');
  expect(cell('Imports', row, 'PLT or IAT').textContent === '—', 'an import without a stub shows one');
  const slot = cell('Imports', row, 'Relocation').querySelector('button');
  expect(slot?.textContent === '0x3fc0', 'the slot reads ' + slot?.textContent);
  slot.click();
  await until(() => address() === '0x3fc0', 'the slot');
  const relocation = await explorer('irj', '__libc_start_main');
  const { 'Virtual address': from, Destination: to } = reads(relocation());
  expect(from === '0x3fc0' && to === '0x4030', `the relocation leads from ${from} to ${to}`);
  expect((await leads(relocation)).includes('Destination'), 'no link to what the relocation resolves to');
  for (const [kind, name] of [['isj', 'crtstuff.c'], ['iSSj', 'GNU_STACK']]) {
    const row = await explorer(kind, name);
    const { 'Virtual address': at, 'File offset': offset } = reads(row());
    expect(at === '—' && offset === '—', `${name} has a place: ${at} ${offset}`);
    const places = await leads(row);
    expect(!places.length, name + ' leads to ' + places);
  }
});

check('header fields, hashes, versions and maps are records', async () => {
  await opened('debug-pie');
  const field = await explorer('ihj', 'Machine');
  const { Detail: value, 'File offset': offset } = reads(field());
  expect(value.includes('0x003e') && offset === '0x12', `the field reads ${value} at ${offset}`);
  const places = await leads(field);
  expect(places.join() === '0x12,File bytes', 'the field leads to ' + places);
  button('File bytes').click();
  await until(() => byteAtCursor() === '3e', 'the machine byte');
  // the kit appends the project name to its bytes.
  const digest = await crypto.subtle.digest('SHA-256', await new Blob([await fixture('debug-pie'), 'debug-pie']).arrayBuffer());
  const hash = await explorer('iTj', 'sha256');
  expect(hash().textContent.includes([...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')),
    'the hash reads ' + hash().textContent);
  await explorer('iVj', 'GLIBC_2.2.5');
  const map = reads((await explorer('omlj', 'fmap.LOAD2'))());
  expect(map['Virtual address'] === '0x2000' && map['File offset'] === '0x2000', 'the map reads ' + JSON.stringify(map));
});

check('the info panel writes wide addresses in hexadecimal', async () => {
  await opened('high.elf');
  await view('Info');
  await until(() => says('Entry points'), 'entry points');
  const panel = document.body.innerText;
  expect(panel.includes('0xffff800000001000'), 'the entry point is not readable');
  const decimal = panel.match(/\b184466\d+/g);
  expect(!decimal, 'decimal addresses: ' + decimal);
});

check('views of the headers say that the file changed, and read it again on request', async () => {
  const engine = await workspace('patched', await fixture('tiny'));
  await unlock();
  const entry = async byte => {
    await view('Terminal');
    await until(() => find('.xterm-helper-textarea'), 'the terminal');
    await command(engine, `e io.va=false;wx ${byte} @ 0x18;e io.va=true`);
  };
  const old = () => all('main [role=status]').find(node => node.textContent.includes('The file changed after this report was read.') && node.getClientRects().length);
  const again = async (what, shown) => {
    await until(old, 'the note in ' + what);
    button('Reload', old().parentElement).click();
    await until(() => !old() && shown(), 'the changed ' + what);
  };
  await entry('30');
  await view('Info');
  const shown = at => find('main').textContent.includes(at);
  await until(() => shown('0x401020'), 'the entry point from before');
  await again('info', () => shown('0x401030'));
  await view('Sections');
  await until(() => find('[aria-label="Sections records"] tbody tr'), 'sections');
  expect(!old(), 'the sections are still called old');
  await entry('40');
  const first = await explorer('iej');
  await until(() => first()?.textContent.includes('401030'), 'the entry point from before');
  await until(old, 'the note in entry points');
  const file = await download('entry-points-read-before-the-last-change.json', () => choice(() => find('[aria-label="Export Entry points"]'), 'Export Entry points as JSON, read before the last change'));
  expect(JSON.parse(new TextDecoder().decode(file)).manifest.part === 'read before the last change', 'the file does not say that its rows are old');
  await searchIn('symbols', 'main');
  button('Find').click();
  await until(() => says('The file changed after its symbols were read. Reload them in the explorer'), 'the note in the search');
  await dismiss();
  await again('entry points', () => first()?.textContent.includes('401040'));
  expect(!shown('0x401030'), 'the entry point from before is still listed');
  await explorer('tj');
  expect(!old(), 'types are not read from the headers');
});

// a real click has a pause between its parts.
const clickOn = async node => {
  for (const kind of ['mousedown', 'mouseup', 'click']) {
    node.dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true }));
    await null;
  }
};
const layout = () => find('[role=grid][aria-label="Sections in memory and in the file"]');

check('the layout of the sections is one stop, and leads to memory and into the file', async () => {
  await opened('fixture.nes');
  await view('Info');
  await until(() => layout() && says(`ROM and ROM_MIRROR share ${16384..toLocaleString('en')} bytes of the file.`), 'what lies on top of each other');
  await opened('debug-pie');
  await view('Info');
  await until(layout, 'the layout');
  const rows = () => [...layout().querySelectorAll('[role=row][data-at]')];
  const chosen = () => document.getElementById(layout().getAttribute('aria-activedescendant'));
  const part = name => rows().find(row => row.querySelector('[role=gridcell]').textContent === name);
  const place = (name, kind) => part(name).querySelector(`[data-kind=${kind}]`);
  expect(layout().tabIndex === 0 && !layout().querySelector('[tabindex="0"]'), 'there are stops in the layout');
  layout().focus();
  for (const [key, at] of [['Home', 0], ['ArrowDown', 1], ['ArrowDown', 2], ['ArrowUp', 1], ['End', rows().length - 1], ['ArrowDown', rows().length - 1], ['Home', 0]]) {
    stroke(layout(), key);
    await until(() => chosen() === rows()[at], `part ${at} after ${key}`);
  }
  const code = place('.text', 'address').textContent;
  await clickOn(place('.text', 'address'));
  await until(() => address() === code && line(code), 'the code');
  await view('Info');
  await until(() => layout() && chosen() === part('.text'), 'the same part again');
  layout().focus();
  stroke(layout(), 'c', { ctrlKey: true });
  await until(() => copied === '.text', 'the copied name');
  stroke(layout(), 'Enter');
  await until(() => !layout() && line(code), 'the code by a key');
  await view('Info');
  await until(layout, 'the layout again');
  const entries = () => all('[role=menu] [role^=menuitem]').map(item => item.dataset.label);
  part('.rodata').firstElementChild.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 90, clientY: 90 }));
  await until(() => find('[role=menu]'), 'the menu of a part');
  expect(['open 0x2000', 'show 0x2000 in hex', 'copy name', 'copy address', 'copy file offset'].every(name => entries().includes(name)), 'it has ' + entries());
  stroke(document.activeElement, 'Escape');
  await until(() => !find('[role=menu]') && document.activeElement === layout(), 'a closed menu');
  await clickOn(place('.rodata', 'file'));
  await until(() => byteAtCursor() === '01', 'the first byte of .rodata');
});

check('facts can be copied, opened and explained, and their page keeps its place', async () => {
  await opened('debug-pie');
  await view('Info');
  const sheet = () => find('[role=region][aria-label="Binary info"]');
  const fact = name => [...sheet()?.querySelectorAll('dt') ?? []].find(node => node.textContent === name)?.nextElementSibling;
  const digest = await crypto.subtle.digest('SHA-256', await new Blob([await fixture('debug-pie'), 'debug-pie']).arrayBuffer());
  await until(() => fact('SHA-256'), 'the hashes');
  button('Copy sha-256', fact('SHA-256')).click();
  await until(() => copied === hex(new Uint8Array(digest)).replaceAll(' ', ''), 'the copied hash');
  button('Copy size', fact('Size')).click();
  await until(() => copied === fact('Size').textContent.replace(/ bytes.*/, '').replaceAll(',', ''), 'the size as a number');
  const parts = [...sheet().querySelectorAll('[data-stops]')].filter(part => part.querySelector('[data-stop]'));
  expect(parts.length > 4 && parts.every(part => part.querySelectorAll('[data-stop][tabindex="0"]').length === 1), 'a part has no stop, or several');
  const stops = [...sheet().querySelectorAll('[data-stop]')];
  stops[0].focus();
  for (const [key, at] of [['ArrowRight', 1], ['ArrowRight', 2], ['ArrowLeft', 1], ['End', stops.length - 1], ['Home', 0]]) {
    stroke(document.activeElement, key);
    expect(document.activeElement === stops[at], `stop ${stops.indexOf(document.activeElement)} after ${key}`);
  }
  expect(!says('Memory with data in it cannot be executed.') && fact('NX').parentElement.title === 'Memory with data in it cannot be executed.', 'NX does not say what it means');
  button('What they mean').click();
  await until(() => fact('NX').textContent.includes('Memory with data in it cannot be executed.'), 'the meanings');
  button('Hide meanings').click();
  for (const width of [940, 760, 620, 500, 390, 286]) {
    sheet().style.width = width + 'px';
    await frame();
    await frame();
    await until(() => sheet().scrollWidth <= sheet().clientWidth, `page that fits into ${width} px`);
  }
  const lists = [...sheet().querySelectorAll('button')].filter(node => node.textContent === 'Open in Explorer').map(node => node.getAttribute('aria-label'));
  expect(lists.length > 1 && lists.every(name => name?.startsWith('Open in Explorer, ')) && new Set(lists).size === lists.length, 'links with the same name: ' + lists);
  sheet().style.width = '';
  await frame();
  // the scroll event comes late, sometimes after the next view.
  sheet().scrollTop = 300;
  await view('Flags');
  await until(() => table('Flags')?.querySelector('tbody [aria-rowindex]'), 'another view');
  table('Flags').scrollTop = 200;
  await view('Info');
  await until(() => sheet()?.scrollTop === 300, 'the same place');
  await view('Flags');
  await until(() => table('Flags')?.scrollTop === 200, 'the same place in the table');
  await view('Info');
  await until(sheet, 'the page');
  sheet().querySelector('td [aria-label="Address 0x1050"]').click();
  await until(() => address() === '0x1050', 'the entry point');
});

check('the plugins of the engine are a list with license and command, and lead to the explorer', async () => {
  await opened('tiny');
  await view('Info');
  const sheet = () => find('[role=region][aria-label="Binary info"]');
  const lead = () => sheet()?.querySelector('[aria-label="Open in Explorer, Plugins"]');
  await until(lead, 'the list of plugins');
  const row = [...sheet().querySelectorAll('[aria-label="Plugins"] tbody tr, [aria-label="Plugins"] li')].find(node => node.textContent.startsWith('jsdec'))?.textContent;
  expect(/^jsdec.*?([0-9a-f]{8}|\d+\.\d).*BSD-3-Clause.*pdd/.test(row) && !/Bits/.test(row), 'jsdec reads ' + row);
  lead().click();
  await until(() => [...document.querySelectorAll('table tbody tr')].some(node => node.getClientRects().length && node.textContent.includes('java')), 'the plugins in the explorer');
});

check('the record types are one list, and keys choose from it', async () => {
  await opened('debug-pie');
  await explorer('iSj');
  const list = find('[role=listbox][aria-label="Record type"]');
  const chosen = () => document.getElementById(list.getAttribute('aria-activedescendant'));
  expect(list.tabIndex === 0 && !list.querySelector('[tabindex]') && chosen().dataset.table === 'iSj', 'the list starts at ' + chosen().textContent);
  list.focus();
  for (const [keys, kind] of [[['ArrowDown'], 'omlj'], [['ArrowUp'], 'iSj'], [[...'reloc'], 'irj'], [['Home'], 'iIj'], [['End'], 'yaraMj']]) {
    for (const key of keys) stroke(list, key);
    await until(() => chosen().dataset.table === kind && table(chosen().textContent), `${kind} after ${keys.join('')}`);
    expect(all('[role=option][aria-selected=true]').length === 1 && document.activeElement === list, 'another type is chosen too');
  }
});

check('strings of a raw file lead to the code that uses them, before and after they are read again', async () => {
  const data = new Uint8Array(0x40);
  // push rbp; lea rdi, [0x10020]; pop rbp; ret
  data.set([0x55, 0x48, 0x8d, 0x3d, 0x18, 0, 0, 0, 0x5d, 0xc3]);
  data.set(new TextEncoder().encode('kept in rom'), 0x20);
  const engine = await openedRaw('rom', data);
  await pane('terminal');
  await command(engine, 'af @ 0x10000');
  await view('Strings');
  const found = () => table('Strings') && rowOf('Strings', 'kept in rom');
  const placed = () => cell('Strings', found(), 'Virtual address').textContent;
  await until(found, 'the string');
  expect(placed() === '0x10020', 'the string lies at ' + placed());
  type(find('[aria-label="Shortest string to read"]'), '3');
  button('Read again').click();
  await until(() => says('e search.str.min_length=3;izzj'), 'the list read from three characters');
  expect(placed() === '0x10020', 'after reading again the string lies at ' + placed());
  await rowChoice(found, 'References');
  await until(() => table('Cross-references') && rowOf('Cross-references', '0x10001'), 'the reference');
});

check('strings can be read from another length and in another encoding', async () => {
  const price = [0xd7, 0xd9, 0xc9, 0xc3, 0xc5, 0x40, 0x5b, 0xf4, 0xf2]; // PRICE £42 in british ebcdic
  await opened('prices', new Blob([await fixture('tiny'), Uint8Array.of(0, 0, 97, 98, 99, 0, 0, ...price, 0, 0)]));
  await view('Strings');
  const filter = text => type(find('[aria-label="Filter Strings"]'), text);
  await until(() => table('Strings'), 'strings');
  filter('crt1.o');
  await until(() => rowOf('Strings', 'crt1.o'), 'the first list');
  filter('PRICE');
  await until(() => says('guesses hidden') && rowOf('Strings', 'prices') && !rowOf('Strings', 'PRICE $42'), 'the number of guesses that are held back');
  find('[aria-label="Show guessed strings"]').click();
  await until(() => rowOf('Strings', 'PRICE $42'), 'the text as rizin guesses it');
  find('[aria-label="Hide guessed strings"]').click();
  await until(() => !rowOf('Strings', 'PRICE $42'), 'the text hidden again');
  await explorer('izzj', 'prices');
  type(find('[aria-label="Filter records"]'), 'PRICE $42');
  await until(() => says('guesses hidden') && says('No matches.'), 'the guesses that the explorer holds back');
  find('[aria-label="Show guessed strings"]').click();
  await until(() => rowOf('All strings', 'PRICE $42'), 'the guess in the explorer');
  find('[aria-label="Hide guessed strings"]').click();
  await explorer('isj');
  expect(!says('guesses hidden'), 'symbols count guesses');
  await view('Strings');
  const read = (minimum, encoding) => {
    type(find('[aria-label="Shortest string to read"]'), minimum);
    choose(find('[aria-label="Read strings as"]'), encoding);
    button('Read again').click();
  };
  filter('abc');
  await until(() => says('No matches.'), 'no short string');
  read('3', 'guess');
  await until(() => rowOf('Strings', 'abc'), 'the short string');
  expect(find('[aria-label="Shortest string to read"]').value === '3', 'the form forgot its length');
  read('4', 'ebcdicuk');
  filter('PRICE');
  await until(() => rowOf('Strings', 'PRICE £42'), 'the text in its encoding');
  // rows show a moment before the read counts as done.
  await until(() => says('e str.encoding=ebcdicuk;izzj'), 'the settings that the table names');
  filter('crt1.o');
  await pane('terminal');
  submit('e str.encoding=guess');
  await until(() => rowOf('Strings', 'crt1.o') && find('[aria-label="Read strings as"]').value === 'guess', 'the usual list');
  const only = find('[aria-label="String encoding"]');
  const other = [...only.options].map(option => option.value).find(name => name && name !== 'ascii');
  filter('');
  choose(only, other);
  await until(() => column('Strings', 'Encoding').every(name => name === other), 'the strings in ' + other);
  read('4', 'ascii');
  filter('crt1.o');
  await until(() => rowOf('Strings', 'crt1.o') && column('Strings', 'Encoding').every(name => name === 'ascii'), 'the list without ' + other);
  expect(find('[aria-label="String encoding"]').value === '', 'a choice that the list does not have');
});

const selected = title => document.getElementById(table(title)?.getAttribute('aria-activedescendant'));
const place = row => Number(row.getAttribute('aria-rowindex')) - 1;
const count = title => Number(table(title).getAttribute('aria-rowcount')) - 1;
const head = (title, name) => table(title).tHead.rows[0].cells[headings(title).indexOf(name)];
const column = (title, name) => records(title).map(cells => cells[headings(title).indexOf(name)]);

check('a table is one stop for the keyboard, and its keys select, open, copy and filter', async () => {
  await opened('debug-pie');
  await view('Sections');
  const rows = await until(() => table('Sections'), 'sections');
  expect(rows.tabIndex === 0 && all('[aria-label="Sections records"] tbody [tabindex="0"]').length === 0, 'there are stops in the rows');
  rows.focus();
  await until(() => selected('Sections') && place(selected('Sections')) === 1, 'the first row');
  for (const [key, at] of [['ArrowDown', 2], ['ArrowDown', 3], ['End', count('Sections')], ['ArrowDown', count('Sections')], ['Home', 1]]) {
    stroke(rows, key);
    await until(() => selected('Sections') && place(selected('Sections')) === at, `row ${at} after ${key}`);
  }
  stroke(rows, '.');
  const filter = find('[aria-label="Filter Sections"]');
  await until(() => document.activeElement === filter && filter.value === '.', 'the letter in the filter');
  type(filter, '.text');
  await until(() => count('Sections') === 1 && says('1 of '), 'one section');
  stroke(filter, 'ArrowDown');
  await until(() => document.activeElement === rows && cell('Sections', selected('Sections'), 'Name').textContent === '.text', 'the rows with the focus');
  const start = cell('Sections', selected('Sections'), 'Virtual address').textContent;
  stroke(rows, ' ');
  const details = await until(() => find('[aria-label="Details of .text"]'), 'the details');
  expect(details.textContent.includes(start) && details.querySelector('pre').textContent.includes('"vsize"'), 'the details are ' + details.textContent);
  stroke(details.querySelector('button'), 'Escape');
  await until(() => !find('[aria-label="Details of .text"]') && document.activeElement === rows, 'closed details');
  stroke(rows, 'c', mod);
  await until(() => copied === '.text', 'the copied name');
  stroke(rows, 'Enter');
  await until(() => address() === start && line(start), 'the start of the section');
  await view('Sections');
  await until(() => selected('Sections') && count('Sections') === 1, 'the same row again');
  type(find('[aria-label="Filter Sections"]'), '');
  await until(() => place(selected('Sections')) > 1 && cell('Sections', selected('Sections'), 'Name').textContent === '.text', 'the row among all others');
});

check('a column sorts in three steps and keeps the width that somebody gives it', async () => {
  await opened('debug-pie');
  await view('Sections');
  await until(() => table('Sections'), 'sections');
  const native = column('Sections', 'Name').join();
  const sizes = () => column('Sections', 'Size').map(Number);
  for (const [order, compare] of [['ascending', (a, b) => a - b], ['descending', (a, b) => b - a]]) {
    head('Sections', 'Size').querySelector('button').click();
    await until(() => head('Sections', 'Size').getAttribute('aria-sort') === order, order);
    expect(sizes().join() === sizes().sort(compare).join(), order + ': ' + sizes());
  }
  head('Sections', 'Size').querySelector('button').click();
  await until(() => column('Sections', 'Name').join() === native, 'the order of the file');

  const width = () => head('Sections', 'Name').offsetWidth;
  const usual = width();
  for (let i = 0; i < 3; i++) {
    const before = width();
    stroke(head('Sections', 'Name').querySelector('button'), 'ArrowRight', { shiftKey: true });
    await until(() => width() > before, 'a wider column');
  }
  const wide = width();
  await view('Imports');
  await until(() => table('Imports'), 'imports');
  await view('Sections');
  await until(() => table('Sections') && width() === wide, 'the same width again');
  head('Sections', 'Name').querySelector('[data-resize]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  await until(() => width() < wide, 'a width that fits');
  const names = all('[aria-label="Sections records"] tbody tr').map(row => cell('Sections', row, 'Name'));
  expect(names.every(name => name.scrollWidth <= name.clientWidth), 'a name is cut off');
  head('Sections', 'Name').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
  (await until(() => all('[role=menu] [role=menuitem]').find(item => item.dataset.label === 'usual widths'), 'the menu of the column')).click();
  await until(() => width() === usual, 'the usual width');
});

check('the strings of a program whose first segment starts later in the file lead to their bytes', async () => {
  await opened('zero.elf');
  await view('Strings');
  await until(() => table('Strings') && rowOf('Strings', '__bss_start'), 'the strings');
  // the kit puts the name behind the file.
  const file = await bytesOf(new Blob([await fixture('zero.elf'), 'zero.elf']));
  const rows = [...table('Strings').tBodies[0].rows].filter(row => cell('Strings', row, 'Encoding').textContent === 'ascii');
  const wrong = rows.map(row => [cell('Strings', row, 'File offset').textContent, new TextEncoder().encode(cell('Strings', row, 'String').textContent)])
    .filter(([at, text]) => !text.includes(92) && text.some((byte, i) => file[Number(at) + i] !== byte));
  expect(rows.length > 10 && !wrong.length, `of ${rows.length} strings these are not at their offset: ` + wrong.map(([at]) => at));
  const found = () => rowOf('Strings', '__bss_start');
  const at = cell('Strings', found(), 'File offset').textContent;
  await rowChoice(found, `Show ${at} in hex`);
  await until(() => bytesAt()?.split(' ')[0] === at && byteAtCursor() === hex([95]), 'the first byte of the string');
});

check('a text with signs of several scripts is whole in the table, beside its instruction and in the search', async () => {
  await opened('texts.elf');
  await view('Strings');
  const text = 'größe — 名前';
  await until(() => table('Strings') && rowOf('Strings', text), 'the text');
  const shown = column('Strings', 'String');
  for (const [whole, times] of [[text, 3], ['naïve café 12 €', 1], ['emoji 🚲 bike', 1], ['Привет мир', 1], ['日本語テキスト', 1], ['Änderungen', 1], ['price: 5 €', 1]]) {
    expect(shown.filter(found => found === whole).length === times, whole + ' among ' + shown.join(' | '));
  }
  await searchIn('strings', '— 名');
  button('Find').click();
  await until(() => says('3 matches across the search range'), 'the text in each encoding');
  expect(matches('Match').every(found => found.includes(text)), 'it matched ' + matches('Match'));
  await dismiss();
  await view('Disasm');
  await go('0x400200');
  await until(() => line('0x400200')?.textContent.includes(text), 'the text beside the instruction');
});

// a fifth engine crashes the page in safari 14.
check('a browser from before memory.fill opens four files at most', async () => {
  const { validate } = WebAssembly;
  const more = () => find('[title="Open another binary"]');
  for (const name of ['debug-pie', 'texts.elf', 'tiny', 'zero.elf']) await opened(name);
  WebAssembly.validate = bytes => bytes.length !== 38 && validate(bytes);
  try {
    await show('debug-pie');
    await until(() => find('[title="Limit of 4 binaries reached"]')?.disabled, 'the limit of four');
    find('[aria-label="Close tiny"]').click();
    await until(more, 'room for another one');
  } finally {
    WebAssembly.validate = validate;
  }
});

check('what lies under another segment has no address, and its row leads to the place in the file', async () => {
  await opened('overlay.elf');
  const why = 'Covered by another segment';
  for (const [title, below, above, name] of [['Strings', 'covered greeting', 'greeting on top', 'String'], ['Sections', '.rodata.first', '.rodata.second', 'Name']]) {
    await view(title);
    const shown = text => ['Virtual address', 'File offset'].map(head => cell(title, rowOf(title, text), head).textContent);
    await until(() => table(title) && rowOf(title, below), below);
    expect(String([shown(below), shown(above)]) === String([[why, '0x340'], ['0x500040', '0x440']]), title + ': ' + [shown(below), shown(above)] + ' in ' + column(title, name));
  }
  await view('Strings');
  const row = () => rowOf('Strings', 'covered greeting');
  await until(() => table('Strings') && row(), 'the strings');
  expect((await details(row)).textContent.includes(why), 'the details do not say why');
  await rowChoice(row, 'Show 0x340 in hex');
  await until(() => bytesAt()?.split(' ')[0] === '0x340' && byteAtCursor() === hex([99]), 'the first byte of the covered text');
  await searchIn('strings', 'greeting');
  button('Find').click();
  await until(() => table('Workspace matches') && matches('Match').length === 2, 'both texts');
  const found = matches('Match').map((text, i) => text + ' ' + matches('Virtual address')[i]);
  expect(found.includes('covered greeting ' + why) && found.includes('greeting on top 0x500040'), 'the search shows ' + found);
  await dismiss();
});

check('the menu of a row opens by mouse, key, button and finger', async () => {
  await opened('debug-pie');
  await view('Strings');
  const rows = await until(() => table('Strings')?.tBodies[0].rows.length && table('Strings'), 'strings');
  const text = () => rows.querySelector('tbody td[data-column="1"]');
  const at = () => cell('Strings', text().parentElement, 'File offset').textContent;
  const entries = () => all('[role=menu] [role^=menuitem]').map(item => item.dataset.label);
  const touch = kind => text().dispatchEvent(new PointerEvent(kind, { bubbles: true, pointerType: 'touch', isPrimary: true, pointerId: 7, clientX: 90, clientY: 90 }));
  const ways = {
    mouse: () => text().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 90, clientY: 90 })),
    key: () => rows.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })),
    button: async () => {
      text().dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      (await until(() => text().parentElement.querySelector('[data-more]'), 'the button of the row')).click();
    },
    finger: () => touch('pointerdown'),
  };
  for (const [way, open] of Object.entries(ways)) {
    await open();
    await until(() => find('[role=menu]'), 'a menu by ' + way);
    if (way === 'finger') {
      touch('pointerup');
      await pause(400);
    }
    expect([`show ${at()} in hex`, 'copy value', 'copy row', 'details'].every(name => entries().includes(name)), `by ${way} it has ` + entries());
    stroke(document.activeElement, 'Escape');
    await until(() => !find('[role=menu]') && document.activeElement === rows, 'a closed menu after ' + way);
  }
  await rowChoice(() => text().parentElement, 'Copy row');
  await until(() => copied.split('\t').length === headings('Strings').length - 1 && copied.split('\t')[2] === at(), 'the copied row');
});

const text = i => 'line ' + String(i).padStart(5, '0');
const manyStrings = async name => opened(name, new Blob([await fixture('tiny'), '\0', ...Array.from({ length: 50000 }, (_, i) => text(i) + '\0')]));
const longList = () => manyStrings('long-list');

async function keysIn(title, query) {
  const times = [];
  for (let end = 1; end <= query.length; end++) {
    const start = performance.now();
    type(find(`[aria-label="Filter ${title}"]`), query.slice(0, end));
    await new Promise(resolve => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = resolve;
      port2.postMessage(0);
    });
    times.push(performance.now() - start);
    await pause(30);
  }
  return times.sort((a, b) => a - b)[times.length >> 1];
}

check('a list of 50,000 strings shows any of them by scrolling, and its filter holds no key up', async () => {
  await longList();
  await view('Strings');
  await until(() => table('Strings') && count('Strings') > 50000, 'all strings');
  const rows = table('Strings');
  const others = count('Strings') - 50000;
  const shown = () => column('Strings', 'String');
  for (const part of [0.5, 0.123, 0.987]) {
    rows.scrollTop = part * rows.scrollHeight;
    await until(() => shown().includes(text(Math.round(part * count('Strings')) - others + 5)), 'the rows at ' + part);
    expect(shown().length < 150, shown().length + ' rows are drawn');
  }
  rows.focus();
  stroke(rows, 'End');
  await until(() => selected('Strings') && place(selected('Strings')) === count('Strings') && shown().includes(text(49999)), 'the last string');
  const long = await keysIn('Strings', 'line 4321');
  await until(() => count('Strings') === 10 && shown().join() === Array.from({ length: 10 }, (_, i) => text(43210 + i)).join(), 'the ten strings');
  await view('Sections');
  await until(() => table('Sections'), 'a short list');
  const short = await keysIn('Sections', 'line 4321');
  expect(long < 100 + 4 * short, `a key took ${Math.round(long)} ms, and ${Math.round(short)} ms in a short list`);
});

check('a long table is read whole, and a long answer in the terminal says that it was cut and how to get it', async () => {
  const limit = async size => {
    await openSettings('Analysis');
    choose(await until(() => find('#max-output'), 'the setting'), size);
    await dismiss();
  };
  const advice = 'Raise the limit for command output in Settings and open the file again for longer output.';
  const bare = words => words.replace(/\s/g, '');
  const prints = words => bare(screen()).includes(bare(words));
  await opened('tiny');
  await limit('4');
  try {
    await manyStrings('cut-list');
    await explorer('izzj', text(49999));
    expect(!says('could not be read'), 'the limit for commands cuts the table');
    await pane('terminal');
    submit('izzj');
    await until(() => says('Command output exceeded 4 MiB.') && says(advice), 'the reason');
    await closeNotices();
  } finally {
    await limit('16');
  }
  await home();
  await resume('cut-list');
  await pane('terminal');
  submit('izzj');
  await until(() => prints(text(49999)), 'the end of the answer');
  expect(!says(advice), 'the reason stays');
  await pane('none');
});

check('a small window shows a row in two lines and keeps the tools behind one button', async () => {
  await opened('debug-pie');
  const other = document.createElement('iframe');
  Object.assign(other.style, { position: 'fixed', inset: '0', width: '390px', height: '700px', zIndex: 999 });
  other.src = '/';
  document.body.append(other);
  const inside = selector => other.contentDocument?.querySelector(selector);
  try {
    type(await until(() => inside('[aria-label="Search projects"]'), 'the library in the small window'), 'debug-pie');
    (await until(() => savedProject('debug-pie', other.contentDocument), 'the project there')).click();
    await until(() => inside('[aria-label="Main menu"]'), 'the workspace there');
    await view('Exports', other.contentDocument);
    const names = () => [...inside('[aria-label="Exports records"]').tBodies[0].rows].map(row => row.querySelector('[data-column="1"]').textContent);
    await until(() => inside('[aria-label="Exports records"]') && names().includes('main'), 'exports');
    const rows = inside('[aria-label="Exports records"]');
    const [row] = rows.tBodies[0].rows;
    const [name, ...rest] = [...row.cells].map(cell => cell.getBoundingClientRect()).sort((a, b) => a.top - b.top);
    expect(rest.length > 2 && rest.every(({ top }) => top >= name.bottom), 'the row has one line');
    expect(/^0x[\da-f]+, [^,]+, (\w+ )?[^,]+/.test(row.getAttribute('aria-label')), 'the row is called ' + row.getAttribute('aria-label'));
    expect(rows.scrollWidth <= rows.clientWidth && row.offsetHeight >= 44, `the rows are ${rows.scrollWidth} by ${row.offsetHeight} px`);
    expect(inside('[aria-label="Filter Exports"]') && !inside('[aria-label="Export Exports"]'), 'the tools are not behind the button');
    button('Tools', inside('main')).click();
    const tools = await until(() => inside('[role=dialog]'), 'the tools');
    expect(inside('[aria-label="Export Exports"]'), 'no export');
    choose(tools.querySelector('select'), '1-');
    stroke(tools, 'Escape');
    await until(() => !inside('[role=dialog]'), 'closed tools');
    const order = name => name.toLowerCase();
    await until(() => names().join() === names().sort((a, b) => order(a) < order(b) ? 1 : -1).join(), 'names from the end');
    row.dispatchEvent(new other.contentWindow.MouseEvent('mousedown', { bubbles: true }));
    const bar = await until(() => inside('[role=toolbar][aria-label="' + names()[0] + '"]'), 'the bar of the row');
    const does = [...bar.querySelectorAll('button')].map(item => item.getAttribute('aria-label') ?? item.textContent);
    expect(does.some(name => name.startsWith('Open 0x')), 'it has ' + does);

    await view('Explorer', other.contentDocument);
    const types = await until(() => inside('select[aria-label="Record type"]'), 'the record types');
    choose(types, 'isj');
    await until(() => inside('[aria-label="Symbols records"] tbody tr'), 'symbols');
    button('Tools', inside('main')).click();
    const more = await until(() => inside('[role=dialog]'), 'the tools of the explorer');
    expect(['Refresh', 'Findings report', 'Attach debug file', 'Find debug file', 'Export'].every(name => button(name, more)), 'it has ' + more.textContent);
  } finally {
    other.remove();
  }
});

const field = name => all('[role=dialog] label').find(label => label.textContent.trim().startsWith(name))?.querySelector('select, input');
async function searchIn(scope, query) {
  if (!find('[role=dialog]')) await runCommand('Search workspace');
  choose(await until(() => field('Search in'), 'the search'), scope);
  type(field('Search query'), query);
}
const matches = column => [...table('Workspace matches').tBodies[0].rows].map(row => cell('Workspace matches', row, column).textContent);

check('the matches of a long search are read where somebody scrolls to', async () => {
  const engine = await longList();
  const title = 'Workspace matches';
  await searchIn('strings', 'line ');
  button('Find').click();
  await until(() => says(50000..toLocaleString('en') + ' matches across the search range') && table(title) && count(title) === 50000, 'a row for each match');
  const rows = table(title);
  const waiting = () => {
    const { top, bottom } = rows.getBoundingClientRect();
    return [...rows.tBodies[0].rows].filter(row => row.getAttribute('aria-busy') && row.offsetTop - rows.scrollTop < bottom - top && row.offsetTop + row.offsetHeight > rows.scrollTop);
  };
  const height = rows.tBodies[0].rows[1].offsetHeight;
  const before = engine.count('searchRecords');
  let rests = 1;
  for (let step = 1; step <= 30; step++) {
    const start = performance.now();
    rows.scrollTop = step / 50 * rows.scrollHeight;
    await frame();
    if (performance.now() - start > 60) rests++;
  }
  await until(() => column(title, 'Match').includes(text(30005)), 'the matches there');
  const read = engine.count('searchRecords') - before;
  expect(read <= 3 * rests, `${read} pages for ${rests} places`);
  engine.hold('searchRecords');
  rows.scrollTop = 0.9 * rows.scrollHeight;
  const [row] = await until(() => waiting().length && waiting(), 'a row that is not here yet');
  expect(row.offsetHeight === height && row.textContent === place(row).toLocaleString('en'), `it is ${row.offsetHeight} px high and reads ${row.textContent}`);
  await until(() => engine.held, 'the page');
  engine.release();
  await until(() => !waiting().length && column(title, 'Match').includes(text(45005)), 'the matches instead of numbers');
  await dismiss();
});

check('an export of a very long search has all matches, read in a few parts', async () => {
  const engine = await opened('many-matches', new Blob([await fixture('tiny'), new Uint8Array(150000).fill(0x5a)]));
  const data = new Uint8Array(await new Blob([await fixture('tiny'), new Uint8Array(150000).fill(0x5a)]).arrayBuffer());
  const expected = [...data.keys()].filter(at => data[at] === 0x5a);
  const title = 'Workspace matches';
  await searchIn('bytes', '5a');
  choose(field('Format'), 'hex');
  button('Find').click();
  await until(() => says(expected.length.toLocaleString('en') + ' matches across the search range') && table(title), 'all matches');
  const before = engine.count('searchFileBytes');
  const file = await download('workspace-matches.json', () => choice(() => find('[aria-label="Export Workspace matches"]'), 'Export Workspace matches as JSON'));
  const { rows, manifest } = JSON.parse(new TextDecoder().decode(file));
  expect(rows.map(row => row.offset).join() === expected.join() && !manifest.part, `${rows.length} of ${expected.length} matches, ${manifest.part}`);
  const scans = engine.count('searchFileBytes') - before;
  expect(scans === 1, scans + ' searches for the export');
  await dismiss();
});

check('instructions of all functions come in parts, and a cancelled search keeps its matches', async () => {
  const engine = await opened('debug-pie');
  await searchIn('instructions', 'lea');
  button('Find').click();
  const whole = await until(() => /^(\d+) matches across the search range$/m.exec(document.body.innerText), 'all matches');
  const names = matches('Function');
  expect(new Set(names).size > 2, 'only in ' + names);
  const inFirst = names.filter(name => name === names[0]).length;
  page.alter = (data, worker) => {
    if (worker.sent.get(data.id) !== 'searchRecords') return;
    page.alter = (next, engine) => {
      if (engine.sent.get(next.id) !== 'searchRecords') return;
      page.alter = null;
      engine.hold('searchRecords');
    };
    const { result } = data;
    const next = result.hits[inFirst].source.split('@ ')[1];
    Object.assign(result, { hits: result.hits.slice(0, inFirst), total: inFirst, state: 'partial', message: 'Searched 1 of 12 functions.', next });
  };
  button('Find').click();
  await until(() => says(inFirst + (inFirst === 1 ? ' match' : ' matches') + '. Searched 1 of 12 functions.') && says('Searching…'), 'the first part');
  button('Cancel search').click();
  await until(() => says('Waiting for Rizin to finish this report…'), 'the wait for the engine');
  engine.release();
  (await until(() => button('Search the rest'), 'a way to go on')).click();
  await until(() => says(whole[0]), 'the rest');
  expect(matches('Function').join() === names.join(), 'the parts hold ' + matches('Function'));
  choose(field('Functions'), '1');
  expect(field('Function start').value.startsWith('0x'), 'no function to start with');
});

check('a search that ends while it is cancelled leaves the form free', async () => {
  const engine = await opened('debug-pie');
  await searchIn('instructions', 'lea');
  choose(field('Functions'), '0');
  const before = engine.count('searchRecords');
  let cancelled = false;
  const cancel = async () => {
    if (engine.count('searchRecords') === before) return;
    engine.removeEventListener('message', cancel);
    // the page has the answer but has not drawn it.
    for (let turn = 0; turn < 50; turn++) await null;
    button('Cancel search').click();
    cancelled = true;
  };
  engine.addEventListener('message', cancel);
  button('Find').click();
  await until(() => cancelled, 'the end of the search');
  await until(() => button('Find') && !says('Waiting for Rizin to finish this report…'), 'a free form');
});

check('memory is searched by address, with an expression too', async () => {
  await opened('debug-pie');
  await searchIn('mapped', '/lib\\d+/ld[-\\w.]+');
  choose(field('Format'), 'regex');
  button('Find').click();
  await until(() => says('1 match across the search range'), 'the interpreter');
  expect(matches('Match')[0] === '/lib64/ld-linux-x86-64.so.2', 'it matched ' + matches('Match'));
  const [at] = matches('Virtual address');
  expect(matches('File offset')[0] === at, 'the first map is not the start of the file: ' + matches('File offset'));
  type(field('Search query'), 'ld[');
  button('Find').click();
  await until(() => says('This expression is not valid: missing terminating ] for character class (character 3).'), 'the reason');
  choose(field('Search in'), 'bytes');
  expect(field('Format').value === 'string', 'an expression for the bytes of the file');
  choose(field('Search in'), 'mapped');
  type(field('Search query'), '/lib64/');
  type(field('Start virtual address'), at);
  button('Find').click();
  await until(() => says('1 match across the search range'), 'the text');
  cell('Workspace matches', table('Workspace matches').tBodies[0].rows[0], 'Virtual address').querySelector('button').click();
  await until(() => !find('[role=dialog]') && address() === at, 'the address');
});

check('a search tells what it could not look at', async () => {
  await openedRaw('steps', 'x'.repeat(0x10) + 'a'.repeat(60));
  await searchIn('mapped', '(a+)+[bc]');
  choose(field('Format'), 'regex');
  button('Find').click();
  await until(() => says('0 matches. The expression needs too many steps in some places, so matches can be missing.'), 'the hard expression');
  await dismiss();

  const text = 'only at the end';
  const wide = new DataView(new ArrayBuffer(4 * text.length));
  [...text].forEach((char, i) => wide.setUint32(4 * i, char.charCodeAt(0)));
  const large = new Blob([await fixture('debug-pie'), new Uint8Array(10 << 20), text, Uint8Array.of(0, 0), wide]);
  await home();
  give(await until(upload, 'home page'), large, 'large');
  const depth = await until(() => all('label').find(label => label.textContent.startsWith('Analysis depth'))?.querySelector('select'), 'depth');
  const usual = depth.value;
  choose(depth, '0');
  (await until(() => button('Open'), 'open button')).click();
  await settled(await entered('large'));
  await searchIn('functions', 'main');
  button('Find').click();
  await until(() => says('This file is not analyzed yet, so its functions and references are not known. Analyze it first.'), 'the missing analysis');
  await searchIn('strings', text);
  button('Find').click();
  await until(() => says('0 matches. Only strings in data sections were searched.'), 'the part of the strings');
  field('Scan the whole file').click();
  button('Find').click();
  await until(() => says('1 match across the search range'), 'the string at the end');
  await searchIn('bytes', text.toUpperCase());
  choose(field('Format'), 'string');
  choose(field('Encoding'), 'utf32be');
  field('Match ASCII letter case').click();
  button('Find').click();
  await until(() => says('1 match across the search range') && matches('File offset')[0] === '0x' + (large.size - wide.byteLength).toString(16),
    'the text in four bytes for each letter');
  await dismiss();
  await home();
  give(upload(), large, 'large');
  choose(await until(() => all('label').find(label => label.textContent.startsWith('Analysis depth'))?.querySelector('select'), 'depth'), usual);
});

const grid = () => find('[aria-label="File bytes"]');
async function press(...keys) {
  for (const key of keys) {
    const parts = key.split('+');
    grid().dispatchEvent(new KeyboardEvent('keydown', {
      key: parts.pop(), ctrlKey: parts.includes('ctrl'), shiftKey: parts.includes('shift'), bubbles: true, cancelable: true,
    }));
    await pause(0);
  }
}
const copy = format => choose(find('[role=dialog] [aria-label="Copy or save range"]'), format);
async function copyRange(name) {
  await byteCommand('Copy or save range');
  (await until(() => all('[data-menu] [role^=menuitem]').find(item => item.dataset.label === name.toLowerCase()), name)).click();
}
async function withoutSections(name = 'tiny') {
  const data = await bytesOf(await fixture(name));
  data.fill(0, 0x28, 0x30);
  data.fill(0, 0x3c, 0x40);
  return data;
}

const placesOf = (data, ...bytes) => [...data.keys()].filter(at => bytes.every((byte, i) => data[at + i] === byte)).map(at => '0x' + (0x400000 + at).toString(16));

check('bytes and code lead to each other in a program without sections', async () => {
  const program = await withoutSections();
  const ends = placesOf(program, 0x5d, 0xc3);
  await opened('bare', new Blob([program]));
  await view('Hex');
  await until(grid, 'bytes');
  await press('ctrl+Home', ...Array(4).fill('ArrowDown'));
  await until(() => bytesAt() === '0x40' && button('Code at 0x400040'), 'the address of the program header');
  await press('ctrl+End');
  await until(() => says('Not mapped'), 'the last byte');
  await choice(() => named('entry0').querySelector('[title=More]'), 'Show in hex');
  await until(() => bytesAt() === '0x1020' && byteAtCursor() === hex([program[0x1020]]), 'the first byte of the entry');
  await searchIn('bytes', '5d c3');
  choose(field('Format'), 'hex');
  button('Find').click();
  await until(() => table('Workspace matches') && ends.length > 1 && matches('Virtual address').join() === ends.join(), 'the places in memory');
  [...table('Workspace matches').querySelectorAll('button')].find(node => node.textContent === ends[1]).click();
  await until(() => !find('[role=dialog]') && address() === ends[1], 'the instruction');

  // the loader fills in this data's addresses.
  const movable = await withoutSections('debug-pie');
  await opened('movable', new Blob([movable]));
  await searchIn('bytes', hex(movable.subarray(0x3000, 0x3012)));
  choose(field('Format'), 'hex');
  button('Find').click();
  await until(() => table('Workspace matches') && matches('Virtual address').join() === '0x4000', 'the place of the data');
  [...table('Workspace matches').querySelectorAll('button')].find(node => node.textContent === '0x4000').click();
  await until(() => !find('[role=dialog]') && address() === '0x4000', 'the data');
  await pane('hex');
  await until(() => bytesAt() === '0x3000' && button('Code at 0x4000') && byteAtCursor() === hex([movable[0x3000]]), 'the byte in the file');
  await pane('none');

  await opened('fixture.nes');
  await view('Hex');
  await until(grid, 'bytes');
  await press('ctrl+Home', 'ArrowDown');
  await until(() => says('Mapped more than once'), 'the mirrored code');
});

check('a place or a view chosen in a dialog stays open, also when a view tab had the focus', async () => {
  const program = await withoutSections();
  const [, end] = placesOf(program, 0x5d, 0xc3);
  await opened('bare', new Blob([program]));
  const click = async name => {
    await view(name);
    button(name).focus();
  };
  const holds = name => !find('[role=dialog]') && document.activeElement === button(name) && button(name).dataset.state === 'active';
  await click('Hex');
  await searchIn('bytes', '5d c3');
  choose(field('Format'), 'hex');
  button('Find').click();
  await until(() => table('Workspace matches'), 'the matches');
  [...table('Workspace matches').querySelectorAll('button')].find(node => node.textContent === end).click();
  await until(() => holds('Disasm') && line(end), 'the instruction');
  await click('Hex');
  type(await openPalette(), 'strings');
  (await until(() => offer('nav-strings'), 'the view')).click();
  await until(() => !find('[role=dialog]') && find('main[aria-label=Strings]')?.contains(document.activeElement) && button('Strings').dataset.state === 'active', 'the strings');
});

check('a range of the file or of memory is copied and saved as it is', async () => {
  const data = await withoutSections();
  await opened('ranges', new Blob([data]));
  await view('Hex');
  await until(grid, 'bytes');
  await press('ctrl+Home', ...Array(15).fill('shift+ArrowRight'));
  await until(() => bytesAt() === '0x0 to 0xf, 16 bytes', 'the range');
  expect(hex(await download('range-0.bin', () => void copyRange('Save bytes'))) === hex(data.subarray(0, 16)), 'other bytes in the file');
  await copyRange('Copy hex');
  await until(() => copied === hex(data.subarray(0, 16)), 'the copy');
  await copyRange('Copy UTF-32 LE');
  await until(() => says('These bytes are not UTF-32 LE text. Copy them as hex instead.'), 'why it is no text');

  await runCommand('Inspect mapped bytes');
  const dialog = await until(() => find('[role=dialog]'), 'memory');
  const go = async (at, shown) => {
    type(find('[aria-label="Mapped virtual address"]'), at);
    button('Go', dialog).click();
    await until(() => dialog.textContent.includes(shown), 'memory at ' + at);
  };
  await go('0x401000', 'File offset 0x1000');
  type([...dialog.querySelectorAll('label')].find(label => label.textContent.startsWith('Bytes from here')).querySelector('input'), '64');
  expect(hex(await download('memory-401000.bin', () => copy('binary'))) === hex(data.subarray(0x1000, 0x1040)), 'other bytes of memory');
  await go('0x404010', 'zero-filled, not stored in the file');
  copy('hex');
  await until(() => says('Only 8 of 64 bytes can be read here.'), 'the end of the mapping');
  await dismiss();
});

const patch = (before, { size, ranges }) => {
  const data = new Uint8Array(size);
  data.set(before.subarray(0, size));
  for (const { offset, after } of ranges) data.set(after.split(' ').filter(Boolean).map(byte => parseInt(byte, 16)), offset);
  return data;
};
const json = bytes => JSON.parse(new TextDecoder().decode(bytes));

check('the export of all changes turns the original into the edited file', async () => {
  const data = Uint8Array.from({ length: 0x1400 }, (_, i) => i * 7);
  const engine = await openedRaw('patched', data);
  await unlock();
  await pane('terminal');
  await command(engine, 'wox 00000001 @! 4096 @ 0x10000');
  await pane('none');
  await view('Hex');
  await byteCommand('Changes');
  await until(() => says('1024 changed bytes in 1024 ranges'), 'the changes');
  const all = json(await download('byte-changes.json', () => button('Export all bytes').click()));
  expect(all.ranges.length === 1024, all.ranges.length + ' ranges in the file');
  const edited = data.map((byte, i) => byte ^ Number(i < 0x1000 && i % 4 === 3));
  expect(hex(patch(data, all)) === hex(edited), 'it makes another file');
  const digest = async bytes => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).replaceAll(' ', '');
  expect(all.baseline.sha256 === await digest(data) && all.current.sha256 === await digest(edited), 'it names other files');
  await until(() => button('Export previews'), 'the next export');
  const previews = json(await download('byte-changes.json', () => button('Export previews').click()));
  expect(previews.ranges.length === 1000 && previews.page === 1, 'the previews changed');
});

check('one flag gets another size, comment and space, and the flag beside it stays', async () => {
  const engine = await opened('tiny');
  await view('Flags');
  const free = () => find('[aria-label="Flag space"]:not(:disabled)');
  const create = async (kind, name, at) => {
    choose(await until(() => find('fieldset:not(:disabled) [aria-label="Flag operation"]'), 'the form'), kind);
    type(find('[aria-label="Flag or space name"]'), name);
    if (at) type(await until(() => find('[aria-label="Flag address"]'), 'the address'), at);
    button('Create').click();
    await until(() => (at ? free() && rowOf('Flags', name) : free()?.value === name), name);
  };
  await create('new-space', 'marks');
  await create('new-space', 'notes');
  await create('add', 'point', '0x401000');
  await create('add', 'other', '0x401000');
  const texts = name => ['Address', 'Size', 'Original name', 'Comment'].map(column => cell('Flags', rowOf('Flags', name), column).textContent);
  const beside = texts('other').join();
  const form = async name => {
    await rowChoice(() => rowOf('Flags', name), 'Edit flag ' + name);
    return until(() => find(`form[aria-label="Edit flag ${name}"] fieldset:not(:disabled)`), 'the form of ' + name);
  };
  let fields = await form('point');
  type(fields.querySelector('[name=address]'), 'nowhere');
  button('Save', fields).click();
  await until(() => says('Enter an exact address and a positive 32-bit size within the address space.') && free(), 'why it is refused');
  type(fields.querySelector('[name=address]'), '0x401000');
  type(fields.querySelector('[name=size]'), '16');
  type(fields.querySelector('[name=realname]'), 'the point');
  type(fields.querySelector('[name=comment]'), 'starts here');
  button('Save', fields).click();
  await until(() => !find('form[aria-label^="Edit flag"]') && texts('point').join() === '0x401000,16,the point,starts here', 'the changed flag');
  fields = await form('point');
  choose(fields.querySelector('[name=space]'), 'marks');
  button('Save', fields).click();
  await until(() => free() && !rowOf('Flags', 'point'), 'the flag in the other space');
  expect(texts('other').join() === beside, 'the other flag changed to ' + texts('other'));
  choose(free(), 'marks');
  await until(() => rowOf('Flags', 'point') && texts('point').join() === '0x401000,16,the point,starts here', 'the flag in its new space');
  await view('Sections');
  await view('Flags');
  await until(() => free()?.value === 'marks' && rowOf('Flags', 'point'), 'the space that was chosen before');
  await pane('terminal');
  await command(engine, 'fss+ marks; fsr places; fss-');
  await until(() => says('Flag space marks not read') && free()?.value === '*' && rowOf('Flags', 'point'), 'all flags after the space got another name');
});

check('a number and a text are found, read in both byte orders, changed, undone and exported', async () => {
  const data = new Uint8Array(0x12000).fill(0xff);
  new DataView(data.buffer).setUint32(0x7001, 0x12345678, true);
  data.set([0x88, 0x77, 0x66, 0x55, 0x44, 0x33, 0x22, 0x11], 0x8003);
  const text = 'Grüße, 世界';
  const start = 0x10000 - 7;
  [...text].forEach((char, i) => new DataView(data.buffer).setUint16(start + 2 * i, char.charCodeAt(0), true));
  await openedRaw('demo', data);
  await view('Hex');
  await until(grid, 'bytes');
  const search = async (kind, settings, query, at) => {
    choose(find('[title="Search type"]'), kind);
    for (const [title, value] of settings) choose(await until(() => find(`[title="${title}"]`), title), value);
    type(find('[placeholder="0x1000"], [placeholder="text…"]'), query);
    find('[title="Search (Enter)"]').click();
    await until(() => says('1/1') && bytesAt()?.split(' ')[0] === at, query + ' at ' + at);
  };
  await search('int', [['Width', '8']], '0x1122334455667788', '0x8003');
  await search('int', [['Width', '4']], '0x12345678', '0x7001');
  const reads = name => all('aside tr').find(row => row.cells[0].textContent === name)?.cells[1].textContent;
  await until(() => reads('uint32') === String(0x12345678), 'the number in little endian');
  find('aside button[title^="Little-endian"]').click();
  await until(() => reads('uint32') === String(0x78563412), 'the number in big endian');
  await search('string', [['Encoding', 'utf16le']], text, '0x' + start.toString(16));
  await press(...Array(2 * text.length - 1).fill('shift+ArrowRight'));
  await until(() => bytesAt().endsWith(`, ${2 * text.length} bytes`), 'the selected text');
  await copyRange('Copy UTF-16 LE');
  await until(() => copied === text, 'the copied text');

  await search('int', [['Width', '4']], '0x12345678', '0x7001');
  await unlock();
  await press('Enter');
  const box = await until(() => find('[aria-label="Edit byte"]'), 'byte editor');
  type(box, 'ff');
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await until(async () => !await blocked('Undo byte edit'), 'the edit');
  const exported = async () => hex(await download('demo.patched', () => runCommand('Save binary')));
  const edited = data.slice();
  edited[0x7001] = 0xff;
  expect(await exported() === hex(edited), 'the export is not the edited file');
  await runCommand('Undo byte edit');
  await until(async () => await blocked('Undo byte edit') && !await blocked('Redo byte edit'), 'the undone edit');
  expect(await exported() === hex(data), 'the export after undo is not the original');
});

check('every table of a file with nothing in it says so', async () => {
  await workspace('nothing', new Blob(['no program at all\n']));
  await view('Explorer');
  const types = await until(() => find('[aria-label="Record type"]'), 'the types');
  const kinds = [...types.querySelectorAll('option, [data-table]')].map(node => node.dataset.table ?? node.value);
  expect(kinds.length > 25, 'only ' + kinds.length + ' tables');
  const wrong = [];
  for (const kind of kinds) {
    await explorer(kind).then(async () => {
      const table = () => all('main table').at(-1)?.closest('[aria-label$=" records"]');
      const text = () => table()?.querySelector('tbody [aria-rowindex]') ? 'rows' : table()?.parentElement.innerText.match(/[A-Z][^\n]*\.(?=\s*$)/m)?.[0];
      return until(text, 'an answer', 15000);
    }).catch(error => { wrong.push(kind + ': ' + error.message); });
    if (find('main [role=alert]')) wrong.push(kind + ' failed: ' + find('main [role=alert]').textContent);
  }
  expect(!wrong.length, wrong.join(', '));
});

await run('data');
