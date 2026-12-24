// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-large.mjs npm run test:offline
// RZWEB_LARGE_MIB sets the file size.
import {
  page, find, all, button, says, check, expect, until as wait, type, choose, give, project, address, ready, upload, entered, resume, home,
  settled, analyzed, functions, view, line, unlock, history, showExports, dismiss, request, store, go, callChain, saved, run, byteCommand, bytesAt, runCommand,
  projectState, projectChoice, libraryChoice, searching,
} from '/suite/page-kit.mjs';

const MiB = 2 ** 20;
const count = globalThis.largeMiB ?? 101;
const size = count * MiB + 77;
const far = Math.min(count - 1, 2100) * MiB + 0x3005;
const until = (probe, step) => wait(probe, step, 60000 + count * 300);

const code = new Uint8Array(await callChain(6).arrayBuffer());
const filler = new Uint8Array(MiB);
for (let i = 0, x = 1; i < MiB; i++) filler[i] = x = x * 48271 % 2147483647;
function mebibyte(index) {
  const bytes = filler.slice(0, size - index * MiB);
  new DataView(bytes.buffer).setUint32(0, index, true);
  if (!index) bytes.set(code);
  return bytes;
}
const rest = new Blob([filler.subarray(4)]);
const large = new Blob([
  mebibyte(0), ...Array.from({ length: count - 1 }, (_, i) => [Uint32Array.of(i + 1), rest]).flat(), mebibyte(count),
]);
const original = offset => mebibyte(Math.floor(offset / MiB))[offset % MiB].toString(16).padStart(2, '0');

const blobs = new Map();
const { createObjectURL } = URL;
URL.createObjectURL = blob => {
  const url = createObjectURL.call(URL, blob);
  blobs.set(url, blob);
  return url;
};
const files = new Map();
HTMLAnchorElement.prototype.click = function () {
  files.set(this.download, blobs.get(this.href));
};
async function download(name) {
  const file = await until(() => files.get(name), 'the file ' + name);
  files.clear();
  blobs.clear();
  return file;
}
// a disk file outlives its project. webkit ends a blob with its record.
async function onDisk(name) {
  const disk = await caches.open('downloads');
  await disk.put('/downloads/' + name, new Response(await download(name)));
  return (await disk.match('/downloads/' + name)).blob();
}
async function downloaded(name, edits) {
  await runCommand('Save binary');
  const file = await download(name);
  expect(file.size === size, name + ' has ' + file.size + ' bytes');
  for (let index = 0; index <= count; index++) {
    const wanted = mebibyte(index);
    for (const [at, value] of edits) if (Math.floor(at / MiB) === index) wanted[at % MiB] = parseInt(value, 16);
    const data = await file.slice(index * MiB, (index + 1) * MiB).arrayBuffer();
    expect(!indexedDB.cmp(data, wanted.buffer), name + ' differs behind ' + index + ' MiB');
  }
}

const patched = edits => new Blob([large.slice(0, edits[0][0]), Uint8Array.from(edits, ([, value]) => parseInt(value, 16)), large.slice(edits.at(-1)[0] + 1)]);

const field = (name, root = document) => root.querySelector('[aria-label="' + name + '"]');
const pressed = async (name, root) => (await until(() => button(name, root), 'button ' + name)).click();
const grid = () => find('[role=grid][aria-label="File bytes"]');
const cursor = () => grid()?.getAttribute('aria-activedescendant') ?? '';
const place = () => Number(/\d+$/.exec(cursor())?.[0]);
const byte = offset => document.getElementById(grid()?.querySelector('[role=gridcell][id]')?.id.replace(/\d+$/, offset))?.textContent;
const key = (name, target, more) => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }));
const records = () => store('artifacts', 'readonly', rows => request(rows.getAllKeys()));

async function at(offset) {
  go('file:0x' + offset.toString(16));
  await until(() => !searching() && place() === offset && /^[0-9a-f]{2}$/.test(byte(offset)), 'the byte 0x' + offset.toString(16));
  grid().focus();
  return byte(offset);
}
async function write(offset, values) {
  await at(offset);
  for (const value of values) {
    key('Enter', grid());
    const box = await until(() => field('Edit byte'), 'the edited cell');
    type(box, value);
    key('Enter', box);
    await until(() => byte(offset) === value, value + ' at 0x' + offset.toString(16));
    offset++;
  }
}
async function snapshot() {
  await until(() => projectState()[2] === 'Project: saved', 'the autosave');
  await runCommand('Snapshot this project');
  await until(() => projectState()[1]?.endsWith('as in the last snapshot') && projectState()[2] === 'Project: saved', 'the snapshot');
}
async function offered(name, data = large) {
  await home();
  give(await until(upload, 'home page'), data, name);
  await until(() => says(name) && field('File facts')?.tBodies[0].rows.length, 'facts of ' + name);
}
const box = (name, kind = 'input') => all('label').find(label => label.innerText.trim().startsWith(name))?.querySelector(kind);
const depth = value => choose(all('label').find(label => label.innerText.startsWith('Analysis depth')).querySelector('select'), value);
const known = () => says('This file already has ');
const opened = name => until(() => ready(name), 'workspace for ' + name).then(() => entered(name));

