// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-frame.mjs npm run test:offline
import {
  find, all, check, expect, until, pause, says, type, workspace, view, comment, command, go, line, settled, address, active, add, entered, fixture,
  functions, longFunction, callChain, workers, openPalette, searching, offers, shortcut, dismiss, menuItem, rowChoice, runCommand, savedProject, stroke, unlock,
  button, give, history as openHistory, showExports, project, projectChoice, projectRow, pane, readDownloads, blocked, choose, openSettings, home, launch, screen, tab, analyzed, spoken, announced, run, mod, show, page, log,
} from '/suite/page-kit.mjs';
import { openView } from '/suite/frame-kit.mjs';

// the terminal is read from the page, which needs the renderer without webgl.
const { getContext } = HTMLCanvasElement.prototype;
HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
  return kind === 'webgl2' ? null : getContext.call(this, kind, ...rest);
};

const inspector = () => find('aside[aria-label=Inspector]');
const part = name => inspector()?.querySelector(`section[aria-label="${name}"]`)?.textContent ?? '';
async function step(key) {
  const rows = await until(() => find('main [data-offset]') && find('main [role=grid]'), 'a listing');
  const before = address();
  rows.focus();
  press(key, rows);
  await until(() => address() !== before, 'another row after ' + key);
}
const press = (key, target = document.activeElement, more = {}) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true, ...more }));

check('a step of the cursor leaves the rest of the frame alone', async () => {
  const engine = await workspace('long', longFunction(40));
  await view('Disasm');
  await until(() => all('[data-offset]').length > 20, 'instructions');
  await settled(engine);
  const tabs = find('[role=tablist][aria-label=Views]');
  const still = { menus: find('[role=menubar]'), files: find('[aria-label="Open binaries"]'), views: tabs, functions: find('aside[aria-label=Functions]') };
  const touched = [];
  const watch = new MutationObserver(changes => {
    for (const { target } of changes) touched.push(Object.keys(still).find(name => still[name].contains(target)));
  });
  for (const node of Object.values(still)) watch.observe(node, { subtree: true, childList: true, attributes: true, characterData: true });
  let measured = 0;
  const { get } = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  for (const tab of tabs.children) Object.defineProperty(tab, 'offsetWidth', { configurable: true, get() { measured++; return get.call(this); } });
  for (let i = 0; i < 5; i++) await step('ArrowDown');
  await settled(engine);
  watch.disconnect();
  expect(!touched.length, touched.length + ' changes in ' + [...new Set(touched)]);
  expect(!measured, 'the tabs were measured again ' + measured + ' times');
});

check('the inspector shows the comment of the address, and follows a change', async () => {
  const engine = await workspace('tiny');
  await go('entry0');
  await view('Disasm');
  // rizin writes a comment at the start of the section.
  await until(() => part('Comment').includes('named .text'), 'the comment of rizin');
  await step('ArrowDown');
  const at = address();
  await until(() => part('Comment').includes('Nothing written here.'), 'an address without a comment');
  await comment(at, 'the first words');
  press('Enter', find('[aria-label="Instruction comment"]'));
  await until(() => part('Comment').includes('the first words'), 'the comment in the inspector');
  await step('ArrowDown');
  await until(() => part('Comment').includes('Nothing written here.'), 'the next row without a comment');
  await step('ArrowUp');
  await until(() => part('Comment').includes('the first words'), 'the comment again');
  await view('Terminal');
  await until(() => find('.xterm-helper-textarea'), 'terminal');
  await pause(500);
  await command(engine, 'CC- @ ' + at);
  await until(() => part('Comment').includes('Nothing written here.'), 'the comment removed in the terminal');
});

check('the inspector says what it could not read', async () => {
  await workspace('tiny');
  await go('entry0');
  await view('Disasm');
  await until(() => part('Comment').includes('named .text'), 'the comment of rizin');
  const failed = { readComment: 'no comment came', getXrefs: 'no references came', describeFunction: 'no function came' };
  page.alter = (data, worker) => {
    const words = failed[worker.sent.get(data.id)];
    if (words) Object.assign(data, { ok: false, error: words });
  };
  // a still valid answer is not asked for again.
  await step('ArrowDown');
  await step('ArrowDown');
  await until(() => part('Comment').includes('no comment came') && part('References').includes('no references came'), () => 'what is missing, not ' + inspector().textContent);
  expect(!inspector().textContent.includes('Nothing written here.'), 'it says that there is no comment');
  await workspace('short-chain', callChain(3));
  await go('0x401010');
  await until(() => part('Function').includes('no function came'), () => 'the function that is missing, not ' + inspector().textContent);
  page.alter = null;
});

const fact = name => [...inspector()?.querySelectorAll('dt') ?? []].find(node => node.textContent === name)?.nextElementSibling.textContent;
const partOf = () => find('[role=dialog] [aria-pressed=true]')?.textContent;

check('the inspector says what an instruction does, and the menu of its row runs the code from there', async () => {
  const engine = await workspace('short-chain', callChain(3));
  await go('0x401010');
  await view('Disasm');
  await settled(engine);
  const facts = () => ['Reads', 'Changes', 'Stack pointer'].map(fact).join('; ');
  await until(() => line('0x401010') && facts() === 'rsp; rsp, rip, memory; -8 bytes', 'what a call does');
  (await until(() => line('0x401015'), 'the return')).click();
  await until(() => facts() === 'rsp, memory; rsp, rip; +8 bytes', 'what a return does');
  await go('0x401016');
  await until(() => line('0x401016') && fact('Kind') === 'trap' && !fact('Stack pointer'), 'an instruction that leaves the stack alone');
  await go('0x401010');
  (await until(() => line('0x401015'), 'the function again')).click();
  await rowChoice(() => line('0x401010'), 'Evaluate from here');
  await until(() => partOf() === 'Evaluate' && document.activeElement.textContent === 'Evaluate', 'the form for test values');
  expect(find('[role=dialog] h2').textContent.includes('0x401010'), 'the code from another row');
  find('[role=dialog] form').requestSubmit();
  await until(() => /^\d+ steps?, ended at/.test(find('[role=dialog] [role=status]')?.textContent), 'the end of the run');
  await dismiss();
  await rowChoice(() => line('0x401010'), 'Set type');
  await until(() => partOf() === 'Function', 'the types of a function');
  await dismiss();
  await go('0x401016');
  await rowChoice(() => line('0x401016'), 'Set type');
  await until(() => partOf() === 'Decode overrides', 'the marks of data outside of a function');
  await dismiss();
});

const field = () => find('[aria-label="Go to virtual address"]');
const chosen = () => offers().find(row => row.getAttribute('aria-selected') === 'true')?.textContent;

check('a whole name comes first in the search, whatever it names', async () => {
  const engine = await workspace('tables', await fixture('tables'));
  await view('Terminal');
  await until(() => find('.xterm-helper-textarea'), 'terminal');
  await pause(500);
  await command(engine, 'f tm_clones 4 @ 0x402010');
  await settled(engine);
  type(await openPalette(), 'tm_clones');
  await until(() => chosen()?.startsWith('tm_clones'), 'the flag as the first offer');
  stroke(field(), 'Enter');
  await until(() => address() === '0x402010', 'the flag');
  type(await openPalette(), 'graph');
  await until(() => chosen()?.startsWith('Graph'), 'the view as the first offer');
  type(field(), 'engine log');
  await until(() => chosen()?.startsWith('Engine log'), 'the command as the first offer');
  await dismiss();
});

check('what begins with the word comes before what has it inside, and texts of the file come last', async () => {
  const engine = await workspace('tables', await fixture('tables'));
  await view('Terminal');
  await until(() => /^\[0x[0-9a-f]+\]>$/.test(screen().trimEnd().split('\n').pop()), 'the prompt');
  await command(engine, 'f+ my.north_pole 4 @ 0x402010');
  await command(engine, 'f a_string 4 @ 0x402014');
  await settled(engine);
  const groups = () => all('[role=search] [role=listbox] [role=group]').map(group => document.getElementById(group.getAttribute('aria-labelledby')).textContent);
  for (const [text, order] of [
    ['north', ['Flags', 'Strings']], ['strin', ['Views', 'Flags']], ['expor', ['Views', 'Commands']],
  ]) {
    type(await openPalette(), text);
    await until(() => order.every(name => groups().includes(name)), text + ' among ' + order, 10000);
    const shown = groups();
    expect(order.every((name, i) => !i || shown.indexOf(order[i - 1]) < shown.indexOf(name)), text + ' lists ' + shown);
    expect(!shown.includes('Strings') || shown.slice(shown.indexOf('Strings') + 1).every(name => ['Go to', 'Everything in this project'].includes(name)), text + ' has texts before ' + shown);
    await dismiss();
  }
  for (const name of ['my.north_pole', 'a_string']) await command(engine, 'f- ' + name);
  await settled(engine);
});

check('after a jump the keyboard is where the jump went, wherever the search was opened', async () => {
  await workspace('tables', await fixture('tables'));
  await go('entry0');
  const rows = () => find('main [role=grid]');
  const starts = {
    'the menubar': () => find('[role=menubar] [role=menuitem]'), 'the function list': () => find('[aria-label="Search functions"]'),
    'the inspector': () => find('[aria-label=Inspector] button'), 'the tab': () => find('[role=tablist] [role=tab]'),
  };
  for (const [name, start] of Object.entries(starts)) {
    for (const [text, where] of [['main', '0x401106'], ['entry0', '0x401020']]) {
      await view('Disasm');
      const from = await until(start, name);
      from.focus();
      expect(document.activeElement === from, name + ' takes no focus');
      type(await openPalette(), text);
      await until(() => chosen()?.startsWith(text), text + ' as the first offer');
      stroke(field(), 'Enter');
      await until(() => address() === where && rows() && document.activeElement === rows(), () => 'focus in the listing after ' + name + ', it is on ' + document.activeElement?.outerHTML.slice(0, 160), 5000);
    }
    start().focus();
    type(await openPalette(), 'strings');
    await until(() => chosen()?.startsWith('Strings'), 'the view');
    stroke(field(), 'Enter');
    await until(() => find('main').contains(document.activeElement), () => 'focus in the view after ' + name + ', it is on ' + document.activeElement?.outerHTML.slice(0, 160), 5000);
    start().focus();
    await openPalette();
    stroke(field(), 'Escape');
    await until(() => !searching() && document.activeElement === start(), 'the focus back on ' + name);
  }
});

