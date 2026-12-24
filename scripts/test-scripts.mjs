import {
  find, all, button, choice, says, check, expect, until, page, asked, active, address, upload, question, functions, named, view, give, choose, unlock,
  launch, entered, resume, settled, analyzed, workspace, home, dismiss, openSettings, run, ready, workers, engines, painted, pause,
  request, store,
} from '/suite/page-kit.mjs';

const editor = () => find('[aria-label="Script"]');
const text = () => all('.cm-line').map(line => line.textContent).join('\n');
const output = () => find('[aria-label="Script output"]')?.textContent;
const press = async (name, root) => (await until(() => button(name, root), name)).click();
const editable = () => ['Editing locked', 'Editing unlocked'].find(says);

async function load(name, source) {
  await view('Scripts');
  give(await until(() => find('input[type=file][accept*=".js"]'), 'script upload'), source, name);
  await until(() => find('[aria-label="Script name"]').value === name && text() === source, name + ' in the editor');
}
async function play(engine, name, source) {
  await load(name, source);
  const before = engine.count('runScript');
  await press('Run');
  await until(() => engine.count('runScript') > before && button('Run'), 'the end of ' + name);
  return output();
}
async function write(source) {
  await until(() => editor()?.offsetParent, 'the editor');
  editor().focus();
  document.execCommand('selectAll');
  document.execCommand('insertText', false, source);
  await until(() => text() === source, 'the text');
}
function keyed(node, key, keyCode) {
  const mac = /Mac/.test(navigator.platform);
  node.dispatchEvent(new KeyboardEvent('keydown', { key, code: key === 's' ? 'KeyS' : key, keyCode, ctrlKey: !mac, metaKey: mac, bubbles: true, cancelable: true }));
}
async function saved(save) {
  const { click } = HTMLAnchorElement.prototype;
  const file = new Promise(done => {
    HTMLAnchorElement.prototype.click = function () {
      done(fetch(this.href).then(async answer => ({ name: this.download, text: await answer.text() })));
    };
  });
  await save();
  return file.finally(() => { HTMLAnchorElement.prototype.click = click; });
}
const depth = () => until(() => all('label').find(label => label.textContent.startsWith('Analysis depth'))?.querySelector('select'), 'the depth');

check('a script that stops early says so, and one step takes back what it did', async () => {
  const engine = await workspace('alpha');
  const said = await play(engine, 'stops.rz', 'afn early @ main\nnosuchcommand\nafn late @ entry0');
  expect(said.includes('Error: The script stopped before its end.'), 'it says ' + said);
  expect(!said.includes('Cannot find script'), 'it blames the file');
  await until(() => named('early') && !named('late'), 'the first name only');
  await press('Undo script changes');
  await until(() => named('main') && !named('early'), 'the old name');
  await until(() => says('Script changes undone.') && !button('Undo script changes'), 'the word about the undo');
  expect(await play(engine, 'reads.rz', '%v 0x5550+5') === '0x5555', 'the answer is ' + output());
  expect(!button('Undo script changes') && !says('This script changed'), 'a reading script counts as a change');
});

check('the line that failed can be opened from the output', async () => {
  const engine = await workspace('alpha');
  const chosen = () => String(getSelection());
  for (const [name, source, line] of [
    ['unknown.rz', 'afl\n\nnosuchcommand x\n%v 1', 3], ['throws.js', 'rz.log(1);\n\nthrow Error("no");', 3], ['broken.js', 'rz.log(1);\nrz.log(;\nrz.log(3);', 2],
  ]) {
    await play(engine, name, source);
    await press('Go to line ' + line);
    await until(() => chosen() === source.split('\n')[line - 1], 'the failed line of ' + name);
    expect(document.activeElement === editor(), 'the editor has no focus');
  }
  await play(engine, 'fine.rz', '%v 1');
  expect(!all('button').some(node => node.textContent.startsWith('Go to line')), 'a script that ended well has a failed line');
});

