// ordinary programs of every format in every view: nothing on the page may look broken.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-walk.mjs npm run test:offline
import {
  all, analyzed, button, check, complete, entered, expect, fixture, functions, give, home, launch, notices, problems, resume, run, savedProject, settled, until, upload, view, views,
} from '/suite/page-kit.mjs';

const { error: report } = console;
console.error = (...words) => { problems.push('console: ' + words.join(' ')); report(...words); };

// signs that no font has, halves of a pair, bytes read in a wrong encoding, and values that a program forgot to write out.
const broken = /[\ufffd\p{Co}\p{Cn}\p{Cs}]|[^\P{Cc}\t\n]|\u00c3[\u0080-\u00bf]|\u00e2\u20ac|\u00c2[\u00a0-\u00bf]|\[object \w+\]|^(?:undefined|null|NaN)$/u;
// a name with nothing beside it.
const blank = () => all('dt').filter(node => node.checkVisibility() && !node.nextElementSibling?.textContent.trim() && !node.nextElementSibling?.querySelector('input, select, svg, meter, progress'))
  .map(node => `"${node.textContent}" has no value`);
const plural = /(?:^|\s)1 (?!is\b|as\b|has\b|was\b|this\b)[a-z]+s\b/;
function look() {
  const texts = [document.title];
  const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = words.nextNode(); node; node = words.nextNode()) {
    // the terminal shows what rizin prints, and any four bytes can be read as a float.
    if (node.parentElement.closest('.xterm, script, style') || node.data === 'NaN' && node.parentElement.closest('tr')?.querySelector('[aria-label^="Copy float"]')) continue;
    texts.push(node.data);
  }
  for (const name of ['title', 'aria-label', 'placeholder', 'alt', 'aria-description', 'aria-valuetext']) for (const node of all(`[${name}]`)) texts.push(node.getAttribute(name));
  for (const field of all('input, textarea')) texts.push(field.value);
  return [...new Set(texts)].filter(text => broken.test(text) || plural.test(text)).map(text => JSON.stringify(text.slice(0, 120)));
}

// the page lists what is inside of an image first.
async function whole(name, data) {
  give(await until(upload, 'home page'), data, name);
  (await until(() => button('Open the whole file'), 'the image itself')).click();
  (await until(() => button('Analyze'), 'analyze button')).click();
  return entered(name);
}

const checkSample = (file, name, run = () => walk(file)) => check(name, run);
async function walk(file, open = launch) {
  const wrong = [];
  const note = where => wrong.push(...[...look(), ...blank()].map(text => where + ' ' + text), ...notices().map(node => where + ' notice: ' + node.textContent));
  const engine = await open(file, await fixture(file));
  note('while it opens');
  await analyzed(engine);
  const code = functions().find(row => /(?:^|\.)(?:main|entry0|_main)$/.test(row.dataset.functionName)) ?? functions()[0];
  code?.querySelector('[aria-label^="Open function "]').click();
  await settled(engine);
  for (const title of await views()) {
    await view(title);
    await settled(engine);
    await complete(title, 20000).catch(error => wrong.push(error.message));
    note(title);
  }
  await home();
  await until(() => savedProject(file), 'the saved project');
  note('start page');
  const again = await resume(file);
  await settled(again);
  note('opened again');
  await home();
  expect(!wrong.length, [...new Set(wrong)].slice(0, 12).join('; '));
}

