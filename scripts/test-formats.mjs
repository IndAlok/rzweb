// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-formats.mjs npm run test:offline
import {
  page, asked, find, all, button, says, check, expect, until, type, choose, give, fixture, project, address, upload, entered, tab, resume, home, settled,
  analyzed, functions, view, history, showExports, workspace, saved, projectChoice, readDownloads, line, unlock, runCommand, menuItem, rowChoice, request, store, fillDisk, go, stroke, dismiss, pause, listingName, run,
} from '/suite/page-kit.mjs';

const field = (name, root = document) => root.querySelector('[aria-label="' + name + '"]');
const pressed = async (name, root) => (await until(() => button(name, root), 'button ' + name)).click();
const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());
const text = value => new TextEncoder().encode(value);
const packed = async (data, form) => bytesOf(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream(form))).blob());
const zeros = size => new Uint8Array(size);
const joined = async (...parts) => bytesOf(new Blob(parts));
const digest = async data => [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(byte => byte.toString(16).padStart(2, '0')).join('');

function crc32(data) {
  let sum = -1;
  for (const byte of data) {
    sum ^= byte;
    for (let i = 0; i < 8; i++) sum = sum >>> 1 ^ (sum & 1 && 0xedb88320);
  }
  return ~sum >>> 0;
}
const word = (...pairs) => {
  const bytes = zeros(pairs.reduce((sum, [size]) => sum + size, 0));
  let at = 0;
  for (const [size, value] of pairs) for (let i = 0; i < size; i++) bytes[at++] = value / 256 ** i;
  return bytes;
};
async function zip(files, closed = []) {
  const parts = [];
  const directory = [];
  let at = 0;
  for (const [name, data] of Object.entries(files)) {
    const small = await packed(data, 'deflate-raw');
    const plain = text(name);
    const common = word([2, 20], [2, Number(closed.includes(name))], [2, 8], [4, 0], [4, crc32(data)], [4, small.length], [4, data.length], [2, plain.length], [2, 0]);
    parts.push(word([4, 0x04034b50]), common, plain, small);
    directory.push(word([4, 0x02014b50], [2, 20]), common, word([2, 0], [2, 0], [2, 0], [4, 0], [4, at]), plain);
    at += 30 + plain.length + small.length;
  }
  const list = await joined(...directory);
  const count = Object.keys(files).length;
  return joined(...parts, list, word([4, 0x06054b50], [4, 0], [2, count], [2, count], [4, list.length], [4, at], [2, 0]));
}
function tarHeader(name, size) {
  const head = zeros(512);
  const put = (at, value) => head.set(text(value), at);
  put(0, name);
  put(100, '0000644\0');
  put(124, size.toString(8).padStart(11, '0') + '\0');
  put(136, '00000000000\0');
  put(156, '0');
  put(257, 'ustar\0' + '00');
  put(148, '        ');
  put(148, head.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ');
  return head;
}
const entries = files => joined(...Object.entries(files).flatMap(([name, data]) => [tarHeader(name, data.length), data, zeros(-data.length & 511)]));
const tar = async files => joined(await entries(files), zeros(1024));
// the last header repeats the first, further back than the page keeps without asking.
async function farTar(files) {
  const size = 2 ** 28 + 2 ** 20;
  const start = await joined(await entries(files), tarHeader('zeros', size));
  const blocks = [];
  for (let at = 0; at < start.length; at += 2 ** 17) {
    const block = start.subarray(at, at + 2 ** 17);
    blocks.push(word([3, block.length * 8]), block);
  }
  return joined(word([4, 0xfd2fb528], [2, 0x9100]), ...blocks, ...Array(size / 2 ** 17).fill(word([3, 2 ** 20 + 2], [1, 0])),
    word([3, 11 * 8 + 5], [2, 0x100], [2, 0x54], [1, 28], [1, 44], [5, 2 ** 36 + (start.length + size + 3 - 2 ** 28) * 256 + 512 - 259]));
}

const list = () => find('[role=listbox][aria-label="Files inside"]');
const rows = () => [...list()?.querySelectorAll('[role=option]') ?? []];
const names = () => rows().map(row => row.title);
const row = name => rows().find(node => node.title === name);
const said = () => find('section[aria-label^="Files in "] [role=status]')?.textContent ?? '';
const listed = name => until(() => row(name), name + ' in the list');
const pick = async (data, name) => give(await until(upload, 'home page'), data, name);
const preview = () => [...document.querySelectorAll('label > span')].find(line => line.textContent.startsWith('Header preview '))?.textContent.slice(15);
const looked = () => until(() => field('File facts') || says('Rizin could not look'), 'what Rizin makes of the file');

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
const downloaded = async name => {
  const file = await until(() => files.get(name), 'the file ' + name);
  files.clear();
  return bytesOf(file);
};

const programs = {};
for (const name of ['tiny', 'libexample.so', 'pe64.exe', 'cortex-m3.bin']) programs[name] = await bytesOf(await fixture(name));
// the same bytes would bring up their existing project.
const own = name => joined(programs.tiny, text(name));

const record = (kind, at, data) => {
  const bytes = [data.length, at >> 8, at & 255, kind, ...data];
  bytes.push(-bytes.reduce((sum, byte) => sum + byte, 0) & 255);
  return ':' + bytes.map(byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase() + '\r\n';
};
const code = Array.from({ length: 48 }, (_, i) => [0x00, 0xb5, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbd][i % 8]);
const hex = [record(4, 0, [8, 0]), record(0, 0x1000, code.slice(0, 16)), record(0, 0x1010, code.slice(16, 32)), record(0, 0x4000, code.slice(32)),
  record(5, 0, [8, 0, 0x10, 9]), record(1, 0, [])];

let several;
async function samples() {
  if (several) return several;
  const inside = { 'notes/read me.txt': text('two programs and some words\n') };
  for (let i = 0; i < 300; i++) inside[`words/${String(i).padStart(3, '0')}.txt`] = text('page ' + i);
  return several = await zip({ ...inside, 'usr/lib/libexample.so': programs['libexample.so'], 'usr/bin/tiny': await own('tools'), 'secret.txt': text('closed') }, ['secret.txt']);
}

check('an archive shows its files, programs first, and one click opens one', async () => {
  await pick(await samples(), 'tools.zip');
  await listed('usr/bin/tiny');
  await until(() => names().slice(0, 2).sort().join() === 'usr/bin/tiny,usr/lib/libexample.so', 'the programs at the front');
  expect(says('Zip, 304 files'), 'the number of files');
  expect(/ELF/.test(row('usr/bin/tiny').getAttribute('aria-label')), 'what the program is');
  expect(rows().length < 60, rows().length + ' rows are drawn');
  const search = field('Find a file inside');
  type(search, '25');
  await until(() => names().join() === ['025', '125', '225', ...Array.from({ length: 6 }, (_, i) => '25' + i), '256', '257', '258', '259'].filter((name, i, all) => all.indexOf(name) === i)
    .map(name => `words/${name}.txt`).join(), 'the files with 25 in their names');
  type(search, 'secret');
  await until(() => names().join() === 'secret.txt', 'the closed file');
  await until(() => said().includes('encrypted'), 'why it is closed');
  row('secret.txt').click();
  await pause(300);
  expect(list() && upload(), 'the closed file was opened');
  type(search, 'nothing has this name');
  await until(() => says('No file fits.'), 'an empty list');
  type(search, 'BIN/tiny');
  (await listed('usr/bin/tiny')).click();
  await analyzed(await entered('tools.zip · tiny'));
  const saved = await project('tools.zip · tiny');
  expect(saved.artifactHash === await digest(await own('tools')), 'another file was opened');
  expect(saved.origin.name === 'tools.zip' && saved.origin.path.join('/') === 'usr/bin/tiny' && saved.origin.hash === await digest(await samples()), 'where it comes from: ' + JSON.stringify(saved.origin));
  await until(() => functions().length, 'its functions');
});

check('an archive in an archive opens with the keyboard alone', async () => {
  await home();
  const inner = await packed(await tar({ 'sbin/init': await own('update'), 'etc/motd': text('hello') }), 'gzip');
  await pick(await zip({ 'rootfs.tar.gz': inner, 'version': text('4') }), 'update.zip');
  await listed('rootfs.tar.gz');
  list().focus();
  const at = () => document.getElementById(list().getAttribute('aria-activedescendant'))?.title;
  while (at() !== 'rootfs.tar.gz') {
    stroke(list(), 'ArrowDown');
    await pause(30);
  }
  stroke(list(), 'Enter');
  await listed('sbin/init');
  expect(button('Back to update.zip'), 'the way back');
  stroke(list(), 'Backspace');
  await listed('version');
  stroke(list(), 'r');
  expect(document.activeElement === field('Find a file inside'), 'a letter does not search');
  stroke(document.activeElement, 'ArrowDown');
  expect(document.activeElement === list(), 'the way back to the list');
  stroke(list(), 'Home');
  while (at() !== 'rootfs.tar.gz') {
    stroke(list(), 'ArrowDown');
    await pause(30);
  }
  stroke(list(), 'Enter');
  await listed('sbin/init');
  await until(() => at() === 'sbin/init', 'the program at the front');
  stroke(list(), 'Enter');
  await analyzed(await entered('update.zip · init'));
  const { path } = (await project('update.zip · init')).origin;
  expect(path.join(' > ') === 'rootfs.tar.gz > rootfs.tar > sbin/init', 'the path of names: ' + path);
});

check('several files open in tabs of their own', async () => {
  await home();
  await pick(await zip({ 'one/tiny.elf': await own('pair'), 'two/two.exe': programs['pe64.exe'], 'three.txt': text('3') }), 'pair.zip');
  await listed('two/two.exe');
  for (const name of ['one/tiny.elf', 'two/two.exe']) row(name).querySelector('input').click();
  await pressed('Open 2 files');
  await entered('pair.zip · tiny.elf');
  await until(() => tab('pair.zip · two.exe'), 'a tab for the second');
  expect(await project('pair.zip · two.exe'), 'the second in the library');
});

check('a packed single file opens as what is inside, or as it is', async () => {
  await home();
  await pick(await packed(await own('gzip'), 'gzip'), 'tiny.gz');
  await until(() => button('Open tiny.gz as it is'), 'the choice');
  await until(() => /elf/i.test(field('File facts')?.textContent), 'the program inside');
  await pressed('Open tiny.gz as it is');
  await until(() => button('Open the file inside'), 'the packed file');
  await until(() => field('File facts') && !/elf/i.test(field('File facts').textContent), 'what the packed file is');
  await pressed('Open the file inside');
  await until(() => button('Open tiny.gz as it is') && /elf/i.test(field('File facts')?.textContent), 'the program again');
  await pressed('Analyze');
  await analyzed(await entered('tiny.gz'));
  expect((await project('tiny.gz')).artifactHash === await digest(await own('gzip')), 'another file was opened');
});

check('a packed file or firmware text in an archive stands for what is inside', async () => {
  await home();
  await pick(await zip({ 'bin/tiny.gz': await packed(await own('parts'), 'gzip'), 'fw/board.hex': text(hex.join('')), 'read.me': text('a board') }), 'parts.zip');
  (await listed('fw/board.hex')).click();
  await until(() => says('Choose a processor') && field('Raw base address')?.value === '0x8001000', 'the addresses of the firmware');
  await pressed('Back to parts.zip');
  (await listed('bin/tiny.gz')).click();
  const name = 'parts.zip · tiny.gz';
  await analyzed(await entered(name));
  const { artifactHash, origin } = await project(name);
  expect(artifactHash === await digest(await own('parts')), 'another file was opened');
  expect(origin.path.join(' > ') === 'bin/tiny.gz > tiny', 'the path of names: ' + origin.path);
});

check('a packed file in an archive opens as it is too, and a damaged one says why', async () => {
  await home();
  const good = await packed(await own('itself'), 'gzip');
  const bad = good.slice();
  bad[bad.length - 6] ^= 1;
  await pick(await zip({ 'bin/good.gz': good, 'bin/bad.gz': bad }), 'packs.zip');
  await rowChoice(() => row('bin/good.gz'), 'Open with options');
  await pressed('Open good.gz as it is');
  await until(() => !button('Open good.gz as it is') && field('File facts') && !/elf/i.test(field('File facts').textContent), 'the packed file');
  await pressed('Back to packs.zip');
  (await listed('bin/bad.gz')).click();
  await until(() => says('The file is damaged. Only the whole file is available.'), 'what is wrong');
  expect([...document.querySelectorAll('[role=alert]')].some(node => node.textContent.includes('The file is damaged.')), 'no reader hears what is wrong');
  await looked();
  await pressed('Back to packs.zip');
  await listed('bin/good.gz');
  expect(!says('is damaged'), 'the problem stays');
});

check('a file that grows a lot is asked for first, and unpacking stops on request', async () => {
  await home();
  const large = new Blob(Array.from({ length: 300 }, () => zeros(2 ** 20)));
  const grown = await bytesOf(await new Response(large.stream().pipeThrough(new CompressionStream('gzip'))).blob());
  page.answer = false;
  await pick(grown, 'zeros.gz');
  await until(() => button('Open the file inside') && field('File facts'), 'the packed file after a no');
  page.answer = true;
  button('Open the file inside').click();
  await until(() => says('Unpacking zeros.gz'), 'the progress');
  await pressed('Cancel');
  await until(() => !says('Unpacking zeros.gz') && button('Open the file inside'), 'the packed file after a stop');
  page.answer = false;
});

check('a list that takes a lot of memory is asked for first, and so is a file in an archive', async () => {
  await home();
  const name = 'far.tar.zst · tiny';
  asked.length = 0;
  await pick(await farTar({ 'read me': zeros(0), 'bin/tiny': await own('far') }), 'far.tar.zst');
  await until(() => says('Stopped. Only the whole file is available.') && field('File facts'), 'the packed file after a no');
  expect(asked.length === 1 && /^Unpack far\.tar\.zst\? Its [\d.]+ KiB become more than [\d.]+ MiB\. A file can be made that way to fill the storage\.$/.test(asked[0]), 'the question: ' + asked);
  page.answer = true;
  await pressed('Look for files inside');
  await until(() => names().join() === 'bin/tiny,read me,zeros,read me', () => 'the list after a yes, but ' + names());
  row('bin/tiny').click();
  await analyzed(await entered(name));
  expect((await project(name)).artifactHash === await digest(await own('far')), 'another file was opened');
  expect(asked.length === 2, 'the questions: ' + asked);
  page.answer = false;
  await home();
  await pick(await tar({ 'board.hex.gz': await packed(text(record(0, 0, [1]).repeat(1_050_000) + hex.at(-1)), 'gzip'), 'read me': zeros(0) }), 'board.tar');
  (await listed('board.hex.gz')).click();
  await until(() => asked.length === 3 && !find('[data-question]') && button('Open the whole file')?.disabled === false, 'the list after a no');
  expect(asked[2].startsWith('Unpack board.hex.gz? '), 'the question: ' + asked[2]);
  page.answer = true;
  row('board.hex.gz').click();
  await until(() => says('Choose a processor'), 'the text after a yes');
  page.answer = false;
});

check('without room a file from an archive opens in memory, and one that cannot be unpacked says so', async () => {
  await home();
  const name = 'full.zip · tiny';
  const empty = fillDisk();
  try {
    await pick(await zip({ 'bin/tiny': await own('full'), 'read.me': text('one program') }), 'full.zip');
    (await listed('bin/tiny')).click();
    await until(() => says('There is no room for ' + name + ' in this browser.'), 'the full storage');
    await pressed('Open in memory');
    await analyzed(await entered(name));
    expect(!await project(name), 'a file in memory is in the library');
  } finally {
    empty();
  }
  await home();
  // some browsers lack it outside https.
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { estimate: async () => ({ usage: 0, quota: 1000 }) } });
  try {
    await pick(await zip({ 'bin/tiny': await own('large'), 'read.me': text('one program') }), 'large.zip');
    (await listed('bin/tiny')).click();
    await until(() => says('There is no room for bin/tiny.'), 'the reason');
    expect(row('bin/tiny') && upload(), 'the list is gone');
  } finally {
    delete navigator.storage;
  }
});

const lines = data => new TextDecoder().decode(data).split(/(?<=\n)/);

check('intel hex opens at its addresses, and an edited one is saved in its own form', async () => {
  await home();
  await pick(text(hex.join('')), 'board.hex');
  await until(() => says('Choose a processor'), 'the question for a processor');
  expect(!button('Analyze'), 'it opens without a processor');
  await until(() => field('Processor')?.options.length > 10, 'the processors');
  choose(field('Processor'), 'arm');
  await until(() => field('Bits')?.value, 'its bits');
  choose(field('Bits'), '16');
  expect(field('Raw base address').value === '0x8001000' && field('Entry point').value === '0x8001009', 'the addresses of the file');
  await pressed('Analyze');
  const engine = await analyzed(await entered('board.hex'));
  await until(() => address() === '0x8001008', 'the start');
  expect(await until(() => line(0x8001008), 'its listing'), 'no listing');

  await unlock();
  await view('Hex');
  go('0x8001012');
  const grid = await until(() => find('[role=grid][aria-label="File bytes"]'), 'the bytes');
  await until(() => address() === '0x8001012', 'the byte');
  await pause(200);
  stroke(grid, 'Enter');
  const box = await until(() => field('Edit byte'), 'the edited cell');
  type(box, 'ff');
  stroke(box, 'Enter');
  await until(() => !field('Edit byte'), 'the written byte');
  await settled(engine);
  await runCommand('Save as Intel hex');
  const now = lines(await downloaded('board.patched.hex'));
  expect(now.map((each, i) => Number(each !== hex[i])).join('') === '001000', 'the changed lines: ' + now.join(''));
  expect(now[2] === record(0, 0x1010, code.map((byte, i) => i === 18 ? 0xff : byte).slice(16, 32)), 'the new line ' + now[2]);
  await home();
  await resume('board.hex');
  await menuItem('Save as Intel hex');
  await dismiss();
});

check('a processor with only a decoder says what does not exist for it', async () => {
  await home();
  await pick(text(hex.join('')), 'decoder.hex');
  await until(() => field('Processor')?.options.length > 10, 'the processors');
  choose(field('Processor'), 'zpu');
  const missing = 'zpu has only a decoder: there are no functions, references, types or evaluation for it.';
  await until(() => says(missing), 'the sentence before it opens');
  await pressed('Analyze');
  await pressed('New project');
  await analyzed(await entered('decoder.hex'));
  await until(() => line(0x8001009), 'its listing');
  const times = () => document.body.innerText.split(missing).length - 1;
  await until(() => times() === 1, 'the sentence of the functions');
  await view('Graph');
  await until(() => times() === 2, 'the sentence of the graph');
  await view(listingName());
  await until(() => times() === 2, 'the sentence of the decompiler');
  expect(!button('Retry'), 'it offers to try it again');
});

function forwarding() {
  const file = new Uint8Array(0x400), at = 0x1000, texts = 'own.dll\0fwd\0own\0KERNEL32.Beep\0', named = name => at + 0x60 + texts.indexOf(name);
  const put = (size, ...values) => values.flatMap(value => Array.from({ length: size }, (_, i) => Math.floor(value / 256 ** i) % 256));
  file.set(text('MZ'));
  file.set(put(4, 0x40), 60);
  file.set([...text('PE\0\0'), ...put(2, 0x8664, 1), ...put(4, 0, 0, 0), ...put(2, 240, 0x2022), ...put(2, 0x20b, 0), ...put(4, 0x200, 0, 0, 0, at), ...put(8, 0x180000000),
    ...put(4, 0x1000, 0x200), ...put(2, 6, 0, 0, 0, 6, 0), ...put(4, 0, 0x2000, 0x200, 0), ...put(2, 3, 0), ...put(8, 0x100000, 0x1000, 0x100000, 0x1000), ...put(4, 0, 16, at + 0x10, 0x90)], 0x40);
  file.set(text('.text'), 0x148);
  file.set(put(4, 0x200, at, 0x200, 0x200, 0, 0, 0, 0x60000020), 0x150);
  file[0x200] = 0xc3;
  file.set([...put(4, 0, 0, 0, named('own.dll'), 1, 2, 2, at + 0x38, at + 0x40, at + 0x48), ...put(4, named('KERNEL32'), at, named('fwd'), named('own\0')), ...put(2, 0, 1)], 0x210);
  file.set(text(texts), 0x260);
  return file;
}

check('an export that is in another library names it', async () => {
  await workspace('own.dll', forwarding());
  await view('Exports');
  const table = await until(() => field('Exports records'), 'the exports');
  const cells = () => [...table.tBodies[0].rows].map(row => [...row.cells].map(cell => cell.textContent.trim()));
  await until(() => cells().length === 2, 'both exports');
  const column = [...table.tHead.rows[0].cells].findIndex(cell => cell.textContent.includes('Forwarded to'));
  expect(cells().map(row => row[column]).sort().join() === 'KERNEL32.Beep,—', 'where they lead: ' + JSON.stringify(cells()));
});

check('known files are found inside of unknown bytes', async () => {
  await home();
  await pick(await joined(zeros(5000).fill(7), programs.tiny, zeros(3000).fill(9)), 'flash.img');
  await looked();
  await pressed('Look for files inside');
  await until(() => rows().length === 1, 'the program in the middle');
  expect(names()[0] === '0x00001388 ELF x86-64', 'its place: ' + names()[0]);
  rows()[0].click();
  const name = 'flash.img · 0x00001388 ELF x86-64';
  await analyzed(await entered(name));
  expect((await project(name)).artifactHash === await digest(programs.tiny), 'another file was opened');
});

check('a file without a header gets proposals, and nothing is chosen before one is taken', async () => {
  await home();
  await pick(programs['cortex-m3.bin'], 'pump.bin');
  const first = await until(() => find('[aria-label=Proposals] li'), 'proposals');
  expect(/arm.*16-bit/.test(first.textContent) && first.textContent.includes('0x8000000') && first.textContent.includes('vector table'), 'the first one: ' + first.textContent);
  expect(!find('[aria-label=Proposals] input:checked') && field('Target profile').value === '-1', 'one was taken');
  first.querySelector('input').click();
  await until(() => field('Raw base address')?.value === '0x8000000' && field('Entry point').value === '0x80002b8', 'the filled form');
  expect(first.querySelector('input').checked, 'the taken one is not marked');
  await pressed('Analyze');
  await analyzed(await entered('pump.bin'));
  await until(() => address() === '0x80002b8', 'the start');
  expect(/push/.test((await until(() => line(0x80002b8), 'its listing')).textContent), 'the first instruction');
  await home();
  await pick(text('nothing but words. '.repeat(400)), 'words.txt');
  await until(() => find('[aria-label="Unknown file"]')?.textContent.includes('Text'), 'what the text is');
  expect(!find('[aria-label=Proposals]'), 'proposals for a text');
});

const kinds = {
  'answer.luac': 'luac', 'answer.pyc': 'pyc', 'bios.rom': 'bios', 'blink.avr': 'avr', 'boot.art': 'art', 'boot.img': 'bootimg', 'c166.obj': 'omf',
  'c166.rom': 'c166', 'classes.dex': 'dex', 'default.xbe': 'xbe', 'dos.exe': 'mz', dyld_shared_cache_arm64: 'dyldcache', 'firm.bin': 'nin3ds',
  'fixture.bflt': 'bflt', 'fixture.cart': 'elf', 'fixture.cgc': 'cgc', 'fixture.dol': 'dol', 'fixture.ecoff': 'ecoff', 'fixture.gb': 'ningb',
  'fixture.gba': 'ningba', 'fixture.hunk': 'hunk', 'fixture.kex': 'menuet', 'fixture.lx': 'le', 'fixture.md': 'smd', 'fixture.nds': 'ninds',
  'fixture.nro': 'nro', 'fixture.nso': 'nso', 'fixture.obj': 'omf', 'fixture.pef': 'pef', 'fixture.psx': 'psxexe', 'fixture.qnx': 'qnx',
  'fixture.sfc': 'sfc', 'fixture.sms': 'sms', 'fixture.spc': 'spc700', 'fixture.symbols': 'symbols', 'fixture.te': 'te', 'fixture.vsf': 'vsf',
  'fixture.z64': 'z64', 'gns1.bin': 'gns1', kernelcache: 'kernelcache', 'letter.bf': 'bf', 'memory.dmp': 'dmp64', 'modem.mdt': 'mdt',
  'pebble-app.bin': 'pebble', 'plan9.out': 'p9', 'sbl1.mbn': 'mbn', 'sep.bin': 'sep64', 'small.mdmp': 'mdmp', 'windows16.exe': 'ne', zImage: 'zimg',
};
check('a file of every format is recognized before it opens, and none is called damaged', async () => {
  await home();
  const wrong = [];
  for (const [name, kind] of Object.entries(kinds)) {
    await pick(await bytesOf(await fixture(name)), name);
    // rizin also sees an archive, but the page lists its contents.
    if (await until(() => field('File facts') || list(), 'what is in ' + name) === list()) await pressed('Open the whole file');
    const facts = await until(() => field('File facts'), 'what rizin makes of ' + name);
    const shown = facts.querySelector('tbody td').textContent.split(', ')[0];
    if (shown !== kind) wrong.push(`${name} is ${shown}, not ${kind}`);
    if (says('This file was cut short') || says('could not load it')) wrong.push(name + ' is called damaged');
    await until(() => !/^(?:No recognized header|Reading)/.test(preview()), `a word for ${name} in the field`);
    await dismiss();
  }
  expect(!wrong.length, wrong.join('; '));
});

check('a file that rizin recognizes and cannot load says so in every place that would list its program', async () => {
  await home();
  await pick(await joined(await fixture('fixture.nso'), text('more bytes')), 'broken.nso');
  const told = 'Rizin recognizes this file but could not load it';
  await until(() => says(told), 'what is wrong before it opens');
  expect(field('File facts').querySelector('tbody td').textContent === 'Could not be loaded', 'the facts name a format');
  await pressed('Analyze');
  const engine = await entered('broken.nso');
  await until(() => says(told), 'the message in the workbench');
  await analyzed(engine);
  expect(!says('Analysis failed'), 'the analysis failed');
  for (const title of ['Imports', 'Exports', 'Sections']) {
    await view(title);
    await settled(engine);
    await until(() => says('No program is loaded, only the bytes of the file.'), 'the reason in ' + title);
    expect(!says('linked library') && !says('No binary object'), 'another reason in ' + title);
  }
  await home();
});

check('the field names a container as the list of its files does', async () => {
  await home();
  const slice = type => word([4, 0xfeedfacf], [4, type], [4, 0], [4, 2], [48, 0]);
  const types = [0x1000007, 0x100000c];
  const swapped = value => new DataView(Uint8Array.from([0, 8, 16, 24], by => value >>> by & 255).buffer).getUint32(0);
  const universal = await joined(word(...[0xcafebabe, 2, ...types.flatMap((type, i) => [type, 0, 64 + i * 64, 64, 0])].map(value => [4, swapped(value)])), zeros(16), ...types.map(slice));
  const stored = await packed(await own('zlib'), 'deflate');
  for (const [data, name, header, kind] of [[universal, 'both.dylib', 'Universal Mach-O, x86-64, ARM64', 'Universal Mach-O, 2 files'], [await samples(), 'several.zip', 'Zip', 'Zip, '], [stored, 'tiny.zz', 'Zlib']]) {
    await pick(data, name);
    await until(() => kind ? says(kind) : button(`Open ${name} as it is`), 'what is in ' + name);
    await until(() => preview() === header, () => `${header} for ${name}, not ${preview()}`);
    await dismiss();
  }
});

check('a packed file that is known by the ending of its name is recognized', async () => {
  await home();
  const modem = await packed(await bytesOf(await fixture('modem.mdt')), 'gzip');
  const kind = () => field('File facts')?.querySelector('tbody td').textContent.split(', ')[0];
  await pick(modem, 'modem.mdt.gz');
  await until(() => kind() === 'mdt', 'the format of the packed file');
  await dismiss();
  await pick(await zip({ 'fw/modem.mdt.gz': modem, 'read.me': text('a modem') }), 'modem.zip');
  await rowChoice(() => row('fw/modem.mdt.gz'), 'Open with options');
  await until(() => kind() === 'mdt', 'the format of the packed file in an archive');
  await dismiss();
});

check('a project keeps the format that the ending of its file gave it, as a copy, as a project file and under a new name', async () => {
  const closed = async name => {
    find(`[aria-label="Close ${name}"]`).click();
    await until(() => !tab(name), name + ' to close');
    await home();
  };
  const loaded = async (name, plugin) => {
    await view('Info');
    const shown = () => find('[aria-label="Binary info"]')?.textContent.match(/Plugin(bf|mdt|any)/)?.[1];
    await until(shown, 'the facts of ' + name);
    expect(shown() === plugin, `${name} opened as ${shown()}, not ${plugin}`);
    await closed(name);
  };
  const renamed = async (from, to) => {
    const { prompt } = window;
    window.prompt = () => to;
    await projectChoice(from, 'Rename');
    await until(() => saved(to), to + ' in the library');
    window.prompt = prompt;
  };
  await workspace('modem.mdt', await fixture('modem.mdt'));
  await home();
  await projectChoice('modem.mdt', 'Fork');
  await until(() => saved('modem.mdt (fork)'), 'the copy');
  await resume('modem.mdt (fork)');
  await loaded('modem.mdt (fork)', 'mdt');

  await renamed('modem.mdt', 'modem');
  await resume('modem');
  await history();
  await showExports();
  const download = readDownloads();
  await pressed('Export project', find('[role=dialog]'));
  const file = await download('modem.rzwebprj');
  await dismiss();
  await closed('modem');
  await resume('modem');
  await loaded('modem', 'mdt');
  give(find('input[accept*=".rzwebprj"]'), new Blob([file]), 'modem.rzwebprj');
  await until(() => says('modem is already in the library'), 'the question');
  await pressed('Keep both');
  await entered('modem');
  await loaded('modem', 'mdt');

  await workspace('words.txt', text('nothing but words'));
  await closed('words.txt');
  await renamed('words.txt', 'words.bf');
  await resume('words.bf');
  await loaded('words.bf', 'any');
});

check('a damaged archive says so and still opens as raw bytes', async () => {
  await home();
  await pick((await samples()).slice(0, 4000), 'cut.zip');
  await until(() => says('Only the whole file is available.') || said(), 'what is wrong');
  if (list()) await pressed('Open the whole file');
  await looked();
  await pressed('Analyze');
  await entered('cut.zip');
});

check('the list of formats finds names, endings and processors', async () => {
  await runCommand('Formats and processors');
  const box = await until(() => field('Search formats and processors'), 'the list');
  const shown = () => all('[role=dialog] li').map(row => row.textContent);
  expect(shown().length > 100, 'few formats');
  type(box, 'apk');
  await until(() => shown().length < 5 && shown().some(text => text.startsWith('Zip')), 'the container of an apk');
  type(box, 'xtensa');
  await until(() => shown().length === 1 && /xtensa 32/i.test(shown()[0]), 'the processor');
  await dismiss();
});

check('the bytes of unpacked files stay only with their projects', async () => {
  await home();
  const known = new Set((await store('contexts', 'readonly', records => request(records.getAll()))).map(({ artifactHash }) => artifactHash));
  const kept = await store('artifacts', 'readonly', records => request(records.getAllKeys()));
  const lost = kept.filter(key => !known.has(typeof key === 'string' ? key.split(':')[0] : key));
  expect(!lost.length, 'left behind: ' + lost);
});

await run('formats');