check('a script that unlocks editing says so, and undo locks it again', async () => {
  const engine = await workspace('alpha');
  await view('Scripts');
  await until(editor, 'the editor');
  for (const [name, source] of [['unlock.rz', 'oo+'], ['unlock.js', 'rz.cmd("oo+")']]) {
    expect(editable() === 'Editing locked', 'before ' + name + ' it is ' + editable());
    await play(engine, name, source);
    await until(() => says('This script unlocked editing.') && editable() === 'Editing unlocked' && find('[title="Lock editing"]'), 'the open lock after ' + name);
    await press('Undo script changes');
    await until(() => editable() === 'Editing locked' && find('[title="Unlock editing"]'), 'the closed lock after ' + name);
  }
});

check('a script that changes bytes of a locked file asks once, before anything has changed', async () => {
  const engine = await workspace('beta');
  await view('Scripts');
  await until(editor, 'the editor');
  const { confirm } = window;
  let questions = [], reply;
  window.confirm = text => (questions.push(text), reply);
  try {
    for (const [name, source] of [['asks.rz', 'afn early @ main\nwx 90 @ entry0'], ['asks.js', 'rz.cmd("afn early @ main");\nrz.cmd("wx 90 @ entry0")']]) {
      reply = false;
      questions = [];
      await play(engine, name, source);
      await until(() => questions.length, 'the question of ' + name);
      expect(questions[0].startsWith('Unlock editing to run this script?') && questions[0].includes('Nothing has changed so far.'), 'it asks ' + questions[0]);
      await until(() => button('Run'), 'the end of the question');
      expect(named('main') && !named('early') && editable() === 'Editing locked', name + ' changed something before the answer');
      reply = true;
      questions = [];
      await play(engine, name, source);
      await until(() => named('early') && editable() === 'Editing unlocked' && button('Undo script changes'), 'the changes of ' + name);
      expect(questions.length === 1, name + ' asks ' + questions.length + ' times');
      await press('Undo script changes');
      await until(() => named('main') && !named('early'), 'the old name after ' + name);
      if (editable() === 'Editing unlocked') find('[title="Lock editing"]').click();
      await until(() => editable() === 'Editing locked', 'the closed lock after ' + name);
    }
  } finally {
    window.confirm = confirm;
  }
});

check('undo in a private tab keeps the edits made before the script', async () => {
  await home();
  find('input[type=checkbox]').click();
  await until(() => says('stay in memory'), 'private mode');
  const engine = await analyzed(await launch('secret'));
  await unlock();
  await play(engine, 'first.rz', 'afn by_hand @ main\nCCu my_note @ main');
  await until(() => named('by_hand'), 'the first name');
  const byte = () => play(engine, 'byte.rz', 'p8 1 @ main');
  const old = await byte();
  const said = await play(engine, 'throws.js', 'rz.rename("by_hand", "by_script"); rz.cmd("wx cc @ by_script"); throw Error("on purpose");');
  expect(said.includes('Error: on purpose'), 'it says ' + said);
  await until(() => named('by_script') && says('This script changed the project.'), 'the change');
  await press('Undo script changes');
  await until(() => named('by_hand') && !named('by_script'), 'the name given before');
  expect(await byte() === old, 'the byte is ' + output());
  page.answer = true;
  await home();
  if (find('input[type=checkbox]').checked) find('input[type=checkbox]').click();
});

check('a script that prints without an end is stopped, and a long output shows without a pause', async () => {
  const engine = await workspace('alpha');
  const inside = part => part.getBoundingClientRect().right <= part.closest('[data-scroll]').getBoundingClientRect().right + 1;
  await play(engine, 'json.js', 'return rz.cmd("aflj")');
  expect(output().startsWith('[{') && inside(find('[aria-label="Script output"]')), 'a long line leaves the pane');
  document.documentElement.style.setProperty('--row-min', '32px');
  const line = parseFloat(getComputedStyle(find('[aria-label="Script output"]')).lineHeight);
  document.documentElement.style.removeProperty('--row-min');
  expect(line < 24, 'its lines are ' + line + ' px apart');
  await load('endless.js', 'for (;;) rz.log("x")');
  let last = performance.now();
  let longest = 0;
  const beat = () => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; };
  const beats = setInterval(beat, 50);
  await press('Run');
  await until(() => button('Run') && output().length > 1e6, 'the end of the script');
  await painted();
  beat();
  clearInterval(beats);
  expect(longest < 8000, 'the page stood still for ' + Math.round(longest) + ' ms');
  const pane = find('[aria-label="Script output"]').closest('[data-scroll]');
  await until(() => {
    pane.scrollTop = pane.scrollHeight;
    const { bottom } = find('[aria-label="Script output"] > :last-child').getBoundingClientRect();
    return output().endsWith('reopen the binary.') && Math.abs(bottom - pane.getBoundingClientRect().bottom) < 32;
  }, 'its last line');
  expect(output().includes('Error: The script was stopped. It printed more than 16 MiB.'), 'it says ' + output().slice(-200));
  const left = output().match(/… (.+) lines are left out here …/)?.[1];
  expect(left?.replace(/\D/g, '') === '7388800', 'left out are ' + left);
  await press('Clear');
});

