// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-bytes.mjs npm run test:offline
import {
  page, find, all, button, says, pause, check, expect, until, type, choose, fixture, workspace, view, select, unlock, run, painted,
  asked, bytesAt, byteAtCursor, byteCommand, runCommand, blocked, stroke, dismiss, command, pane,
} from '/suite/page-kit.mjs';

const files = new Map();
HTMLAnchorElement.prototype.click = async function () {
  files.set(this.download, new Uint8Array(await (await fetch(this.href)).arrayBuffer()));
};
let copied = '';
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { copied = text; } } });
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join(' ');

const grid = () => find('[role=grid][aria-label="File bytes"]');
const cell = offset => document.getElementById(grid().querySelector('[role=gridcell][id]').id.replace(/\d+$/, offset));
const shown = (from, count) => Array.from({ length: count }, (_, i) => cell(from + i)?.textContent).join(' ');
const press = async (key, options) => {
  stroke(grid(), key, options);
  await pause(0);
};
const field = name => find(`[aria-label="${name}"]`);
const submit = (node, value) => {
  type(node, value);
  stroke(node, 'Enter');
};
async function openHex() {
  await view('Hex');
  await until(() => grid() && byteAtCursor()?.trim().length === 2 && byteAtCursor() !== '··', 'the bytes');
}
async function opened(name = 'alpha', data) {
  const engine = await workspace(name, data);
  await openHex();
  grid().focus();
  return engine;
}
async function at(offset, count = 1) {
  const { prompt } = window;
  window.prompt = () => '0x' + offset.toString(16);
  await byteCommand('Go to offset');
  await until(() => bytesAt() === '0x' + offset.toString(16) && !find('[role=dialog]') && document.activeElement === grid(), 'the cursor at ' + offset);
  window.prompt = prompt;
  for (let i = 1; i < count; i++) await press('ArrowRight', { shiftKey: true });
  if (count > 1) await until(() => bytesAt().endsWith(`, ${count} bytes`), count + ' bytes');
}
async function exported() {
  files.clear();
  await runCommand('Save binary');
  return until(() => files.get('alpha.patched'), 'the saved file');
}
const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());
const original = () => bytesOf(new Blob([page.tiny, 'alpha']));
const same = (a, b, what) => expect(a.length === b.length && a.every((byte, i) => byte === b[i]), `${what} has ${a.length} bytes, ${b.length} are right`);

check('the grid is one stop for the keyboard, and its keys move, page, select and copy', async () => {
  const data = await original();
  await opened();
  expect(grid().tabIndex === 0 && !grid().querySelector('[tabindex="0"], a, button'), 'there are more stops in the grid');
  await press('Home', { ctrlKey: true });
  await until(() => bytesAt() === '0x0', 'the first byte');
  const columns = await until(() => {
    const rows = all('[aria-label="File bytes"] [role=rowheader]').map(node => Number(node.dataset.at));
    return rows.length > 2 && rows[1] - rows[0];
  }, 'rows');
  for (const [key, options, to] of [
    ['ArrowRight', {}, 1], ['ArrowDown', {}, columns + 1], ['Home', {}, columns], ['End', {}, 2 * columns - 1], ['ArrowUp', {}, columns - 1], ['ArrowLeft', {}, columns - 2],
    ['Home', { ctrlKey: true }, 0], [' ', {}, null], [' ', { shiftKey: true }, null], ['End', { ctrlKey: true }, data.length - 1], ['Home', { ctrlKey: true }, 0],
  ]) {
    await press(key, options);
    if (to !== null) await until(() => bytesAt() === '0x' + to.toString(16), `0x${to.toString(16)} after ${key}, not ${bytesAt()}`);
  }
  // a notice changes the height, which the grid learns only with the next frame.
  let height;
  await until(async () => {
    await painted();
    return height === (height = grid().clientHeight);
  }, 'a pane that keeps its height');
  await painted();
  const down = Math.floor((grid().clientHeight - 20) / 20) - 1;
  expect(down > 3, 'a page has ' + down + ' rows');
  await press('PageDown');
  await until(() => Math.abs(parseInt(bytesAt()) / columns - down) <= 1, 'the next page');
  await press('PageUp');
  await until(() => bytesAt() === '0x0', 'the page before');
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowDown']) await press(key, { shiftKey: true });
  await until(() => bytesAt() === `0x0 to 0x${(columns + 3).toString(16)}, ${columns + 4} bytes`, 'the range');
  expect(all('[aria-label="File bytes"] [role=gridcell][aria-selected=true]').length === columns + 4, 'other cells are selected');
  await press('c', { ctrlKey: true });
  await until(() => copied === hex(data.subarray(0, columns + 4)), 'the copied range');
  await press('Escape');
  await until(() => bytesAt() === '0x' + (columns + 3).toString(16), 'no range');
  await press('a', { ctrlKey: true });
  await until(() => bytesAt().startsWith('0x0 to '), 'everything');
  await press('Escape');
  await at(1);
  expect(document.getElementById(grid().getAttribute('aria-activedescendant')).getAttribute('aria-label') === '0x1, 45, E', 'the cursor reads '
    + document.getElementById(grid().getAttribute('aria-activedescendant')).getAttribute('aria-label'));
});

