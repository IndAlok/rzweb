// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-companions.mjs npm run test:offline
import {
  find, all, button, says, workers, check, expect, until, type, choose, give, fixture, project, ready, address, upload,
  entered, launch, resume, home, settled, analyzed, functions, named, view, line, select, comment, history, showExports, dismiss, go, run,
  details, places, recordType, rowChoice, runCommand, log, store, request,
} from '/suite/page-kit.mjs';
import { withLines } from '/suite/many-lines.mjs';

const downloads = new Map();
HTMLAnchorElement.prototype.click = async function () {
  downloads.set(this.download, new Uint8Array(await (await fetch(this.href)).arrayBuffer()));
};

const tabs = name => all('button[aria-pressed][title]').filter(node => node.title.split('\n')[0].replace(/ \(\d+\)$/, '') === name);
const field = (name, root = document) => root.querySelector('[aria-label="' + name + '"]');
const dialog = () => find('[role=dialog]');
const pressed = async (name, root) => (await until(() => button(name, root), 'button ' + name)).click();
const fromMenu = async (name, item) => {
  await pressed(name);
  (await until(() => all('[role=menuitem]').find(node => node.textContent.trim() === item), item)).click();
};
const linked = async (name, by = 'aria-label') => (await until(() => find('[' + by + '="' + name + '"]:not(:disabled)'), name)).click();
const beside = () => field('Files of this project');
const records = async (table, filter = '') => {
  await view('Explorer');
  await recordType(table);
  type(field('Filter records'), filter);
};
const rows = () => all('main [aria-label$=" records"] tbody tr');
const row = words => rows().find(node => node.textContent.includes(words));
const opened = words => details(() => row(words));
function giveFolder(input, files) {
  const chosen = Object.entries(files).map(([path, text]) =>
    Object.defineProperty(new File([text], path.split('/').pop()), 'webkitRelativePath', { value: path }));
  Object.defineProperty(input, 'files', { configurable: true, value: chosen });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  delete input.files;
}
// the engine that reads a debug file never analyzes.
async function another(start) {
  const known = [...workers];
  await start();
  return settled(await until(() => workers.find(worker => !known.includes(worker) && worker.count('startAnalysis')), 'the analysis of the new project'));
}
const text = (name, count) => Array.from({ length: count }, (_, i) => name + ' line ' + (i + 1)).join('\n');

check('files stay with a project, and a debug file has to belong to the program', async () => {
  await home();
  const engine = await launch('shapes', await fixture('shapes-stripped'));
  await analyzed(engine);
  expect(!named('area'), 'the stripped program has names');
  await records('ixj');
  await until(() => beside()?.innerText.includes('No files beside the program'), 'the empty list');
  give(field('Debug file'), await fixture('other.debug'), 'other.debug');
  await until(() => beside().innerText.includes('build ID differs'), 'the refused debug file');
  give(field('Add files'), await fixture('other.debug'), 'other.debug');
  await until(() => beside().innerText.includes('other.debug is not used as a debug file. The GNU build ID differs'), 'the reason for the other role');
  await linked('Remove other.debug');
  await until(() => beside().innerText.includes('No files beside the program'), 'the empty list again');
  give(field('Debug file'), await fixture('shapes.debug'), 'shapes.debug');
  await opened('shapes.c:5');
  give(field('Add files'), new Blob(Array(101).fill(new Uint8Array(2 ** 20))), 'huge.bin');
  await until(() => beside().innerText.includes('huge.bin is larger than 100 MiB'), 'the refused size');
  give(field('Add files'), 'some notes', 'about.txt');
  await until(() => beside().innerText.includes('2 files beside the program') && beside().innerText.includes('other, 10 B'), 'both files');
  await home();
  await settled(await resume('shapes'));
  await records('ixj');
  const open = await opened('shapes.c:5');
  await until(() => beside()?.innerText.includes('Verified GNU debug link'), 'the files after reopening');
  await settled(workers.at(-1));
  expect(open.isConnected && open.textContent.includes('/fixture/shapes.c'), 'the open line was closed when the debug file had been read');

  // the debug file's names need a not yet analyzed program.
  await another(() => pressed('Analyze again with this debug file'));
  expect(tabs('shapes').length === 2, 'the new project has no tab of its own');
  await until(() => named('area'), 'names from the debug file');
  await records('ixj');
  await until(() => beside()?.innerText.includes('about.txt') && !button('Analyze again with this debug file'), 'the files of the new project');

  await history();
  await showExports();
  (await until(() => all('[role=dialog] label').find(node => node.innerText.includes('Put the attached files')), 'the choice of the attached files')).querySelector('input').click();
  downloads.clear();
  await pressed('Export project', dialog());
  const file = await until(() => [...downloads.values()][0], 'the project file');
  await dismiss();
  await linked('Remove about.txt');
  await until(() => beside().innerText.includes('1 file beside the program'), 'the shorter list');
  await home();
  give(await until(() => find('input[accept*=".rzwebprj"]'), 'the input for projects'), file, 'full.rzwebprj');
  await until(() => functions().length && address(), 'the imported project');
  await records('ixj');
  await until(() => beside()?.innerText.includes('2 files beside the program') && !/without (its|their) bytes/.test(beside().innerText), 'the files of the import');
  expect(named('area'), 'the names of the import');
});