check('the enter key waits for the names that are still read', async () => {
  const engine = await workspace('tables', await fixture('tables'));
  await go('entry0');
  await until(() => address() === '0x401020', 'the entry point');
  await view('Terminal');
  await until(() => find('.xterm-helper-textarea'), 'terminal');
  await pause(500);
  await command(engine, 'f register_tm 4 @ 0x402014');
  await settled(engine);
  engine.hold('flags');
  type(await openPalette(), 'register_tm');
  await until(() => chosen()?.includes('register_tm_clones'), 'the functions');
  stroke(field(), 'Enter');
  await pause(200);
  expect(address() === '0x401020' && searching(), 'it went to ' + address());
  engine.release();
  await until(() => !searching() && address() === '0x402014', 'the flag that came later', 5000);
});

check('the search knows every kind of thing, and says when nothing has a name', async () => {
  await workspace('tables', await fixture('tables'));
  await go('main');
  const groups = () => all('[role=search] [role=listbox] [role=group]').map(group => document.getElementById(group.getAttribute('aria-labelledby'))?.textContent ?? group.getAttribute('aria-label'));
  await openPalette();
  await until(() => groups().join() === 'Recent locations,Views', 'the places seen and the views before a letter', 5000);
  for (const [text, group, offer] of [
    ['main', 'Functions', 'main'], ['.text', 'Sections', '.text'], ['north', 'Strings', 'north'], ['cross-ref', 'Views', 'Xrefs'], ['snapshot', 'Commands', 'Snapshot this project'],
    ['0x401020', 'Go to', '0x401020'], ['>pdf', 'Run in the terminal', 'pdf'], ['?entropy', 'Rizin commands', ''],
  ]) {
    type(field(), text);
    await until(() => groups()[0] === group && chosen()?.startsWith(offer), text + ' among the ' + group, 20000);
  }
  type(field(), 'no_such_name');
  await until(() => groups().join() === 'Go to,Everything in this project', 'only the ways to look further');
  stroke(field(), 'Enter');
  await until(() => find('[role=search] [role=alert]')?.textContent.includes('no_such_name'), 'the reason');
  expect(searching() && field().value === 'no_such_name' && address() === '0x401106', 'the search went away');
  type(field(), 'no_such_nam');
  await until(() => !find('[role=search] [role=alert]'), 'no reason for another name');
  await dismiss();
  await go('entry0');
  type(await openPalette(), 'main');
  await until(() => groups()[0] === 'Functions' && groups().includes('Recent locations'), 'the function before the places visited', 20000);
  expect(!groups().includes('Commands'), 'places stand among the commands');
  await dismiss();
});

check('the search leads to each setting', async () => {
  await workspace('tables', await fixture('tables'));
  for (const [text, page, name] of [['addresses in the', 'General', 'Addresses in the listing'], ['analysis depth', 'Analysis', 'Analysis depth'], ['storage limit', 'Storage', 'Storage limit (MiB)']]) {
    type(await openPalette(), text);
    await until(() => chosen()?.startsWith(name + 'Settings, ' + page), name + ' among the offers', 10000);
    stroke(field(), 'Enter');
    const dialog = await until(() => find('[role=dialog]'), 'the settings');
    const at = () => document.activeElement.closest('fieldset')?.querySelector('legend').textContent ?? document.activeElement.labels?.[0]?.textContent;
    await until(() => at() === name, 'the focus on ' + name, 5000);
    expect(dialog.querySelector('[role=tab][aria-selected=true]').textContent === page, 'another page of the settings');
    dialog.querySelector('[aria-label=Close]').click();
    await until(() => !find('[role=dialog]'), 'no dialog');
  }
});

check('the search works while a file opens, and gives the keyboard back', async () => {
  const first = await workspace('tables', await fixture('tables'));
  await view('Disasm');
  const rows = await until(() => find('main [role=grid]'), 'a listing');
  rows.focus();
  await openPalette();
  shortcut('k', 'KeyK');
  await until(() => !searching() && document.activeElement === rows, 'the listing with the focus');
  await openPalette();
  await add('second', await fixture('tables'));
  const engine = workers.at(-1);
  await until(() => active('second') && engine !== first, 'the second file');
  engine.hold('open');
  expect(!searching(), 'the search is open for the next file');
  shortcut('s', 'KeyS');
  await until(() => says('The file is still opening.'), 'why nothing is saved');
  type(await openPalette(), 'strings');
  await until(() => chosen()?.startsWith('Strings'), 'the view');
  type(field(), 'about nothing');
  await until(() => offers().length === 2 && offers().every(row => row.textContent.includes('The file is still opening.')), 'the reason');
  type(field(), 'main');
  stroke(field(), 'Enter');
  await until(() => engine.held, 'a file that is opening');
  expect(searching() && !address(), 'the search did not wait');
  engine.release();
  await until(() => !searching() && address() === '0x401106', 'the function in the file that opened');
  await settled(engine);
  find('[aria-label="Close second"]').click();
  await until(() => active('tables') && address(), 'the first file');
});

check('the row of a function that opens comes into view', async () => {
  const engine = await workspace('chain', callChain(400));
  await view('Disasm');
  const list = find('[aria-label="Function list"]').parentElement;
  const visible = name => {
    const row = functions().find(node => node.dataset.functionName === name)?.getBoundingClientRect();
    const { top, bottom } = list.getBoundingClientRect();
    return !!row && row.top >= top - 1 && row.bottom <= bottom + 1;
  };
  const name = i => 'fcn.' + (0x401000 + i * 16).toString(16).padStart(8, '0');
  expect(!visible(name(300)), 'the whole list is on screen');
  await go(name(300));
  await until(() => visible(name(300)) && visible(name(298)) && visible(name(302)), 'the row with its neighbours');
  list.scrollTop = 0;
  await until(() => visible(name(2)), 'the start of the list');
  await step('ArrowDown');
  await pause(100);
  expect(visible(name(2)), 'a step in the function moved the list');
  let by = 0;
  const hand = setInterval(() => { by = 20 - by; list.scrollTop = by; }, 100);
  await go(name(200));
  await until(() => address() === '0x' + (0x401000 + 200 * 16).toString(16), 'another function');
  await pause(300);
  clearInterval(hand);
  expect(list.scrollTop <= 20, 'the list moved while it was scrolled');
  await pause(1100);
  type(find('[aria-label="Search functions"]'), '00401020');
  await until(() => functions().length === 1, 'the filter');
  await pause(1100);
  await go(name(350));
  await until(() => address() === '0x' + (0x401000 + 350 * 16).toString(16), 'a function without a row');
  type(find('[aria-label="Search functions"]'), '');
  await until(() => visible(name(350)), 'its row after the filter');
  await settled(engine);
});

check('the function list has its rows in the frame that scrolls', async () => {
  await workspace('chain', callChain(400));
  await view('Disasm');
  const list = find('[aria-label="Function list"]').parentElement;
  const { height } = functions()[0].getBoundingClientRect();
  const frame = () => new Promise(requestAnimationFrame);
  for (const row of [200, 30, 399, 0]) {
    list.scrollTop = row * height;
    await frame();
    const box = list.getBoundingClientRect();
    const shown = functions().map(node => node.getBoundingClientRect()).filter(({ top, bottom }) => bottom > box.top && top < box.bottom);
    const [first, last] = [Math.min(...shown.map(({ top }) => top)), Math.max(...shown.map(({ bottom }) => bottom))];
    expect(first <= box.top + 1 && last >= box.bottom - 1, `row ${row}: the list is drawn from ${first} to ${last} of ${box.top} to ${box.bottom}`);
  }
});

check('open files with the same name have a number', async () => {
  await workspace('tables', await fixture('tables'));
  await add('tables', await fixture('tables'));
  await until(() => active('tables (2)') && address(), 'the second one');
  expect(find('[aria-label="Close tables (2)"]') && find('[aria-label="Close tables"]'), 'both close with the same name');
  find('[aria-label="Close tables (2)"]').click();
  await until(() => active('tables'), 'the first one again');
  await until(() => document.activeElement?.title.split('\n')[0] === 'tables', 'the focus on its tab');
});

// cmd and ` switch mac windows.
const toggleDrawer = () => stroke(document.activeElement, '`', { ctrlKey: true, code: 'Backquote' });
const splitter = name => find(`[role=separator][aria-label="${name}"]`);
const now = name => Number(splitter(name).getAttribute('aria-valuenow'));
const most = name => Number(splitter(name).getAttribute('aria-valuemax'));
const wide = node => Math.round(node.getBoundingClientRect().width);

check('docks and drawer end where the view needs its room', async () => {
  await workspace('tables', await fixture('tables'));
  await view('Disasm');
  const lists = { 'Resize function list': () => wide(find('#functions')), 'Resize inspector': () => wide(find('#inspector')) };
  for (const [name, size] of Object.entries(lists)) {
    press('End', splitter(name));
    await until(() => now(name) === most(name) && now(name) === size(), name + ' at its end', 5000);
  }
  expect(wide(find('main')) >= 360, 'the view has only ' + wide(find('main')) + ' px');
  press('End', splitter('Resize function list'));
  await pause(100);
  expect(now('Resize function list') === wide(find('#functions')), 'the line says ' + now('Resize function list') + ' for ' + wide(find('#functions')));
  toggleDrawer();
  await until(() => splitter('Resize terminal drawer'), 'the drawer');
  press('End', splitter('Resize terminal drawer'));
  const high = () => Math.round(find('[aria-label="Terminal drawer"]').getBoundingClientRect().height);
  await until(() => now('Resize terminal drawer') === high() && most('Resize terminal drawer') === high(), 'the drawer at its end', 5000);
  const left = find('main').getBoundingClientRect().height;
  expect(left >= high() / 4, `the drawer of ${high()} px leaves ${left} px for the view`);
  press('ArrowDown', splitter('Resize terminal drawer'));
  const before = high();
  await until(() => high() < before, 'a lower drawer with the first key');
  toggleDrawer();
  await runCommand('Reset layout');
  await until(() => now('Resize function list') === 272, 'the usual widths');
});

check('a blocked command says why, for the keyboard as well', async () => {
  await workspace('tables', await fixture('tables'));
  const item = await menuItem('Undo byte edit');
  expect(item.getAttribute('aria-disabled') === 'true', 'it can be used');
  item.focus();
  await until(() => says('There is no byte edit to undo.'), 'the reason on the screen');
  press('ArrowDown', item);
  press('ArrowDown');
  await until(() => !says('There is no byte edit to undo.'), 'no reason for the next one');
  await dismiss();
  type(await openPalette(), 'undo byte');
  await until(() => chosen()?.includes('There is no byte edit to undo.'), 'the reason in the search');
  await dismiss();
});