// a small file finishes before the next look, so meanwhile runs at once.
async function advancing(name, meanwhile) {
  const seen = new Set();
  const look = () => {
    const bar = find('[role=progressbar][aria-label^="' + name + '"]');
    if (!bar) return;
    seen.add(bar.getAttribute('aria-valuenow'));
    if (seen.size > 1) {
      meanwhile?.();
      meanwhile = undefined;
    }
  };
  const watch = new MutationObserver(look);
  watch.observe(document.body, { subtree: true, childList: true, attributeFilter: ['aria-valuenow'] });
  look();
  try {
    await until(() => seen.size > 1, 'progress: ' + name);
  } finally {
    watch.disconnect();
  }
}

const edit = [[far, 'a1'], [far + 1, 'b2'], [far + 2, 'c3'], [far + 3, 'd4']];

check('a large program is saved with progress, analyzed, edited and downloaded', async () => {
  await offered('large.elf');
  depth('1');
  await pressed('Analyze');
  await advancing('Saving large.elf');
  const engine = await opened('large.elf');
  await analyzed(engine);
  expect(functions().length === 6, 'functions ' + functions().length);
  expect(await at(far) === original(far), 'the original byte is ' + byte(far));
  await unlock();
  await write(far, edit.map(([, value]) => value));
  await byteCommand('Undo');
  await until(() => byte(far + 3) === original(far + 3), 'the byte before the edit');
  await byteCommand('Redo');
  await until(() => byte(far + 3) === 'd4', 'the edit again');
  await downloaded('large.patched.elf', edit);
  await at(far);
  key('End', grid(), { ctrlKey: true, shiftKey: true });
  await until(() => bytesAt() === `0x${far.toString(16)} to 0x${(size - 1).toString(16)}, ${(size - far).toLocaleString('en-US')} bytes`, 'the chosen range');
  await byteCommand('Copy or save range');
  (await until(() => find('[data-menu] [data-label="save bytes"]'), 'the formats')).click();
  const range = await download('range-' + far.toString(16) + '.bin');
  const found = Array.from(new Uint8Array(await range.slice(0, 5).arrayBuffer()), value => value.toString(16).padStart(2, '0')).join('');
  expect(range.size === size - far && found === 'a1b2c3d4' + original(far + 4), `the saved range has ${range.size} bytes and starts with ${found}`);
});

check('the snapshots of a large file hold only what changed, and an older one comes back', async () => {
  if (!ready('large.elf')) await settled(await resume('large.elf'));
  await unlock();
  await snapshot();
  const before = await records();
  await write(size - 1, ['ee']);
  await snapshot();
  await home();
  await settled(await resume('large.elf'));
  expect(await at(size - 1) === 'ee' && await at(far) === 'a1', 'the saved bytes are ' + byte(size - 1) + ' and ' + byte(far));
  expect(String(await records()) === String(before), 'the file was stored again');
  const { currentRevisionId, artifactHash } = await project('large.elf');
  const { identity, image } = await store('revisions', 'readonly', rows => request(rows.get(currentRevisionId)));
  expect(identity.originalHash === artifactHash && /^changed-blocks:[0-9a-f]{64}$/.test(identity.workingHash), 'identity ' + JSON.stringify(identity));
  expect(image.bytes.length < 16384, 'the snapshot holds ' + image.bytes.length + ' bytes');

  await history();
  const [, earlier] = all('[role=dialog] article').filter(row => row.innerText.startsWith('Snapshot'));
  await pressed('Restore', earlier);
  await until(() => says('Restored snapshot'), 'the restored snapshot');
  await dismiss();
  await until(async () => await at(size - 1) === original(size - 1), 'the last byte of the earlier snapshot');
  await downloaded('large.patched.elf', edit);
});

check('the info of a large file has its hashes', async () => {
  if (!ready('large.elf')) await settled(await resume('large.elf'));
  await view('Info');
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await patched(edit).arrayBuffer())), value => value.toString(16).padStart(2, '0')).join('');
  await until(() => find('[aria-label="Binary info"]')?.innerText.includes(digest), 'the sha-256 of the edited file');
});