check('files whose bytes are gone are counted, and the commands beside them stay in one line', async () => {
  await home();
  await analyzed(await launch('lost', await fixture('shapes-stripped')));
  await records('ixj');
  const texts = ['first notes', 'second notes'];
  for (const [i, words] of texts.entries()) {
    give(field('Add files'), words, `notes${i}.txt`);
    await until(() => beside().innerText.includes(`notes${i}.txt`), 'the attached text');
  }
  await settled(workers.at(-1));
  await home();
  for (const words of texts) {
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(words)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
    await store('artifacts', 'readwrite', rows => request(rows.delete(hash)));
  }
  await settled(await resume('lost'));
  await records('ixj');
  await until(() => beside()?.innerText.includes('2 without their bytes'), 'how many files have no bytes');
  const boxes = all('[aria-label="Files of this project"] > div:first-child button').map(node => node.getBoundingClientRect());
  expect(boxes.length > 3 && boxes.every(({ top, height }) => top < boxes[0].bottom && height < 40), 'the commands are not in one line');
});

check('a debug file has no limit but the memory, and one that needs more changes nothing', async () => {
  await home();
  const [program, lines] = withLines(700_000);
  const tab = await launch('many', new Blob([program]));
  await settled(tab);
  await records('ixj');
  await settled(tab);
  const read = [];
  tab.postMessage = function (message, ...rest) {
    read.push(message.table);
    return Object.getPrototypeOf(this).postMessage.call(this, message, ...rest);
  };
  const from = performance.now();
  give(field('Debug file'), new Blob([lines]), 'many.debug');
  await until(() => beside().innerText.includes('Verified GNU build ID') && row('many.c:1'), 'the records', 120000);
  expect(read.includes('omlj') && !read.includes('ixj'), 'the engine of the tab listed the lines as well');
  await log(`700,000 lines in ${Math.round(performance.now() - from)} ms`);
  const filtered = performance.now();
  type(field('Filter records'), 'many.c:654321');
  await until(() => rows().length === 1 && row('many.c:654321'), 'the filtered line', 60000);
  await log(`filtered in ${Math.round(performance.now() - filtered)} ms`);
  expect(read.filter(table => table === 'omlj').length === 1, 'the lines were described again and again');

  await home();
  const [other, tooMany] = withLines(30_000_000);
  await settled(await launch('more', new Blob([other])));
  await records('ixj');
  give(field('Debug file'), new Blob([tooMany]), 'more.debug');
  await until(() => beside().innerText.includes('does not have enough memory here for this debug file'), 'the reason', 240000);
  expect(beside().innerText.includes('No files beside the program') && project('more'), 'the project changed');
  await view('Disasm');
  await until(() => line('0x1000'), 'the listing of the same tab');
});

check('a windows program takes the names of its own pdb', async () => {
  await home();
  await analyzed(await launch('point.exe', await fixture('point.exe')));
  await records('isj', 'area');
  await until(() => beside()?.innerText.includes('asks for its debug file point.pdb (GUID and age '), 'the pdb that it needs');
  give(field('Debug file'), await fixture('shapes.debug'), 'shapes.debug');
  await until(() => beside().innerText.includes('This is not a PDB file'), 'the refused file');
  give(field('Debug file'), await fixture('point.pdb'), 'point.pdb');
  await until(() => beside().innerText.includes('Verified PDB GUID and age') && row('area'), 'the symbols');
  await another(() => pressed('Analyze again with this debug file'));
  await until(() => named('area'), 'the function');
});