checkSample('debug-pie', 'a linux program with debug information reads well in every view');
checkSample('stripped', 'a stripped linux program reads well in every view');
checkSample('versions.exe', 'a windows program reads well in every view');
checkSample('linked.macho', 'a mac program reads well in every view');
checkSample('strings.wasm', 'a webassembly module reads well in every view');
checkSample('classes.dex', 'an android dex file reads well in every view');
checkSample('answer.class', 'a java class reads well in every view');
checkSample('windows.obj', 'a windows object file reads well in every view');
checkSample('answer.pyc', 'compiled python reads well in every view');
checkSample('answer.luac', 'compiled lua reads well in every view');
checkSample('s390x.o', 'a mainframe linux object reads well in every view');
checkSample('fixture.nes', 'a nes cartridge reads well in every view');
checkSample('dos.exe', 'a dos program reads well in every view');
checkSample('windows16.exe', 'a 16-bit windows program reads well in every view');
checkSample('fixture.lx', 'an os/2 program reads well in every view');
checkSample('bios.rom', 'a bios reads well in every view');
checkSample('raw.bin', 'a file of no format reads well in every view');
checkSample('classes', 'a c++ program reads well in every view');
checkSample('fixture.hunk', 'an amiga program reads well in every view');
checkSample('fixture.bflt', 'a flat binary reads well in every view');
checkSample('letter.bf', 'a brainfuck program reads well in every view');
checkSample('fixture.dol', 'a gamecube program reads well in every view');
checkSample('pebble-app.bin', 'a watch app reads well in every view');
checkSample('plan9.out', 'a plan 9 program reads well in every view');
checkSample('fixture.psx', 'a playstation program reads well in every view');
checkSample('fixture.te', 'a terse executable reads well in every view');
checkSample('libexample.so', 'a shared library reads well in every view');
checkSample('pe32.exe', 'a 32-bit windows program reads well in every view');
checkSample('imports.exe', 'a windows program with many imports reads well in every view');
checkSample('point.pdb', 'a windows debug file reads well in every view');
checkSample('blink.avr', 'a program for a microcontroller reads well in every view');
checkSample('boot.art', 'an android boot image reads well in every view');
checkSample('boot.img', 'an android kernel image reads well in every view', () => walk('boot.img', whole));
checkSample('c166.obj', 'an intel object file reads well in every view');
checkSample('c166.rom', 'a c166 rom reads well in every view');
checkSample('default.xbe', 'an xbox program reads well in every view');
checkSample('dyld_shared_cache_arm64', 'the shared cache of a mac reads well in every view');
checkSample('kernelcache', 'the kernel of a phone reads well in every view');
checkSample('firm.bin', 'the firmware of a 3ds reads well in every view');
checkSample('fixture.cgc', 'a cgc program reads well in every view');
checkSample('fixture.ecoff', 'an ecoff program reads well in every view');
checkSample('fixture.gb', 'a game boy cartridge reads well in every view');
checkSample('fixture.gba', 'a game boy advance cartridge reads well in every view');
checkSample('fixture.nds', 'a ds cartridge reads well in every view');
checkSample('fixture.md', 'a mega drive cartridge reads well in every view');
checkSample('fixture.sms', 'a master system cartridge reads well in every view');
checkSample('fixture.sfc', 'a super nintendo cartridge reads well in every view');
checkSample('fixture.z64', 'a nintendo 64 cartridge reads well in every view');
checkSample('fixture.nro', 'a switch program reads well in every view');
checkSample('fixture.nso', 'a switch library reads well in every view');
checkSample('fixture.kex', 'a menuetos program reads well in every view');
checkSample('fixture.pef', 'a classic mac program reads well in every view');
checkSample('fixture.qnx', 'a qnx program reads well in every view');
checkSample('fixture.spc', 'the sound of a super nintendo reads well in every view');
checkSample('fixture.symbols', 'a file of mac symbols reads well in every view');
checkSample('fixture.vsf', 'the memory of a commodore reads well in every view');
checkSample('gns1.bin', 'a gns1 image reads well in every view');
checkSample('memory.dmp', 'a windows memory dump reads well in every view');
checkSample('small.mdmp', 'a windows minidump reads well in every view');
checkSample('modem.mdt', 'a modem image reads well in every view');
checkSample('sbl1.mbn', 'a boot loader of a phone reads well in every view');
checkSample('sep.bin', 'the firmware of a secure enclave reads well in every view');
checkSample('zImage', 'a compressed linux kernel reads well in every view');

await run('walk');