check('shortcuts follow the letters of the keyboard', async () => {
  await workspace('tables', await fixture('tables'));
  const pressed = (key, code, more) => {
    const event = new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...more });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const dialog = () => find('[role=dialog]');
  // on a german keyboard this key types a dash, so it zooms out.
  expect(!pressed('-', 'Slash', mod) && !dialog(), 'the browser lost its zoom');
  expect(pressed('/', 'Digit7', { ...mod, shiftKey: true }), 'the slash with shift does nothing');
  await until(() => says('Keyboard shortcuts'), 'the shortcuts');
  const shown = () => find('[role=tablist][aria-label=Views] [aria-selected=true]')?.textContent;
  const before = shown();
  pressed('3', 'Digit3', { altKey: true });
  await pause(50);
  expect(shown() === before, 'the view changed behind the dialog');
  await dismiss();
  pressed('л', 'KeyK', mod);
  await until(searching, 'the search on a russian keyboard');
  await dismiss();
  await view('Disasm');
  const rows = await until(() => find('main [data-offset]') && find('main [role=grid]'), 'a listing');
  rows.focus();
  press('x', rows, { code: 'KeyX' });
  await until(() => shown() === 'Xrefs', 'the references');
  await view('Disasm');
  (await until(() => find('main [data-offset]') && find('main [role=grid]'), 'the listing')).focus();
  press('Ч', document.activeElement, { code: 'KeyX', shiftKey: true });
  press('ч', document.activeElement, { code: 'KeyX' });
  await until(() => shown() === 'Xrefs', 'the references on a russian keyboard');
});

const marks = () => find('section[aria-label="Bookmarks and notes"]');
const markRows = () => [...marks().querySelectorAll('[data-open]')];
const names = () => markRows().map(row => row.title).join();
const fold = open => { const head = marks().querySelector('[aria-expanded]'); if (head.getAttribute('aria-expanded') !== String(open)) head.click(); };
async function bookmark(place, name) {
  await go(place);
  window.prompt = () => name;
  (await until(() => find('[title="Bookmark address"]'), 'the star')).click();
  await until(() => find('[title="Remove bookmark"]'), 'the bookmark ' + name);
  window.prompt = () => null;
}

check('bookmarks and notes stand below the function list', async () => {
  const engine = await workspace('marks', await fixture('tables'));
  expect(!markRows().length && !marks().querySelector('textarea'), 'the part is open by itself');
  fold(true);
  await until(() => says('No address has a bookmark yet.') && !marks().querySelector('textarea').disabled, 'an empty list');
  await bookmark('0x402010', 'key table');
  await bookmark('main', 'start here');
  await until(() => names() === 'start here,key table', 'both by their address');
  expect(markRows()[0].getAttribute('aria-current') === 'true', 'the one on screen is not marked');
  markRows()[1].click();
  await until(() => address() === '0x402010', 'the place of a bookmark');
  expect(markRows().filter(row => row.tabIndex === 0).length === 1, 'every row is a stop');
  markRows()[0].focus();
  press('ArrowDown');
  expect(document.activeElement === markRows()[1], 'the arrow key does not move');
  // a mark that reverses text direction stays visible.
  window.prompt = () => 'sum\u202egnp.exe';
  press('n', document.activeElement, { code: 'KeyN' });
  const turned = String.raw`sum\u202egnp.exe`;
  await until(() => markRows()[1]?.textContent.endsWith(turned), 'the mark in the list');
  expect((await menuItem('sum\u202egnp.exe')).textContent.includes(turned), 'the menu hides the mark');
  stroke(document.activeElement, 'Escape');
  markRows()[1].focus();
  window.prompt = () => 'palette';
  press('n', document.activeElement, { code: 'KeyN' });
  await until(() => names() === 'start here,palette', 'the new name in its place');
  window.prompt = () => null;
  markRows()[1].focus();
  press('Delete');
  await until(() => names() === 'start here' && document.activeElement === markRows()[0], 'the next row with the focus');
  (await until(() => button('Undo'), 'the way back')).click();
  await until(() => names() === 'start here,palette', 'the bookmark again');
  type(marks().querySelector('textarea'), 'look at the palette');
  await until(async () => (await project('marks')).notes === 'look at the palette', 'the notes in the project');
  await runCommand('Project history');
  await until(() => find('[role=dialog] textarea')?.value === 'look at the palette', 'the same notes in the history');
  type(find('[role=dialog] textarea'), 'done');
  await dismiss();
  await until(() => marks().querySelector('textarea').value === 'done', 'the notes changed in the history');
  fold(false);
  await until(() => !marks().querySelector('textarea'), 'the part closed');
  await settled(engine);
});

check('two bookmarks with one name are two rows of the search', async () => {
  await workspace('twins', await fixture('tables'));
  for (const place of ['0x402010', 'main']) await bookmark(place, 'twin');
  type(await openPalette(), 'twin');
  const twins = () => offers().filter(row => row.dataset.value.startsWith('Bookmarks-'));
  await until(() => twins().length === 2, 'both among the bookmarks');
  expect(twins()[0].textContent !== twins()[1].textContent, 'nothing tells them apart: ' + twins()[0].textContent);
  const at = () => offers().findIndex(row => row.getAttribute('aria-selected') === 'true');
  const seen = [at()];
  while (seen.length < offers().length) {
    press('ArrowDown');
    await until(() => at() !== seen.at(-1), 'the row after ' + seen);
    seen.push(at());
  }
  expect(seen.join() === offers().map((_, i) => i).join(), 'the arrow key went through ' + seen);
  await dismiss();
});

const second = () => find('section[aria-label="Second pane"]');
const listing = root => root?.querySelector('[data-offset]') && root.querySelector('[role=grid]');
const row = (root, at) => root.querySelector('[data-offset="' + BigInt(at) + '"]');
const inspected = () => /0x[0-9a-f]+/.exec(inspector()?.textContent)?.[0];

check('keys, menus and the inspector follow the pane with the keyboard', async () => {
  const engine = await workspace('debug-pie', await fixture('debug-pie'));
  await go('dbg.main');
  await view('Disasm');
  const main = await until(() => find('main') && listing(find('main')) && row(find('main'), '0x119e') && find('main'), 'the listing of main');
  row(main, '0x119e').click();
  await until(() => address() === '0x119e', 'the call');
  listing(main).focus();
  press('Enter', listing(main), mod);
  await until(() => second() && listing(second()) && row(second(), '0x1139'), 'the called function beside it');
  expect(!inspector(), 'the inspector takes the room of the second pane');
  find('[aria-label="Show inspector"]').click();
  await until(() => inspected() === '0x119e', 'the call in the inspector');
  listing(second()).focus();
  await until(() => inspected() === '0x1139', 'the address of the second pane', 5000);
  press('ArrowDown', listing(second()));
  await until(() => inspected() === '0x113a', 'its next row');
  expect(address() === '0x119e', 'the main view went to ' + address());
  press(';', listing(second()), { code: 'Semicolon' });
  const words = await until(() => second().querySelector('[aria-label="Instruction comment"]'), 'the comment field of the second pane');
  type(words, 'beside');
  press('Enter', words);
  await until(() => part('Comment').includes('beside'), 'the comment at the row of the second pane');
  await until(() => second().contains(document.activeElement), 'the keyboard in the second pane again');
  fold(true);
  window.prompt = () => 'beside';
  (await menuItem('Bookmark address')).click();
  await until(() => names() === 'beside' && markRows()[0].textContent.includes('113a'), 'the bookmark at that row');
  window.prompt = () => null;
  fold(false);
  listing(main).focus();
  await until(() => inspected() === '0x119e', 'the main view again');

  press('End', splitter('Resize second pane'));
  await until(() => second().querySelector('[title="Back in this pane"]'), 'the steps of a wide head');
  press('Home', splitter('Resize second pane'));
  const more = await until(() => second().querySelector('[title="More for this pane"]'), 'the button for the rest');
  const end = second().getBoundingClientRect().right;
  expect([...second().querySelectorAll('h2, [title="More for this pane"], [aria-label="Close pane"]')].every(node => node.getBoundingClientRect().right <= end), 'the head is cut');
  point('pointerdown', more);
  await until(() => inMenu('Follow address') && inMenu('Back in this pane'), 'the rest in the menu');
  press('Escape');
  press('Enter', splitter('Resize second pane'));
  await until(() => second().querySelector('[title="Back in this pane"]'), 'the whole head again');

  listing(second()).focus();
  press('d', listing(second()), { code: 'KeyD' });
  await until(() => find('[aria-label="Second pane"][data-beside=decompiler]'), 'the other way to read the code');
  await until(() => second().contains(document.activeElement), 'the keyboard in the pane that changed');
  find('[aria-label="Close pane"]').focus();
  find('[aria-label="Close pane"]').click();
  await until(() => !second() && find('main').contains(document.activeElement), 'the keyboard in the main view');
  await settled(engine);
});

// only the mouse pointer can be captured. firefox numbers it 0.
const mouse = /firefox/i.test(navigator.userAgent) ? 0 : 1;
const point = (type, node, more = {}) => {
  const { left, top, width, height } = node.getBoundingClientRect();
  const Kind = type === 'click' && !window.chrome ? MouseEvent : PointerEvent;
  return node.dispatchEvent(new Kind(type, {
    bubbles: true, cancelable: true, isPrimary: true, pointerId: mouse, pointerType: 'mouse', button: 0, detail: type === 'click' ? 1 : 0,
    clientX: left + width / 2, clientY: top + height / 2, ...more,
  }));
};
const inMenu = name => all('[data-menu] > [role^=menuitem]').find(node => node.dataset.label === name.toLowerCase());
const menus = () => all('[data-menu]').map(node => node.getAttribute('aria-label')).join(' > ');
const title = name => [...find('[role=menubar]').children].find(node => node.textContent === name);