// the first part of its address picks its behavior.
const lookUp = async how => {
  type(await until(() => find('[role=dialog] input[type=url]:not(:read-only)'), 'the field for the address'), symbolServer + '/' + how);
  await pressed('Look up', dialog());
};
const answer = words => until(() => !button('Stop', dialog()) && dialog()?.innerText.includes(words), words);
const requests = async () => (await (await fetch(symbolServer + '/asked')).json()).map(({ address }) => address);

check('a symbol server is asked for a debug file only on request', async () => {
  await home();
  await analyzed(await launch('asking', await fixture('shapes-stripped')));
  await records('ixj');
  await fromMenu('Debug info', 'Find debug file');
  const server = await until(() => find('[role=dialog] input[type=url]'), 'the field for the address');
  expect(server.value === 'https://debuginfod.elfutils.org', 'the usual server is ' + server.value);
  type(server, 'ftp://example.test');
  await until(() => dialog().innerText.includes('begins with https:// or http://') && !button('Look up', dialog()), 'the refused address');
  type(server, symbolServer + '/missing');
  await until(() => /gets the build ID [0-9a-f]{40} and nothing else of this program/.test(dialog().innerText), 'what the server gets');
  const [asks] = dialog().innerText.match(new RegExp(symbolServer + '/missing/buildid/[0-9a-f]{40}/debuginfo')) ?? [];
  expect(asks, 'the address is not shown');
  expect(!(await requests()).length, 'the server was asked without a click');
  await pressed('Look up', dialog());
  await answer('has no debug file of this build');
  expect((await requests()).join() === asks.slice(symbolServer.length), 'the server was asked for ' + await requests());

  await lookUp('closed');
  await answer('This page got no answer from ' + new URL(symbolServer).host);
  expect(find('[role=dialog] a[target=_blank]').href === asks.replace('/missing/', '/closed/'), 'the link to download it by hand');
  await lookUp('large');
  await answer('256');
  expect(button('Download', dialog()), 'a large file cannot be downloaded');
  await lookUp('broken');
  await answer('answered with the status 503');
  await lookUp('wrong');
  await pressed('Download', dialog());
  await answer('build ID differs');
  await lookUp('cut');
  await pressed('Download', dialog());
  await answer('was cut off after');
  await lookUp('slow');
  await pressed('Download', dialog());
  await until(() => find('[role=dialog] [role=progressbar]')?.getAttribute('aria-valuenow') > 0, 'the progress');
  await pressed('Stop', dialog());
  await until(() => button('Download', dialog()) && button('Cancel', dialog()) && !find('[role=dialog] [role=progressbar]'), 'the stopped download');
  expect(!find('[role=dialog] [role=alert]') && beside().innerText.includes('No files beside the program'), 'something was kept of the stopped download');

  await lookUp('found');
  await answer('shapes.debug');
  await pressed('Download', dialog());
  await until(() => !dialog() && beside().innerText.includes('Verified GNU'), 'the debug file');
  await opened('shapes.c:5');
  await runCommand('Find debug file');
  expect((await until(() => find('[role=dialog] input[type=url]'), 'the dialog')).value === symbolServer + '/found', 'the address was forgotten');
  await dismiss();
});

check('a windows program finds its pdb on a symbol server, also in a cabinet', async () => {
  await home();
  await analyzed(await launch('asking.exe', await fixture('point.exe')));
  await records('isj', 'area');
  await fromMenu('Debug info', 'Find debug file');
  await until(() => /gets the name point\.pdb with the GUID and age [0-9A-F]{33,} and nothing else/i.test(dialog()?.innerText), 'what the server gets');
  await lookUp('packed');
  await answer('point.pd_');
  await pressed('Download', dialog());
  await until(() => !dialog() && beside().innerText.includes('Verified PDB GUID and age') && row('area'), 'the symbols');
});