check('the api part lists the calls that a script has, and completion knows them', async () => {
  const engine = await workspace('alpha');
  const names = (await play(engine, 'names.js', 'return Object.keys(rz).join()')).trim().split(',');
  await press('API');
  const rows = await until(() => all('[aria-label="Script API"] tbody tr').length && all('[aria-label="Script API"] tbody tr'), 'the table');
  expect(rows.map(row => row.cells[0].textContent.split('(')[0]).join() === names.join(), 'it lists ' + rows.map(row => row.cells[0].textContent));
  const app = find('main');
  app.style.minWidth = '768px';
  const { right } = find('[aria-label="Script API"]').getBoundingClientRect();
  const cut = rows.filter(row => row.cells[3].getBoundingClientRect().right > right);
  app.style.minWidth = '';
  expect(!cut.length, cut.length + ' examples are cut off');
  app.style.maxWidth = '390px';
  const part = find('[aria-label="Script API"]').closest('[role=region]');
  const edge = part?.getBoundingClientRect().right;
  expect(edge <= app.getBoundingClientRect().right + 1 && [...part.querySelectorAll('p')].every(words => words.getBoundingClientRect().right <= edge), 'its text runs out of a narrow window');
  part.scrollLeft = 1000;
  expect(rows[0].cells[3].getBoundingClientRect().right <= edge && getComputedStyle(part).overflowX === 'auto', 'its examples cannot be reached in a narrow window');
  app.style.maxWidth = '';
  await write('rz.re');
  const offered = await until(() => all('.cm-tooltip-autocomplete li').length && all('.cm-tooltip-autocomplete li'), 'completions');
  const best = offered.map(row => row.textContent.split('(')[0]).slice(0, 3);
  expect(best.sort().join() === 'rz.records,rz.rename,rz.result', 'offered ' + best);
  page.answer = true;
  expect(await play(engine, 'names.js', 'return 1') === '1', 'a run does not show its output');
  page.answer = false;
});

check('a narrow view shows one part, and the keyboard goes on when its part goes away', async () => {
  await load('narrow.rz', 'afl');
  const box = editor().closest('main');
  const parts = () => all('[aria-label="Part of this view"] button');
  editor().focus();
  box.style.maxWidth = '420px';
  try {
    await until(() => parts().length === 4, 'the parts');
    expect(document.activeElement === editor(), 'the editor lost the keyboard to ' + document.activeElement.outerHTML.slice(0, 120));
    parts().find(node => node.textContent === 'Output').click();
    await until(() => !editor()?.offsetParent && parts().includes(document.activeElement) && document.activeElement.textContent === 'Output', 'the keyboard on the open part');
    parts().find(node => node.textContent === 'Saved').click();
    await until(() => find('[title="New script"]')?.offsetParent && !find('[aria-label="Script output"]')?.offsetParent, 'only the list');
    parts().find(node => node.textContent === 'Script').click();
    await until(() => editor()?.offsetParent && text() === 'afl', 'the text again');
  } finally {
    box.style.maxWidth = '';
  }
  await until(() => !parts().length && editor()?.offsetParent, 'all parts');
});

check('ctrl-enter in the editor runs the script and leaves its text alone', async () => {
  const engine = await workspace('alpha');
  const source = '# a comment\necho by key';
  await load('keys.rz', source);
  editor().focus();
  const before = engine.count('runScript');
  keyed(editor(), 'Enter', 13);
  await until(() => engine.count('runScript') > before && output() === 'by key', 'the output of the script');
  expect(text() === source, 'the text changed: ' + JSON.stringify(text()));
});