check('the menus work with a mouse, with keys and with a finger', async () => {
  await workspace('tables', await fixture('tables'));
  await go('main');
  await view('Disasm');
  const rows = await until(() => listing(find('main')), 'a listing');
  rows.focus();

  point('pointerdown', title('Go'));
  await until(() => menus() === 'Go', 'the menu under the mouse');
  expect(!all('[data-menu] [role^=menuitem]').includes(document.activeElement), 'the mouse marks an item nobody pointed at');
  point('pointerover', title('View'), { buttons: 1 });
  await until(() => menus() === 'View', 'the menu beside it');
  point('pointermove', inMenu('Rows and controls'), { buttons: 1 });
  await until(() => menus() === 'View > Rows and controls', 'the group under the mouse');
  point('pointermove', inMenu('Compact'), { buttons: 1 });
  point('pointerup', inMenu('Compact'));
  await until(() => !menus() && document.documentElement.dataset.density === 'compact', 'compact rows');
  expect(document.activeElement === rows, 'the listing has not got the keyboard back');

  title('File').focus();
  press('ArrowRight', title('File'));
  press('ArrowRight');
  expect(document.activeElement === title('View'), 'the keys do not move in the bar');
  press('ArrowDown');
  await until(() => menus() === 'View' && document.activeElement === inMenu('Disasm'), 'the first item');
  press('r');
  await until(() => document.activeElement === inMenu('Rows and controls'), 'the item with this letter');
  press('ArrowRight');
  await until(() => document.activeElement === inMenu('Compact'), 'the first item of the group');
  press('ArrowLeft');
  await until(() => menus() === 'View' && document.activeElement === inMenu('Rows and controls'), 'the group again');
  press('Enter');
  await until(() => document.activeElement === inMenu('Compact'), 'the group by the enter key');
  press('End');
  press('ArrowUp');
  press('Enter');
  await until(() => !menus() && document.documentElement.dataset.density !== 'compact', 'the usual rows');
  title('Go').focus();
  press('ArrowUp');
  await until(() => document.activeElement === inMenu('Search workspace'), 'the last item');
  press('ArrowRight');
  await until(() => menus() === 'Analysis' && document.activeElement === inMenu('Run analysis'), 'the next menu');
  press('Escape');
  await until(() => !menus() && document.activeElement === title('Analysis'), 'its place in the bar');

  point('pointerdown', title('Help'), { pointerType: 'touch' });
  expect(!menus(), 'the menu opens before the finger is lifted');
  point('pointerup', title('Help'), { pointerType: 'touch' });
  point('click', title('Help'), { pointerType: 'touch' });
  await until(() => menus() === 'Help', 'the menu after a tap', 3000);
  point('pointerdown', find('main'), { pointerType: 'touch' });
  await until(() => !menus(), 'a closed menu');

  rows.focus();
  const at = row(find('main'), address()) ?? find('main [data-offset]');
  at.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 0, clientY: 0 }));
  if (menus()) { press('Escape'); await until(() => !menus() && document.activeElement === rows, 'the listing after its menu'); }
});

check('the help menu leads to the keys, the formats, the report and the licences', async () => {
  await workspace('tiny');
  const title = () => find('[role=dialog] h2')?.textContent;
  for (const name of ['Keyboard shortcuts', 'Formats and processors', 'Report a problem']) {
    (await menuItem(name)).click();
    await until(() => title() === name, name);
    if (name.startsWith('Formats')) {
      type(find('[aria-label="Search formats and processors"]'), 'sparc');
      await until(() => find('[role=dialog] [role=status]').textContent.includes('1 processor'), 'the processor that was searched');
    }
    await dismiss();
  }
  const { open } = window;
  const opened = [];
  // without a window the text is saved, and that dialog takes the keyboard.
  window.open = address => { opened.push(address); return window; };
  (await menuItem('Licenses')).click();
  window.open = open;
  expect(opened.join() === 'licenses.txt', 'the licences open ' + opened);
});

// firefox has no pointer to capture for a synthetic event.
const capture = Element.prototype.setPointerCapture;
Element.prototype.setPointerCapture = function (id) {
  if (window.chrome || id !== mouse) capture.call(this, id);
};
const cursorOf = () => Number(find('[aria-label="Place in the file"]').getAttribute('aria-valuenow'));

check('the band leads into the file, and every view moves it', async () => {
  const engine = await workspace('tables', await fixture('tables'));
  await go('main');
  await view('Disasm');
  const band = find('[aria-label="Place in the file"]');
  const size = Number(band.getAttribute('aria-valuemax')) + 1;
  await until(() => cursorOf() === 0x1106 || cursorOf() > 0x1000, 'the place of main');
  const from = cursorOf();
  await until(() => ['main', '.text'].every(name => band.getAttribute('aria-valuetext').includes(name)), 'the section and the function of the place');
  // a disk file's bytes come from a worker. without them each kind has one shade.
  const shades = () => {
    const canvas = band.querySelector('canvas');
    const { data } = canvas.getContext('2d').getImageData(0, 4, canvas.width, 1);
    return new Set(new Uint32Array(data.buffer)).size;
  };
  await until(() => shades() > 20, 'the density of the bytes', 20000);
  await step('ArrowDown');
  await until(() => cursorOf() > from && cursorOf() < from + 16, 'the next instruction');

  const { left, width, top } = band.getBoundingClientRect();
  // whole pixels, older browsers truncate.
  const over = offset => ({ clientX: Math.ceil(left + (offset + 0.5) / size * width), clientY: top + 20 });
  const said = () => band.querySelector('[data-words]')?.textContent ?? '';
  point('pointermove', band, over(0x2010));
  await until(() => said().includes('.rodata') && said().includes('0x40201'), 'the words of the place', 3000);
  const still = address();
  point('pointerdown', band, over(0x2010));
  await pause(100);
  point('pointermove', band, over(0x1120));
  await pause(300);
  expect(address() === still, 'the view moves before the button is let go');
  point('pointerup', band, over(0x1120));
  await until(() => Math.abs(cursorOf() - 0x1120) <= size / width + 16, 'the place where it was let go');

  band.focus();
  press('Home', band);
  await until(() => cursorOf() === 0, 'the start of the file');
  press('End', band);
  await until(() => cursorOf() === size - 1, 'the last byte');
  const range = () => band.textContent.match(/0x[0-9a-f]+ to 0x[0-9a-f]+/)?.[0];
  expect(!range(), 'it starts with a part of the file');
  band.dispatchEvent(new WheelEvent('wheel', { deltaY: -600, bubbles: true, cancelable: true, ...over(0x1100) }));
  await until(range, 'a part of the file after the wheel');
  const part = range();
  await add('second', await fixture('tables'));
  await until(() => active('second') && address(), 'another file');
  expect(!range(), 'it shows the part of the first file');
  tab('tables').click();
  await until(() => active('tables') && range() === part, 'the same part of the first file');
  band.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  await until(() => !range(), 'the whole file again');

  await go('0x402010');
  await until(() => cursorOf() === 0x2010, 'the place of an address');
  await view('Hex');
  const bytes = await until(() => find('[role=grid][aria-label="File bytes"]'), 'the bytes');
  bytes.focus();
  press('ArrowRight', bytes);
  await until(() => cursorOf() === 0x2011, 'the next byte');
  await view('Disasm');
  await settled(engine);
});

check('the state of the engine, its command and its log', async () => {
  const engine = await workspace('tables', await fixture('tables'));
  await go('main');
  await view('Disasm');
  const chip = () => find('[title="What Rizin ran for this view"]');
  await until(chip, 'the command of the view');
  const shown = chip().querySelector('span span + span').textContent;
  point('pointerdown', chip());
  await until(() => menus() === 'Command of this view', 'the menu of the command');
  inMenu('Engine log').click();
  const log = await until(() => find('[role=dialog]')?.textContent.includes('Engine log') && find('[role=dialog]'), 'the log');
  expect(document.activeElement === log.querySelector('[aria-label="Filter commands"]'), 'the filter has not got the keyboard');
  expect(log.textContent.includes(shown), 'the log lacks ' + shown);
  type(document.activeElement, 'no such command');
  await until(() => says('No command fits this filter.'), 'an empty list');
  type(document.activeElement, shown);
  await until(() => log.querySelectorAll('li').length, 'the command');
  log.querySelector('li [title="Run in the terminal"]').click();
  await until(() => !find('[role=dialog]') && find('.xterm-helper-textarea'), 'the terminal');
  await until(() => engine.commands.includes(shown), 'the command in the terminal');
  await settled(engine);
  await view('Disasm');
});

async function inWindow(name, use) {
  const frame = document.createElement('iframe');
  Object.assign(frame.style, { position: 'fixed', left: 0, top: 0, border: 0, zIndex: 999 });
  const size = async (width, height) => {
    Object.assign(frame.style, { width: width + 'px', height: height + 'px' });
    await until(() => frame.contentWindow.innerWidth === width && frame.contentWindow.innerHeight === height, width + ' by ' + height);
    await pause(150);
  };
  frame.src = '/';
  document.body.append(frame);
  const q = selector => frame.contentDocument.querySelector(selector);
  const each = selector => [...frame.contentDocument.querySelectorAll(selector)].filter(node => node.getClientRects().length);
  const press = label => {
    const node = each('button, [role=menuitem], [role=tab]').find(node => (node.getAttribute('aria-label') ?? node.textContent.trim()) === label);
    expect(node, 'no ' + label + ' among ' + each('button').map(node => node.getAttribute('aria-label') ?? node.textContent.trim()).join(', ').slice(0, 400));
    if (node.getAttribute('role') === 'tab') node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    node.click();
  };
  try {
    await size(1100, 700);
    await until(() => q('[aria-label="Search projects"]'), 'the library in another window');
    type(q('[aria-label="Search projects"]'), name);
    (await until(() => savedProject(name, frame.contentDocument), 'the project there')).click();
    await until(() => q('main [data-offset]') && !q('[aria-label="Go to virtual address"]')?.disabled, 'its listing', 180000);
    await use({ size, q, each, press, doc: frame.contentDocument });
  } finally {
    frame.remove();
  }
}

// controls beyond the edge that no scrolling reaches.
const beyond = (each, wide) => each('button, input, select, a, [role=menuitem], [role=tab]').filter(node => {
  const { left, right, width } = node.getBoundingClientRect();
  if (width < 2 || (right <= wide + 1 && left >= -1)) return false;
  for (let box = node.parentElement; box; box = box.parentElement) if (/auto|scroll/.test(getComputedStyle(box).overflowX) && box.scrollWidth > box.clientWidth) return false;
  return true;
}).map(node => (node.getAttribute('aria-label') || node.title || node.textContent).slice(0, 40));

