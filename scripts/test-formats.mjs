// files inside of files, firmware text, files without a header and the list of formats in the production ui.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-formats.mjs npm run test:offline
// RZWEB_SITE_LIMIT=200 gives firefox so few megabytes that the check of the full storage can fill them.
import {
  page, find, all, button, says, workers, check, expect, until, type, choose, give, fixture, project, address, upload, entered, tab, resume, home,
  settled, analyzed, functions, named, view, line, unlock, runCommand, menuItem, request, store, go, stroke, dismiss, pause, notices, closeNotices, run,
} from '/suite/page-kit.mjs';

const field = (name, root = document) => root.querySelector('[aria-label="' + name + '"]');
const pressed = async (name, root) => (await until(() => button(name, root), 'button ' + name)).click();
const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());
const text = value => new TextEncoder().encode(value);
const same = (a, b) => a.length === b.length && !indexedDB.cmp(a, b);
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
// a zip file. a closed one says that it is encrypted.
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
function tar(files) {
  return joined(...Object.entries(files).flatMap(([name, data]) => {
    const head = zeros(512);
    const put = (at, value) => head.set(text(value), at);
    put(0, name);
    put(100, '0000644\0');
    put(124, data.length.toString(8).padStart(11, '0') + '\0');
    put(136, '00000000000\0');
    put(156, '0');
    put(257, 'ustar\0' + '00');
    put(148, '        ');
    put(148, head.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ');
    return [head, data, zeros(-data.length & 511)];
  }), zeros(1024));
}

const list = () => find('[role=listbox][aria-label="Files inside"]');
const rows = () => [...list()?.querySelectorAll('[role=option]') ?? []];
const names = () => rows().map(row => row.title);
const row = name => rows().find(node => node.title === name);
const said = () => find('section[aria-label^="Files in "] [role=status]')?.textContent ?? '';
const listed = name => until(() => row(name), name + ' in the list');
const pick = async (data, name) => give(await until(upload, 'home page'), data, name);
const looked = () => until(() => field('File facts') || says('Rizin could not look'), 'what Rizin makes of the file');

// what the page downloads, by its name.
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
let several;
async function samples() {
  if (several) return several;
  for (const name of ['tiny', 'libexample.so', 'pe64.exe', 'cortex-m3.bin', 'mips.bin']) programs[name] = await bytesOf(await fixture(name));
  const inside = { 'notes/read me.txt': text('two programs and some words\n') };
  for (let i = 0; i < 300; i++) inside[`words/${String(i).padStart(3, '0')}.txt`] = text('page ' + i);
  return several = await zip({ ...inside, 'usr/lib/libexample.so': programs['libexample.so'], 'usr/bin/tiny': programs.tiny, 'secret.txt': text('closed') }, ['secret.txt']);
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
  await analyzed(await entered('tiny'));
  const saved = await project('tiny');
  expect(saved.artifactHash === await digest(programs.tiny), 'another file was opened');
  expect(saved.origin.name === 'tools.zip' && saved.origin.path.join('/') === 'usr/bin/tiny' && saved.origin.hash === await digest(await samples()), 'where it comes from: ' + JSON.stringify(saved.origin));
  await until(() => functions().length, 'its functions');
});

check('an archive in an archive opens with the keyboard alone', async () => {
  await home();
  const inner = await packed(await tar({ 'sbin/init': programs.tiny, 'etc/motd': text('hello') }), 'gzip');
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
  stroke(list(), 'Home');
  while (at() !== 'rootfs.tar.gz') {
    stroke(list(), 'ArrowDown');
    await pause(30);
  }
  stroke(list(), 'Enter');
  await listed('sbin/init');
  await until(() => at() === 'sbin/init', 'the program at the front');
  stroke(list(), 'Enter');
  await analyzed(await entered('init'));
  expect((await project('init')).origin.path.join(' > ') === 'rootfs.tar.gz > sbin/init', 'the path of names');
});