check('the keyboard comes to the bytes with the cursor in place, and a byte is named without the hint for the mouse', async () => {
  await opened();
  await view('Disasm');
  // on the tabs the keyboard would stay there.
  (await until(() => find('main [role=grid]'), 'the listing')).focus();
  let [whole, named] = [false];
  const look = ({ target }) => {
    whole ||= target === find('main');
    if (target.getAttribute('aria-label') === 'File bytes') named ??= !!document.getElementById(target.getAttribute('aria-activedescendant') ?? '');
  };
  document.addEventListener('focusin', look);
  stroke(document.activeElement, '3', { code: 'Digit3', altKey: true });
  await until(() => named !== undefined, 'the keyboard in the bytes', () => ', but at ' + document.activeElement.outerHTML.slice(0, 80));
  document.removeEventListener('focusin', look);
  expect(named, 'no byte is named when the keyboard arrives');
  expect(!whole, 'the keyboard was on the whole view, a reader reads all of it');
  await unlock();
  const byte = await until(() => document.getElementById(grid().getAttribute('aria-activedescendant')), 'the byte of the cursor');
  expect(byte.hasAttribute('aria-label') && !byte.title, 'a reader says the hint: ' + byte.title);
  byte.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  expect(byte.title === 'Double-click to edit', 'the hint for the mouse is gone');
  byte.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
  expect(!byte.title, 'the hint stays');
});