check('a phone shows one part at a time, and nothing is wider than the screen', async () => {
  const engine = await workspace('tables', await fixture('tables'));
  await go('main');
  await settled(engine);
  await until(() => project('tables'), 'the project in the library');
  await inWindow('tables', async ({ size, q, each, press: tap }) => {
    // a pane learns its width when drawn.
    const fits = async (what, wide) => {
      let out;
      await until(() => !(out = beyond(each, wide)).length && q('html').scrollWidth <= wide, '', 3000)
        .catch(() => { throw Error(what + ' at ' + wide + ' px: ' + q('html').scrollWidth + ' px wide, ' + out); });
    };
    const at = () => q('[aria-label="Go to virtual address"]').placeholder;
    const main = () => q('main').getAttribute('aria-label');
    for (const [wide, high] of [[390, 844], [320, 568]]) {
      await size(wide, high);
      const where = ' at ' + wide + ' px';
      const places = await until(() => q('nav[aria-label=Places]'), 'the places' + where);
      expect(places.textContent === 'CodeFunctionsDataTerminalMore', 'the places are ' + places.textContent);
      expect(!q('[role=menubar]') && !q('[role=contentinfo], footer') && !q('aside'), 'parts of the wide page' + where);
      await fits('the listing', wide);

      tap('Functions');
      await until(() => q('aside[aria-label=Functions]'), 'the functions' + where);
      await fits('the functions', wide);
      expect(q('nav [aria-current]').textContent === 'Functions', 'the place is not marked');
      (await until(() => q('[aria-label^="Open function main "]'), 'main in the list' + where)).click();
      await until(() => !q('aside') && at() === '0x401106', 'the function' + where, 10000);
      tap('Functions');
      await until(() => q('aside'), 'the functions again');
      tap('Code');
      await until(() => !q('aside') && main() === 'Disasm', 'the listing again');

      tap('Data');
      await until(() => q('[role=tablist][aria-label=Views]').textContent === 'StringsImportsExportsSectionsFlagsExplorer', 'the tables' + where);
      tap('Strings');
      await until(() => main() === 'Strings', 'the strings');
      await fits('the strings', wide);
      tap('Imports');
      await until(() => main() === 'Imports', 'the imports');
      tap('Code');
      await until(() => main() === 'Disasm', 'the listing');
      tap('Data');
      await until(() => main() === 'Imports', 'the last table of this place');
      tap('More');
      await until(() => main() === 'Xrefs', 'the other views');
      tap('Code');
      await until(() => main() === 'Disasm' && q('main [data-offset]'), 'the code');

      const bar = await until(() => q('[role=toolbar]'), 'the actions of the row');
      expect(bar.querySelectorAll('button').length === 4 && bar.textContent.includes('References') && bar.textContent.includes('Comment'), 'the actions are ' + bar.textContent);
      tap('Show inspector');
      await until(() => q('aside[aria-label=Inspector]'), 'the inspector' + where);
      expect(q('main [data-offset]').getClientRects().length, 'the inspector hides the listing');
      await fits('the inspector', wide);
      tap('Close inspector');
      await until(() => !q('aside'), 'no inspector');
      tap('Status');
      const sheet = await until(() => q('[role=dialog]'), 'the state' + where);
      for (const word of ['Address', 'Command', 'read only', 'Bytes', 'Engine']) expect(sheet.textContent.includes(word), 'the state lacks ' + word + ': ' + sheet.textContent);
      await fits('the state', wide);
      tap('Close');
      await until(() => !q('[role=dialog]'), 'no state');

      tap('Main menu');
      await until(() => q('[role=menu]'), 'the menus');
      await fits('the menus', wide);
      tap('View');
      await until(() => each('[role=menuitemradio]').length > 10, 'the views in the menu');
      await fits('a menu', wide);
      tap('Back');
      await until(() => !each('[role=menuitemradio]').length && q('[role=menu]'), 'the menus again');
      tap('Close');
      await until(() => !q('[role=menu]'), 'no menu');

      // a comparison stays in its dialog, there is no second pane.
      tap('Main menu');
      await until(() => q('[role=menu]'), 'the menus for a comparison');
      tap('Analysis');
      await until(() => each('[role=menuitem]').some(node => node.textContent.startsWith('Compare analysis')), 'the menu of the analysis');
      each('[role=menuitem]').find(node => node.textContent.startsWith('Compare analysis')).click();
      const comparison = await until(() => q('[role=dialog]'), 'the comparison' + where);
      await until(() => button('Compare', comparison), 'its form');
      expect(!button('Open in second pane', comparison), 'the comparison offers a second pane' + where);
      fits('the comparison', wide);
      tap('Close');
      await until(() => !q('[role=dialog]'), 'no comparison');
      tap('Search');
      const box = await until(() => q('[aria-label="Go to virtual address"][aria-expanded=true]'), 'the search');
      type(box, 'entry0');
      await until(() => each('[role=search] [role=option]').some(node => node.textContent.startsWith('entry0')), 'the function in the search');
      await fits('the search', wide);
      stroke(box, 'Enter');
      await until(() => at() === '0x401020', 'the entry point');
      tap('Previous address');
      await until(() => at() === '0x401106', 'the way back');
    }

    await size(640, 400);
    await until(() => !q('nav[aria-label=Places]') && q('[role=tablist][aria-label=Views]').children.length > 12, 'all views in the tabs');
    await fits('a low screen', 640);
    tap('Show function list');
    await until(() => q('aside[aria-label=Functions]'), 'the functions on a low screen');
    await fits('its functions', 640);
    tap('Hide function list');
    await until(() => !q('aside'), 'no functions');
    tap('More for this row');
    await until(() => each('[role=menuitem]').some(node => node.textContent.startsWith('References')), 'the actions of the row on a low screen');
    tap('Close');

    for (const [wide, high] of [[740, 360], [844, 390]]) {
      await size(wide, high);
      const where = ' at ' + wide + ' px';
      await until(() => q('footer[aria-label=Status]') && q('button[aria-label="Main menu"]') && !q('nav[aria-label=Places]'), 'the wide page' + where);
      expect(!q('[aria-label="Place in the file"]').getClientRects().length, 'the band takes the height' + where);
      await fits('the page', wide);
      tap('Show function list');
      await until(() => q('aside[aria-label=Functions]'), 'the functions' + where);
      // webkit has no :focus in an inactive frame.
      await until(() => q('#functions').contains(q('html').ownerDocument.activeElement), 'the keyboard in the list' + where, 5000);
      await fits('the list', wide);
      q('[aria-label^="Open function entry0 "]').click();
      await until(() => !q('aside') && at() === '0x401020', 'the function' + where);
      tap('Show inspector');
      await until(() => q('aside[aria-label=Inspector]'), 'the inspector' + where);
      await fits('the inspector', wide);
      q('main [data-offset="' + 0x401022 + '"]').click();
      await until(() => at() === '0x401022' && q('aside[aria-label=Inspector]').textContent.includes('0x401022'), 'the inspector follows beside the listing' + where);
      tap('Hide inspector');
      await until(() => !q('aside'), 'no inspector' + where);
      tap('Main menu');
      await until(() => each('[role=menuitem]').some(node => node.textContent === 'File'), 'the menus' + where);
      await fits('the menus', wide);
      stroke(q('[role=menu]'), 'Escape');
    }
  });
});

check('without room the lists lie over the view, and the lines above and below it stay whole', async () => {
  const engine = await workspace('tables', await fixture('tables'));
  await go('main');
  await settled(engine);
  await until(() => project('tables'), 'the project in the library');
  await inWindow('tables', async ({ size, q, each, press: tap, doc }) => {
    const at = () => q('[aria-label="Go to virtual address"]').placeholder;
    const box = selector => q(selector).getBoundingClientRect();
    const listing = () => q('main [role=grid]');
    const free = node => { const { left, top, width, height } = node.getBoundingClientRect(); return node.contains(doc.elementFromPoint(left + width / 2, top + height / 2)); };
    for (const wide of [1000, 800]) {
      await size(wide, 700);
      const where = ' at ' + wide + ' px';
      const beside = wide >= 900;
      await until(() => !!q('#functions') === beside, 'the function list ' + (beside ? 'beside' : 'away from') + ' the view' + where);
      expect(!q('#inspector'), 'the inspector came by itself' + where);
      const out = beyond(each, wide);
      expect(!out.length && q('html').scrollWidth <= wide, 'beyond the edge' + where + ': ' + out);
      expect(box('[aria-label="Place in the file"]').width > wide - 40, 'the band is not whole' + where);
      const place = q('nav[aria-label=Location]');
      expect(place.textContent.includes('.text') && place.textContent.includes('main') && place.scrollWidth <= place.clientWidth + 1, 'the place is ' + place.textContent + where);
      await until(() => ['read only', 'saved', 'Ready'].every(word => q('footer').textContent.includes(word)), 'the state' + where, () => ', but ' + q('footer').textContent);
      const command = () => !!(q('[aria-label="Command of this view"]') ?? q('[title="What Rizin ran for this view"]'))?.getClientRects().length;
      await until(() => command() === beside, 'the command of the view ' + (beside ? 'below' : 'away from') + ' it' + where, () => ', but ' + q('footer').textContent);

      const before = box('main').width;
      tap('Show inspector');
      await until(() => q('aside[aria-label=Inspector]'), 'the inspector' + where);
      expect(box('main').width === before && box('#inspector').left < box('main').right, 'the inspector takes room from the view' + where);
      q('main [data-offset="' + 0x401107 + '"]').click();
      await until(() => at() === '0x401107' && q('aside[aria-label=Inspector]').textContent.includes('0x401107'), 'the inspector follows' + where);
      expect(free(q('main [data-offset="' + 0x401107 + '"] [role=gridcell]') ?? listing()), 'the inspector hides the row' + where);
      tap('Hide inspector');
      await until(() => !q('#inspector'), 'no inspector' + where);

      if (beside) continue;
      listing().focus();
      stroke(listing(), 'b', { ...mod, code: 'KeyB' });
      await until(() => q('#functions')?.contains(doc.activeElement), 'the list with the keyboard' + where);
      expect(box('main').width === before, 'the list takes room from the view' + where);
      stroke(doc.activeElement, 'Escape');
      await until(() => !q('#functions') && doc.activeElement === listing(), 'the listing with the keyboard again' + where);
      tap('Show function list');
      await until(() => q('#functions')?.contains(doc.activeElement), 'the list again' + where);
      q('[aria-label="Go to virtual address"]').focus();
      await until(() => !q('#functions'), 'the list closes when it is left' + where);
      stroke(q('[aria-label="Go to virtual address"]'), 'Escape');
    }
  });
});