async function moving(root) {
  const position = () => /[\d.]+ (?:[KMGT]i)?B of [\d.]+ (?:[KMGT]i)?B/.exec(root.innerText)?.[0];
  const first = await until(position, 'the position of the search');
  await until(() => position() && position() !== first, 'a position after ' + first);
}
const hexOf = (offset, length) => Array.from({ length }, (_, i) => original(offset + i)).join(' ');
// any byte can begin a match, so the search takes seconds.
const slow = '?? '.repeat(56) + '00 '.repeat(8);

check('a search through a large file says how far it is, ends when it is cancelled and reaches the last bytes', async () => {
  if (!ready('large.elf')) await settled(await resume('large.elf'));
  await view('Hex');
  choose(await until(() => find('[title="Search type"]'), 'the byte search'), 'hex');
  const query = field('Search bytes');
  type(query, slow);
  key('Enter', query);
  await advancing('Searched', () => field('Cancel').click());
  await until(() => !field('Cancel'), 'the end of the search');
  expect(await at(far) === 'a1', 'the byte after a cancelled search is ' + byte(far));
  type(query, hexOf(count * MiB, 8));
  key('Enter', query);
  await until(() => place() === count * MiB && byte(count * MiB), 'the match behind ' + count + ' MiB');

  grid().scrollTop = 0;
  await until(() => byte(0) === '7f', 'the first byte');
  grid().scrollTop = grid().scrollHeight;
  await until(() => byte(size - 1), 'the last byte');
  grid().scrollTop = grid().scrollHeight / 2;
  await until(() => !byte(size - 1) && !byte(0), 'the middle of the file');
});

check('a fork of a large file gets another size and is compared with the first project', async () => {
  const before = await records();
  await home();
  await projectChoice('large.elf', 'Fork');
  await until(() => saved('large.elf (fork)'), 'the fork');
  await settled(await resume('large.elf (fork)'));
  await unlock();
  await view('Hex');
  await byteCommand('Resize');
  type(await until(() => box('New size in bytes'), 'the size'), String(size + 5000));
  type(await until(() => box('Fill byte (hex)'), 'the fill byte'), 'cc');
  await pressed('Apply size');
  await until(() => !box('New size in bytes'), 'the new size');
  expect(await at(size + 4999) === 'cc' && await at(size - 1) === original(size - 1), 'the end of the longer file');
  await byteCommand('Changes');
  const other = await until(() => box('Compare with', 'select'), 'the comparison');
  choose(other, [...(await until(() => other.querySelector('optgroup'), 'other projects')).children]
    .find(option => option.text.startsWith('large.elf (')).value);
  await until(() => says('5000 changed bytes in 1 ranges'), 'the difference');
  await snapshot();
  expect(String(await records()) === String(before), 'the file was stored again');
  await home();
  page.answer = true;
  await projectChoice('large.elf (fork)', 'Delete project');
  await until(() => !saved('large.elf (fork)'), 'the removed fork');
  page.answer = false;
  expect(String(await records()) === String(before), 'the file of the first project was removed');
});

check('a member of a large archive is known by its own bytes', async () => {
  const label = (name, length) => (name + '/').padEnd(16) + '0'.padEnd(12) + '0'.padEnd(6) + '0'.padEnd(6) + '644'.padEnd(8) + String(length).padEnd(10) + '`\n';
  await home();
  give(await until(upload, 'home page'), new Blob(['!<arch>\n', label('read.me', 2), 'ab', label('large.elf', size), large, '\n']), 'lib.a');
  (await until(() => find('[role=listbox][aria-label="Files inside"] [title="large.elf"]'), 'the members')).click();
  await until(known, 'the project of the same file');
  expect(says('The project and its exports contain only this file.'), 'what the project will hold');
});

