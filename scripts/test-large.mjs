// files above 100 mib in the production ui: saved in parts, edited in place, restored and downloaded.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-large.mjs npm run test:offline
// RZWEB_LARGE_MIB chooses their size.
import {
  page, find, all, button, says, workers, check, expect, until as wait, type, choose, give, project, address, upload, entered, resume, home,
  settled, analyzed, functions, view, line, unlock, history, dismiss, request, store, go, callChain, byteCommand, run,
} from '/suite/page-kit.mjs';

const MiB = 2 ** 20;
const count = globalThis.largeMiB ?? 101;
const size = count * MiB + 77;
// above 2 gib in a file that has that much.
const far = Math.min(count - 1, 2100) * MiB + 0x3005;
const until = (probe, step) => wait(probe, step, 60000 + count * 300);

// a program, and behind it mebibytes that begin with their number.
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
// the downloaded file against the one that was opened, with [offset, byte] of each edit.
async function downloaded(name, edits) {
  field('Save binary').click();
  const file = await until(() => files.get(name), 'the file ' + name);
  files.clear();
  blobs.clear();
  expect(file.size === size, name + ' has ' + file.size + ' bytes');
  for (let index = 0; index <= count; index++) {
    const wanted = mebibyte(index);
    for (const [at, value] of edits) if (Math.floor(at / MiB) === index) wanted[at % MiB] = parseInt(value, 16);
    const data = await file.slice(index * MiB, (index + 1) * MiB).arrayBuffer();
    expect(!indexedDB.cmp(data, wanted.buffer), name + ' differs behind ' + index + ' MiB');
  }
}

const field = (name, root = document) => root.querySelector('[aria-label="' + name + '"]');
const pressed = async (name, root) => (await until(() => button(name, root), 'button ' + name)).click();
const states = () => field('Save binary')?.title.split('\n').slice(1) ?? [];
const grid = () => find('[role=grid][aria-label="File bytes"]');
const cursor = () => grid()?.getAttribute('aria-activedescendant') ?? '';
const byte = offset => document.getElementById(cursor().replace(/\d+$/, offset))?.textContent;
const key = (name, target) => target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
const records = () => store('artifacts', 'readonly', rows => request(rows.getAllKeys()));

async function at(offset) {
  go('file:0x' + offset.toString(16));
  await until(() => Number(/\d+$/.exec(cursor())?.[0]) === offset && /^[0-9a-f]{2}$/.test(byte(offset)), 'the byte 0x' + offset.toString(16));
  return byte(offset);
}
// types one byte after the other.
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
  await until(() => states()[2] === 'Project: saved', 'the autosave');
  find('[title="Snapshot this context"]').click();
  await until(() => states()[1]?.endsWith('as in the last snapshot') && states()[2] === 'Project: saved', 'the snapshot');
}
async function offered(name, data = large) {
  await home();
  give(await until(upload, 'home page'), data, name);
  await until(() => says(name) && field('File facts')?.tBodies[0].rows.length, 'facts of ' + name);
}
const active = name => find('button[aria-pressed=true][title="' + name + '"]') && address();
const box = name => all('label').find(label => label.innerText.trim() === name).querySelector('input');
const depth = value => choose(all('label').find(label => label.innerText.startsWith('Analysis depth')).querySelector('select'), value);
const opened = name => until(() => active(name), 'workspace for ' + name).then(() => entered(name));

const edit = [[far, 'a1'], [far + 1, 'b2'], [far + 2, 'c3'], [far + 3, 'd4']];

check('a large program is saved with progress, analyzed, edited and downloaded', async () => {
  await offered('large.elf');
  depth('1');
  await pressed('Analyze');
  const seen = new Set();
  await until(() => {
    const bar = find('[role=progressbar][aria-label="Saving large.elf"]');
    if (bar) seen.add(bar.getAttribute('aria-valuenow'));
    return seen.size > 1;
  }, 'progress of the save');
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
});

check('the snapshots of a large file hold only what changed, and an older one comes back', async () => {
  if (!active('large.elf')) await settled(await resume('large.elf'));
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
  await until(() => !find('[role=dialog]'), 'the closed history');
  await until(async () => await at(size - 1) === original(size - 1), 'the last byte of the earlier snapshot');
  await downloaded('large.patched.elf', edit);
});

check('the same large file opens again as a raw image without being stored again', async () => {
  const before = await records();
  await offered('large.elf');
  const profile = await until(() => field('Target profile'), 'the target');
  choose(profile, [...profile.options].find(option => option.textContent.includes('x86 · 64-bit')).value);
  type(await until(() => field('Raw base address'), 'base address'), '0x10000000');
  depth('0');
  await pressed('Open');
  await until(() => says('This binary already has a context.'), 'the saved project');
  await pressed('New context');
  await until(() => workers.length && says('0x10000000'), 'the raw image');
  await settled(workers.at(-1));
  expect(String(await records()) === String(before), 'the file was stored again');
  const place = '0x' + (0x10000000 + far).toString(16);
  go(place);
  await until(() => address() === place, 'the far address');
  await view('Disasm');
  await until(() => line(place), 'code at ' + place);
  await view('Hex');
  await until(() => byte(far) === original(far), 'the byte of the far address');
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
  const { estimate } = navigator.storage;
  navigator.storage.estimate = async () => ({ usage: 0, quota: 50 * MiB });
  try {
    await pressed('Analyze');
    await until(() => says('There is no room for other.elf in this browser.') && says('this site can store 50 MB more'), 'the missing room');
    await pressed('Open without saving');
    await opened('other.elf');
  } finally {
    navigator.storage.estimate = estimate;
  }
  expect(String(await records()) === String(before), 'something was stored');
  page.answer = true;
  await home();
  page.answer = false;
});

await run('large');