check('two panes on top of each other leave the inspector its place', async () => {
  await workspace('upright', await fixture('tables'));
  await inWindow('upright', async ({ size, q, each, press }) => {
    const beside = () => q('section[aria-label="Second pane"]').getBoundingClientRect().top < 400;
    await size(1290, 1700);
    press('Second pane');
    (await until(() => each('[data-menu] [role^=menuitem]').find(node => node.dataset.label === 'hex'), 'the hex view in the menu')).click();
    await until(() => q('section[aria-label="Second pane"]') && !beside(), 'a pane below');
    await until(() => q('aside[aria-label=Inspector]'), 'the inspector');
    await size(1290, 800);
    await until(() => beside() && !q('aside[aria-label=Inspector]'), 'room for two panes in a row');
  });
});

check('a finished analysis leaves the place in the status line its room', async () => {
  await workspace('answer.class', await fixture('answer.class'));
  await until(() => project('answer.class'), 'the project');
  // open twice, one window's analysis conflicts in the other.
  await home();
  await inWindow('answer.class', async ({ size, q, each, press }) => {
    press('Hex');
    await size(1280, 700);
    press('Analysis');
    (await until(() => each('[data-menu] [role^=menuitem]').find(node => node.textContent.startsWith('Run analysis')), 'the analysis in the menu')).click();
    await until(() => q('[role=dialog] [type=submit]:not(:disabled)'), 'the form');
    q('[role=dialog] [type=submit]').click();
    const said = () => each('footer [aria-live]').find(node => /^Analysis complete\. .+ Took /.test(node.textContent));
    await until(said, 'the text of the analysis', 60000);
    for (const wide of [1280, 1024]) {
      await size(wide, 700);
      const place = await until(() => q('nav[aria-label=Location]')?.textContent && q('nav[aria-label=Location]'), 'the place');
      expect(said(), 'the text of the analysis is gone at ' + wide + ' px');
      const cut = [place, ...place.querySelectorAll('*')].filter(node => node.scrollWidth > node.clientWidth + 1 && node.clientWidth);
      expect(!cut.length, 'cut at ' + wide + ' px: ' + cut.map(node => `${node.textContent} ${node.clientWidth} of ${node.scrollWidth}`).join(', '));
      // a name short by a fraction of a pixel gets an ellipsis.
      const words = place.ownerDocument.createRange();
      const short = [...place.children].map(node => (words.selectNodeContents(node), [node.textContent, node.getBoundingClientRect().width, words.getBoundingClientRect().width])).filter(([, has, needs]) => has < needs - 0.02);
      expect(!short.length, 'too narrow at ' + wide + ' px: ' + short.map(([name, has, needs]) => `${name} ${has.toFixed(3)} of ${needs.toFixed(3)}`).join(', '));
    }
  });
});

check('the files beside the program have their commands in one line from 1024 px on', async () => {
  await workspace('tables', await fixture('tables'));
  await view('Explorer');
  give(await until(() => find('[aria-label="Add files"]'), 'the files'), 'pfn start "[4]cx1 magic class"\n', 'my formats');
  await until(() => find('[aria-label="Files of this project"]').innerText.includes('my formats'), 'the attached file');
  await view('Disasm');
  await home();
  await inWindow('tables', async ({ size, q, each, doc }) => {
    await openView('Explorer', doc);
    const bar = () => q('[aria-label="Files of this project"] > div');
    await until(bar, 'the files in another window');
    if (bar().querySelector('[aria-expanded=false]')) bar().querySelector('[aria-expanded=false]').click();
    await until(() => bar().querySelectorAll('button').length > 1, 'the commands');
    for (const wide of [1280, 1100, 1024]) {
      await size(wide, 800);
      const boxes = [...bar().querySelectorAll('button')].map(node => ({ name: node.textContent, box: node.getBoundingClientRect() }));
      const told = boxes.map(({ name, box }) => `${name} ${Math.round(box.width)} at ${Math.round(box.left)}, ${Math.round(box.top)}`).join('; ');
      await log(`bar at ${wide} px, ${Math.round(bar().clientWidth)} wide: ${told}`);
      expect(boxes.every(({ box }) => box.top < boxes[0].box.bottom && box.height < 40), `two lines at ${wide} px: ${told}`);
      expect(!beyond(each, wide).length, 'beyond the edge: ' + beyond(each, wide));
      expect(boxes[0].box.width > 100, 'no room for the number of files: ' + told);
    }
  });
});

check('what is wrong with the analysis can be read in a narrow window', async () => {
  const engine = await workspace('stale', await fixture('tables'));
  await pane('terminal');
  await unlock();
  await command(engine, 'wx 90 @ main');
  await until(() => says('Project changes pending'), 'pending save', 5000).catch(() => undefined);
  await until(() => !says('Project changes pending'), 'saved project');
  await inWindow('stale', async ({ size, q, each }) => {
    for (const wide of [1280, 1024, 810, 768]) {
      await size(wide, 700);
      const note = await until(() => q('footer section[aria-label=Analysis] p'), 'the note at ' + wide + ' px');
      expect(note.textContent.includes('has been edited'), 'the note is ' + note.textContent);
      const { width } = note.getBoundingClientRect();
      expect(width >= 140, 'the note has ' + Math.round(width) + ' of ' + wide + ' px beside ' + [...q('footer').children].map(part => part.textContent.slice(0, 20) + ' ' + Math.round(part.getBoundingClientRect().width)).join(', '));
      let out;
      await until(() => !(out = beyond(each, wide)).length, '', 3000).catch(() => { throw Error('beyond the edge at ' + wide + ' px: ' + out); });
    }
  });
});

const shown = () => find('[role=tablist][aria-label=Views] [aria-selected=true]')?.textContent.trim();
const terminal = root => root?.querySelector('.xterm-rows')?.textContent.replace(/\u00a0/g, ' ') ?? '';
const drawer = () => find('[aria-label="Terminal drawer"]');

check('the drawer and the terminal view show one session', async () => {
  const engine = await workspace('tables', await fixture('tables'));
  await view('Disasm');
  const rows = await until(() => listing(find('main')), 'a listing');
  rows.focus();
  toggleDrawer();
  await until(() => drawer()?.contains(document.activeElement) && document.activeElement.matches('.xterm-helper-textarea'), 'the drawer with the keyboard');
  await pause(500);
  await command(engine, '?e one session');
  await until(() => terminal(drawer()).includes('one session'), 'the answer in the drawer');
  await view('Terminal');
  await until(() => !drawer() && terminal(find('main')).includes('one session'), 'the same session in the view');
  find('[role=tab][aria-selected=true]').focus();
  toggleDrawer();
  await until(() => find('main').contains(document.activeElement) && document.activeElement.matches('.xterm-helper-textarea'), 'the keyboard in the view');
  await view('Disasm');
  await until(() => terminal(drawer()).includes('one session'), 'the drawer again');
  await add('second', await fixture('tables'));
  await until(() => active('second') && address(), 'another file');
  tab('tables').focus();
  tab('tables').click();
  await until(() => active('tables') && terminal(drawer()).includes('one session'), 'the terminal of the first file');
  await pause(200);
  expect(document.activeElement === tab('tables'), 'the keyboard went from the tab to ' + document.activeElement.outerHTML.slice(0, 80));
  (await until(() => listing(find('main')), 'the listing')).focus();
  toggleDrawer();
  await until(() => !drawer(), 'no drawer');
  expect(find('main').contains(document.activeElement), 'the keyboard is at ' + document.activeElement.outerHTML.slice(0, 80));
  await settled(engine);
});

check('a file opens with the view that was asked for', async () => {
  await workspace('tables', await fixture('tables'));
  await openSettings();
  choose(await until(() => find('#first-view'), 'the setting'), 'hex');
  await dismiss();
  await add('bytes first', await fixture('tables'));
  await entered('bytes first');
  await until(() => shown() === 'Hex', 'the bytes', 10000);
  await openSettings();
  choose(await until(() => find('#first-view'), 'the setting'), 'file');
  await dismiss();
  await add('chosen early', await fixture('tables'));
  await until(() => active('chosen early') && !address(), 'a file that is opening');
  await view('Strings');
  await entered('chosen early');
  await until(() => shown() === 'Strings' && find('main').getAttribute('aria-label') === 'Strings', 'the view that was chosen', 10000);
  for (const name of ['chosen early', 'bytes first']) find(`[aria-label="Close ${name}"]`).click();
  await until(() => all('[aria-label="Open binaries"] button[aria-pressed]').length === 1 && address(), 'one file');
});