check('ctrl-s in the name of a script saves the script, not the project', async () => {
  await workspace('alpha');
  await load('named.rz', 'echo named');
  const field = find('[aria-label="Script name"]');
  field.focus();
  keyed(field, 's', 83);
  await until(() => all('[aria-label="Saved scripts"] button').some(node => node.textContent === 'named.rz'), 'the script in the list');
});

check('the editor shows the characters that nobody would see, and keeps them in the script', async () => {
  await workspace('alpha');
  await view('Scripts');
  const source = '# \u202egnp.exe\necho\u200b a\tb \u{1f600}';
  give(await until(() => find('input[type=file][accept*=".js"]'), 'script upload'), source, 'hidden.rz');
  await until(() => text() === '# \\u202egnp.exe\necho\\u200b a\tb \u{1f600}', 'the escapes');
  editor().focus();
  document.getSelection().selectAllChildren(all('.cm-line').at(-1));
  document.getSelection().collapseToEnd();
  document.execCommand('insertText', false, '\u2066');
  await until(() => text().endsWith('\\u2066'), 'the escape of what was typed');
  const taken = await saved(() => choice(() => find('[title="More for scripts"]'), 'Download script'));
  expect(taken.text === source + '\u2066', 'the script is saved as ' + JSON.stringify(taken.text));
});

check('a script is downloaded as it stands in the editor, with an ending', async () => {
  await workspace('taken');
  for (const [name, file, source] of [['words.js', 'words.js', "console.log('größe');"], ['plain', 'plain.rz', 'afl']]) {
    await load(name, source);
    const taken = await saved(() => choice(() => find('[title="More for scripts"]'), 'Download script'));
    expect(taken.name === file && taken.text === source, `${name} is saved as ${taken.name}: ${taken.text}`);
  }
});

check('unsaved script text is asked about on every way out', async () => {
  await workspace('alpha');
  await load('draft.rz', 'i');
  const leaving = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  await until(() => !leaving(), 'an opened script that nobody changed');
  await write('iS');
  expect(leaving(), 'a reload drops the text');
  for (const leave of [() => find('[aria-label="Close alpha"]').click(), () => find('[title="Back to home"]').click(), () => window.history.back()]) {
    leave();
    await until(() => question()?.textContent.includes('The script “draft.rz” has unsaved text.'), 'the question');
    button('Keep open', question()).click();
    await until(() => !question(), 'the closed question');
    expect(active('alpha') && text() === 'iS', 'the text is gone');
  }
  page.answer = true;
  await press('Save');
  await until(() => !leaving(), 'a saved script');
  await write('iS;i');
  find('[aria-label="Close alpha"]').click();
  await until(question, 'the question');
  button('Close without saving', question()).click();
  await until(upload, 'home page');
  await resume('alpha');
  await view('Scripts');
  await until(() => editor() && text() !== 'iS;i', 'a new editor');
  expect(!asked.some(words => words.includes('script')), 'it asked twice');
});

check('a restart of the engine keeps the text of the script that needed it', async () => {
  const engine = await workspace('alpha');
  const endless = "postMessage({ event: 'begun' }); for (;;) {} // not saved yet";
  let begun = false;
  engine.addEventListener('message', ({ data }) => { begun ||= data.event === 'begun'; });
  await load('endless.js', 'for (;;) {}');
  await write(endless);
  await press('Run');
  await until(() => begun, 'the start of the script');
  await until(() => button('Restart engine') || button('Stop')?.click(), 'the offer to restart');
  await press('Restart engine');
  (await until(() => question() && button('Stop and reopen', question()), 'the question')).click();
  engines.set('alpha', await until(() => ready('alpha') && workers.at(-1) !== engine && workers.at(-1), 'the reopened project'));
  await settled(engines.get('alpha'));
  await view('Scripts');
  await until(() => editor() && button('Run'), 'the editor');
  expect(text() === endless && find('[aria-label="Script name"]').value === 'endless.js', 'the editor has ' + text());
  await write('return 6 * 7');
  await press('Run');
  await until(() => output() === '42', 'the next script');
  await write('for (;;) {}');
});