check('several files open in tabs of their own', async () => {
  await home();
  await pick(await zip({ 'one/tiny.elf': programs.tiny, 'two/two.exe': programs['pe64.exe'], 'three.txt': text('3') }), 'pair.zip');
  await listed('two/two.exe');
  for (const name of ['one/tiny.elf', 'two/two.exe']) row(name).querySelector('input').click();
  await pressed('Open 2 files');
  await entered('tiny.elf');
  await until(() => tab('two.exe'), 'a tab for the second');
  expect(await project('two.exe'), 'the second in the library');
});

check('a packed single file opens as what is inside, or as it is', async () => {
  await home();
  await pick(await packed(programs.tiny, 'gzip'), 'tiny.gz');
  await until(() => button('Open tiny.gz as it is'), 'the choice');
  await until(() => field('File facts')?.textContent.includes('ELF'), 'the program inside');
  await pressed('Open tiny.gz as it is');
  await until(() => button('Open the file inside'), 'the packed file');
  await until(() => field('File facts') && !field('File facts').textContent.includes('ELF'), 'what the packed file is');
  await pressed('Open the file inside');
  await until(() => button('Open tiny.gz as it is') && field('File facts')?.textContent.includes('ELF'), 'the program again');
  await pressed('Analyze');
  await analyzed(await entered('tiny.gz'));
  expect((await project('tiny.gz')).artifactHash === await digest(programs.tiny), 'another file was opened');
});

check('a file that grows a lot is asked for first, and unpacking stops on request', async () => {
  await home();
  const large = new Blob(Array.from({ length: 192 }, () => zeros(2 ** 20)));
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

const record = (kind, at, data) => {
  const bytes = [data.length, at >> 8, at & 255, kind, ...data];
  bytes.push(-bytes.reduce((sum, byte) => sum + byte, 0) & 255);
  return ':' + bytes.map(byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase() + '\r\n';
};
const lines = data => new TextDecoder().decode(data).split(/(?<=\n)/);

check('intel hex opens at its addresses, and an edited one is saved in its own form', async () => {
  await home();
  const code = Array.from({ length: 48 }, (_, i) => [0x00, 0xb5, 0x00, 0xbf, 0x00, 0xbf, 0x00, 0xbd][i % 8]);
  const hex = [record(4, 0, [8, 0]), record(0, 0x1000, code.slice(0, 16)), record(0, 0x1010, code.slice(16, 32)), record(0, 0x4000, code.slice(32)),
    record(5, 0, [8, 0, 0x10, 9]), record(1, 0, [])];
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
  const now = lines(await downloaded('board.hex'));
  expect(now.map((each, i) => Number(each !== hex[i])).join('') === '001000', 'the changed lines: ' + now.join(''));
  code[18] = 0xff;
  expect(now[2] === record(0, 0x1010, code.slice(16, 32)), 'the new line ' + now[2]);
  await home();
  await resume('board.hex');
  await menuItem('Save as Intel hex');
  await dismiss();
});

check('known files are found inside of unknown bytes', async () => {
  await home();
  await pick(await joined(zeros(5000).fill(7), programs.tiny, zeros(3000).fill(9)), 'flash.img');
  await looked();
  await pressed('Look for files inside');
  await until(() => rows().length === 1, 'the program in the middle');
  expect(/^0*1388/.test(names()[0]), 'its place: ' + names()[0]);
  rows()[0].click();
  const name = await until(() => all('button[aria-pressed][title]')[0]?.title, 'the workspace');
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
  await runCommand('What can be opened');
  const box = await until(() => field('Find a format'), 'the list');
  const region = find('[role=region][aria-label="Known formats"]');
  expect(region.querySelectorAll('li').length > 100, 'few formats');
  type(box, 'apk');
  await until(() => region.querySelectorAll('li').length < 5 && region.textContent.includes('Zip'), 'the container of an apk');
  type(box, 'xtensa');
  await until(() => /Processors/.test(region.textContent) && !/Programs/.test(region.textContent), 'the processor');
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