check('bytes are typed one after the other, text goes over several, and a lock drops what was not written', async () => {
  await opened();
  await unlock();
  const data = await original();
  await at(0x1001);
  await press('9');
  const box = await until(() => field('Edit byte'), 'a field over the byte');
  expect(document.activeElement === box && box.value === '9', 'the first digit is missing');
  const row = node => node.closest('[role=row]').getAttribute('aria-rowindex');
  expect(row(box) === row(cell(0x1001)), 'a reader is told row ' + row(box) + ', not ' + row(cell(0x1001)));
  // the third digit goes to the next byte, there before the engine answered.
  for (const digits of ['90', '90c', 'cc', 'cc0']) type(field('Edit byte'), digits);
  await until(() => field('Edit byte').value === '0' && shown(0x1001, 2) === '90 cc', 'both bytes, not ' + shown(0x1001, 3));
  stroke(field('Edit byte'), 'Escape');
  await until(() => !field('Edit byte') && document.activeElement === grid(), 'the end of typing');
  await until(() => cell(0x1001).className.includes('text-danger') && !cell(0x1003).className.includes('text-danger'), 'changed bytes in another colour');

  await press('Enter', { shiftKey: true });
  submit(await until(() => field('Edit text'), 'a field for text'), 'Aé');
  await until(() => shown(0x1003, 3) === '41 c3 a9' && bytesAt() === '0x1006', 'the text in the file, not ' + shown(0x1003, 3));
  const wanted = data.slice();
  wanted.set([0x90, 0xcc, 0x41, 0xc3, 0xa9], 0x1001);
  same(await exported(), wanted, 'the edited file');

  const paste = text => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    // the last two are for firefox.
    grid().dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true, dataType: 'text/plain', data: text }));
  };
  await at(0x1010);
  paste('0x0f, 0x0b');
  await until(() => shown(0x1010, 2) === '0f 0b' && bytesAt() === '0x1010 to 0x1011, 2 bytes', 'the pasted digits, not ' + shown(0x1010, 2) + ' at ' + bytesAt());
  await at(0x1020);
  paste('hi!');
  await until(() => shown(0x1020, 3) === '68 69 21' && bytesAt() === '0x1020 to 0x1022, 3 bytes', 'the pasted text');
  await at(data.length - 1);
  paste('90 90');
  await until(() => says('2 bytes do not fit before the end of the file.'), 'why it does not fit');
  const { prompt } = window;
  window.prompt = () => '90 90';
  await byteCommand('Paste bytes');
  const asked = await until(() => find('[data-question] textarea[aria-invalid=true]'), 'the refusal in the question');
  window.prompt = prompt;
  expect(asked.value === '90 90' && find('[data-question] [role=alert]').textContent === '2 bytes do not fit before the end of the file.', 'the question says ' + find('[data-question]').innerText);
  button('Cancel', find('[data-question]')).click();

  await byteCommand('Changes');
  await until(() => says('10 changed bytes in 3 ranges'), 'the changes');
  const rows = all('[aria-label="Changed ranges"] button');
  expect(rows.filter(row => row.tabIndex === 0).length === 1, 'more than one row takes the tab key');
  rows[0].focus();
  stroke(rows[0], 'ArrowDown');
  expect(document.activeElement === rows[1] && rows[1].textContent.replace(/\s/g, '').startsWith('0x10102B'), 'the second row is ' + document.activeElement.textContent);
  rows[1].click();
  await until(() => bytesAt() === '0x1010', 'the byte of the row');
  await byteCommand('Changes');
  await until(() => !field('Changed ranges'), 'no changes on the screen');
  for (let i = 0; i < 2; i++) await runCommand('Undo byte edit');
  await until(() => shown(0x1010, 2) === hex(data.subarray(0x1010, 0x1012)), 'the bytes before the paste');

  grid().focus();
  await at(0x1006);
  await press('Enter');
  type(await until(() => field('Edit byte'), 'the next field'), '4');
  find('[title="Lock editing"]').click();
  await until(() => !field('Edit byte') && find('[title="Unlock editing"]'), 'a locked view');
  await press('Enter');
  await press('9');
  await pause(200);
  expect(!field('Edit byte'), 'a locked file can be edited');
  await unlock();
  for (let i = 0; i < 3; i++) await runCommand('Undo byte edit');
  await until(() => shown(0x1001, 5) === hex(data.subarray(0x1001, 0x1006)), 'the original bytes');
});