check('a script waits for a save that has begun, so other tabs reach the storage while it runs', async () => {
  const engine = await workspace('alpha');
  await load('endless.js', "postMessage({ event: 'begun' }); for (;;) {}");
  const heard = [];
  engine.addEventListener('message', ({ data }) => { if (data.event === 'begun' || data.event === 'persistence') heard.push(data); });
  // keeps the storage busy, so the save has to stand in line.
  let busy = true;
  const db = await request(indexedDB.open('rzweb-projects'));
  const held = (async () => {
    const rows = db.transaction([...db.objectStoreNames], 'readwrite').objectStore('contexts');
    while (busy) await request(rows.count());
  })();
  try {
    Object.getPrototypeOf(Worker).prototype.postMessage.call(engine, { id: 2e9, method: 'executeCommand', command: 'CCu waiting @ entry0' });
    await until(() => heard.filter(({ pending }) => pending).length > 1, 'the begin of the save');
    await pause(500);
    await press('Run');
    await pause(500);
    expect(!heard.some(({ event }) => event === 'begun'), 'the script did not wait for the save');
  } finally {
    busy = false;
    await held;
    db.close();
  }
  await until(() => heard.some(({ event }) => event === 'begun'), 'the start of the script');
  await Promise.race([store('contexts', 'readwrite', rows => request(rows.count())), pause(5000).then(() => expect(false, 'the storage is blocked while the script runs'))]);
  await until(() => button('Restart engine') || button('Stop')?.click(), 'the offer to restart');
  await press('Restart engine');
  (await until(() => question() && button('Stop and reopen', question()), 'the question')).click();
  engines.set('alpha', await until(() => ready('alpha') && workers.at(-1) !== engine && workers.at(-1), 'the reopened project'));
  await settled(engines.get('alpha'));
});

const ran = name => find('section[aria-label="' + name + '"]');
const said = () => output() ?? '';
async function start(allow) {
  await press('Run');
  if (allow === undefined) return;
  const dialog = await until(question, 'the question about the extension');
  const words = dialog.textContent;
  await press(allow ? 'Allow and run' : 'Cancel', dialog);
  await until(() => !question(), 'the closed question');
  return words;
}
const ended = () => until(() => button('Run') && !question(), 'the end of the extension');
const extension = (name, header, code) => ['@extension ' + name, '@version 1', '@api 1', ...header].map(line => '// ' + line).join('\n') + '\n' + code;

check('an extension asks once for its text, then shows a table that leads into the file', async () => {
  const again = async () => {
    await press('Clear');
    expect(!ran('Largest functions'), 'the cleared table stays');
    await start();
    await until(() => ran('Largest functions') || question(), 'another table');
    expect(!question(), 'the same text asks again: ' + question()?.textContent);
  };
  const engine = await workspace('alpha');
  await view('Scripts');
  await press('largest-functions.js');
  await until(() => says('This extension runs apart from the page.') && !says('JavaScript is trusted code here'), 'the note about extensions');
  const words = await start(false);
  expect(words.includes('Run the extension “Largest functions”?') && words.includes('In this project it can') && words.includes('read functions, strings and other records')
    && !words.includes('rename functions') && words.includes('stopped after 10 seconds')
    && words.includes('Once allowed, it runs in every project without this question until its text changes.'), 'it asks ' + words);
  expect(!ran('Largest functions') && button('Run'), 'it ran without permission');
  await start(true);
  const table = await until(() => ran('Largest functions'), 'the table');
  const file = await saved(() => choice(() => table.querySelector('[aria-label="Export Largest functions"]:enabled'), 'Export Largest functions as JSON'));
  const { manifest, rows } = JSON.parse(file.text);
  expect(file.name === 'largest-functions.json' && manifest.options?.Extension === 'Largest functions 1.0' && manifest.project.name === 'alpha'
    && rows.length === manifest.rows, 'its export says ' + JSON.stringify(manifest));
  const link = table.querySelector('[aria-label^="address 0x"]');
  const place = link.textContent;
  expect(functions().some(row => row.dataset.functionAddress === place), place + ' is no function');
  link.click();
  await until(() => address() === place, 'the function of the first row');
  await view('Scripts');
  await until(() => ran('Largest functions'), 'the table after a look at another view');
  await again();
  page.answer = true;
  await write(text() + '\n// changed');
  expect((await start(true)).includes('Its text is not the one that you allowed before.'), 'a changed text does not say so');
  await ended();
  await press('largest-functions.js');
  await until(() => !text().includes('// changed'), 'the first text');
  await again();
  await press('Clear');
  const before = engine.count('scriptCall');
  button('Run').click();
  button('Run')?.click();
  await until(() => ran('Largest functions'), 'the table after a double click');
  await ended();
  expect(engine.count('scriptCall') === before + 2, 'a double click made ' + (engine.count('scriptCall') - before) + ' calls');
});

