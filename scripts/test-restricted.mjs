// opening, reading, searching and exporting where a browser or a host refuses something. run it with RZWEB_WORKBENCH=1
// RZWEB_SUITE=scripts/test-restricted.mjs npm run test:offline and RZWEB_WITHOUT=all or some of
// isolation,types,policy,scripts,secure,projects,room,settings,clipboard,webgl,offline,windows.
import {
  all, asked, button, check, choose, command, comment, dismiss, expect, find, functions, give, graph, home, launch, line, listing, named, notices, openSettings,
  page, pane, readDownloads, readTerminal, ready, rename, run, runCommand, says, screen, select, settled, stroke, type, until, upload, view, workers, workspace,
} from '/suite/page-kit.mjs';

// a page without https has no clipboard either.
const without = part => globalThis.refused.includes(part) || (part === 'clipboard' && !isSecureContext);
const unsaved = without('projects') || without('room');
readTerminal();

const saved = readDownloads();
const holds = (data, text) => new TextDecoder('latin1').decode(data).includes(text);

async function opened(name) {
  if (!unsaved) return workspace(name);
  if (ready(name)) return workers.slice(-1)[0];
  await home();
  if (!without('room')) return launch(name);
  give(upload(), new Blob([page.tiny, name]), name);
  await until(() => says('Header preview') && !says('Reading…'), 'header preview');
  (await until(() => button('Analyze'), 'analyze button')).click();
  await until(() => says('There is no room for ' + name + ' in this browser.'), 'the word about the full storage');
  button('Open in memory').click();
  await until(() => ready(name), name);
  return workers.slice(-1)[0];
}

check('the page says what cannot be kept, and opens a file all the same', async () => {
  const words = 'This browser saves nothing for this site.';
  if (without('projects')) await until(() => says(words), 'the word about projects');
  else expect(!says(words), 'the page says that nothing is saved');
  const engine = await opened('place');
  await settled(engine);
  await until(() => functions().length, 'functions');
  await until(() => says('private, in memory only') === unsaved, 'the state of the project');
  expect(!all('[role=alert]').some(node => node.innerText.trim()), 'it opened with ' + all('[role=alert]').map(node => node.innerText));
});

check('names, strings and bytes are found', async () => {
  await opened('place');
  const at = await select('main');
  expect(listing().includes('ret'), 'the listing is ' + listing());
  await view('Strings');
  type(await until(() => find('[aria-label="Filter Strings"]'), 'the strings'), 'fixture');
  await until(() => says('fixture.c'), 'the string');
  await view('Hex');
  await until(() => says('7f 45 4c 46') || all('[role=grid] [role=row], [data-hex-row]').length, 'the bytes');
  await view('Disasm');
  await until(() => line(at), 'the listing again');
});

check('the graph and the terminal work', async () => {
  const engine = await opened('place');
  await select('main');
  await view('Graph');
  await until(() => graph() || all('canvas').length, 'the graph');
  await view('Disasm');
  await pane('terminal');
  await command(engine, '%v 0x1200+0x34');
  await until(() => screen().includes('0x1234'), 'the answer');
  await pane('none');
});

check('names and comments go into the exported project, and the file can be saved', async () => {
  const engine = await opened('place');
  const at = await select('main');
  await rename('main', 'first_step');
  await until(() => named('first_step'), 'the new name');
  await comment(at, 'kept in the export');
  stroke(find('[aria-label="Instruction comment"]'), 'Enter', { ctrlKey: true });
  await until(() => !find('[aria-label="Instruction comment"]'), 'the comment');
  await settled(engine);
  await runCommand('Export .rzdb');
  const database = await saved('place.rzdb');
  expect(holds(database, 'first_step') && holds(database, 'kept in the export'), 'the export lacks a change');
  await runCommand('Save binary');
  const binary = await saved();
  expect(binary.length === page.tiny.size + 'place'.length, `the binary has ${binary.length} bytes`);
});

check('a text is copied, or the page says that it cannot', async () => {
  await opened('place');
  let copied;
  if (!without('clipboard')) navigator.clipboard.writeText = async text => { copied = text; };
  let allowed = true;
  document.execCommand = () => {
    if (!allowed) return false;
    const event = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    copied = event.clipboardData.getData('text/plain');
    return true;
  };
  const at = await select('first_step');
  await runCommand('Copy address');
  await until(() => copied === at, 'the address, not ' + copied);
  if (without('clipboard')) {
    allowed = false;
    await runCommand('Copy address');
    await until(() => notices().some(node => node.innerText.includes('Could not access the clipboard.')), 'the word about the clipboard');
    notices().forEach(node => node.querySelector('[aria-label="Close message"]').click());
  }
  delete document.execCommand;
});

check('settings apply, and say when they are not kept', async () => {
  await opened('place');
  await openSettings();
  const box = find('[role=dialog]');
  const words = 'This browser saves nothing for this site. Changes apply until you close this page.';
  expect(box.innerText.includes(words) === without('settings'), 'the settings say ' + box.innerText.slice(0, 300));
  const root = document.documentElement;
  choose(await until(() => find('#density'), 'the density'), 'large');
  await until(() => root.dataset.density === 'large', 'large rows');
  expect(notices().some(node => node.innerText.includes('Settings not saved')) === without('room'), 'the notices are ' + notices().map(node => node.innerText));
  notices().forEach(node => node.querySelector('[aria-label="Close message"]').click());
  await dismiss();
});

check('an exported project opens again', async () => {
  await opened('place');
  await runCommand('Save project');
  const project = await saved('place.rzwebprj');
  if (!unsaved) return;
  await home();
  page.answer = true;
  give(find('input[accept*=".rzwebprj"]'), new Blob([project]), 'again.rzwebprj');
  await until(() => ready('place'), 'the project');
  page.answer = false;
  expect(asked.some(words => words.includes('There is no room for place in this browser')) === without('room'), 'it asked ' + asked);
  const [engine] = workers.slice(-1);
  await settled(engine);
  await until(() => named('first_step'), 'its names');
  await select('first_step');
  await until(() => listing().includes('kept in the export'), 'its comment');
});

check('a script runs, or the page says who forbids it', async () => {
  await opened('place');
  const words = 'This site does not allow ';
  await view('Scripts');
  give(await until(() => find('input[type=file][accept*=".js"]'), 'script upload'), 'rz.log(6 * 7);', 'six.js');
  await until(() => find('[aria-label="Script name"]').value === 'six.js', 'the script');
  (await until(() => button('Run'), 'the button for it')).click();
  const answer = await until(() => find('[aria-label="Script output"]')?.textContent, 'its answer');
  expect(without('scripts') ? answer.includes(words + 'JavaScript scripts') : answer.includes('42'), 'the script says ' + answer);
});

check('the licenses can be read', async () => {
  await opened('place');
  let shown;
  if (!without('windows')) window.open = name => { shown = name; return {}; };
  await runCommand('Licenses');
  if (without('windows')) expect(holds(await saved('licenses.txt'), 'icense'), 'no text');
  else await until(() => shown === 'licenses.txt', 'the window');
});

await run('restricted ' + (globalThis.refused.join(' ') || 'nothing'));