check('a range is filled, bytes are inserted and removed, and each of it can be undone', async () => {
  await opened();
  await unlock();
  const data = await original();
  const size = () => Number(find('[aria-label="File bytes"]').getAttribute('aria-rowcount'));
  await at(0x1010, 5);
  await byteCommand('Fill range');
  const pattern = await until(() => find('[aria-label="Fill range"] input'), 'the pattern');
  type(pattern, 'de ad');
  pattern.form.requestSubmit();
  await until(() => shown(0x1010, 5) === 'de ad de ad de' && !field('Fill range'), 'the pattern in the file, not ' + shown(0x1010, 5));
  expect(document.activeElement === grid() && bytesAt() === '0x1010 to 0x1014, 5 bytes', 'after filling ' + bytesAt());

  await at(0x1012);
  await press('Insert');
  const inserted = await until(() => find('[aria-label="Insert bytes"] input'), 'what to insert');
  type(inserted, 'hello');
  expect([...inserted.form.querySelectorAll('input')][1].value === '5', 'the count does not follow the text');
  inserted.form.requestSubmit();
  await until(() => !field('Insert bytes') && shown(0x1010, 8) === 'de ad 68 65 6c 6c 6f de', 'the new bytes, not ' + shown(0x1010, 8));
  const wanted = [...data];
  wanted.splice(0x1010, 5, 0xde, 0xad, ...new TextEncoder().encode('hello'), 0xde, 0xad, 0xde);
  same(await exported(), wanted, 'the longer file');

  for (const answer of [false, true]) {
    page.answer = answer;
    asked.length = 0;
    await press('Delete');
    await until(() => asked[0]?.startsWith('Remove 5 bytes?') && !find('[role=alertdialog]'), 'the question');
    if (!answer) expect(shown(0x1012, 5) === '68 65 6c 6c 6f', 'the bytes are gone without a yes');
  }
  page.answer = false;
  await until(() => shown(0x1010, 5) === 'de ad de ad de', 'the shorter file, not ' + shown(0x1010, 5));
  const rows = size();
  for (let i = 0; i < 3; i++) await runCommand('Undo byte edit');
  await until(() => shown(0x1010, 5) === hex(data.subarray(0x1010, 0x1015)), 'the original bytes');
  expect(size() === rows, 'the file has another size');
  same(await exported(), data, 'the file after undoing everything');
  expect(!await blocked('Redo byte edit'), 'nothing to redo');
});

check('the bytes of an engine that closes and of the next one are shown without an error', async () => {
  const engine = await opened();
  const inspector = () => find('[title="Data inspector"]');
  await pane('terminal');
  await until(() => !inspector(), 'fewer buttons in a narrow view');
  page.alter = data => { if (data.state) data.state.imageSize = 0; };
  try {
    await command(engine, '?e closed');
    await until(() => !grid() && says('This file has no bytes.'), 'why there is no grid');
    await pause(200);
  } finally {
    page.alter = null;
  }
  await command(engine, '?e open');
  await until(() => grid() && byteAtCursor()?.trim().length === 2, 'the bytes');
  await pane('none');
  await until(inspector, 'all buttons in a wide view');
});

check('the menu of a byte has the range, and a held selection grows without shift', async () => {
  await opened();
  await at(0x1010, 4);
  const menu = () => find('[data-menu]');
  const ask = offset => {
    grid().focus();
    const { left, top } = cell(offset).getBoundingClientRect();
    cell(offset).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: left + 4, clientY: top + 4 }));
    return until(menu, 'a menu');
  };
  expect((await ask(0x1012)).getAttribute('aria-label') === '0x1010 to 0x1013, 4 bytes', 'the menu is for ' + menu().getAttribute('aria-label'));
  await dismiss();
  await ask(0x1018);
  expect(menu().getAttribute('aria-label') === '0x1018', 'the menu of another byte is for ' + menu().getAttribute('aria-label'));
  const entry = name => all('[data-menu] [role^=menuitem]').find(item => item.dataset.label === name);
  expect(entry('fill range').getAttribute('aria-disabled') && /^code at 0x/.test(all('[data-menu] [role^=menuitem]')[0].dataset.label), 'the entries are ' + menu().textContent);
  entry('start selection').click();
  await until(() => !menu() && document.activeElement === grid(), 'the grid again');
  await press('ArrowDown');
  await press('ArrowRight');
  await until(() => /^0x1018 to 0x10[0-9a-f]+, /.test(bytesAt()), 'the held selection, not ' + bytesAt());
  await byteCommand('Clear selection');
  await until(() => !bytesAt().includes(' to '), 'one byte');
});

