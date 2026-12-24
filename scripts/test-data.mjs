// tables, strings, searches and bytes in the production ui, compared with what the files hold.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-data.mjs npm run test:offline
import {
  page, find, all, button, says, pause, check, expect, until, type, choose, give, fixture, tab, ready, upload, show, entered, launch, add,
  home, settled, analyzed, view, line, address, byteAtCursor, pane, submit, command, named, unlock, dismiss, openPalette, run,
} from '/suite/page-kit.mjs';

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

// a file with finished analysis in a tab of its own.
async function opened(name, file = name) {
  if (tab(name)) return show(name);
  const data = typeof file === 'string' ? await fixture(file) : file;
  if (!find('[aria-label="Add binary"]')) return analyzed(await launch(name, data));
  await add(name, data);
  return analyzed(await entered(name));
}
// 64-bit x86 code at 0x10000, alone in the workspace.
async function openedRaw(name, data) {
  await home();
  give(await until(upload, 'home page'), new Blob([data]), name);
  await until(() => says('Header preview') && !says('Reading…'), 'header preview');
  const profile = await until(() => find('[aria-label="Target profile"]'), 'target profile');
  choose(profile, [...profile.options].find(option => option.textContent.includes('x86 · 64-bit')).value);
  type(await until(() => find('[aria-label="Raw base address"]'), 'base address'), '0x10000');
  (await until(() => button('Analyze'), 'analyze button')).click();
  const engine = await entered(name);
  await settled(engine);
  return engine;
}
const table = title => find('[aria-label="' + title + ' records"]');
const headings = title => [...table(title).tHead.rows[0].cells].map(cell => cell.textContent.trim().replace(/ [↑↓]$/, ''));
const cell = (title, row, column) => row.cells[headings(title).indexOf(column)];
const rowOf = (title, text) => [...table(title).tBodies[0].rows].find(row => row.cells[1]?.textContent === text);

async function explorer(kind, query = '') {
  await view('Explorer');
  choose(await until(() => find('[aria-label="Record type"]'), 'explorer'), kind);
  type(find('[aria-label="Filter records"]'), query);
  return until(() => find('details summary'), kind + ' records for ' + query);
}
const actions = summary => {
  summary.click();
  return [...summary.parentElement.querySelectorAll('button')].map(node => node.textContent);
};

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
  expect(relocation.textContent.includes('0x3fc0 → 0x4030'), 'the relocation reads ' + relocation.textContent);
  expect(actions(relocation).includes('Destination'), 'no link to what the relocation resolves to');
  for (const [kind, name] of [['isj', 'crtstuff.c'], ['iSSj', 'GNU_STACK']]) {
    const summary = await explorer(kind, name);
    expect(!/0x0|file/.test(summary.textContent), name + ' has a place: ' + summary.textContent);
    expect(!actions(summary).length, name + ' leads to ' + actions(summary));
  }
});