check('source lines are shown in the listing on request and open their text', async () => {
  await home();
  await analyzed(await launch('lines', await fixture('dwarf4')));
  const area = await select('area');
  const above = () => line(area)?.querySelector('[title^="Show line "]');
  expect(!above(), 'source lines without a request');
  await runCommand('Source lines');
  await until(() => above()?.textContent === 'shapes.c:5', 'the first line of area');
  expect(all('[title^="Show line 5 "]').length === 1, 'the line is shown again for each instruction');
  above().click();
  const shown = await until(() => dialog()?.innerText.includes('is not in the project') && dialog(), 'the missing text');
  expect(shown.innerText.includes('/fixture/shapes.c'), 'the whole path');
  give(field('Source text of /fixture/shapes.c'), text('shapes', 9), 'renamed.c');
  await until(() => find('[role=dialog] [aria-current=true]')?.textContent === '5shapes line 5', 'the text of the line');
  await dismiss();
  await home();
  await settled(await resume('lines'));
  await select('main');
  (await until(() => find('[title^="Show line 6 "]'), 'the setting after a restart')).click();
  await until(() => find('[role=dialog] [aria-current=true]')?.textContent === '6shapes line 6', 'the kept text');
  await dismiss();
  await runCommand('Source lines');
  await until(() => !find('[title^="Show line "]'), 'a listing without source lines');
});

check('source files with one name stay apart, and a folder with two that fit is asked about', async () => {
  await home();
  await analyzed(await launch('utils', await fixture('two-utils')));
  await records('ixfj');
  await until(() => row('/build/net/util.c') && row('/build/ui/util.c'), 'both files');
  await records('ixj');
  await until(() => row('net/util.c:') && row('ui/util.c:'), 'names without the common folder');
  giveFolder(field('Source folder'), { 'none/other.c': '' });
  await until(() => beside().innerText.includes('has none of the source files'), 'a folder without them');
  giveFolder(field('Source folder'), {
    'app/main.c': text('main', 9), 'app/net/util.c': text('net', 9), 'app/ui/util.c': text('ui', 9), 'old/ui/util.c': text('old', 9),
  });
  const group = await until(() => field('Check source files'), 'the question');
  const choice = field('File for /build/ui/util.c', group);
  expect([...choice.options].map(option => option.value).join() === ',app/ui/util.c,old/ui/util.c', 'offered ' + choice.innerText);
  choose(choice, 'app/ui/util.c');
  await until(() => button('Attach 3 files', group) || button('Attach 2 files', group), 'the picks');
  all('[aria-label="Check source files"] select').forEach(node => { if (!node.value) choose(node, node.options[1].value); });
  await pressed('Attach 3 files');
  await until(() => beside().innerText.includes('Attached 3 source files.'), 'the attached files');
  const shown = async name => {
    await opened(name + '/util.c:2');
    return until(() => find('[aria-label^="Details of ' + name + '/util.c:2"] [aria-current=true]')?.textContent, 'the text of ' + name);
  };
  expect(await shown('net') === '2net line 2' && await shown('ui') === '2ui line 2', 'the texts are mixed up');
});

const banks = Uint8Array.from({ length: 256 }, (_, i) => i);