check('bytes on their way have their place already, a failed read says why and is tried again', async () => {
  const engine = await opened();
  await at(0);
  await view('Disasm');
  engine.hold('readFileSlice');
  let top;
  try {
    await view('Hex');
    await until(() => engine.held && byteAtCursor()?.trim() === '··', 'cells without bytes');
    top = cell(0).getBoundingClientRect().top;
    for (const data of engine.held.filter(({ id }) => engine.sent.get(id) === 'readFileSlice')) {
      delete data.result;
      Object.assign(data, { ok: false, error: 'The worker has no memory left.' });
    }
  } finally {
    engine.release();
  }
  await until(() => find('main [role=alert]')?.textContent.includes('Bytes not loadedThe worker has no memory left.'), 'why there are none');
  button('Try again', find('main')).click();
  await until(() => shown(0, 4) === '7f 45 4c 46' && !find('main [role=alert]'), 'the bytes');
  expect(cell(0).getBoundingClientRect().top === top, 'the rows moved');
});

check('a value at the cursor is changed in the inspector, and in the view while the inspector is closed', async () => {
  await opened();
  await unlock();
  const data = await original();
  const row = name => all('aside[aria-label=Inspector] tr').find(node => node.cells[0].textContent === name);
  const change = async (name, value) => {
    row(name).focus();
    stroke(row(name), 'Enter');
    submit(await until(() => field('New value as ' + name), 'a field for ' + name), value);
  };
  await at(0x1010);
  expect(!grid().closest('main').contains(row('uint32')), 'the values are not in the inspector');
  await until(() => row('uint32').cells[1].textContent === String(new DataView(data.buffer).getUint32(0x1010, true)), 'the number at the cursor');
  await change('uint32', '0x01020304');
  await until(() => shown(0x1010, 5) === '04 03 02 01 ' + hex(data.subarray(0x1014, 0x1015)), 'the number in the file, not ' + shown(0x1010, 5));
  await until(() => row('uint8').cells[1].textContent === '4' && document.activeElement === row('uint32'), 'the new values');
  find('aside[aria-label=Inspector] [title^="Little-endian"]').click();
  await change('uint16', '258');
  await until(() => shown(0x1010, 2) === '01 02', 'the number in the other order');
  await change('uint8', '256');
  await until(() => find('aside[aria-label=Inspector] [role=alert]'), 'why 256 is no byte');
  stroke(field('New value as uint8'), 'Escape');
  find('aside[aria-label=Inspector] [title^="Big-endian"]').click();

  const toggle = () => find('main button[title="Data inspector"]');
  expect(toggle().getAttribute('aria-pressed') === 'true', 'the values are not marked as shown');
  toggle().click();
  await until(() => !row('uint32'), 'no values');
  toggle().click();
  await until(() => row('uint32') && row('uint32').closest('aside').parentElement.contains(grid()), 'the values in the view');
  toggle().click();
  await until(() => !row('uint32'), 'no values again');
  await runCommand('Inspector');
  await until(() => row('uint32') && !row('uint32').closest('aside').parentElement.contains(grid()), 'the inspector');
  for (let i = 0; i < 2; i++) await runCommand('Undo byte edit');
  await until(() => shown(0x1010, 4) === hex(data.subarray(0x1010, 0x1014)), 'the original bytes');
});

check('the inspector reads the selected bytes as text in an encoding that rizin leaves out', async () => {
  const text = Uint8Array.of(0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0, 0x41);
  const data = new Blob([page.tiny, text]);
  await opened('japanese', data);
  const from = data.size - text.length;
  await at(from);
  const read = () => find('aside[aria-label=Inspector] [data-decoded]')?.textContent;
  await until(() => read() === '“ú–{Œê', 'the text as windows-1252', 10000).catch(error => { throw Error(error.message + ', but ' + read()); });
  choose(field('Read bytes as'), 'shift_jis');
  await until(() => read() === '日本語', 'the text up to its zero, not ' + read());
  await at(from + 2, 6);
  await until(() => read() === '本語\\u{0}A', 'the selection, not ' + read());
  copied = '';
  field('Copy text').click();
  await until(() => copied === '本語\0A', 'the copied text, not ' + copied);

  await view('Strings');
  await until(() => says('but not Latin-1, windows-1251, Shift-JIS, GBK, Big5 or EUC-KR'), 'which encodings rizin leaves out');
});