check('the same large file opens again as a raw image without being stored again', async () => {
  const before = await records();
  await offered('large.img');
  const profile = await until(() => field('Target profile'), 'the target');
  choose(profile, [...profile.options].find(option => option.textContent.startsWith('x86, 64-bit')).value);
  type(await until(() => field('Raw base address'), 'base address'), '0x10000000');
  depth('0');
  await pressed('Open');
  await until(known, 'the saved project');
  await pressed('New project');
  await settled(await opened('large.img'));
  await until(() => address() === '0x10000000', 'the base address');
  expect(String(await records()) === String(before), 'the file was stored again');
  const target = '0x' + (0x10000000 + far).toString(16);
  go(target);
  await until(() => address() === target, 'the far address');
  await until(() => find('[aria-label=Location]')?.textContent.trim() === target, 'the place in the status line');
  await view('Disasm');
  await until(() => line(target), 'code at ' + target);
  await view('Hex');
  await until(() => byte(far) === original(far), 'the byte of the far address');

  await runCommand('Search workspace');
  choose(await until(() => box('Search in', 'select'), 'the search'), 'mapped');
  choose(await until(() => box('Format', 'select'), 'the search in memory'), 'hex');
  type(await until(() => box('Search query'), 'the query'), slow);
  await pressed('Find');
  await moving(find('[role=dialog]'));
  await pressed('Cancel search');
  await until(() => button('Find') && !button('Cancel search'), 'the end of the search');
  type(box('Search query'), hexOf(count * MiB, 8));
  await pressed('Find');
  await until(() => says('1 match across the search range'), 'the match in memory');
  await until(() => says((0x10000000 + count * MiB).toString(16)), 'the address of the match');
  await dismiss();
});

check('a project file and an export of the library hold the large file and bring it back', async () => {
  const bring = (data, name) => give(find('input[accept*=".zip"]'), data, name);
  const removeAll = async () => {
    await home();
    await until(() => saved('large.elf'), 'the library');
    page.answer = true;
    for (const name of ['large.elf', 'large.img']) {
      await projectChoice(name, 'Delete project');
      await until(() => !saved(name), 'the library without ' + name);
    }
    page.answer = false;
    await until(async () => !(await records()).length, 'the removed file');
  };
  await home();
  await settled(await resume('large.elf'));
  await history();
  await showExports();
  await pressed('Export project', find('[role=dialog]'));
  const single = await onDisk('large.elf.rzwebprj');
  expect(single.size > size && single.size < size + 4 * MiB, 'the project has ' + single.size + ' bytes');
  await dismiss();
  await home();
  await libraryChoice('Export matches');
  const both = await onDisk('rzweb-projects.zip');
  expect(both.size > 2 * size, 'the export has ' + both.size + ' bytes');

  await removeAll();
  bring(both, 'rzweb-projects.zip');
  await advancing('Adding project 1 of 2');
  await until(() => says('2 added'), 'both projects');
  await settled(await resume('large.elf'));
  await downloaded('large.patched.elf', edit);

  await removeAll();
  bring(single, 'large.elf.rzwebprj');
  await settled(await opened('large.elf'));
  expect(await at(far) === 'a1', 'the byte of the imported project is ' + byte(far));
  await caches.delete('downloads');
});

check('a private large file is read from the disk and leaves nothing behind', async () => {
  const before = [await records(), await store('contexts', 'readonly', rows => request(rows.getAllKeys()))];
  await offered('private.elf');
  box('Private workspace').click();
  await until(() => says('This file is read from the disk while it is open.'), 'where the file stays');
  depth('0');
  await pressed('Open');
  await settled(await opened('private.elf'));
  await unlock();
  await write(far, ['0f']);
  await downloaded('private.patched.elf', [[far, '0f']]);
  await runCommand('Save project');
  const packed = await download('private.elf.rzwebprj');
  expect(packed.size > size, 'the project has ' + packed.size + ' bytes');
  expect(String([await records(), await store('contexts', 'readonly', rows => request(rows.getAllKeys()))]) === String(before), 'something was stored');
  page.answer = true;
  await home();
  page.answer = false;
});

check('a save that is cancelled or has no room leaves nothing behind', async () => {
  const before = await records();
  const other = new Blob([large, 'other']);
  await offered('other.elf', other);
  await pressed('Analyze');
  await pressed('Cancel');
  await until(() => button('Analyze') && !find('[role=progressbar]'), 'the form after cancelling');
  await until(async () => String(await records()) === String(before), 'the parts are removed');
  // not every webkit has one.
  Object.defineProperty(navigator, 'storage', { value: { estimate: async () => ({ usage: 0, quota: 50 * MiB }) }, configurable: true });
  try {
    await pressed('Analyze');
    await until(() => says('There is no room for other.elf in this browser.') && says('this site can store 50 MiB more'), 'the missing room');
    await pressed('Open without saving');
    await opened('other.elf');
    page.answer = true;
    await offered('again.elf');
    await pressed('Analyze');
    await until(known, 'the project of the same file');
  } finally {
    delete navigator.storage;
  }
  const after = await records();
  expect(String(after) === String(before), 'something was stored: ' + after.filter(hash => !before.includes(hash)));
  page.answer = true;
  await home();
  page.answer = false;
});

await run('large');
