// signature files, packs, format descriptions, checksums and the calculator in the production ui.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-reference.mjs npm run test:offline
import {
  find, all, button, check, expect, until, type, choose, give, fixture, program, launch, analyzed, home, named, view, 
  runCommand, history, openPalette, offer, offers, dismiss, byteCommand, bytesAt, stroke, pause, run,
} from '/suite/page-kit.mjs';

// without shared memory the engine cannot be asked to stop.
const asks = globalThis.crossOriginIsolated && !!globalThis.SharedArrayBuffer;
const field = name => find('[aria-label="' + name + '"]');
const dialog = () => find('[role=dialog]');
const labelled = (name, root = dialog()) => [...root?.querySelectorAll('label') ?? []].find(node => node.firstElementChild?.textContent === name)?.querySelector('input, select, textarea');
const pressed = async (name, root) => (await until(() => button(name, root), 'button ' + name)).click();
const beside = () => field('Files of this project');
const applies = async path => (await until(() => find(`[aria-label="Apply signatures of ${path}"]:not(:disabled)`), 'the button of ' + path)).click();

const code = new Uint8Array(0x30).fill(0xcc);
code.set([0xe8, 0x1b, 0, 0, 0, 0xc3]);
code.set([0xb8, 0x2a, 0, 0, 0, 0x83, 0xc0, 0x07, 0xc3], 0x20);
const signature = 'B82A00000083C007C3'.padEnd(64, '.') + ' 00 0000 0009 :0000 answer\n---\n';