check('an extension gets the calls that it asked for and nothing else', async () => {
  await workspace('alpha');
  // a request that gets through fails this suite.
  const leak = JSON.stringify(location.origin + '/log?FAIL%20an%20extension%20reached%20the%20network');
  await load('curious.js', extension('Curious', ['@kind panel'], `
const ways = {
  bytes: () => rz.bytes('main', 4), cmd: () => rz.cmd('s 0'), rename: () => rz.rename('main', 'x'), list: () => rz.listFunctions(),
  fetch: () => fetch(${leak}), module: () => import(${leak}), script: () => importScripts(${leak}),
  request: () => new Promise((done, failed) => {
    const request = new XMLHttpRequest();
    Object.assign(request, { onload: done, onerror: () => failed(Error('blocked')) });
    request.open('GET', ${leak});
    request.send();
  }),
  socket: () => new Promise((done, failed) => { Object.assign(new WebSocket(${leak}.replace('http', 'ws')), { onopen: done, onerror: () => failed(Error('blocked')) }); }),
  font: () => new FontFace('x', 'url(' + JSON.stringify(${leak}) + ')').load(),
  events: () => new Promise((done, failed) => { Object.assign(new EventSource(${leak}), { onopen: done, onerror: () => failed(Error('blocked')) }); }),
  worker: () => new Promise((done, failed) => {
    const inner = new Worker('data:text/javascript,' + encodeURIComponent('fetch(' + JSON.stringify(${leak}) + ').then(() => postMessage("open"), () => postMessage("blocked"))'));
    Object.assign(inner, { onmessage: ({ data }) => data === 'open' ? done() : failed(Error(data)), onerror: () => failed(Error('blocked')) });
  }),
  database: () => new Promise((done, failed) => { const open = indexedDB.open('x'); open.onsuccess = done; open.onerror = () => failed(open.error); }),
  caches: () => caches.open('x'), folder: () => navigator.storage.getDirectory(),
};
const rows = [];
for (const [way, attempt] of Object.entries(ways)) {
  try { await attempt(); rows.push([way, 'open']); } catch (error) { rows.push([way, String(error.message)]); }
}
rows.push(['help', (await rz.help('afl')).name], ['version', rz.apiVersion]);
return { columns: ['way', 'answer'], rows };`));
  expect((await start(true)).includes('It reads nothing of this project.'), 'the question names an access');
  const table = await until(() => ran('Curious'), 'the table');
  const answers = new Map([...table.querySelectorAll('tbody tr')].map(row => [row.cells[0].textContent, row.cells[1].textContent]));
  expect(answers.get('bytes') === 'This extension has no access to bytes. Add it to the line with @access.', 'bytes: ' + answers.get('bytes'));
  expect(answers.get('cmd') === 'Extensions have no rz.cmd. Use the calls that return records.', 'cmd: ' + answers.get('cmd'));
  expect(answers.get('rename').includes('no access to edits') && answers.get('list').includes('no access to records'), 'it got ' + JSON.stringify([...answers]));
  expect(answers.get('help') === 'afl' && answers.get('version') === '1', 'the free calls fail: ' + JSON.stringify([...answers]));
  expect(![...answers.values()].includes('open'), 'a way out is open: ' + JSON.stringify([...answers]));
});