check('a big-endian file has its own order, also after another one was looked at in both', async () => {
  const orders = () => ['Little', 'Big'].filter(order => find(`aside[aria-label=Inspector] [title^="${order}-endian"]`));
  await opened();
  for (const order of ['Little', 'Big']) (await until(() => find(`aside[aria-label=Inspector] [title^="${order}-endian"]`), order)).click();
  await until(() => orders()[0] === 'Little', 'its own order again');
  const file = await fixture('sparc.o');
  await opened('sparc.o', file);
  const value = String(new DataView(await file.arrayBuffer()).getUint32(0x34));
  await at(0x34);
  const number = () => all('aside[aria-label=Inspector] tr').find(node => node.cells[0].textContent === 'uint32')?.cells[1].textContent;
  await until(() => number() === value && orders()[0] === 'Big', value + ' at the cursor', 9000);
});

check('the bytes never wait behind the marks of the whole file', async () => {
  const engine = await opened();
  await until(() => engine.done.includes('dataMarks'), 'the first marks');
  await view('Disasm');
  const before = engine.done.length;
  await view('Hex');
  const came = await until(() => {
    const answers = engine.done.slice(before);
    return answers.includes('dataMarks') && answers.includes('readFileSlice') && answers;
  }, 'the bytes and their marks');
  expect(came.indexOf('readFileSlice') < came.indexOf('dataMarks'), 'the answers came as ' + came);
});

check('data, texts and bookmarks of the listing are marked below their bytes, and names stand beside them', async () => {
  await opened('tables', await fixture('tables'));
  await at(0x2012);
  const lines = offset => {
    const start = Number(cell(offset).closest('[role=row]').querySelector('[role=rowheader]').dataset.at);
    const { left } = cell(start).getBoundingClientRect();
    const width = cell(start + 1).getBoundingClientRect().left - left;
    return [...cell(offset).closest('[role=row]').querySelectorAll('.byte-mark')].filter((_, i) => i % 2 === 0).map(node => {
      const box = node.getBoundingClientRect();
      const column = x => Math.round((x - left - (x - left > 8 * width ? width / 3 : 0)) / width);
      return node.classList[2] + ' ' + (start + column(box.left)).toString(16) + ' ' + (column(box.right + width / 3) - column(box.left));
    });
  };
  await until(() => lines(0x2012).includes('text 2012 6'), 'a line below the text, but ' + lines(0x2012));
  await until(() => cell(0x2012).closest('[role=row]').querySelector('.byte-names')?.textContent.includes('"north"'), 'the text beside its row');
  await view('Disasm');
  await select('main');
  const { prompt } = window;
  window.prompt = () => 'start';
  await runCommand('Bookmark address');
  await until(() => find('[title="Remove bookmark"]'), 'the bookmark');
  window.prompt = prompt;
  await openHex();
  const main = await until(() => /^0x[0-9a-f]+$/.test(bytesAt()) && Number(bytesAt()), 'the first byte of main');
  await until(() => lines(main).some(text => text.startsWith('bookmark ' + main.toString(16))), 'a line below the bookmark, but ' + lines(main));
});