const crc = bytes => {
  let value = -1;
  for (const byte of bytes) {
    value ^= byte;
    for (let i = 0; i < 8; i++) value = value >>> 1 ^ (value & 1 ? 0xedb88320 : 0);
  }
  return ~value >>> 0;
};
function zip(files) {
  const parts = [];
  const directory = [];
  let at = 0;
  const number = (value, size) => Uint8Array.from({ length: size }, (_, i) => value >>> 8 * i);
  for (const [name, text] of Object.entries(files)) {
    const [path, data] = [name, text].map(part => new TextEncoder().encode(part));
    const fields = [number(20, 2), number(0, 8), number(crc(data), 4), number(data.length, 4), number(data.length, 4), number(path.length, 2), number(0, 2)];
    directory.push(number(0x02014b50, 4), number(20, 2), ...fields, number(0, 10), number(at, 4), path);
    parts.push(number(0x04034b50, 4), ...fields, path, data);
    at += 30 + path.length + data.length;
  }
  const count = Object.keys(files).length;
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  return new Blob([...parts, ...directory, number(0x06054b50, 4), number(0, 4), number(count, 2), number(count, 2), number(size, 4), number(at, 4), number(0, 2)]);
}
async function digest(algorithm, data) {
  return [...new Uint8Array(await crypto.subtle.digest(algorithm, data))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
async function pack(path, text, described = text) {
  const data = new TextEncoder().encode(described);
  return zip({
    'manifest.json': JSON.stringify({ format: 'rzweb-data', schema: 1, name: 'authored', version: '1.2', engine: '0.10.0', license: 'CC0-1.0',
      files: { [path]: { bytes: data.length, sha256: await digest('SHA-256', data) } } }),
    [path]: text,
  });
}

check('a signature file names a function, says which one, and a pack shows its license', async () => {
  await home();
  await analyzed(await launch('answer', program(code)));
  expect(named('00401020') && !named('answer'), 'the function without signatures');
  await view('Explorer');
  await until(beside, 'the files');
  give(field('Add files'), signature, 'own.pat');
  await applies('own.pat');
  const table = await until(() => field('Matches of own.pat'), 'the matches');
  expect(beside().innerText.includes('1 function matched.') && beside().innerText.includes('1 match'), 'how many matched');
  expect(['0x401020', 'flirt.answer', 'fcn.00401020'].every(text => table.textContent.includes(text)), 'the match: ' + table.textContent);
  await until(() => named('answer'), 'the name in the function list');
  await applies('own.pat');
  await until(() => beside().innerText.includes('Nothing new matched.'), 'the second time');

  const place = 'sigdb/pe/x86/64/own.pat';
  give(field('Add files'), await pack(place, signature, signature.replace('answer', 'another')), 'changed.zip');
  await until(() => beside().innerText.includes(place + ' is not the file that the manifest describes.'), 'the refused pack');
  give(field('Add files'), await pack(place, signature), 'windows.zip');
  await until(() => beside().innerText.includes('authored 1.2, for Rizin 0.10.0, license CC0-1.0'), 'the description of the pack');
  await applies('windows.zip');
  await until(() => beside().innerText.includes('Nothing matched. This pack has signatures for pe x86 64.'), 'why nothing matched');
  give(field('Add files'), 'pfn start "[4]cx1 magic class"\n', 'my formats');
  await until(() => beside().innerText.includes('my formats'), 'the format file');
  expect(!field('Apply signatures of my formats'), 'a format file has signatures');

  const whole = await pack(place, signature);
  give(field('Add files'), whole.slice(0, whole.size - 40), 'cut.zip');
  await until(() => beside().innerText.includes('cut.zip is a damaged or incomplete zip file, so nothing in it can be used.'), 'the pack that is cut off');
  give(field('Add files'), '', 'empty.pat');
  await applies('empty.pat');
  await until(() => beside().innerText.includes('This file has no signatures that Rizin can read.'), 'the file without signatures');
  (await until(() => find('[aria-label="Remove windows.zip"]:not(:disabled)'), 'the pack that named nothing')).click();
  await until(() => !field('Remove windows.zip'), 'the removed pack');
  expect(!beside().innerText.includes(' stay.'), 'names of a pack that named nothing');
  (await until(() => find('[aria-label="Remove own.pat"]:not(:disabled)'), 'the file that named a function')).click();
  await until(() => beside().innerText.includes('The function names from own.pat stay. To take them back, restore an earlier version in Project history.'), 'what stays');
  expect(named('answer'), 'the name after the removal');
  await history();
  const before = await until(() => all('[role=dialog] article').find(row => row.innerText.includes('Reference data own.pat attached')), 'the version before the names');
  [...before.querySelectorAll('button')].find(node => node.textContent === 'Restore').click();
  await until(() => all('[role=dialog] article')[0].innerText.includes('Restored'), 'the restored version');
  await dismiss();
  await until(() => !named('answer') && field('Remove own.pat'), 'the old name and the file');
});

const chip = `<?xml version="1.0"?>
<device><name>CHIP1</name><size>32</size><peripherals><peripheral><name>PORTA</name><baseAddress>0x401000</baseAddress><registers>
<register><name>MODE</name><description>direction of each pin</description><addressOffset>0x20</addressOffset></register>
<register><name>OUT</name><description>level of each pin</description><addressOffset>0x24</addressOffset></register>
</registers></peripheral></peripherals></device>`;

check('a register description names the registers of a microcontroller, and a damaged one says why', async () => {
  await home();
  await analyzed(await launch('chip', program(code)));
  await view('Explorer');
  await until(beside, 'the files');
  give(field('Add files'), chip, 'chip.svd');
  (await until(() => find('[aria-label="Load registers of chip.svd"]:not(:disabled)'), 'the button')).click();
  const table = await until(() => field('Peripherals of chip.svd'), 'the peripherals');
  expect(beside().innerText.includes('Registers of CHIP1') && beside().innerText.includes('2 registers added to the flag space svd.'), 'what was loaded: ' + beside().innerText);
  expect(['0x401020', 'PORTA', '2'].every(text => table.textContent.includes(text)), 'the peripheral: ' + table.textContent);
  await view('Flags');
  await until(() => ['PORTA.MODE', 'PORTA.OUT'].every(name => document.body.innerText.includes(name)), 'the flags');
  await view('Explorer');
  give(await until(() => field('Add files'), 'the files'), chip.slice(0, 200), 'cut.svd');
  (await until(() => find('[aria-label="Load registers of cut.svd"]:not(:disabled)'), 'the second button')).click();
  await until(() => beside().innerText.includes('Rizin cannot read cut.svd: cut.svd ends before its last element is closed'), 'why the damaged file is refused');
});

check('yara rules are written in the page, their matches lead to the bytes, and wrong ones say the line', async () => {
  await home();
  await analyzed(await launch('ruled', program(code)));
  await view('Explorer');
  await until(beside, 'the files');
  await pressed('Write rules', beside());
  type(await until(() => labelled('File name'), 'the name'), 'own.txt');
  type(labelled('Rules'), 'rule start {\n strings: $magic = "ELF"\n condition: $magic\n}\nrule whole { condition: true }\n');
  await pressed('Save rules', dialog());
  await until(() => dialog().innerText.includes('ends in .yar or .yara'), 'why the name is refused');
  type(labelled('File name'), 'own.yar');
  await pressed('Save rules', dialog());
  const search = () => until(() => find('[aria-label="Search with the rules of own.yar"]:not(:disabled)'), 'the button');
  (await search()).click();
  const table = await until(() => field('Matches of own.yar'), 'the matches');
  expect(beside().innerText.includes('2 rules') && beside().innerText.includes('2 matches. Each is a flag'), 'what was found: ' + beside().innerText);
  expect(['start', '$magic', 'whole'].every(text => table.textContent.includes(text)), 'the matches: ' + table.textContent);
  const place = table.querySelector('button').textContent;
  expect(/^0x[0-9a-f]+$/.test(place), 'the address: ' + place);
  await view('Flags');
  await until(() => document.body.innerText.includes('yara.match.va.start_magic_'), 'the flags');
  await view('Explorer');
  (await until(() => find('[aria-label="Edit the rules of own.yar"]:not(:disabled)'), 'the edit button')).click();
  const text = await until(() => labelled('Rules'), 'the text');
  expect(text.value.startsWith('rule start {'), 'the text of the file: ' + text.value);
  type(text, 'rule start {\n condition: nothing\n}\n');
  await pressed('Save rules', dialog());
  await until(() => beside().innerText.includes('1 rule') && !field('Matches of own.yar'), 'the changed file');
  (await search()).click();
  await until(() => /own\.yar:2: .*nothing/.test(beside().innerText), 'the line that is wrong');
  if (!asks) return;
  (await until(() => find('[aria-label="Edit the rules of own.yar"]:not(:disabled)'), 'the edit button')).click();
  type(await until(() => labelled('Rules'), 'the text'), 'rule slow { condition: for all i in (0..100000000000) : (uint8(i % 16) >= 0) }\n');
  await pressed('Save rules', dialog());
  (await search()).click();
  await until(() => beside().innerText.includes('Searching with own.yar…'), 'the search');
  (await until(() => button('Stop'), 'the stop button')).click();
  await until(() => beside().innerText.includes('The search was stopped.'), 'the stopped search');
  await search();
});

check('long lists of matches and peripherals show the rest on request', async () => {
  await home();
  await analyzed(await launch('lists', program(code)));
  await view('Explorer');
  await until(beside, 'the files');
  const numbers = Array.from({ length: 230 }, (_, i) => i);
  const more = async (list, file, name) => {
    const rows = () => field(list + ' of ' + file)?.querySelectorAll('tbody tr').length;
    await until(() => rows() === 100, 'the first part of ' + file);
    await pressed('Show 100 more', beside());
    await until(() => rows() === 200, 'the second part of ' + file);
    await pressed('Show 30 more', beside());
    await until(() => rows() === 230 && !button('Show 30 more', beside()), 'all of ' + file);
    expect(field(list + ' of ' + file).innerText.includes(name), 'the last one of ' + file);
  };
  give(field('Add files'), numbers.map(i => `rule r${i} { condition: true }`).join('\n'), 'many.yar');
  (await until(() => find('[aria-label="Search with the rules of many.yar"]:not(:disabled)'), 'the search')).click();
  await more('Matches', 'many.yar', 'r229');
  const peripherals = numbers.map(i => `<peripheral><name>PORT${i}</name><baseAddress>${0x401000 + i * 16}</baseAddress><registers>
<register><name>MODE</name><addressOffset>0</addressOffset></register></registers></peripheral>`);
  give(field('Add files'), `<device><name>MANY</name><size>32</size><peripherals>${peripherals.join('')}</peripherals></device>`, 'many.svd');
  (await until(() => find('[aria-label="Load registers of many.svd"]:not(:disabled)'), 'the load')).click();
  await more('Peripherals', 'many.svd', 'PORT229');
});

check('a header is read with its format, and a format file of the project is listed', async () => {
  await home();
  await analyzed(await launch('tiny', await fixture('tiny')));
  await view('Explorer');
  give(await until(() => field('Add files'), 'the files'), 'pfn start "[4]cx1 magic class"\n', 'my formats');
  await until(() => beside().innerText.includes('my formats'), 'the format file');
  await runCommand('Read as a format');
  const from = await until(() => labelled('From'), 'the formats');
  expect([...from.options].some(({ value }) => value === 'my formats'), 'the own formats');
  choose(from, 'elf64');
  choose(await until(() => [...labelled('Format').options].some(({ value }) => value === 'elf_header') && labelled('Format'), 'the format'), 'elf_header');
  type(labelled('Address'), '0x400000');
  await pressed('Read', dialog());
  await until(() => field('Fields')?.textContent.includes('EM_X86_64'), 'the fields');
  expect(field('Record').innerText.includes('elf_header at 0x400000, 64 bytes'), 'the size');
  type(labelled('Address'), '0x10');
  await pressed('Read', dialog());
  await until(() => dialog().querySelector('[role=alert]') && !field('Fields'), 'the address without bytes');
  await dismiss();
});

check('checksums of the file and of a selection', async () => {
  await home();
  await analyzed(await launch('sums', program(code)));
  // the kit puts the name behind the file.
  const data = await new Blob([program(code), 'sums']).arrayBuffer();
  const sums = () => find('[role=dialog] dl')?.textContent ?? '';
  const shows = async (algorithm, bytes, step) => {
    const wanted = await digest(algorithm, bytes);
    await until(() => sums().includes(wanted), step);
  };
  await view('Hex');
  await byteCommand('Checksums');
  await shows('SHA-256', data, 'the checksum of the file');
  choose(await until(() => !labelled('Add another').disabled && labelled('Add another'), 'the algorithms'), 'sha512');
  await shows('SHA-512', data, 'another algorithm');
  choose(labelled('Add another'), 'adler32');
  let [low, high] = [1, 0];
  for (const byte of new Uint8Array(data)) high = (high + (low = (low + byte) % 65521)) % 65521;
  const adler = (high * 65536 + low).toString(16).padStart(8, '0');
  await until(() => sums().includes(`Other tools show ${adler}.`), 'the usual order of adler-32');
  await dismiss();
  await byteCommand('Jump to start');
  const bytes = find('[role=grid][aria-label="File bytes"]');
  for (let count = 1; count < 4; count++) {
    stroke(bytes, 'ArrowRight', { shiftKey: true });
    await pause(0);
  }
  await until(() => bytesAt().endsWith(', 4 bytes'), 'the selection');
  await byteCommand('Checksums');
  await shows('SHA-256', data.slice(0, 4), 'the checksum of the selection');
  expect(labelled('Bytes').selectedOptions[0].textContent === '0x0 to 0x3, 4 bytes', 'the name of the selection');
  choose(labelled('Bytes'), 'file');
  await shows('SHA-256', data, 'the file again');
  await dismiss();
});

check('the search field calculates, assembles and disassembles', async () => {
  const says = async (text, id, label) => {
    type(await openPalette(), text);
    await until(() => offer(id)?.textContent.startsWith(label), text + ' as ' + label);
  };
  await says('=0x10+4*2', 'line-Copy the valuedecimal', '24');
  await says('= mov eax, 1', 'line-Copy the bytes5 bytes', 'b801000000');
  await says('=90c3', 'line-Copy the instructions', 'nop; ret');
  type(await openPalette(), '=1/0');
  await until(() => !offers().length && find('[role=listbox]').innerText.includes('Division by Zero'), 'what is wrong');
  await dismiss();
  await runCommand('Calculate or assemble');
  await until(() => find('[role=listbox]')?.innerText.includes('Type a sum'), 'what can be typed');
  await dismiss();
  expect(!all('[role=dialog]').length, 'an open dialog');
});

check('the engine report says which reference data is installed', async () => {
  await runCommand('Engine report');
  await until(() => /Function signatures\s+\d+ files/.test(dialog()?.innerText), 'the signatures');
  expect(/System calls\s+\d+ files/.test(dialog().innerText), 'the installed data');
  await dismiss();
});

await run('reference data');