check('f6 goes through the parts of the page and back', async () => {
  await workspace('tables', await fixture('tables'));
  await go('main');
  await view('Disasm');
  await until(() => listing(find('main')), 'a listing');
  if (!inspector()) await runCommand('Inspector');
  const where = () => {
    const part = document.activeElement?.closest('[data-pane]');
    return part ? part.getAttribute('aria-label') || part.id || part.tagName : 'nowhere';
  };
  expect(!all('section[aria-label]').some(node => !node.childElementCount), 'an empty part has a name');
  document.activeElement.blur();
  const there = [];
  for (let i = 0; i < 8; i++) {
    const event = new KeyboardEvent('keydown', { key: 'F6', code: 'F6', bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(event);
    if (!event.defaultPrevented) break;
    there.push(where());
    if (there.at(-1) === 'Disasm') expect(document.activeElement === listing(find('main')), 'the keyboard is at ' + document.activeElement.outerHTML.slice(0, 80));
  }
  expect(there.join() === 'HEADER,functions,Disasm,inspector', 'it went to ' + there);
  press('F6', document.activeElement, { shiftKey: true });
  expect(where() === 'Disasm' && document.activeElement === listing(find('main')), 'back in ' + where());
});

check('the view gets the keyboard of a pane that closes', async () => {
  await workspace('tables', await fixture('tables'));
  await view('Disasm');
  for (const [name, inside, key, code] of [
    ['function list', '[aria-label="Search functions"]', 'b', 'KeyB'],
    ['inspector', 'aside[aria-label=Inspector] button', 'i', 'KeyI'],
    ['terminal drawer', 'section[aria-label="Terminal drawer"] .xterm-helper-textarea', '`', 'Backquote'],
    ['terminal drawer', '[aria-label="Close terminal drawer"]'],
  ]) {
    find('[aria-label="Show ' + name + '"]')?.click();
    const control = await until(() => find(inside), name);
    if (name === 'terminal drawer') await until(() => document.activeElement.matches('.xterm-helper-textarea'), 'the terminal');
    control.focus();
    // cmd and ` switch mac windows.
    if (key) press(key, control, { ...key === '`' ? { ctrlKey: true } : mod, code });
    else control.click();
    await until(() => !find(inside), 'no ' + name);
    await until(() => find('main').contains(document.activeElement), 'the keyboard in the view after the ' + name, () => ', but at ' + document.activeElement.outerHTML.slice(0, 80));
  }
  find('[aria-label="Show function list"]').click();
});

check('a question takes the keyboard and gives it back', async () => {
  await workspace('tables', await fixture('tables'));
  await go('main');
  await view('Disasm');
  const rows = await until(() => listing(find('main')), 'a listing');
  rows.focus();
  let asked;
  window.prompt = title => {
    const { activeElement: field } = document;
    asked = { title, value: field.value, whole: field.selectionStart === 0 && field.selectionEnd === field.value.length, inside: !!field.closest('[data-question]') };
    return null;
  };
  press('n', rows, { code: 'KeyN' });
  await until(() => asked && !find('[data-question]'), 'a question that was cancelled');
  window.prompt = () => null;
  expect(asked.inside && asked.whole && asked.value === 'main', 'it began with ' + JSON.stringify(asked));
  await until(() => document.activeElement === rows, 'the listing with the keyboard');
  // destructive actions are not under enter.
  let first;
  const { confirm } = window;
  window.confirm = () => { first = document.activeElement.textContent; return false; };
  await openSettings();
  button('Reset preferences').click();
  await until(() => first && !find('[data-question]'), 'the question of the settings');
  window.confirm = confirm;
  expect(first === 'Cancel', 'the enter key would take ' + first);
  // a disabled control loses focus.
  const reset = button('Reset preferences');
  reset.focus();
  reset.disabled = true;
  press('Tab', document.body, { code: 'Tab' });
  reset.disabled = false;
  expect(document.activeElement === find('[role=dialog]'), 'the tab key leads out of the dialog');
  await dismiss();
  await until(() => document.activeElement === rows, 'the listing again');
});

check('a reset of the preferences also empties the field of the code font', async () => {
  await workspace('tiny');
  await openSettings();
  const field = () => find('#code-font');
  field().focus();
  type(field(), 'Courier New');
  field().blur();
  await until(() => button('Reset preferences') && field().value === 'Courier New' && JSON.parse(localStorage['rzweb-settings']).state.codeFont === 'Courier New', 'the stored font');
  const { confirm } = window;
  window.confirm = () => true;
  button('Reset preferences').click();
  await until(() => !JSON.parse(localStorage['rzweb-settings']).state.codeFont, 'the reset');
  window.confirm = confirm;
  await until(() => field().value === '', 'an empty field, not ' + field().value);
  field().focus();
  field().blur();
  expect(!JSON.parse(localStorage['rzweb-settings']).state.codeFont, 'the old font is back');
  await dismiss();
});

check('settings and keys are found by their words, and one setting goes back alone', async () => {
  await workspace('tiny');
  await openSettings();
  const search = find('[aria-label="Search settings"]');
  type(search, 'addresses in the');
  await until(() => find('[role=dialog] [role=status]')?.textContent === '1 setting', 'one setting, not ' + find('[role=dialog] [role=status]')?.textContent);
  find('[role=dialog] [role=tab][tabindex="0"]').focus();
  await pause(100);
  expect(search.value, 'the way over the tabs clears the search');
  find('[role=dialog] [role=status]').parentElement.querySelector('button').click();
  const box = await until(() => document.activeElement.matches('[type=checkbox]') && document.activeElement, 'the setting with the keyboard');
  expect(!search.value, 'the search still says ' + search.value);
  const before = box.checked;
  const reset = () => all('[role=dialog] button').find(node => /^Reset Addresses in the listing/.test(node.getAttribute('aria-label') ?? ''));
  expect(!reset(), 'a setting as it was at first can be reset');
  box.click();
  (await until(reset, 'the way back')).click();
  await until(() => box.checked === before && !reset(), 'the setting as before');
  type(search, 'nosuchsetting');
  await until(() => says('No setting has these words.'), 'word that there is none');
  await dismiss();
  (await menuItem('Keyboard shortcuts')).click();
  const keys = () => all('[role=dialog] dl > div').length;
  const whole = await until(keys, 'the shortcuts');
  type(find('[aria-label="Search shortcuts"]'), 'rename');
  await until(() => keys() && keys() < whole && all('[role=dialog] dl > div').every(node => /rename/i.test(node.textContent)), 'only what renames');
  expect(find('[role=dialog] h3').textContent === 'Code views', 'the letters are said to belong to ' + find('[role=dialog] h3').textContent);
  await dismiss();
});

check('a question of a slow engine stays with the file it was asked for', async () => {
  const engine = await workspace('asked first');
  await add('looked at then');
  await until(() => active('looked at then') && address(), 'the second file');
  const questions = [];
  window.prompt = title => { questions.push(title); return null; };
  for (const name of ['Comment', 'Rename']) {
    await show('asked first');
    await go('0x401024');
    await settled(engine);
    engine.hold();
    await runCommand(name);
    tab('looked at then').click();
    await until(() => active('looked at then') && address(), 'the second file');
    engine.release();
    await settled(engine);
    await pause(300);
  }
  expect(!questions.length, 'over another file: ' + questions.join(', '));

  await show('asked first');
  await settled(engine);
  engine.hold();
  for (let i = 0; i < 3; i++) await runCommand('Comment');
  engine.release();
  await until(() => questions.length, 'the question');
  await settled(engine);
  await pause(300);
  expect(questions.length === 1, 'someone who tried again is asked ' + questions.length + ' times');
});

check('a file that is dropped on the workbench opens in a tab of its own', async () => {
  await workspace('tiny');
  const drop = name => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([page.tiny], name));
    const event = Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer });
    find('main').dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(drop('dropped here'), 'the browser leaves the page for the file');
  (await until(() => find('[role=dialog]') && button('Analyze', find('[role=dialog]')), 'the ways to open it')).click();
  await until(() => active('dropped here') && address(), 'its tab');
  expect(tab('tiny'), 'the other file is still open');
});

check('a project file and an export of the library are no binaries on the workbench either', async () => {
  await workspace('tiny');
  const saved = readDownloads();
  await openHistory();
  await showExports();
  button('Export project', find('[role=dialog]')).click();
  const single = await saved('tiny.rzwebprj');
  await dismiss();
  await home();
  await until(() => projectRow('tiny'), 'the library');
  await projectChoice('tiny', 'Export');
  const library = await saved('rzweb-projects.zip');
  await workspace('tiny');

  const dropped = (data, name) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([data], name));
    find('main').dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer }));
  };
  const dialog = () => find('[role=dialog]')?.textContent ?? '';
  const asBinary = () => button('Analyze', find('[role=dialog]') ?? document.createElement('i'));
  const asksAbout = async what => {
    await until(() => dialog().includes('is already in the library') || asBinary(), 'an answer to the project file that was ' + what);
    expect(!asBinary(), `the project file that was ${what} is taken as a binary`);
    await dismiss();
  };
  give(find('input[aria-label="Add binary"]'), single, 'TINY.rzwebprj');
  await asksAbout('added');
  dropped(single, 'tiny.RZWEBPRJ');
  await asksAbout('dropped');
  dropped(library, 'Moved.ZIP');
  await until(() => says('1 already in the library') || asBinary(), 'an answer to the export');
  expect(!asBinary(), 'the export is taken as a binary');
  await until(() => !dialog(), 'the end of the import');
  dropped(Uint8Array.of(80, 75, 5, 6, ...new Array(18).fill(0)), 'empty.zip');
  await until(() => dialog().includes('empty.zip') && !dialog().includes('Opening project files'), 'the ways to open it')
    .catch(error => { throw Error(error.message + ', but ' + (dialog() || document.body.innerText.slice(-300))); });
  await dismiss();
});

check('a file that is pasted or dropped into the script editor stays there', async () => {
  await workspace('tiny');
  await view('Scripts');
  const editor = await until(() => find('.cm-content'), 'the editor');
  const files = (text, name) => {
    const data = new DataTransfer();
    data.items.add(new File([text], name));
    return data;
  };
  const clipboardData = files('a picture', 'table.png');
  clipboardData.setData('text/plain', '# the copied words');
  editor.dispatchEvent(Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData }));
  await until(() => editor.textContent.includes('# the copied words'), 'the pasted words');
  const { left, top } = editor.getBoundingClientRect();
  const drop = new MouseEvent('drop', { bubbles: true, cancelable: true, clientX: left + 5, clientY: top + 5 });
  editor.dispatchEvent(Object.assign(drop, { dataTransfer: files('# the dropped script', 'dropped.js') }));
  await until(() => editor.textContent.includes('# the dropped script'), 'the text of the dropped file');
  await pause(300);
  expect(!find('[role=dialog]'), 'it is offered as a binary: ' + find('[role=dialog]')?.textContent.slice(0, 80));
});

check('a private file says so everywhere', async () => {
  await home();
  const box = await until(() => all('input[type=checkbox]').find(node => /private/i.test(node.closest('label')?.textContent ?? node.getAttribute('aria-label') ?? '')), 'the choice for a private file');
  if (!box.checked) box.click();
  const engine = await launch('secret', await fixture('tables'));
  await analyzed(engine);
  expect(find('[aria-label="Open binaries"]').textContent.includes('private'), 'its tab looks like any other');
  expect(find('footer').textContent.includes('private, in memory only'), 'the state is ' + find('footer').textContent);
  for (const name of ['Snapshot this project', 'Project history', 'Compare analysis', 'Open in another way']) {
    expect(await blocked(name) === 'A private tab is never stored.', name + ' says ' + await blocked(name));
  }
  fold(true);
  await until(() => marks().querySelector('textarea') && !marks().querySelector('textarea').disabled, 'notes');
  type(marks().querySelector('textarea'), 'nobody keeps this');
  await pause(300);
  expect(!await project('secret'), 'it is in the library');
  fold(false);
  await home();
  const again = all('input[type=checkbox]').find(node => /private/i.test(node.closest('label')?.textContent ?? node.getAttribute('aria-label') ?? ''));
  if (again?.checked) again.click();
});