check('a search says how far it is, stops, and goes through its matches', async () => {
  const engine = await opened();
  const data = await original();
  choose(find('[title="Search type"]'), 'string');
  const box = await until(() => field('Search bytes'), 'the search');
  const share = () => find('main [role=progressbar][aria-label=Searched]')?.textContent;
  // takes minutes in a file of several gigabytes.
  engine.hold('searchFileBytes');
  submit(box, 'alpha');
  await until(() => engine.held, 'the answer');
  const [request] = [...engine.sent].find(([, method]) => method === 'searchFileBytes');
  engine.dispatchEvent(Object.assign(new MessageEvent('message', { data: { event: 'searched', request, done: data.length / 2 } }), { released: true }));
  await until(() => share() === '50 %', 'the share, not ' + share());
  button('Cancel', find('main')).click();
  await until(() => !share() && find('[title="Search (Enter)"]'), 'a stopped search');
  engine.release();
  await pause(300);
  expect(!says('Search failed') && !says('No matches') && !says('1/1'), 'a stopped search has a result');
  submit(box, 'alpha');
  await until(() => says('1/1') && bytesAt() === '0x' + (data.length - 5).toString(16) && grid().querySelector('.byte-found'), 'the name at the end of the file');
  await unlock();
  await pane('terminal');
  await command(engine, `e io.va=false;wx 41 @ ${data.length - 5};e io.va=true`);
  await until(() => !says('1/1') && !grid().querySelector('.byte-found'), 'no matches from before the change');
  await until(() => byteAtCursor() === '41', 'the changed byte');
  await runCommand('Undo byte edit');
  submit(box, 'nothing like this');
  await until(() => says('No matches'), 'no matches');
  await until(() => byteAtCursor() === '61', 'the byte from before');
  await pane('none');
  submit(box, '');
});

check('the columns follow the pane or the choice, and the text can be left out', async () => {
  await opened();
  await at(0x1010);
  const rows = () => all('[aria-label="File bytes"] [role=rowheader]').map(node => Number(node.dataset.at));
  const columns = () => rows()[1] - rows()[0];
  const { usual, width } = { usual: columns(), width: grid().clientWidth };
  for (const count of [8, 32, 16]) {
    await byteCommand('Columns');
    (await until(() => all('[data-menu] [role=menuitemradio]').find(item => item.dataset.label === String(count)), count + ' columns')).click();
    await until(() => columns() === count, count + ' columns, not ' + columns());
    const box = cell(0x1010).getBoundingClientRect();
    expect(bytesAt() === '0x1010' && box.height && box.top > grid().getBoundingClientRect().top && box.bottom < grid().getBoundingClientRect().bottom, 'the cursor is out of sight');
  }
  await byteCommand('Columns');
  (await until(() => all('[data-menu] [role=menuitemradio]').find(item => item.dataset.label === 'by the width'), 'the usual columns')).click();
  await until(() => columns() === usual && grid().clientWidth === width, 'the usual columns');
  await byteCommand('Text column');
  await until(() => !grid().querySelector('.byte-text'), 'no text');
  await byteCommand('Text column');
  await until(() => grid().querySelector('.byte-text'), 'the text');
  expect(grid().scrollWidth === grid().clientWidth, 'the grid scrolls sideways');
});