check('the line where an extension failed can be opened from the output', async () => {
  await workspace('alpha');
  const safari = /AppleWebKit/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent);
  for (const [name, code, words, failed] of [
    ['Throws', 'rz.log("begun");\nconst nothing = null;\nnothing.size;\nreturn { columns: ["a"], rows: [] };', 'Error: ', 'nothing.size;'],
    ['Broken', 'rz.log("begun");\nrz.log(;\nrz.log(3);', 'Error: ', 'rz.log(;'],
    ['Later', 'await new Promise(done => setTimeout(done));\nawait rz.help("afl");\nthrow Error("too late");', 'Error: too late', 'throw Error("too late");'],
    ['Refused', 'rz.log("begun");\nawait rz.bytes("main", 4);', 'Error: This extension has no access to bytes.', !safari && 'await rz.bytes("main", 4);'],
    ['Shapeless', 'return 1;', 'Error: A panel returns { columns, rows }', false],
  ]) {
    await load(name + '.js', extension(name, ['@kind panel'], code));
    await start(true);
    await until(() => button('Run') && said().includes(words), 'the reason of ' + name);
    if (!failed) {
      expect(!all('button').some(node => node.textContent.startsWith('Go to line')), name + ' has a failed line');
      continue;
    }
    await press('Go to line ' + (extension(name, ['@kind panel'], code).split('\n').indexOf(failed) + 1));
    await until(() => String(getSelection()) === failed, 'the failed line of ' + name);
  }
});

check('an extension that does not end is stopped, by its limit or by hand', async () => {
  await workspace('alpha');
  await load('loop.js', extension('Loop', ['@kind panel', '@seconds 1'], 'rz.log("begun"); for (;;) {}'));
  await start(true);
  await until(() => said().includes('Error: The extension was stopped. It ran longer than 1 second. Its line with @seconds can allow up to 60.'), 'the end at the limit');
  expect(said().startsWith('begun') && !find('iframe'), 'it says ' + said());
  await load('loop.js', extension('Loop', ['@kind panel', '@seconds 60'], 'for (;;) {}'));
  await start(true);
  await until(() => says('Running “Loop”. It is stopped after 60 seconds.'), 'the running extension');
  await press('Stop');
  await until(() => said() === 'Error: The extension was stopped.' && !find('iframe'), 'the end by hand');
  await load('loop.js', extension('Loop', ['@kind panel', '@seconds 60'], 'for (;;) rz.log("x");'));
  await start(true);
  await until(() => said().includes('Error: It printed more than 10000 times.'), 'the end of a loop that prints');
  await load('loop.js', extension('Loop', ['@kind exporter', '@megabytes 1'], 'return { name: "big", content: new Uint8Array(2 ** 20 + 1) };'));
  await start(true);
  await until(() => said() === 'Error: The extension was stopped. Its output is larger than 1 MiB. Its line with @megabytes can allow up to 64.', 'the end of a large output');
});

check('the edits of an extension are made together, and only when it ends well', async () => {
  const engine = await workspace('alpha');
  const code = 'await rz.rename("main", "by_extension"); await rz.comment("main", "a note; wx 90");';
  const header = ['@kind panel', '@access edits'];
  await load('edits.js', extension('Edits', header, code + ' throw Error("changed my mind");'));
  expect((await start(true)).includes('rename functions and write comments'), 'the question does not name the edits');
  await until(() => said() === 'Error: changed my mind', 'the error');
  expect(named('main') && !button('Undo script changes'), 'a failed extension changed the project');
  await load('edits.js', extension('Edits', header, code + ' return { columns: ["name"], rows: [["by_extension"]] };'));
  await start(true);
  await until(() => named('by_extension') && says('This extension changed the project.'), 'the new name');
  expect(engine.count('scriptCall') > 3, 'the calls went another way');
  await press('Undo script changes');
  await until(() => named('main') && !named('by_extension'), 'the old name');
  await load('edits.js', extension('Edits', header, code + ' rz.rename("main", "a\\nb"); return { columns: ["name"], rows: [] };'));
  await start(true);
  await until(() => said().includes('Error: A function name has 1 to 255 characters'), 'a refused edit that nobody waited for');
  expect(named('main') && !button('Undo script changes') && !ran('Edits'), 'a refused edit left the others');
});