check('an engine that stops leaves its file readable about', async () => {
  const engine = await workspace('tables', await fixture('tables'));
  await go('main');
  await view('Disasm');
  engine.dispatchEvent(new ErrorEvent('error', { message: 'stopped by the check' }));
  const failure = await until(() => find('main [role=alert], [role=alert]') && says('Could not open tables') && find('[role=alert]'), 'what happened');
  expect(failure.textContent.includes('Rizin stopped') && button('Retry opening'), 'it says ' + failure.textContent);
  expect(find('[aria-label="Open binaries"]').textContent.includes('stopped'), 'the tab hides it');
  expect(await blocked('Copy address') === 'This file is not open.', 'the menus say ' + await blocked('Copy address'));
  expect(field().disabled, 'the search can be used');
  button('Retry opening').click();
  await entered('tables');
  expect(!find('[aria-label="Open binaries"]').textContent.includes('stopped'), 'the tab still says it');
});

check('notes and notices stay until they are closed', async () => {
  const engine = await workspace('noticed', await fixture('tables'));
  await go('main');
  const note = (id, message) => engine.dispatchEvent(new MessageEvent('message', { data: { event: 'notice', notice: { id, code: id, severity: 'warning', message, detail: 'The rest was read.' } } }));
  const list = () => find('ul[aria-label=Notes]');
  note('one', 'A section ends early.');
  note('two', 'A table has no names.');
  await until(() => list()?.children.length === 2, 'both notes');
  list().querySelector('[aria-label="Close note"]').click();
  await until(() => list().children.length === 1 && says('2 notes'), 'one note, and a way to both');
  list().querySelector('[aria-label="Close note"]').click();
  await until(() => !list(), 'no notes');
  find('[title="Show the closed notes"]').click();
  await until(() => list()?.children.length === 2, 'the notes again');
  for (const close of list().querySelectorAll('[aria-label="Close note"]')) close.click();

  // two show at once and last ten seconds, which a slow machine needs for one.
  const shown = () => all('[data-notice]');
  const { setTimeout: wait } = window;
  window.setTimeout = (run, ms, ...rest) => wait(run, ms === 10000 ? 600000 : ms, ...rest);
  for (const [place, name] of [['0x401106', 'first'], ['0x401107', 'second'], ['0x40110a', 'third']]) {
    await bookmark(place, name);
    find('[title="Remove bookmark"]').click();
    await until(() => shown().at(-1)?.textContent.includes(name), 'the notice about ' + name);
  }
  expect(shown().length === 2 && find('ul[aria-label=Messages]').textContent.includes('1 more'), 'the notices are ' + shown().map(node => node.textContent));
  button('Undo', shown().at(-1)).click();
  await until(() => find('[title="Remove bookmark"]') && !shown().some(node => node.textContent.includes('third')), 'the bookmark again');
  shown()[0].querySelector('[aria-label="Close message"]').click();
  await until(() => shown().length < 2, 'one notice less');
  if (shown().length) shown()[0].querySelector('[aria-label="Close message"]').click();
  await until(() => !shown().length, 'no notices');
  await until(() => find('main [role=grid]'), 'the rows');
  const rows = find('main [role=grid]');
  rows.focus();
  spoken.length = 0;
  find('[title="Remove bookmark"]').click();
  await until(() => shown().length, 'the last bookmark');
  window.setTimeout = wait;
  expect(announced('third') === 1, 'the offer is said ' + announced('third') + ' times');
  for (let i = 0; i < 8 && !document.activeElement.closest('[data-notice]'); i++) press('F6');
  expect(document.activeElement === button('Undo', shown()[0]), 'f6 leads to ' + document.activeElement.outerHTML.slice(0, 80));
  press('Escape');
  await until(() => !shown().length && document.activeElement === rows, 'the rows', () => ', but the keyboard is at ' + document.activeElement.outerHTML.slice(0, 80));
  await settled(engine);
});

check('a notice covers nothing, one key closes it from everywhere, and it goes with its project', async () => {
  const engine = await workspace('noticed', await fixture('tables'));
  await go('main');
  await view('Hex');
  const shown = () => all('[data-notice]');
  const fail = async () => {
    const at = document.activeElement;
    choose(await until(() => find('main [title="Search type"]'), 'the search for bytes'), 'hex');
    const search = find('main [aria-label="Search bytes"]');
    type(search, 'zz');
    press('Enter', search);
    await until(() => shown().length === 1 && shown()[0].textContent.includes('Enter a valid pattern'), 'the notice');
    if (at.isConnected) at.focus();
  };
  const over = () => {
    const [notice] = shown();
    const { left, right, top, bottom } = notice.getBoundingClientRect();
    return all('main, footer, header, [data-pane], [role=dialog]').filter(part => {
      const box = part.getBoundingClientRect();
      return !part.contains(notice) && box.width && box.left < right - 1 && box.right > left + 1 && box.top < bottom - 1 && box.bottom > top + 1;
    }).map(part => part.getAttribute('aria-label') ?? part.tagName);
  };
  const { height } = find('main').getBoundingClientRect();
  await fail();
  expect(!over().length && find('main').getBoundingClientRect().height < height, 'the notice lies over ' + over());
  await until(() => find('main [role=grid]'), 'the bytes').then(rows => rows.focus());
  press('Escape');
  await until(() => !shown().length && find('main').getBoundingClientRect().height === height, 'escape in the bytes');
  expect(active('noticed'), 'escape in the bytes left the file');
  await fail();
  find('[aria-label="Search functions"]').focus();
  press('Escape');
  await until(() => !shown().length, 'escape in the function list');
  await pane('terminal');
  await fail();
  expect(!over().length, 'the notice lies over ' + over());
  const input = find('.xterm-helper-textarea');
  input.focus();
  press('Escape', input, { keyCode: 27 });
  await until(() => !shown().length, 'escape in the terminal');
  expect(document.activeElement === input, 'escape took the focus from the terminal');
  await fail();
  await openPalette();
  press('Escape');
  await until(() => !searching(), 'the closed palette');
  expect(shown().length === 1, 'the palette took the notice with it');
  await view('Disasm');
  const place = address();
  find('main [role=grid]').focus();
  press('Escape');
  await until(() => !shown().length, 'escape in the code');
  await pause(100);
  expect(address() === place, 'escape in the code went to ' + address());

  await view('Hex');
  await fail();
  await add('in front');
  await entered('in front').then(settled);
  await openSettings();
  const dialog = find('[role=dialog]');
  engine.dispatchEvent(new ErrorEvent('error', { message: 'stopped by the check' }));
  const stopped = await until(() => shown().find(node => node.textContent.includes('Rizin stopped in noticed')), 'the notice about the engine');
  expect(dialog.contains(stopped) && shown().length === 2, 'the dialog covers it');
  expect(all('[data-notices] button').every(({ type }) => type === 'button'), 'closing a notice answers the question of its dialog');
  await dismiss();
  await until(() => shown().length === 2 && !shown().some(node => node.closest('[role=dialog]')), 'both in the page');
  expect(!over().length, 'a notice lies over ' + over());
  find('[aria-label="Close noticed"]').click();
  const leave = await until(() => !tab('noticed') || button('Close without saving'), 'the closed file');
  if (leave !== true) leave.click();
  await until(() => !tab('noticed'), 'the closed file');
  expect(!shown().length, 'the closed file leaves ' + shown().map(node => node.textContent));
});

check('undo gives a bookmark back to its own file', async () => {
  await workspace('marked');
  await add('read meanwhile');
  await until(() => active('read meanwhile') && address(), 'the second file');
  await show('marked');
  await bookmark('main', 'start here');
  find('[title="Remove bookmark"]').click();
  await until(() => button('Undo'), 'the way back');
  await show('read meanwhile');
  fold(true);
  button('Undo').click();
  await until(async () => (await project('marked')).bookmarks?.some(({ name }) => name === 'start here'), 'the bookmark in its project');
  expect(!names() && !(await project('read meanwhile')).bookmarks?.length, 'the file on screen has ' + names());
  await show('marked');
  await until(() => names() === 'start here', 'the bookmark in its list');
});

check('the keyboard stays on the tab of the view that it opens', async () => {
  await workspace('tables', await fixture('tables'));
  await view('Disasm');
  const tab = name => all('[role=tab]').find(node => node.textContent.trim() === name);
  tab('Disasm').focus();
  press('ArrowRight');
  await until(() => shown() === 'Graph' && document.activeElement === tab('Graph'), 'the graph with its tab');
  press('ArrowLeft');
  await until(() => shown() === 'Disasm' && document.activeElement === tab('Disasm'), 'the listing with its tab');
  await until(() => find('main [role=grid]'), 'the rows');
  press('5', document.activeElement, { altKey: true, code: 'Digit5' });
  await until(() => shown() !== 'Disasm', 'another view');
  expect(document.activeElement.matches('[role=tab][aria-selected=true]'), 'the keyboard is at ' + document.activeElement.outerHTML.slice(0, 80));
});

check('everything is said once', async () => {
  const engine = await workspace('tables', await fixture('tables'));
  await go('main');
  await view('Disasm');
  await until(() => listing(find('main')), 'a listing');
  await pause(5200);
  const count = async (what, phrase, act) => {
    spoken.length = 0;
    await act();
    await until(() => announced(phrase), 'the words ' + phrase);
    await pause(400);
    const times = spoken.filter(({ words, before }) => words.includes(phrase) && !before.includes(phrase)).length;
    expect(times === 1, what + ' is said ' + times + ' times');
  };
  // a page without a person may not write the clipboard.
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => undefined } });
  await count('a copied address', 'Copied 0x', () => runCommand('Copy address'));
  window.prompt = () => 'renamed here';
  await count('a comment', 'Project changes pending', () => runCommand('Comment'));
  window.prompt = () => null;
  await settled(engine);
  await count('an analysis', 'Analysis complete', async () => {
    await runCommand('Run analysis');
    (await until(() => find('[role=dialog] button[type=submit]:not(:disabled)'), 'the start of the analysis')).click();
  });
  type(find('[aria-label="Search functions"]'), 'main');
  await until(() => announced('functions'), 'the number of functions that fit');
  type(find('[aria-label="Search functions"]'), '');
  await settled(engine);
});

await run('frame');