check('a drag through a large file asks for the place where it ends, not for those on the way', async () => {
  const large = new Uint8Array(24 * 1024 * 1024);
  large.set(await original());
  const engine = await opened('large', new Blob([large]));
  await at(0);
  await until(() => shown(0, 4) === '7f 45 4c 46', 'the first bytes');
  const end = Math.floor((large.length + 'large'.length - 1) / 16) * 16;
  const box = grid();
  engine.hold('readFileSlice');
  const before = engine.count('readFileSlice');
  try {
    for (let i = 1; i <= 20; i++) {
      box.scrollTop = (box.scrollHeight - box.clientHeight) * i / 20;
      await pause(20);
    }
    await until(() => find(`[aria-label="File bytes"] [data-at="${end}"]`), 'the last row, not ' + all('[aria-label="File bytes"] [data-at]').pop()?.textContent);
    await until(() => engine.held, 'an answer');
  } finally {
    engine.release();
  }
  await until(() => shown(end, 5) === '6c 61 72 67 65', 'the last bytes, not ' + shown(end, 5));
  const reads = engine.count('readFileSlice') - before;
  expect(reads <= 3, reads + ' reads for one drag');
  await press('Home', { ctrlKey: true });
  await until(() => shown(0, 4) === '7f 45 4c 46' && bytesAt() === '0x0', 'the first bytes again');
  // a draw before the scroll event must not scroll back.
  const { offsetHeight: height } = find('[aria-label="File bytes"] [data-at="0"]').closest('[role=row]');
  for (let i = 0; i < 2; i++) {
    const to = box.scrollTop + 400;
    const row = Math.floor((to + box.clientHeight - height) / height) - 1;
    box.scrollTop = to;
    find('[aria-label="Match case"]').click();
    await until(() => box.scrollTop === to && find(`[aria-label="File bytes"] [data-at="${row * 16}"]`), 'the rows further down');
  }
  const [to, high] = [box.scrollTop + 400, box.clientHeight];
  const watch = new ResizeObserver(() => { if (box.clientHeight !== high) box.scrollTop = to; });
  watch.observe(box);
  box.style.bottom = '100px';
  await until(() => box.clientHeight !== high && box.scrollTop === to, 'the new place in a lower pane');
  await painted();
  await painted();
  const seen = box.scrollTop;
  watch.disconnect();
  box.style.bottom = '';
  await painted();
  expect(seen === to, 'the lower pane went back to ' + seen + ' from ' + to);
});

check('a finger takes a range, moves both of its ends and copies it', async () => {
  const { matchMedia } = window;
  window.matchMedia = query => query === '(pointer: coarse)' ? { matches: true, media: query, addEventListener() {}, removeEventListener() {} } : matchMedia.call(window, query);
  try {
    await opened();
    await view('Disasm');
    await openHex();
    await at(0x1010);
    const touch = (node, type, x, y) => node.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', isPrimary: true, button: type === 'pointermove' ? -1 : 0, clientX: x, clientY: y,
    }));
    const middle = node => { const box = node.getBoundingClientRect(); return [box.left + box.width / 2, box.top + box.height / 2]; };
    const target = cell(0x1022);
    touch(target, 'pointerdown', ...middle(target));
    await until(() => bytesAt() === '0x1020 to 0x1023, 4 bytes', 'four bytes under the finger, not ' + bytesAt());
    touch(target, 'pointerup', ...middle(target));
    const capture = Element.prototype.setPointerCapture;
    Element.prototype.setPointerCapture = () => {};
    for (const [end, offset, wanted] of [['to', 0x1035, '0x1020 to 0x1035, 22 bytes'], ['from', 0x1011, '0x1011 to 0x1035, 37 bytes']]) {
      const handle = await until(() => find(`[data-handle=${end}]`), 'a handle');
      const [x, y] = middle(handle);
      const [here, there] = [cell(end === 'to' ? parseInt(bytesAt().split(' to ')[1]) : parseInt(bytesAt())), cell(offset)].map(middle);
      touch(handle, 'pointerdown', x, y);
      touch(handle, 'pointermove', x + there[0] - here[0], y + there[1] - here[1]);
      await until(() => bytesAt() === wanted, wanted + ', not ' + bytesAt());
      touch(handle, 'pointerup', x, y);
    }
    Element.prototype.setPointerCapture = capture;
    await press('c', { ctrlKey: true });
    const data = await original();
    await until(() => copied === hex(data.subarray(0x1011, 0x1036)), 'the copied range');
    touch(cell(0x1013), 'pointerdown', ...middle(cell(0x1013)));
    touch(cell(0x1013), 'pointerup', ...middle(cell(0x1013)));
    cell(0x1013).dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: middle(cell(0x1013))[0], clientY: middle(cell(0x1013))[1] }));
    await until(() => bytesAt() === '0x1013' && !find('[data-handle]'), 'one byte, not ' + bytesAt());
  } finally {
    window.matchMedia = matchMedia;
    await view('Disasm');
  }
});

run('hex view');