check('memory banks at one address are switched, kept and used for the next image', async () => {
  await home();
  give(await until(upload, 'home page'), new Blob([banks]), 'banks');
  const profile = await until(() => field('Target profile'), 'loader');
  choose(profile, [...profile.options].find(option => option.textContent.includes('x86, 64-bit')).value);
  type(await until(() => field('Raw base address'), 'base address'), '0x1000');
  button('Split mapping').click();
  const set = async (i, values) => {
    for (const [key, value] of Object.entries(values)) type(await until(() => field(`Region ${i} ${key}`), `region ${i}`), value);
  };
  await set(1, { size: '0x40' });
  await set(2, { offset: '0x40', address: '0x9000', size: '0x40' });
  button('Add region').click();
  await set(3, { offset: '0x80', address: '0x9000', size: '0x40' });
  await until(() => says('Make region 3 an overlay to keep both') && !button('Analyze'), 'the refused overlap');
  field('Region 3 is an overlay').click();
  await pressed('Analyze');
  await settled(await entered('banks'));
  expect(!field('File range at this address'), 'a choice where one range lies');
  await go('0x9000');
  const bank = await until(() => field('File range at this address'), 'the banks');
  expect(bank.selectedOptions[0].textContent.startsWith('0x80 to 0xc0'), 'on top is ' + bank.selectedOptions[0].textContent);
  await view('Disasm');
  await until(() => line('0x9000')?.textContent.includes('80'), 'code of the upper bank');
  const shown = () => line('0x9000')?.innerText;
  const upper = shown();
  choose(bank, [...bank.options].find(option => option.textContent.startsWith('0x40 to 0x80')).value);
  await until(() => shown() && shown() !== upper, 'code of the lower bank');
  const lower = shown();
  await home();
  await settled(await resume('banks'));
  await go('0x9000');
  await view('Disasm');
  await until(() => shown() === lower, 'the bank after reopening');
  await records('omlj');
  await until(() => rows().length === 3 && beside(), 'the ranges');
  const form = field('Map a file range');
  type(field('File offset', form), '0xf0');
  type(field('Address', form), '0xa000');
  type(field('Length', form), '0x20');
  await pressed('Map range');
  await until(() => says('ends at file offset 0x110, but the file ends at 0x100'), 'a range that is too long');
  type(field('Length', form), '0x10');
  await pressed('Map range');
  const added = await opened('0xa000');
  await pressed('Remove range', added);
  await until(() => rows().length === 3, 'the removed range');
  for (const [name, value] of [['File offset', '0xf0'], ['Address', '0xa000'], ['Length', '0x10']]) type(field(name, form), value);
  await pressed('Map range');
  await until(() => rows().length === 4, 'the range once more');

  for (const [name, size] of [['short', 0x90], ['next', 256]]) {
    await home();
    give(await until(upload, 'home page'), new Blob([banks.slice(0, size).reverse()]), name);
    const from = await until(() => field('Use mapping from'), 'projects with a mapping');
    choose(from, [...from.options].find(option => option.textContent.startsWith('banks, ')).value);
    await until(() => field('Raw base address')?.value === '0x1000' && field('Region 4 is an overlay')?.checked, 'the copied regions');
    const copied = [1, 2, 3, 4].map(i => field(`Region ${i} offset`).value).join(' ');
    expect(copied === '0x0 0x80 0x40 0xf0', 'the regions are ' + copied);
    if (name === 'short') await until(() => says('Region 2 ends at file offset 0xc0, but the file ends at 0x90') && !button('Analyze'), 'the region that does not fit');
  }
  await pressed('Analyze');
  await settled(await entered('next'));
  await go('0x9000');
  await until(() => field('File range at this address')?.selectedOptions[0].textContent.startsWith('0x40 to 0x80'), 'the same bank on top');
});

check('a project moves to another base with its notes, and tabs with one name are told apart', async () => {
  await home();
  await analyzed(await launch('sample.bin', await fixture('debug-pie')));
  const at = await select('sum');
  await comment(at, 'adds up');
  await pressed('Save comment');
  await until(() => line(at)?.textContent.includes('adds up'), 'the comment');
  await history();
  await pressed('Open in another way', dialog());
  await until(() => dialog()?.innerText.includes('come along to the same place in the file'), 'what comes along');
  type(await until(() => field('Base address'), 'base address'), '0x500000');
  await another(() => pressed('Analyze', dialog()));
  await until(() => tabs('sample.bin').length === 2, 'the second tab');
  const moved = '0x' + (BigInt(at) + 0x500000n).toString(16);
  await until(() => named('sum')?.dataset.functionAddress === moved, 'sum at the other base');
  await select('sum');
  await until(() => line(moved)?.textContent.includes('adds up'), 'the comment at the other base');
  const labels = tabs('sample.bin').map(node => node.innerText.replace(/\s+/g, ' ').trim());
  expect(new Set(labels).size === 2 && labels[1].includes('0x500000'), 'labels ' + labels);
  const { artifactHash } = await project('sample.bin');
  for (const node of tabs('sample.bin')) expect(node.title.includes('SHA-256 ' + artifactHash), 'title ' + node.title);
  give(field('Add binary'), new Blob([await fixture('tiny'), 'other']), 'sample.bin');
  await another(async () => pressed('Analyze', await until(dialog, 'opening options')));
  await until(() => tabs('sample.bin').length === 3, 'the third tab');
  const [first, , third] = tabs('sample.bin');
  expect(first.title !== third.title && new Set(tabs('sample.bin').map(node => node.innerText)).size === 3, 'the files look the same');
});