check('header fields, hashes, versions and maps are records', async () => {
  await opened('debug-pie');
  const field = await explorer('ihj', 'Machine');
  expect(field.textContent.includes('0x003e') && field.textContent.includes('file 0x12'), 'the field reads ' + field.textContent);
  expect(actions(field).join() === 'File bytes', 'the field leads to ' + actions(field));
  button('File bytes').click();
  await until(() => byteAtCursor() === '3e', 'the machine byte');
  // the kit appends the name of the project to its bytes.
  const digest = await crypto.subtle.digest('SHA-256', await new Blob([await fixture('debug-pie'), 'debug-pie']).arrayBuffer());
  const hash = await explorer('iTj', 'sha256');
  expect(hash.textContent.includes([...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')),
    'the hash reads ' + hash.textContent);
  expect((await explorer('iVj', 'GLIBC_2.2.5')).textContent.length > 0, 'no version');
  const map = await explorer('omlj', 'fmap.LOAD2');
  expect(/0x2000.*file 0x2000/.test(map.textContent), 'the map reads ' + map.textContent);
});

check('the info panel writes wide addresses in hexadecimal', async () => {
  await opened('high.elf');
  await view('Info');
  await until(() => says('Entries') || says('ENTRIES'), 'entry points');
  const panel = document.body.innerText;
  expect(panel.includes('0xffff800000001000'), 'the entry point is not readable');
  const decimal = panel.match(/\b184466\d+/g);
  expect(!decimal, 'decimal addresses: ' + decimal);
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
  [...found().querySelectorAll('button')].find(node => node.textContent === 'References').click();
  await until(() => says('0x10001'), 'the reference');
});

check('strings can be read from another length and in another encoding', async () => {
  const price = [0xd7, 0xd9, 0xc9, 0xc3, 0xc5, 0x40, 0x5b, 0xf4, 0xf2]; // PRICE £42 in british ebcdic
  await opened('prices', new Blob([await fixture('tiny'), Uint8Array.of(0, 0, 97, 98, 99, 0, 0, ...price, 0, 0)]));
  await view('Strings');
  await until(() => table('Strings') && rowOf('Strings', 'crt1.o'), 'strings');
  const filter = text => type(find('[aria-label="Filter Strings"]'), text);
  filter('PRICE');
  await until(() => rowOf('Strings', 'PRICE $42'), 'the text as rizin guesses it');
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
  expect(says('e str.encoding=ebcdicuk;izzj'), 'the table does not name its settings');
  filter('');
  // the terminal shares the settings.
  await pane('terminal');
  submit('e str.encoding=guess');
  await until(() => rowOf('Strings', 'crt1.o') && find('[aria-label="Read strings as"]').value === 'guess', 'the usual list');
});

const field = name => all('[role=dialog] label').find(label => label.textContent.trim().startsWith(name))?.querySelector('select, input');
async function searchIn(scope, query) {
  if (!find('[role=dialog]')) find('[title="Search workspace"]').click();
  choose(await until(() => field('Search in'), 'the search'), scope);
  type(field('Search query'), query);
}
const matches = column => [...table('Workspace matches').tBodies[0].rows].map(row => cell('Workspace matches', row, column).textContent);

check('instructions of all functions come in parts, and a cancelled search keeps its matches', async () => {
  const engine = await opened('debug-pie');
  await searchIn('instructions', 'lea');
  button('Find').click();
  const whole = await until(() => /^(\d+) matches across the search range$/m.exec(document.body.innerText), 'all matches');
  const names = matches('Function');
  expect(new Set(names).size > 2, 'only in ' + names);
  // now the first answer ends with the first function, and the second one is held back.
  const inFirst = names.filter(name => name === names[0]).length;
  page.alter = (data, worker) => {
    if (worker.sent.get(data.id) !== 'searchRecords') return;
    page.alter = null;
    const { result } = data;
    const next = result.hits[inFirst].source.split('@ ')[1];
    Object.assign(result, { hits: result.hits.slice(0, inFirst), total: inFirst, state: 'partial', message: 'Searched 1 of 12 functions.', next });
    setTimeout(() => worker.hold('searchRecords'));
  };
  button('Find').click();
  await until(() => says(inFirst + ' matches. Searched 1 of 12 functions.') && says('Searching…'), 'the first part');
  button('Cancel search').click();
  await until(() => says('Waiting for Rizin to finish this report…'), 'the wait for the engine');
  engine.release();
  (await until(() => button('Search the rest'), 'a way to go on')).click();
  await until(() => says(whole[0]), 'the rest');
  expect(matches('Function').join() === names.join(), 'the parts hold ' + matches('Function'));
  choose(field('Functions'), '1');
  expect(field('Function start').value.startsWith('0x'), 'no function to start with');
});

check('memory is searched by address, with an expression too', async () => {
  await opened('debug-pie');
  await searchIn('mapped', '/lib\\d+/ld[-\\w.]+');
  choose(field('Format'), 'regex');
  button('Find').click();
  await until(() => says('1 matches across the search range'), 'the interpreter');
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
  await until(() => says('1 matches across the search range'), 'the text');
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
  await until(() => says('1 matches across the search range'), 'the string at the end');
  await searchIn('bytes', text.toUpperCase());
  choose(field('Format'), 'string');
  choose(field('Encoding'), 'utf32be');
  field('Match ASCII letter case').click();
  button('Find').click();
  await until(() => says('1 matches across the search range') && matches('File offset')[0] === '0x' + (large.size - wide.byteLength).toString(16),
    'the text in four bytes for each letter');
  await dismiss();
  await home();
  give(upload(), large, 'large');
  choose(await until(() => all('label').find(label => label.textContent.startsWith('Analysis depth'))?.querySelector('select'), 'depth'), usual);
});

const grid = () => find('[aria-label="File bytes"]');
// one key for each part, such as 'ctrl+Home'.
async function press(...keys) {
  for (const key of keys) {
    const parts = key.split('+');
    grid().dispatchEvent(new KeyboardEvent('keydown', {
      key: parts.pop(), ctrlKey: parts.includes('ctrl'), shiftKey: parts.includes('shift'), bubbles: true, cancelable: true,
    }));
    await pause(0);
  }
}
const copy = format => choose(find('[role=dialog] [aria-label="Copy or save range"]') ?? find('[aria-label="Copy or save range"]'), format);
async function withoutSections(name = 'tiny') {
  const data = await bytesOf(await fixture(name));
  data.fill(0, 0x28, 0x30);
  data.fill(0, 0x3c, 0x40);
  return data;
}

check('bytes and code lead to each other in a program without sections', async () => {
  await opened('bare', new Blob([await withoutSections()]));
  await view('Hex');
  await until(grid, 'bytes');
  await press('ctrl+Home', ...Array(4).fill('ArrowDown'));
  await until(() => says('File 0x40 · 1 B') && button('Code at 0x400040'), 'the address of the program header');
  await press('ctrl+End');
  await until(() => says('Not mapped'), 'the last byte');
  named('entry0').querySelector('[title="Show in hex"]').click();
  await until(() => says('File 0x1020 · 1 B') && byteAtCursor() === '31', 'the first byte of the entry');
  await searchIn('bytes', '5d c3');
  choose(field('Format'), 'hex');
  button('Find').click();
  await until(() => table('Workspace matches') && matches('Virtual address').join() === '0x4010ed,0x401113,0x401123', 'the places in memory');
  [...table('Workspace matches').querySelectorAll('button')].find(node => node.textContent === '0x401113').click();
  await until(() => !find('[role=dialog]') && address() === '0x401113', 'the instruction');

  // the loader fills in the addresses of this data.
  await opened('movable', new Blob([await withoutSections('debug-pie')]));
  await searchIn('bytes', '36 10 00 00 00 00 00 00 00 00 00 00 00 00 00 00 10 40');
  choose(field('Format'), 'hex');
  button('Find').click();
  await until(() => table('Workspace matches') && matches('Virtual address').join() === '0x4000', 'the place of the data');
  [...table('Workspace matches').querySelectorAll('button')].find(node => node.textContent === '0x4000').click();
  await until(() => !find('[role=dialog]') && address() === '0x4000', 'the data');
  await pane('hex');
  await until(() => says('File 0x3000 · 1 B') && button('Code at 0x4000') && byteAtCursor() === '36', 'the byte in the file');
  await pane('none');

  await opened('fixture.nes');
  await view('Hex');
  await until(grid, 'bytes');
  await press('ctrl+Home', 'ArrowDown');
  await until(() => says('Mapped more than once'), 'the mirrored code');
});

check('a place or a view chosen in a dialog stays open, also when a view tab had the focus', async () => {
  await opened('bare', new Blob([await withoutSections()]));
  // a click leaves the focus on the tab.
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
  [...table('Workspace matches').querySelectorAll('button')].find(node => node.textContent === '0x401113').click();
  await until(() => holds('Disasm') && line('0x401113'), 'the instruction');
  await click('Hex');
  type(await openPalette(), 'strings');
  (await until(() => all('[cmdk-item]').find(item => item.dataset.value === 'nav-strings'), 'the view')).click();
  await until(() => holds('Strings'), 'the strings');
});

check('a range of the file or of memory is copied and saved as it is', async () => {
  const data = await withoutSections();
  await opened('ranges', new Blob([data]));
  await view('Hex');
  await until(grid, 'bytes');
  await press('ctrl+Home', ...Array(15).fill('shift+ArrowRight'));
  await until(() => says('File 0x0 · 16 B'), 'the range');
  expect(hex(await download('range-0.bin', () => copy('binary'))) === hex(data.subarray(0, 16)), 'other bytes in the file');
  copy('hex');
  await until(() => copied === hex(data.subarray(0, 16)), 'the copy');
  copy('utf32le');
  await until(() => says('These bytes are not UTF-32 LE text. Copy them as hex instead.'), 'why it is no text');

  button('Bytes').click();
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
  button('Changes').click();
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
  await opened('tiny');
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
    find(`[aria-label="Edit flag ${name}"]`).click();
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
});

check('a number and a text are found, read in both byte orders, changed, undone and exported', async () => {
  // not an instruction, so the analysis has nothing to read.
  const data = new Uint8Array(0x12000).fill(0xff);
  new DataView(data.buffer).setUint32(0x7001, 0x12345678, true);
  const text = 'Grüße, 世界';
  // the panel reads up to 64 KiB at a time.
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
    await until(() => says('1/1') && says('File ' + at), query + ' at ' + at);
  };
  await search('int', [['Width', '4']], '0x12345678', '0x7001');
  find('[title="Data inspector"]').click();
  const reads = name => all('aside tr').find(row => row.cells[0].textContent === name)?.cells[1].textContent;
  await until(() => reads('uint32') === String(0x12345678), 'the number in little endian');
  find('aside button[title^="Little-endian"]').click();
  await until(() => reads('uint32') === String(0x78563412), 'the number in big endian');
  await search('string', [['Encoding', 'utf16le']], text, '0x' + start.toString(16));
  await press(...Array(2 * text.length - 1).fill('shift+ArrowRight'));
  await until(() => says(`${2 * text.length} B`), 'the selected text');
  copy('utf16le');
  await until(() => copied === text, 'the copied text');

  await search('int', [['Width', '4']], '0x12345678', '0x7001');
  await unlock();
  await press('Enter');
  const box = await until(() => find('[aria-label="Edit byte"]'), 'byte editor');
  type(box, 'ff');
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await until(() => button('undo'), 'the edit');
  const exported = async () => hex(await download('demo.patched', () => find('[aria-label="Save binary"]').click()));
  const edited = data.slice();
  edited[0x7001] = 0xff;
  expect(await exported() === hex(edited), 'the export is not the edited file');
  button('undo').click();
  await until(() => !button('undo') && button('redo'), 'the undone edit');
  expect(await exported() === hex(data), 'the export after undo is not the original');
});

await run('data');
