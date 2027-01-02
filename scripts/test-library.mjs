// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-library.mjs npm run test:offline
// RZWEB_SITE_LIMIT=200 caps firefox's storage so the last check can fill it.
import {
  page, find, all, button, says, workers, asked, check, expect, until, type, choose, give, fixture, project, tab, ready, address, upload, saved,
  entered, resume, home, settled, analyzed, functions, named, view, line, select, comment, unlock, submit, history, showExports, dismiss, byteCommand,
  request, store, fillDisk, workspace, longFunction, rename, announced, run, runCommand, openSettings, projectState, notices, projectChoice, projectRow, libraryChoice,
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

const field = (name, root = document) => root.querySelector('[aria-label="' + name + '"]');
const dialog = () => find('[role=dialog]');
const depthOf = (root = document) => [...root.querySelectorAll('label')].find(label => label.textContent.startsWith('Analysis depth'))?.querySelector('select');
// [label, detected, opens as] of the open form.
const facts = () => [...field('File facts')?.tBodies[0].rows ?? []].map(row => [...row.cells].map(cell => cell.textContent.trim()));
const members = () => [...field('Files inside')?.querySelectorAll('[role=option]') ?? []];
const fact = label => facts().find(row => row[0] === label);
const library = () => store('contexts', 'readonly', rows => request(rows.getAll()));

async function offered(name, data) {
  await home();
  give(await until(upload, 'home page'), new Blob([data]), name);
  await until(() => says(name) && facts().length, 'facts of ' + name);
}
async function rawTarget(label, base) {
  const profile = await until(() => field('Target profile'), 'loader');
  choose(profile, [...profile.options].find(option => option.textContent.includes(label)).value);
  type(await until(() => field('Raw base address'), 'base address'), base);
}
async function answered(answer, start) {
  page.answer = answer;
  asked.length = 0;
  await start();
  await until(() => asked.length, 'a question');
  page.answer = false;
  return asked.join('\n');
}
const pressed = async (name, root) => (await until(() => button(name, root), 'button ' + name)).click();

check('the form tells what a file is and how it opens with other choices', async () => {
  await offered('sample.exe', await fixture('pe64.exe'));
  expect(fact('Format')[1].startsWith('pe64') && fact('Processor')[1] === 'x86, 64-bit, little endian', 'facts ' + JSON.stringify(facts()));
  const base = fact('Base address')[1];
  expect(field('Base address').placeholder === base, 'the field names another base');
  type(field('Base address'), '0x500000');
  await until(() => fact('Base address')[2] === '0x500000' && fact('Format')[2] === 'As detected', 'both bases');
  expect(fact('Entry point')[2].startsWith('0x50'), 'the entry point stayed at ' + fact('Entry point')[2]);
  type(field('Base address'), 'here');
  await until(() => says('Use a decimal or hexadecimal unsigned 64-bit address.') && !button('Analyze'), 'refused base');
  type(field('Base address'), '0xffffffffffffffff');
  button('Analyze').click();
  await until(() => says('This file cannot be loaded at base') && !button('Analyze'), 'a base that does not fit');
  expect(upload() && !await project('sample.exe'), 'a project that cannot be opened is in the library');
  type(field('Base address'), '');
  await until(() => button('Analyze') && fact('Format').length === 2, 'the detected facts alone');
  await rawTarget('arm, 32-bit', '0x8000');
  await until(() => fact('Format')[2] === 'raw' && fact('Base address')[2] === '0x8000', 'the raw target');
  const line = () => [...document.querySelectorAll('label')].find(node => node.textContent.startsWith('Rizin options')).control;
  type(line(), line().value + ' -e bin.cache=true');
  await until(() => line().value.includes('bin.cache'), 'an option');
  await offered('image.bin', await fixture('raw.bin'));
  expect(fact('Format')[1] === 'Not recognized', 'format of raw bytes');
  expect(field('Target profile').value === '-1' && !field('Raw base address') && !field('Base address'), 'the target of the file before');
  expect(!line().value.includes('bin.cache') && !line().value.includes('0x8000'), 'the options of the file before: ' + line().value);
  const profile = field('Target profile');
  choose(profile, [...profile.options].find(option => option.textContent.includes('Another processor')).value);
  type(await until(() => field('Raw base address'), 'base address'), 'zz');
  await until(() => !button('Analyze'), 'a base that is no number');
  await offered('next', new Blob([page.tiny, 'next']));
  await until(() => button('Analyze') && fact('Format').length === 2, 'the next file as it was detected');
});

check('open for writing is chosen in the form, kept for the next visit, and the file opens unlocked', async () => {
  const choice = (root = document) => [...root.querySelectorAll('label')].find(label => label.textContent.startsWith('Open for writing'))?.querySelector('input');
  await offered('written', new Blob([page.tiny, 'written']));
  expect(!choice().checked && says('Bytes stay as they are until you unlock editing.'), 'a file opens for writing by itself');
  choice().click();
  await until(() => choice().checked && says('can change bytes at once'), 'the choice');
  const visit = document.body.appendChild(Object.assign(document.createElement('iframe'), { src: location.pathname, width: 1280, height: 800 }));
  const next = () => visit.contentDocument;
  give(await until(() => field('File upload', next())?.isConnected && field('File upload', next()), 'the next visit'), new Blob([page.tiny, 'next']), 'next');
  await until(() => choice(next()), 'the form of the next visit');
  expect(choice(next()).checked, 'the choice is forgotten');
  visit.remove();
  await pressed('Analyze');
  await analyzed(await entered('written'));
  await until(() => find('[title="Lock editing"]'), 'a file open for writing');
  await offered('locked', new Blob([page.tiny, 'locked']));
  choice().click();
  await until(() => !choice().checked, 'the choice taken back');
  await pressed('Analyze');
  await analyzed(await entered('locked'));
  expect(find('[title="Unlock editing"]'), 'the file is not read-only');
});

check('a raw image opens for any processor, also from the workspace', async () => {
  await offered('firmware', await fixture('raw.bin'));
  const profile = field('Target profile');
  choose(profile, [...profile.options].find(option => option.textContent.includes('Another processor')).value);
  type(await until(() => field('Raw base address'), 'base address'), '0x10000');
  await until(() => field('Processor')?.options.length > 50, 'all processors');
  choose(field('Processor'), 'mips');
  await until(() => field('Byte order')?.options.length === 2 && field('Bits'), 'byte orders of mips');
  choose(field('Byte order'), 'true');
  choose(field('Bits'), '32');
  await until(() => fact('Processor')[2] === 'mips, 32-bit, big endian', 'the chosen processor');
  await pressed('Analyze');
  await settled(await entered('firmware'));
  expect(BigInt(address()) === 0x10000n, 'opened at ' + address());
  const { target } = await project('firmware');
  expect(JSON.stringify([target.arch, target.bits, target.bigEndian, target.base]) === '["mips",32,true,65536]', 'saved ' + JSON.stringify(target));

  give(field('Add binary'), new Blob([await fixture('raw.bin'), 'thumb']), 'cortex');
  const other = [...(await until(() => field('Target profile'), 'loader in the dialog')).options].at(-1).value;
  choose(field('Target profile'), other);
  await until(() => field('Processor')?.options.length > 50, 'all processors');
  choose(field('Processor'), 'arm');
  await until(() => field('CPU') && field('Bits'), 'cpus of arm');
  choose(field('CPU'), 'cortexm');
  choose(field('Bits'), '16');
  type(field('Raw base address'), '0x8000000');
  choose(depthOf(dialog()), '0');
  await until(() => fact('Processor')[2] === 'arm, cortexm, 16-bit, little endian', 'the chosen cpu');
  await pressed('Open', dialog());
  await settled(await entered('cortex'));
  expect((await project('cortex')).target.cpu === 'cortexm' && BigInt(address()) === 0x8000000n, 'the second image');
  expect(!dialog() && tab('firmware'), 'the first tab is gone');
  await home();
  const row = await until(() => { const words = projectRow('firmware')?.innerText; return words?.includes('mips') && words; }, 'its row in the library');
  expect(!/no program|undo/i.test(row) && !(await project('firmware')).jobDetail, 'raw bytes in the library: ' + row);
});

check('a library opens at a chosen base and again at another one', async () => {
  await offered('moved', await fixture('debug-pie'));
  type(field('Base address'), '0x500000');
  await pressed('Analyze');
  await analyzed(await entered('moved'));
  const main = () => BigInt(named('main').dataset.functionAddress);
  await until(() => named('main'), 'main');
  const at = main();
  expect(at > 0x500000n && at < 0x600000n, 'main at ' + at.toString(16));
  await home();
  await settled(await resume('moved'));
  await until(() => named('main'), 'main after reopening');
  expect(main() === at, 'main moved to ' + main().toString(16));
  await history();
  await pressed('Open in another way', dialog());
  await until(() => field('Base address'), 'base of the copy');
  type(field('Base address'), '0x900000');
  await until(() => fact('Base address')?.[2] === '0x900000', 'the other base');
  await pressed('Analyze', dialog());
  await until(() => tab('moved (2)'), 'a second tab');
  await analyzed(workers.at(-1));
  await until(() => named('main') && main() === at + 0x400000n, 'main at the other base');
  const rows = (await library()).filter(row => row.name === 'moved');
  expect(rows.map(row => row.loadBase).sort().join() === '0x500000,0x900000', 'bases ' + rows.map(row => row.loadBase));
  expect(rows.find(row => row.loadBase === '0x900000').origin?.name === 'moved', 'the copy does not name its origin');
  await home();
  await until(() => says('Base 0x900000') && says('Base 0x500000'), 'the bases on the cards');
});

check('a file that is saved already offers each of its projects', async () => {
  const data = new Blob([await fixture('raw.bin'), 'known twice']);
  for (const [name, label] of [['narrow', 'x86, 32-bit'], ['wide', 'x86, 64-bit']]) {
    await offered(name, data);
    await rawTarget(label, '0x1000');
    await pressed('Analyze');
    if (name === 'wide') await pressed('New project');
    await settled(await entered(name));
  }
  await offered('again', data);
  await rawTarget('x86, 32-bit', '0x1000');
  await pressed('Analyze');
  const offer = await until(() => field('Saved projects of this file'), 'the saved projects');
  const rows = [...offer.querySelectorAll('li')].map(row => row.innerText.replace(/\s+/g, ' ').trim());
  expect(rows.length === 2 && rows[0].startsWith('Resume narrow') && rows[0].includes('x86, 32-bit') && rows[1].startsWith('Resume wide'),
    'the chosen target is not first: ' + rows);
  await pressed('Resume wide');
  await settled(await entered('wide'));
  give(field('Add binary'), data, 'once more');
  await pressed('Analyze', await until(dialog, 'opening options'));
  await pressed('Resume wide', dialog());
  await until(() => !dialog() && ready('wide'), 'the open project');
  expect(!tab('once more') && !tab('narrow'), 'another tab opened');
  expect((await library()).filter(row => row.name === 'again' || row.name === 'once more').length === 0, 'another project was made');
});

check('each project keeps the depth it was opened with', async () => {
  const settings = localStorage.getItem('rzweb-settings');
  for (const [name, depth] of [['quick look', '1'], ['deep look', '3'], ['no look', '0']]) {
    await offered(name, new Blob([await fixture('stripped'), name]));
    choose(depthOf(), depth);
    await pressed(depth === '0' ? 'Open' : 'Analyze');
    const engine = await entered(name);
    if (depth === '0') await settled(engine);
    else await analyzed(engine);
  }
  expect(localStorage.getItem('rzweb-settings') === settings, 'the settings changed');
  const counts = [];
  for (const name of ['quick look', 'deep look', 'no look']) {
    await home();
    const engine = await resume(name);
    await settled(engine);
    expect(!engine.count('startAnalysis') && !find('section[aria-label="Analysis"]'), name + ' was analyzed again or shows a note');
    counts.push(functions().length);
  }
  expect(counts[0] > 0 && counts[1] > counts[0] && !counts[2], 'functions ' + counts);
});

const states = projectState;
const dot = () => find('[title^="Save binary"]');

check('edits, notes, saves and downloads are told apart', async () => {
  const engine = await workspace('states');
  const main = await select('main');
  await until(() => states()[2] === 'Project: saved' && !dot(), 'a saved project');
  expect(states()[0] === 'Bytes: as in the original file', 'states ' + states());
  await comment(main, 'before the snapshot');
  await pressed('Save comment');
  await until(() => states()[1].endsWith('changed since the last snapshot'), 'a changed analysis');
  await runCommand('Snapshot this project');
  await until(() => states()[1].endsWith('as in the last snapshot'), 'the snapshot');
  await unlock();
  await written('wx 90 @ ' + main);
  expect(dot().textContent === 'bytes changed', 'the edit has no mark');
  await until(() => states()[2] === 'Project: saved', 'the autosave');
  expect(dot(), 'the save took the mark away');
  const file = await download('states.patched', () => dot().click());
  await until(() => dot().textContent === 'bytes downloaded' && states()[0] === 'Bytes: edited and downloaded', 'the download');
  expect(file.length === (await project('states')).fileSize, 'size of the download');
  await home();
  await settled(await resume('states'));
  expect(dot().textContent === 'bytes downloaded' && states()[0] === 'Bytes: edited and downloaded', 'after reopening: ' + states());
  expect(!engine.sent.size, 'open requests');
});

const written = async text => {
  await view('Terminal');
  await until(() => find('.xterm-helper-textarea'), 'terminal');
  submit(text);
  await until(() => states()[0].endsWith('not downloaded yet'), 'edited bytes');
};

check('the original bytes come back in one step and changes go back to the snapshot', async () => {
  await workspace('undone');
  const main = await select('main');
  await comment(main, 'before the snapshot');
  await pressed('Save comment');
  await until(() => states()[1].endsWith('changed since the last snapshot'), 'the comment');
  await runCommand('Snapshot this project');
  await until(() => states()[1].endsWith('as in the last snapshot'), 'the snapshot');
  await unlock();
  await written('wx 90 @ ' + main);
  const changes = () => find('[aria-label="File differences"] [role=status]')?.textContent;
  const compared = async () => {
    await view('Hex');
    if (!changes()) await byteCommand('Changes');
    await until(() => changes() === '1 changed bytes in 1 ranges', 'the edit');
  };
  await compared();
  const reset = () => all('[aria-label="File differences"] button').find(node => node.textContent === 'Reset to original');
  find('[title="Lock editing"]').click();
  await until(() => reset().disabled && reset().title === 'Unlock editing first', 'the locked state');
  await unlock();
  await until(() => !reset().disabled, 'an unlocked reset');
  reset().click();
  await until(() => changes() === '0 changed bytes in 0 ranges' && reset().disabled, 'the original bytes');
  expect(states()[0] === 'Bytes: as in the original file', 'states ' + states());
  await runCommand('Undo byte edit');
  await until(() => changes() === '1 changed bytes in 1 ranges', 'the edit again');

  await select('main');
  await comment(main, 'after the snapshot');
  await pressed('Save comment');
  await until(() => line(main).textContent.includes('after the snapshot'), 'the later comment');
  await compared();
  const question = await answered(true, async () => {
    await pressed('Discard changes');
    await until(() => changes() === '0 changed bytes in 0 ranges', 'the snapshot');
  });
  expect(question.startsWith('Go back to the snapshot of '), 'asked ' + question);
  await select('main');
  await until(() => line(main).textContent.includes('before the snapshot'), 'the comment of the snapshot');
  await history();
  const rows = all('[role=dialog] article').map(row => row.innerText);
  expect(rows[0].startsWith('Restore, current') && rows[0].includes('Restored from Snapshot of '), 'newest revision ' + rows[0]);
  expect(rows[1].startsWith('Edits'), 'the state before is gone: ' + rows[1]);
  await showExports();
  expect(button('Export v1', dialog()), 'the older format is refused for an ordinary project');
  for (const [label, ending, version] of [['Export .rzdb', '.rzdb', 29], ['Export .rzdb for 0.9', '.rizin-0.9.rzdb', 25]]) {
    files.clear();
    (await until(() => button(label, dialog()), label)).click();
    const [name, data] = await until(() => [...files].find(([file]) => file.endsWith(ending)), 'the file of ' + label);
    const text = new TextDecoder().decode(data);
    expect(text.includes(`\nversion=${version}\n`), label + ' has another version');
    expect(/^raw=.+\nrelative=.+$/m.test(text), label + ' does not name its binary');
    await until(() => says('rizin -p ' + name), 'the steps for ' + label);
  }
  await dismiss();
});

check('without a snapshot changes go back to the finished analysis', async () => {
  await workspace('never saved by hand');
  const count = functions().length;
  const main = await select('main');
  await comment(main, 'to be given up');
  await pressed('Save comment');
  await until(() => line(main).textContent.includes('to be given up'), 'the comment');
  await unlock();
  await written('wx 90 @ ' + main);
  await view('Hex');
  await byteCommand('Changes');
  const question = await answered(true, async () => {
    await pressed('Discard changes');
    await until(() => find('[aria-label="File differences"] [role=status]').textContent === '0 changed bytes in 0 ranges', 'the original bytes');
  });
  expect(question.startsWith('Go back to the analysis of '), 'asked ' + question);
  expect(functions().length === count, functions().length + ' of ' + count + ' functions');
  await select('main');
  await until(() => !line(main).textContent.includes('to be given up'), 'the listing without the comment');
});

async function placed(name) {
  await home();
  if (await project(name)) return settled(await resume(name));
  await offered(name, await fixture(name === 'moved' ? 'debug-pie' : 'raw.bin'));
  if (name === 'moved') type(field('Base address'), '0x500000');
  else await rawTarget('ppc', '0x1000');
  await pressed('Analyze');
  await settled(await entered(name));
}

check('the older format is refused where it cannot store the place of a file', async () => {
  for (const name of ['moved', 'firmware']) {
    await placed(name);
    await history();
    await showExports();
    const old = all('[role=dialog] button').find(node => node.textContent === 'Export v1');
    expect(old.disabled, name + ' can be exported as v1');
    expect(dialog().innerText.includes('cannot store where this file was loaded'), 'nothing says why ' + name + ' has no v1');
    await dismiss();
  }
});

async function anotherWindow() {
  const frame = document.createElement('iframe');
  Object.assign(frame, { src: '/', width: 1280, height: 800 });
  document.body.append(frame);
  await until(() => frame.contentDocument?.querySelector('[aria-label="File upload"]'), 'the second window');
  return frame;
}

check('an analysis that died with its window is shown and does not start again', async () => {
  await home();
  const frame = await anotherWindow();
  const { contentDocument: other } = frame;
  give(other.querySelector('[aria-label="File upload"]'), longFunction(2000), 'killed');
  await until(() => other.body.innerText.includes('Header preview') && !other.body.innerText.includes('Reading…'), 'header preview');
  await pressed('Analyze', other);
  await until(async () => (await project('killed'))?.job === 'analyzing' && (await project('killed')).jobDetail, 'a running analysis');
  frame.remove();
  // safari 15 keeps the worker's lock, not its page's.
  await until(async () => {
    const names = ((await navigator.locks?.query())?.held ?? []).map(lock => lock.name);
    return !names.some(name => name.startsWith('rzweb-job:') && names.includes(name.split(' of ')[1]));
  }, 'the end of the worker');
  await openSettings();
  await dismiss();
  await workspace('states');
  await home();
  const card = await until(() => projectRow('killed'), 'the project');
  expect(/Analysis ended unexpectedly during aa+\./.test(card.innerText), 'the card says ' + card.innerText);
  const engine = await resume('killed');
  await settled(engine);
  const note = await until(() => field('Analysis'), 'the note');
  expect(/^Analysis ended unexpectedly during aa+\./.test(note.innerText) && button('Continue analysis', note), 'the note says ' + note.innerText);
  expect(!engine.count('startAnalysis'), 'the analysis started by itself');
  button('Continue analysis', note).click();
  await until(() => engine.count('startAnalysis'), 'the end of the analysis', 180000);
  await settled(engine);
  await until(() => !field('Analysis'), 'the finished analysis');
  await home();
  await until(() => projectRow('killed') && !projectRow('killed').innerText.includes('unexpectedly'), 'a clean card');
});

const card = projectRow;
const search = async words => type(await until(() => field('Search projects'), 'library'), words);
async function listed(name) {
  await search(name);
  return until(() => card(name), name + ' in the library');
}
const told = () => [...notices(), find('footer [aria-live]')].map(node => node?.innerText.replace(/\s+/g, ' ')).join('\n');
const revisions = () => store('revisions', 'readonly', rows => request(rows.getAll()));
async function autosaves(count, name = 'states') {
  const main = await select('main');
  for (let i = 0; i < count; i++) {
    const { currentRevisionId } = await project(name);
    // the same text would save nothing.
    await comment(main, 'edit ' + crypto.randomUUID());
    await pressed('Save comment');
    await until(async () => (await project(name)).currentRevisionId !== currentRevisionId, 'autosave ' + i);
  }
}

check('limits for saved projects are kept and hold from the next save on', async () => {
  const limits = async () => {
    await openSettings('Storage');
    await until(() => find('#kept-autosaves')?.value, 'the limits');
    return [find('#kept-autosaves').value, find('#storage-limit').value];
  };
  const save = async (autosaves, limit) => {
    type(find('#kept-autosaves'), autosaves);
    type(find('#storage-limit'), limit);
    await pressed('Save limits');
    await until(() => !button('Save limits'), 'saved limits');
    await dismiss();
  };
  await home();
  expect((await limits()).join() === '10,', 'limits at first');
  await save('3', '');
  await workspace('states');
  expect((await limits()).join() === '3,', 'limits in the workspace');
  await dismiss();
  const { id } = await project('states');
  await autosaves(5);
  expect((await revisions()).filter(row => row.contextId === id && row.reason === 'edits').length === 3, 'autosaves are left over');
  await history();
  expect(says('keeps the last 3 autosaves'), 'the history names another limit');
  await dismiss();
  await limits();
  await save('10', '1');
  await home();
  expect((await limits()).join() === '10,1', 'the storage limit');
  await save('10', '');
});

check('a file that does not fit opens after space is freed, or in memory', async () => {
  await workspace('states');
  await autosaves(2);
  await home();
  const before = await revisions();
  const left = { hash: 'f'.repeat(64), fileName: 'left.bin', fileSize: 5, data: new Uint8Array(5), createdAt: 1 };
  await store('artifacts', 'readwrite', rows => request(rows.put(left)));
  const empty = fillDisk();
  try {
    await offered('no room', new Blob([await fixture('stripped'), 'no room']));
    await pressed('Analyze');
    await until(() => says('There is no room for no room in this browser.'), 'the full storage');
    await pressed('Free space');
    await until(() => button('Remove files', dialog()), 'files without a project');
    const asked = await answered(true, async () => {
      await pressed('Remove files', dialog());
      await until(() => says('There is still not enough room.'), 'the second try');
    });
    expect(asked.includes('1 file that no project uses'), 'asked ' + asked);
    await until(() => !button('Remove files', dialog()) && button('Remove autosaves', dialog()), 'what is left to remove');
  } finally {
    empty();
  }
  await answered(true, async () => {
    await pressed('Remove autosaves', dialog());
    await analyzed(await entered('no room'));
  });
  const kept = new Set((await revisions()).map(({ id }) => id));
  expect(before.some(({ id }) => !kept.has(id)) && await project('no room'), 'the autosaves or the new project');

  const again = fillDisk();
  try {
    await offered('in memory', new Blob([await fixture('stripped'), 'in memory']));
    await pressed('Analyze');
    await pressed('Open in memory');
    await analyzed(await entered('in memory'));
    expect(functions().length && !await project('in memory'), 'the private tab');
    await answered(true, home);
    const count = (await library()).length;
    await listed('states');
    await projectChoice('states', 'Fork');
    await until(() => told().includes('Unable to fork project. There is no room left in this browser.'), 'the reason');
    expect((await library()).length === count, 'half a fork is left');
  } finally {
    again();
  }
});

check('without room every change stays in the tab, goes into its copy and is part of the next save', async () => {
  page.fillable = true;
  await workspace('crowded');
  page.fillable = false;
  const { id, currentRevisionId: head } = await project('crowded');
  const main = await select('main');
  await runCommand('Snapshot this project');
  await until(() => states()[1].endsWith('as in the last snapshot') && states()[2] === 'Project: saved', 'the snapshot');
  const notes = async () => {
    await runCommand('Project history');
    return until(() => {
      const area = dialog()?.querySelector('textarea');
      return area && !area.disabled && area;
    }, 'the notes');
  };
  const savedSearch = () => [...dialog()?.querySelectorAll('option') ?? []].some(({ value }) => value === 'pushes');
  const shown = async () => {
    await until(() => named('leaked') && says('kept without room') && find('[title="Remove bookmark"]'), 'the name, the comment and the bookmark');
    expect((await notes()).value === 'look at main', 'the notes read ' + dialog().querySelector('textarea').value);
    await dismiss();
    await runCommand('Search workspace');
    await until(savedSearch, 'the saved search');
    await dismiss();
  };
  const { prompt } = window;
  const empty = fillDisk(true);
  let file;
  try {
    await rename('main', 'leaked');
    await until(() => button('Retry save') && named('leaked'), 'the renamed function and the refused save');
    expect(!states()[1].endsWith('as in the last snapshot') && states()[2] === 'Project: not saved yet', 'states ' + states());
    await comment(main, 'kept without room');
    await pressed('Save comment');
    await until(() => !field('Instruction comment') && says('kept without room'), 'the comment');
    window.prompt = () => 'entry';
    await runCommand('Bookmark address');
    await until(() => find('[title="Remove bookmark"]'), 'the bookmark');
    type(await notes(), 'look at main');
    await until(() => says('The last change is not saved.'), 'the notes without room');
    await dismiss();
    await runCommand('Search workspace');
    type(await until(() => [...dialog()?.querySelectorAll('label') ?? []].find(({ textContent }) => textContent.startsWith('Search query'))?.control, 'the search'), 'push');
    await pressed('Find', dialog());
    window.prompt = () => 'pushes';
    await pressed('Save search', dialog());
    // the question for the name lies above the search, and escape closes only the upper one.
    await until(() => savedSearch() && all('[role=dialog], [role=alertdialog]').length === 1, 'the saved search alone');
    await dismiss();
    await shown();
    file = await download('crowded.rzwebprj', () => button('Export this copy').click());
    const before = (await project('crowded')).currentRevisionId;
    await pressed('Retry save');
    await until(() => button('Retry save'), 'the end of the second try');
    expect((await project('crowded')).currentRevisionId === before && !announced('Saved a new revision'), 'a save without room was reported');
  } finally {
    window.prompt = prompt;
    empty();
  }
  await pressed('Retry save');
  await until(() => !button('Retry save') && states()[2] === 'Project: saved', 'the save');
  expect(states()[1].endsWith('as in the last snapshot'), 'states ' + states());
  const saved = await project('crowded');
  expect(saved.id === id && saved.currentRevisionId !== head && saved.notes === 'look at main', 'the stored project ' + JSON.stringify(saved));
  expect(saved.bookmarks?.length === 1 && saved.searches?.[0].name === 'pushes', 'the stored marks ' + JSON.stringify(saved));

  await home();
  await workspace('crowded');
  await select('leaked');
  await shown();
  await home();
  give(find('input[accept*=".rzwebprj"]'), new Blob([file]), 'copy.rzwebprj');
  await pressed('Keep both');
  await settled(await entered('crowded'));
  await select('leaked');
  await shown();
});

check('an analysis of the old cache comes back from the file that was analyzed', async () => {
  const data = new Uint8Array(await new Blob([await fixture('stripped'), 'cached']).arrayBuffer());
  await workspace('cached', new Blob([data.slice(0, -6)]));
  await home();
  const { id, artifactHash, currentRevisionId } = await project('cached');
  const { rzdb } = await store('revisions', 'readonly', rows => request(rows.get(currentRevisionId)));
  const count = (await library()).length;
  page.answer = true;
  await listed('cached');
  await projectChoice('cached', 'Delete project');
  await until(async () => (await library()).length < count, 'the deleted project');
  page.answer = false;
  expect(asked[asked.length - 1].startsWith('Delete project “cached”? '), 'asked ' + asked[asked.length - 1]);
  expect(!(await library()).some(row => row.id === id), 'another project was deleted');

  const storage = [...document.querySelectorAll('details')].find(node => node.innerText.startsWith('Project storage'));
  storage.open = true;
  await until(() => button('Refresh storage') && storage.innerText.includes('in saved projects'), 'the storage report');
  await store('analyses', 'readwrite', rows => request(rows.put({
    hash: artifactHash, schemaVersion: 7, hasBinary: false, fileName: 'cached.bin', fileSize: data.length, timestamp: Date.now(),
    analysisDepth: 3, dataSize: rzdb.length, complete: true, projectData: rzdb,
    data: { functions: [], strings: [], imports: [], exports: [], sections: [], info: null },
  })), 'rzweb-analysis-cache');
  await pressed('Refresh storage');
  const box = await until(() => field('Recovery name for cached.bin'), 'the cached analysis');
  expect(box.form.innerText.includes('The cache has lost the file itself'), 'the entry says ' + box.form.innerText);
  const database = await download('cached.bin.rzdb', () => button('Save .rzdb', box.form).click());
  expect(database.length === rzdb.length && database.every((byte, i) => byte === rzdb[i]), 'the saved database');
  const { transaction } = IDBDatabase.prototype;
  IDBDatabase.prototype.transaction = () => { throw new Error('The storage is closed.'); };
  try {
    button('Save .rzdb', box.form).click();
    await until(() => told().includes('The storage is closed.'), 'why nothing was saved');
  } finally {
    IDBDatabase.prototype.transaction = transaction;
  }
  const picker = box.form.querySelector('[type=file]');
  give(picker, new Blob(['another file']), 'cached.bin');
  await until(() => told().includes('This is not the file that was analyzed.'), 'the refusal');
  await until(() => button('Refresh storage'), 'the end of the check');
  give(picker, new Blob([data]), 'cached.bin');
  await until(() => saved('cached.bin (recovered)'), 'the recovered project');
  const engine = await resume('cached.bin (recovered)');
  await settled(engine);
  expect(functions().length > 1 && !engine.count('startAnalysis'), 'the analysis did not come back');
});

check('a project names where it came from', async () => {
  await workspace('states');
  await history();
  await showExports();
  const file = await download('states.rzwebprj', () => button('Export project', dialog()).click());
  await dismiss();
  await home();
  await listed('states');
  await projectChoice('states', 'Fork');
  const fork = await until(() => projectRow('states (fork)'), 'the fork');
  expect(fork.innerText.includes('Fork of states'), 'the fork says ' + fork.innerText);
  await settled(await resume('states (fork)'));
  await history();
  expect(says('Fork of states.') && says('Copied from states'), 'the history of the fork');
  await dismiss();

  await home();
  const input = () => find('input[accept*=".rzwebprj"]');
  const count = (await library()).length;
  give(input(), new Blob([file]), 'backup.rzwebprj');
  await until(() => says('states is already in the library'), 'the question');
  await pressed('Open the saved one', dialog());
  await settled(await entered('states'));
  expect((await library()).length === count, 'a second copy was made');
  await home();
  give(input(), new Blob([file]), 'backup.rzwebprj');
  await pressed('Keep both');
  await settled(await entered('states'));
  expect((await library()).length === count + 1, 'the second copy is missing');
  await home();
  await search('states');
  await until(() => says('Imported from backup.rzwebprj'), 'the origin of the import');
  const before = (await library()).length;
  const whole = new Uint8Array(await new Blob([file]).arrayBuffer());
  // the first bytes of a project saved with prj.compress.
  const packed = Uint8Array.from(atob('H4sIAAAAAAAC/9PnKqksSLUtyqzKzFMoqtJNSVIoKMrPSk0u4SpLLSrOzM=='), char => char.charCodeAt(0));
  const damage = 'This project file was cut off or changed. Copy or download it again, or export the project again from an older snapshot.';
  for (const [name, data, reason] of [['cut.rzwebprj', whole.subarray(0, -9), damage], ['changed.rzwebprj', whole.map((byte, i) => i === whole.length >> 1 ? byte ^ 1 : byte), damage],
    ['empty.rzwebprj', '', 'empty.rzwebprj is empty'], ['noise.rzdb', new Uint8Array(400).fill(0x9c), 'noise.rzdb is no project'],
    ['program', await fixture('tiny'), 'program is no project'], ['own.rzdb', '/\ntype=rizin rz-db project\nversion=29\n', 'A raw Rizin project needs its binary'],
    ['half.rzdb', packed, 'This Rizin project was cut off or changed']]) {
    give(input(), new Blob([data]), name);
    await until(() => says(reason), 'the reason for ' + name);
  }
  expect((await library()).length === before, 'a file that is no project was added');
  await runCommand('Report a problem');
  const report = async () => JSON.parse(await until(() => find('[aria-label="Problem report"]')?.textContent, 'the report'));
  const bare = await report();
  expect(bare.failures.filter(row => row.call === 'project-file').length === 7, 'refused project files in the report: ' + JSON.stringify(bare.failures));
  expect(!/\.rzwebprj|\.rzdb|no project/.test(JSON.stringify(bare)), 'the report names a file unasked');
  find('[role=dialog] input[type=checkbox]').click();
  await until(async () => (await report()).failures.some(({ message }) => message?.startsWith('noise.rzdb is no project')), 'the reasons on request');
  await dismiss();
});

check('one member of an archive opens from the workspace, saved or private', async () => {
  await workspace('states');
  for (const privately of [false, true]) {
    give(field('Add binary'), await fixture('samples.a'), 'samples.a');
    const name = (await until(() => members()[0], 'the members')).title;
    await pressed('Options', dialog());
    await until(() => facts().length && says('contain only this file'), 'facts of the member');
    if (privately) all('[role=dialog] label').find(label => label.innerText.includes('Private workspace')).querySelector('input').click();
    const before = (await library()).length;
    await pressed('Analyze', dialog());
    await until(() => !dialog() && all('button[aria-pressed=true][title]')[0]?.title.includes(name) && address(), 'the member');
    await analyzed(workers.at(-1));
    expect((await library()).length === before + (privately ? 0 : 1), 'projects after opening ' + (privately ? 'privately' : 'a member'));
  }
  await answered(true, home);
  await search('samples.a');
  await until(() => says('From samples.a'), 'the origin of the member');
});

check('a small part of a large container opens alone', async () => {
  const part = new Uint8Array(await (await fixture('intel.o')).arrayBuffer());
  const header = (name, size) => (name + '/').padEnd(16) + '0'.padEnd(12) + '0     0     100644  ' + String(size).padEnd(10) + '`\n';
  const megabyte = new Uint8Array(2 ** 20);
  await home();
  give(await until(upload, 'home page'), new Blob([
    '!<arch>\n', header('huge.o', 101 * 2 ** 20), ...Array(101).fill(megabyte), header('small.o', part.length), part, '\n'.repeat(part.length % 2),
  ]), 'large.a');
  (await until(() => members().find(({ title }) => title === 'small.o'), 'the small member')).click();
  const row = await until(async () => (await library()).find(({ name }) => name.includes('small.o')), 'the project');
  await analyzed(await entered(row.name));
  expect(row.fileSize === part.length, 'the project holds ' + row.fileSize + ' bytes');
});

check('many projects are listed at once, renamed, archived and packed', async () => {
  await workspace('states');
  await home();
  const source = await project('states');
  const head = await store('revisions', 'readonly', rows => request(rows.get(source.currentRevisionId)));
  const ids = Array.from({ length: 20 }, () => crypto.randomUUID());
  for (const [i, id] of ids.entries()) {
    const revision = { ...head, id: crypto.randomUUID(), contextId: id, parentId: null };
    await store('revisions', 'readwrite', rows => request(rows.put(revision)));
    await store('contexts', 'readwrite', rows => request(rows.put(
      { ...source, id, name: 'many ' + i, currentRevisionId: revision.id, notes: 'note ' + i, updatedAt: source.updatedAt + i })));
  }
  await workspace('states');
  await home();
  const names = () => all('[aria-label^="Organize many "]').map(node => node.getAttribute('aria-label').slice(9));
  await search('many');
  const counted = count => document.querySelector('#library-title + [role=status]')?.textContent.startsWith(count + ' of ');
  await until(() => counted(20) && names().length === 20, 'all projects');
  const seen = names();
  expect(new Set(seen).size === 20, 'projects ' + seen);

  const renamed = 'many — größer 名前';
  window.prompt = () => ` ${renamed} `;
  await projectChoice(seen[16], 'Rename');
  await listed(renamed);
  window.prompt = () => null;
  await projectChoice(renamed, 'Rename');
  await search('many');
  await until(() => counted(20) && names().includes(renamed), 'the renamed project');
  await projectChoice(seen[0], 'Archive');
  await until(() => counted(19) && !saved(seen[0]), 'the archived project');
  await libraryChoice('Show archived');
  await until(() => counted(1) && saved(seen[0]), 'the archive');
  await projectChoice(seen[0], 'Unarchive');
  await until(() => counted(0) && says('No archived project matches'), 'an empty archive');
  await libraryChoice('Show active');
  await until(() => counted(20), 'all projects again');
  await projectChoice(renamed, 'Archive');
  await until(() => counted(19) && says('1 archived project matches as well.'), 'the archived match below the others');
  await search('größer');
  await until(() => counted(0) && says('No active project matches “größer”. 1 archived project matches.'), 'the archived match');
  button('Show archived').click();
  await until(() => counted(1) && saved(renamed), 'the match in the archive');
  await projectChoice(renamed, 'Unarchive');
  await until(() => counted(0) && says('No archived project matches “größer”. 1 active project matches.'), 'the active match');
  button('Show active').click();
  await search('many');
  await until(() => counted(20), 'all projects after the archive');

  const packed = await download('rzweb-projects.zip', () => libraryChoice('Export matches'));
  for (const id of ids) await store('contexts', 'readwrite', rows => request(rows.delete(id)));
  await workspace('states');
  await home();
  const input = () => find('input[accept*=".zip"]');
  const many = async () => (await library()).filter(row => row.name.startsWith('many')).length;
  give(input(), new Blob([packed]), 'rzweb-projects.zip');
  await until(() => says('Adding project 3 of 20') && button('Cancel'), 'the progress');
  button('Cancel').click();
  await until(() => /Stopped at project \d+ of 20/.test(told()), 'the stopped import');
  const part = await many();
  expect(part > 1 && part < 20, part + ' projects after the stop');
  give(input(), new Blob([packed]), 'rzweb-projects.zip');
  await until(() => told().includes(`${20 - part} added, ${part} already in the library`), 'the rest of the import', 180000);
  expect(await many() === 20 && await project(renamed), 'projects after the import');
});

check('a file that was cut short says so before and after it is opened', async () => {
  const whole = await fixture('tiny');
  await offered('whole', whole);
  expect(!says('cut short'), 'a complete file is called damaged');
  await offered('cut', whole.slice(0, whole.size / 2));
  expect(says('This file was cut short or its headers are damaged. Missing or incomplete: LOAD2'), 'the form does not tell');
  await pressed('Analyze');
  await analyzed(await entered('cut'));
  expect(says('This file was cut short or its headers are damaged.'), 'the workspace does not tell');
});

// fills until the browser refuses even a small row. an empty transaction after a refusal frees what was removed.
async function fillStorage(smallest = 2048) {
  const db = await request(indexedDB.open('rzweb-projects'));
  const written = tx => new Promise(resolve => { tx.oncomplete = () => resolve(true); tx.onabort = () => resolve(false); });
  for (let size = 2 ** 24, count = 0; size >= smallest; size /= 2) {
    for (let refused = 0; refused < 2; count++) {
      const data = new Uint8Array(size);
      for (let at = 0; at < size; at += 65536) crypto.getRandomValues(data.subarray(at, at + 65536));
      const tx = db.transaction('artifacts', 'readwrite');
      tx.objectStore('artifacts').put({ hash: 'filler ' + performance.now() + count, fileName: 'filler', fileSize: size, data });
      if (await written(tx)) refused = 0;
      else refused += await written(db.transaction('artifacts', 'readwrite'));
    }
  }
  db.close();
}

check('a question that deletes names the thing and says what stays', async () => {
  const data = await fixture('tables');
  const alone = new Blob([data, 'alone']);
  await workspace('asked once', alone);
  const last = () => asked[asked.length - 1];
  const declined = async (what, act, words) => {
    const before = asked.length;
    await act();
    await until(() => asked.length > before, 'a question about ' + what);
    expect(last() === words, what + ' asks ' + last());
  };
  page.answer = false;
  const { currentRevisionId: first } = await project('asked once');
  await runCommand('Snapshot this project');
  await until(async () => (await project('asked once')).currentRevisionId !== first, 'a snapshot');
  await history();
  const older = await until(() => all('[role=dialog] article').find(row => button('Delete', row)), 'a snapshot that can be deleted');
  await declined('a snapshot', () => button('Delete', older).click(),
    `Delete “${older.querySelector('strong').textContent}” of ${older.querySelector('time').textContent}? This cannot be undone. The project and its other snapshots stay.`);
  await dismiss();
  await home();
  await declined('a project', () => projectChoice('asked once', 'Delete project'),
    'Delete project “asked once”? Its notes and snapshots are deleted too. So is the copy of the file in this browser. The file that you opened stays on your disk.');
  await projectChoice('asked once', 'Fork');
  await until(() => projectRow('asked once (fork)'), 'the copy');
  await declined('a project with a shared file', () => projectChoice('asked once (fork)', 'Delete project'),
    'Delete project “asked once (fork)”? Its notes and snapshots are deleted too. The saved file stays, because another project uses it.');
  expect(projectRow('asked once') && projectRow('asked once (fork)'), 'a project is gone without an answer');
});

check('the history comes first, and what can be exported is behind one button', async () => {
  await workspace('listed once', await fixture('tables'));
  await history();
  const exports = () => all('[role=dialog] button').map(node => node.textContent).filter(text => text.startsWith('Export'));
  expect(exports().join() === 'Export', 'the history shows ' + exports());
  const content = [...dialog().querySelectorAll('article, textarea')];
  expect(content[0]?.matches('article'), 'something comes before the history');
  await showExports();
  expect(exports().join() === 'Export project,Export without file,Export v1,Export .rzdb,Export .rzdb for 0.9,Export history', 'the exports are ' + exports());
  button('Back to the history', dialog()).click();
  await until(() => find('[role=dialog] article'), 'the history again');
  await showExports();
  await dismiss();
  await history();
  await dismiss();
});

const { quota } = await navigator.storage?.estimate?.() ?? {};
check('a storage that is really full makes room and takes the refused save and a new file', async () => {
  // the library can hold an imported copy of states with the same name.
  const head = async () => (await project('filled')).currentRevisionId;
  const refused = () => says('The browser has no space for this version.');
  await workspace('filled');
  await autosaves(5, 'filled');
  const at = await select('main');
  for (const action of ['Remove autosaves', 'Remove files']) {
    await fillStorage();
    const before = await head();
    await comment(at, 'typed before ' + action);
    await pressed('Save comment');
    await until(refused, 'the refused save');
    await until(() => !field('Instruction comment') && says('typed before ' + action), 'the comment that waits for its save');
    await pressed('Free space');
    await until(dialog, 'the dialog');
    await answered(true, async () => {
      await pressed(action, dialog());
      await until(async () => {
        expect(!says('There is still not enough room.'), action + ' makes no room');
        return !dialog() && !refused() && await head() !== before;
      }, 'the save after ' + action);
    });
    expect(says('typed before ' + action), 'the comment after ' + action);
  }
  // with little room left the browser counts removals only after refusing a write.
  await autosaves(8, 'filled');
  await fillStorage(2 ** 23);
  const { quota, usage } = await navigator.storage.estimate();
  const rest = crypto.getRandomValues(new Uint8Array(65536));
  await offered('one more', new Blob([await fixture('stripped'), ...Array(Math.ceil((quota - usage + 1e5) / rest.length)).fill(rest)]));
  await pressed('Analyze');
  await until(() => says('There is no room for one more in this browser.'), 'the refused file');
  await pressed('Free space');
  await until(dialog, 'the dialog');
  await answered(true, async () => {
    await pressed('Remove autosaves', dialog());
    await until(() => {
      expect(!says('There is still not enough room.'), 'the new file does not find the room of the autosaves');
      return project('one more');
    }, 'the project of the new file');
  });
}, !(quota < 2 ** 28) && 'the browser has more space, see RZWEB_SITE_LIMIT');

await run('library');