check('an exporter gives a file, and a wrong header or result says what is expected', async () => {
  await workspace('alpha');
  await view('Scripts');
  await press('symbols.js');
  await start(true);
  await until(() => says('symbols.txt') && button('Download'), 'the file');
  const { name, text: lines } = await saved(() => press('Download'));
  expect(name === 'symbols.txt' && lines.split('\n').some(line => /^0x[0-9a-f]+ main$/.test(line)), name + ' has ' + lines.slice(0, 200));
  for (const [header, code, words] of [
    [['@kind panel'], 'return 5', 'A panel returns { columns, rows }'],
    [['@kind exporter'], 'return { name: "x" }', 'An exporter returns { name, content }'],
    [['@kind panel'], 'return { columns: [{ title: "at", kind: "address" }], rows: [["0x10; wx 90"]] }', 'Row 1 has 0x10; wx 90 under “at”.'],
    [['@kind panel'], 'return (', 'Error: '],
  ]) {
    await load('wrong.js', extension('Wrong', header, code));
    await start(true);
    await until(() => said().includes(words) && button('Run'), words);
  }
  await load('wrong.js', extension('Wrong', ['@kind panel', '@access network'], 'return 1'));
  await start();
  await until(() => said().includes('There is no access named network. Choose from records, listing, bytes, edits.'), 'the unknown access');
});

check('what a private tab allows is not stored', async () => {
  await home();
  find('input[type=checkbox]').click();
  await until(() => says('stay in memory'), 'private mode');
  await analyzed(await launch('secret'));
  await load('secret.js', extension('Hush', ['@kind panel'], 'return { columns: ["a"], rows: [["b"]] };'));
  expect((await start(true)).includes('it runs in this tab without this question'), 'the question promises too much');
  await until(() => ran('Hush'), 'the table');
  await press('Clear');
  await start();
  await until(() => ran('Hush'), 'the table without another question');
  expect(!Object.values(localStorage).some(kept => kept.includes('Hush')), 'the browser keeps its name');
  page.answer = true;
  await home();
  if (find('input[type=checkbox]').checked) find('input[type=checkbox]').click();
});

check('extensions can be turned off in settings, one or all', async () => {
  await workspace('alpha');
  const settings = async change => {
    await openSettings();
    const part = await until(() => find('[role=dialog] [aria-label="Extensions"]'), 'the extensions in the settings');
    change(part);
    await dismiss();
  };
  await view('Scripts');
  await load('switched.js', extension('Switched', ['@kind panel'], 'return { columns: ["a"], rows: [["b"]] };'));
  await start(true);
  await until(() => ran('Switched'), 'the table');
  const own = part => [...part.querySelectorAll('label')].find(label => label.textContent.startsWith('Switched 1')).querySelector('input');
  await settings(part => own(part).click());
  page.answer = true;
  await settings(() => button('Reset preferences').click());
  page.answer = false;
  await start();
  await until(() => said() === 'Error: “Switched” is turned off in Settings.', 'the word about the switch');
  await settings(part => { own(part).click(); part.querySelector('#extensions').click(); });
  await start();
  await until(() => said() === 'Error: Extensions are turned off in Settings.', 'the word about all extensions');
  await settings(part => part.querySelector('#extensions').click());
  await start();
  await until(() => ran('Switched'), 'the table again');
  await settings(part => part.querySelector('[aria-label="Forget Switched"]').click());
  await start(true);
  await ended();
});

check('the recipe of the guide analyzes a new file from a script, and it stays that way', async () => {
  await home();
  give(await until(upload, 'home page'), new Blob([page.tiny, 'recipe']), 'recipe');
  const choice = await depth();
  const usual = choice.value;
  choose(choice, '0');
  await press('Open');
  const engine = await entered('recipe');
  await settled(engine);
  expect(!named('main'), 'the file is analyzed already');
  await play(engine, 'recipe.rz', 'aa\naaa\nafn renamed @ main\ns main');
  await until(() => named('renamed') && !named('main'), 'the new name');
  expect(says('This script changed the project.'), 'no word about the change');
  expect(!says('This file was opened without analysis.'), 'it still says that views stay empty');
  const place = address();
  expect(BigInt(place) === BigInt(named('renamed').dataset.functionAddress), 'the page stands at ' + place);
  await until(() => !says('Project changes pending'), 'saved project');
  await home();
  const again = await resume('recipe');
  await settled(again);
  await until(() => named('renamed'), 'the name after a reopen');
  expect(!button('Continue analysis'), 'the file counts as not analyzed');
  expect(address() === place, 'it opens at ' + address());
  await home();
  give(upload(), new Blob([page.tiny, 'recipe']), 'recipe');
  choose(await depth(), usual);
});

await run('scripts');