const marks = () => places('Bookmarks');
const marked = async () => {
  window.prompt = () => 'here';
  await linked('Bookmark address', 'title');
  await until(() => find('[title="Remove bookmark"]'), 'the bookmark');
  const all = await marks();
  expect(all.length === 1, 'bookmarks ' + all);
  return all[0];
};

check('another way starts from the base and the bookmarks of the project, also before the file was looked at', async () => {
  await home();
  give(await until(upload, 'home page'), new Blob([await fixture('debug-pie'), 'early']), 'early.bin');
  type(await until(() => field('Base address'), 'base address'), '0x500000');
  await pressed('Analyze');
  await analyzed(await entered('early.bin'));
  await select('main');
  const mark = await marked();
  await history();
  await pressed('Open in another way', dialog());
  const options = await until(() => all('[role=dialog]').find(node => node.innerText.includes('come along to the same place in the file')), 'the opening options');
  await another(() => pressed('Analyze', options));
  await until(() => tabs('early.bin').length === 2 && named('main'), 'the second tab');
  expect((await project('early.bin')).loadBase === '0x500000' && BigInt(named('main').dataset.functionAddress) > 0x500000n, 'main is at another base');
  const moved = await marks();
  expect(moved.join() === mark, 'bookmarks ' + moved);
});

check('a private workspace starts again with its files and bookmarks', async () => {
  await home();
  const privately = await until(() => all('label').find(node => node.innerText.includes('Private workspace'))?.querySelector('input'), 'the choice');
  privately.click();
  await until(() => says('stay in memory'), 'private mode');
  await analyzed(await launch('quiet', await fixture('shapes-stripped')));
  const mark = await marked();
  await records('ixj');
  give(await until(() => field('Debug file'), 'the panel'), await fixture('shapes.debug'), 'shapes.debug');
  await opened('shapes.c:5');
  await another(() => pressed('Analyze again with this debug file'));
  await until(() => tabs('quiet').length === 2 && named('area'), 'names from the debug file');
  const moved = await marks();
  expect(moved.join() === mark, 'bookmarks of the new tab ' + moved);
  await records('ixj');
  await until(() => beside()?.innerText.includes('1 file beside the program') && !/without (its|their) bytes/.test(beside().innerText), 'the debug file');
  expect(!await project('quiet'), 'a private workspace was saved');
  await home();
  if (find('input[type=checkbox]').checked) find('input[type=checkbox]').click();
});

check('an import opens the export of the linked library', async () => {
  await home();
  await analyzed(await launch('libgreet.so', await fixture('libgreet.so')));
  await home();
  await analyzed(await launch('greeter', await fixture('greeter')));
  await view('Imports');
  await until(() => says('Link a library in Explorer'), 'the way to a link');
  await records('ilj');
  const needed = await opened('libgreet.so');
  const saves = await until(() => field('Saved project of libgreet.so', needed), 'the saved projects');
  expect(![...saves.options].some(option => option.textContent.startsWith('greeter,')), 'the program is offered as its own library');
  choose(saves, [...saves.options].find(option => option.textContent.startsWith('libgreet.so,')).value);
  await until(() => needed.innerText.includes('Linked to libgreet.so'), 'the link');
  await view('Imports');
  await until(() => says('Not in a linked library'), 'the imports of other libraries');
  await pressed('Open in libgreet.so');
  await until(() => ready('libgreet.so'), 'the library');
  await until(() => named('greet') && BigInt(address()) === BigInt(named('greet').dataset.functionAddress), 'the exported function');
  tabs('greeter')[0].click();
  await until(() => ready('greeter'), 'the program');
  await view('Imports');
  expect((await until(() => button('Open in libgreet.so'), 'the link')).tabIndex === -1, 'the link in a row is a stop of its own');
  await rowChoice(() => row('Open in libgreet.so'), 'Open in libgreet.so');
  await until(() => ready('libgreet.so') && tabs('libgreet.so').length === 1, 'the open library');
});

await run('companions');
