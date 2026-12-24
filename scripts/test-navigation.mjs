// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-navigation.mjs npm run test:offline
// RZWEB_ACCESSIBILITY=1 reads names and roles from chromium's accessibility tree.
import {
  find, all, button, says, check, expect, until as wait, type, choose, fixture, address, workspace, view, named, open, line, home, resume,
  heading, linkIn, select, go, pane, insert, submit, settled, openPalette, dismiss, engines, workers, launch, add, entered, analyzed, show, comment, saveComment, rename, run,
  asked, page, pause, question, request, store, tab, spoken, views, runCommand, searching, offers, offer, mod, stroke, choice, rowChoice, notices, closeNotices,
  callChain, functions, saved, announced, listingName, project,
} from '/suite/page-kit.mjs';

// the prompt is read from the page, which needs the renderer without webgl.
const { getContext } = HTMLCanvasElement.prototype;
HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
  return kind === 'webgl2' ? null : getContext.call(this, kind, ...rest);
};
const until = (probe, step, instead = () => '') => wait(probe, step).catch(error => { throw Error(error.message + instead()); });
const seen = () => ', but ' + shown() + ' at ' + address() + (bytes() ? ' and byte 0x' + cursor().toString(16) : '');

const tables = async () => workspace('tables', await fixture('tables'));
const press = (key, code = key, more = {}) => document.dispatchEvent(
  new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...more }));
const back = () => press('ArrowLeft', 'ArrowLeft', { altKey: true });
const forward = () => press('ArrowRight', 'ArrowRight', { altKey: true });
const shown = () => find('[role=tablist][aria-label=Views] [role=tab][aria-selected=true]')?.textContent.trim();
const bytes = () => find('[role=grid][aria-label="File bytes"]');
const cursor = () => Number(/\d+$/.exec(bytes()?.getAttribute('aria-activedescendant') ?? '')?.[0] ?? NaN);
const byte = offset => all('[role=grid][aria-label="File bytes"] [role=gridcell][id]').find(cell => cell.id.endsWith('_' + offset) || cell.id.endsWith('»' + offset));
const current = () => '0x' + BigInt(find('[data-offset][aria-selected=true]')?.dataset.offset ?? 0).toString(16);
const prompt = () => all('.xterm-rows > div').map(row => row.textContent.replace(/\u00a0/g, ' ').trim()).filter(Boolean).pop();

const second = () => find('section[aria-label="Second pane"]');
const inMain = node => !second()?.contains(node);
const rowIn = (pane, at) => all('[data-offset="' + BigInt(at) + '"]').find(row => inMain(row) === (pane === 'main'));
const currentIn = pane => {
  const row = all('[data-offset][aria-selected=true]').find(node => inMain(node) === (pane === 'main'));
  return '0x' + BigInt(row?.dataset.offset ?? 0).toString(16);
};
const headingIn = pane => {
  const head = all('[data-head]').find(node => inMain(node) === (pane === 'main'));
  return head && heading(head.parentElement).split(' · ')[0];
};
const follow = (row, name, more) => linkIn(row, name).dispatchEvent(new MouseEvent('click', { bubbles: true, ...more }));

async function ask(engine, text) {
  let id, output;
  engine.postMessage = function (message, ...rest) {
    if (message.command === text) id = message.id;
    return Object.getPrototypeOf(this).postMessage.call(this, message, ...rest);
  };
  const hear = ({ data }) => { if (id && data.id === id) output = data.result.output; };
  engine.addEventListener('message', hear);
  submit(text);
  await until(() => output !== undefined, 'answer to ' + text);
  engine.removeEventListener('message', hear);
  delete engine.postMessage;
  return /0x[0-9a-f]+/.exec(output)?.[0] ?? output;
}
async function pick(text, name) {
  type(await openPalette(), text);
  (await until(() => offer(name), name + ' in the palette')).click();
  await until(() => !searching(), 'closed palette');
}
async function enter(text) {
  type(await openPalette(), text);
  await until(() => offers().length, 'offers for ' + text);
  await settled(engines.get('tables'));
  stroke(find('[aria-label="Go to virtual address"]'), 'Enter');
}

check('the page, the terminal and the engine stand at one place', async () => {
  let engine = await tables();
  await pane('terminal');
  const at = async (where, step) => {
    await until(() => address() === where, where + ' after ' + step, seen);
    await until(() => BigInt(/0x[0-9a-f]+/.exec(prompt())?.[0] ?? 0) === BigInt(where), where + ' in the prompt after ' + step, () => ': ' + prompt());
    const seek = await ask(engine, 's');
    expect(seek === where, 'the engine is at ' + seek + ' after ' + step);
  };
  await view('Disasm');
  await until(() => named('main'), 'functions');
  open('main');
  await at('0x401106', 'a click on a function');
  (await until(() => line('0x40110d'), 'its code')).click();
  await at('0x40110d', 'a click on an instruction');
  go('0x404040');
  await at('0x404040', 'an address that the file does not hold');
  await pick('south', 'south');
  await at('0x402018', 'a string of the palette');
  expect(shown() === 'Hex' && cursor() === 0x2018, 'the bytes are at ' + cursor() + ' in ' + shown());
  open('main');
  await at('0x401106', 'a function beside the bytes');
  expect(shown() === 'Hex' && cursor() === 0x1106, 'the bytes stayed at ' + cursor() + ' in ' + shown());
  byte(0x1110).click();
  await at('0x401110', 'a click on a byte');
  // two hidden sections are at no address.
  bytes().dispatchEvent(new KeyboardEvent('keydown', { key: 'End', ctrlKey: true, bubbles: true }));
  await until(() => says('Not mapped'), 'a byte without an address');
  await at('0x401110', 'a byte without an address');
  await view('Strings');
  open('main');
  await at('0x401106', 'a function beside the strings');
  await until(() => shown() === 'Disasm' && line('0x401106'), 'the code of a function that was picked beside the strings');
  await view('Graph');
  open('_init');
  await at('0x401000', 'a function beside the graph');
  (await until(() => button('List and paths'), 'graph')).click();
  (await until(() => button('0x401012'), 'the last block')).click();
  await at('0x401012', 'a block of the graph');
  await view('Disasm');
  await ask(engine, 's main+4');
  await at('0x40110a', 'a command');
  await until(() => current() === '0x40110a' && heading().startsWith('main'), 'the code where the command went');

  line('0x401111').click();
  await at('0x401111', 'the last click');
  await home();
  engine = await resume('tables');
  await until(() => address() === '0x401111', 'the place where the project was left', seen);
  await pane('terminal');
  await at('0x401111', 'reopening');
  await pane('none');
});

check('both boxes open the same place for the same text', async () => {
  await tables();
  await pane('none');
  const elsewhere = async () => {
    await view('Disasm');
    go('0x404000');
    await until(() => address() === '0x404000', 'another place');
  };
  for (const [text, where, offset] of [
    ['main', '0x401106'], ['main+7', '0x40110d'], ['0x401106', '0x401106'], ['4198662', '0x401106'], ['str.south', '0x402018'],
    ['section..text', '0x401020'], ['entry0 - 0x10', '0x401010'], ['0x401106 + 010', '0x401110'], ['main+8', '0x40110e'], ['file:0x2018', '0x402018', 0x2018],
    ['file:8216', '0x402018', 0x2018],
  ]) {
    for (const box of ['address box', 'palette']) {
      await elsewhere();
      if (box === 'palette') await enter(text);
      else go(text);
      await until(() => address() === where, `${where} for ${text} in the ${box}`, seen);
      expect(!searching(), 'the palette stayed open for ' + text);
      if (offset) await until(() => shown() === 'Hex' && cursor() === offset, `${text} in the bytes`, seen);
      else expect(shown() === 'Disasm', `${text} opened ${shown()} from the ${box}`);
    }
  }
  await elsewhere();
  const box = find('[aria-label="Go to virtual address"]');
  for (const [text, why, named] of [
    ['nosuch', 'No function, flag or symbol is named “nosuch”'], ['12zz', 'is named “12zz”'], ['main;echo hi', 'is named “main;echo hi”'],
    ['rip', 'is named “rip”', true], ['0x10000000000000000', 'Use a decimal or 0x'], ['file:0x999999', 'Offset outside the file'],
    ['main - 0x999999999', 'Address outside supported range'],
  ]) {
    for (const way of named ? ['a click'] : ['the enter key', 'a click']) {
      if (way === 'a click') {
        type(await openPalette(), text);
        (await until(() => offer('place'), 'the place in the palette')).click();
      } else await go(text);
      await until(() => find('[role=search] [role=alert]')?.textContent.includes(why), why + ' after ' + way);
      expect(searching() && box.value === text, text + ' is gone from the box after ' + way);
      expect(address() === '0x404000', text + ' moved the page to ' + address());
      await dismiss();
      await until(() => !says(why), 'closed message');
    }
  }
});

check('the palette finds every kind of place', async () => {
  await tables();
  await pane('none');
  await view('Disasm');
  for (const [text, group, name, where] of [
    ['bss_start', 'Exports', '__bss_start', '0x404040'], ['.rodata', 'Sections', '.rodata', '0x402000'], ['obj.names', 'Flags', 'obj.names', '0x404020'],
  ]) {
    type(await openPalette(), text);
    const row = await until(() => offers().find(node => node.dataset.value.startsWith(group) && node.textContent.startsWith(name)), name + ' in ' + group);
    const list = row.closest('[role=group]');
    expect(document.getElementById(list.getAttribute('aria-labelledby')).textContent === group, name + ' stands below another title');
    row.click();
    await until(() => address() === where && !searching(), where + ' of ' + name);
  }
});

check('back and forward return to the view, the row, the byte and the instruction', async () => {
  const engine = await tables();
  await pane('none');
  await select('main');
  line('0x40110d').click();
  await until(() => address() === '0x40110d', 'the instruction');
  await view('Hex');
  await until(() => cursor() === 0x110d, 'the bytes of the instruction', seen);
  go('file:0x2012');
  await until(() => cursor() === 0x2012, 'the string');
  bytes().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await until(() => cursor() === 0x2013 && address() === '0x402013', 'the next byte');
  await view('Strings');
  type(await until(() => find('[aria-label="Filter Strings"]'), 'strings'), 'rodata');
  const east = () => all('[aria-label="Strings records"] tbody button').find(node => node.textContent === '0x40201e');
  const rows = () => all('[aria-label="Strings records"] tbody tr').length;
  await until(() => east() && rows() === 5, 'the filtered strings', () => ' in ' + rows() + ' rows');
  east().click();
  await until(() => shown() === 'Disasm' && address() === '0x40201e', 'the string in the listing');

  back();
  await until(() => shown() === 'Strings' && east(), 'the strings again', seen);
  expect(find('[aria-label="Filter Strings"]').value === 'rodata' && rows() === 5, 'the filter is gone');
  back();
  await until(() => shown() === 'Hex' && cursor() === 0x2013 && address() === '0x402013', 'the exact byte', seen);
  back();
  await until(() => cursor() === 0x110d && address() === '0x40110d', 'the byte before it', seen);
  back();
  await until(() => shown() === 'Disasm' && address() === '0x40110d' && line('0x40110d') && heading().startsWith('main'), 'the exact instruction', seen);
  expect(current() === '0x40110d', 'the row is ' + current());
  for (const [title, where] of [['Hex', '0x40110d'], ['Hex', '0x402013'], ['Strings', '0x402013'], ['Disasm', '0x40201e']]) {
    forward();
    await until(() => shown() === title && address() === where, title + ' at ' + where, seen);
  }

  const box = find('[aria-label="Go to virtual address"]');
  box.focus();
  const taken = !box.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true }));
  expect(taken === !mod.metaKey, 'the browser leaves the page, or a word on a mac is skipped');
  expect(address() === '0x40201e', 'the page moved while text was typed');
  box.blur();

  await openPalette();
  const recent = () => offers().filter(row => row.dataset.value.startsWith('recent-'));
  const names = (await until(() => recent().length && recent(), 'recent places')).map(row => [...row.children].map(part => part.textContent).join(' '));
  expect(names.includes('main+0x7 0x40110d') && names.includes('file:0x2013 Hex'), 'recent places are ' + names);
  expect(new Set(names).size === names.length, 'a place is there twice: ' + names);
  recent()[names.indexOf('main+0x7 0x40110d')].click();
  await until(() => shown() === 'Disasm' && address() === '0x40110d', 'the chosen place');

  const started = workers.length;
  engine.dispatchEvent(new ErrorEvent('error', { message: 'stopped by the check' }));
  (await until(() => button('Retry opening'), 'stopped engine')).click();
  await until(() => workers[started] && address() === '0x40110d' && line('0x40110d'), 'the same place in a new engine');
  engines.set('tables', workers[started]);
  await settled(workers[started]);
  await pane('terminal');
  const seek = await ask(workers[started], 's');
  expect(seek === '0x40110d', 'the new engine is at ' + seek);
  await pane('none');
  back();
  await until(() => shown() === 'Disasm' && address() === '0x401106', 'the place before it', seen);
  forward();
  forward();
  await until(() => shown() === 'Hex' && cursor() === 0x110d, 'the place after it', seen);
});

check('a project that is opened again shows the function around its address and the second pane', async () => {
  await workspace('kept', await fixture('debug-pie'));
  await select('main');
  rowIn('main', '0x119e').click();
  await until(() => address() === '0x119e', 'the call');
  await pane('hex');
  await until(() => second(), 'the second pane');
  await home();
  await settled(await resume('kept'));
  await until(() => address() === '0x119e' && headingIn('main') === 'dbg.main', 'the function around the address', () => ', but ' + headingIn('main') + ' at ' + address());
  await until(() => second()?.dataset.beside === 'hex', 'the bytes in the second pane');
  await pane('none');
  await home();
  await settled(await resume('kept'));
  expect(!second(), 'a pane that was closed came back');
});

check('a project that is opened again has the views and the places of both panes', async () => {
  const again = async () => {
    await home();
    await settled(await resume('both panes'));
  };
  await workspace('both panes', new Blob([await fixture('debug-pie'), 'both panes']));
  await select('main');
  rowIn('main', '0x119e').click();
  await until(() => address() === '0x119e', 'the call');
  follow(rowIn('main', '0x119e'), 'call 0x1139', mod);
  await until(() => currentIn('side') === '0x1139', 'the called function beside it');
  rowIn('side', '0x1148').click();
  await until(() => currentIn('side') === '0x1148', 'a row beside it');
  await again();
  await until(() => shown() === 'Disasm' && currentIn('main') === '0x119e' && currentIn('side') === '0x1148', 'both listings where they were',
    () => ', but ' + currentIn('main') + ' beside ' + currentIn('side'));

  await pane('graph');
  await view('Strings');
  await again();
  await until(() => shown() === 'Strings' && second()?.dataset.beside === 'graph', 'the strings beside the graph', seen);
  await view('Hex');
  go('file:0x2012');
  await until(() => cursor() === 0x2012, 'a byte');
  bytes().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await until(() => cursor() === 0x2013, 'the next byte');
  await again();
  await until(() => shown() === 'Hex' && cursor() === 0x2013, 'the byte that a key led to', seen);

  bytes().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await until(() => cursor() === 0x2014, 'one more byte');
  dispatchEvent(new Event('pagehide'));
  const id = (await project('both panes')).id;
  expect(JSON.parse(localStorage.getItem('rzweb-sessions:' + id)).state.screen.main.offset === 0x2014, 'a closed page forgets the last byte');
  await pane('none');
});

check('a reference opens in the second pane, which keeps its own place', async () => {
  await workspace('debug-pie', await fixture('debug-pie'));
  await pane('none');
  await select('main');
  const both = async (main, side, step) => {
    const now = () => ', but ' + [headingIn('main'), currentIn('main'), headingIn('side'), currentIn('side')].join(' ');
    await until(() => currentIn('main') === main && address() === main && currentIn('side') === side, main + ' beside ' + side + ' after ' + step, now);
  };
  rowIn('main', '0x119e').click();
  await until(() => address() === '0x119e', 'the call');
  follow(rowIn('main', '0x119e'), 'call 0x1139', mod);
  await until(() => second() && headingIn('side') === 'dbg.sum', 'the called function in the second pane');
  await both('0x119e', '0x1139', 'opening the call beside it');
  expect(headingIn('main') === 'dbg.main', 'the main view shows ' + headingIn('main'));

  rowIn('side', '0x1148').click();
  await both('0x119e', '0x1148', 'a click in the pane');
  follow(rowIn('side', '0x1148'), 'jump 0x115e');
  await both('0x119e', '0x115e', 'a jump in the pane');
  second().querySelector('[aria-label=Instructions]').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true, bubbles: true, cancelable: true }));
  await both('0x119e', '0x1148', 'back in the pane');
  second().querySelector('[title="Forward in this pane"]').click();
  await both('0x119e', '0x115e', 'forward in the pane');
  second().querySelector('[title="Back in this pane"]').click();
  await both('0x119e', '0x1148', 'back again');
  await select('other');
  await both('0x1165', '0x1148', 'another function in the main view');
  back();
  await both('0x119e', '0x1148', 'back in the main view');

  await add('tables beside', await fixture('tables'));
  const other = await entered('tables beside');
  await analyzed(other);
  expect(!second(), 'the pane is open in another tab');
  for (const round of ['first', 'second']) {
    await show('debug-pie');
    await both('0x119e', '0x1148', 'the ' + round + ' return to the tab');
    expect(headingIn('main') === 'dbg.main' && headingIn('side') === 'dbg.sum', 'the panes show ' + headingIn('main') + ' and ' + headingIn('side'));
    await show('tables beside');
  }
  await show('debug-pie');
  await both('0x119e', '0x1148', 'the last return');

  const grid = find('main [aria-label=Instructions]');
  grid.focus();
  grid.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ...mod, bubbles: true, cancelable: true }));
  await both('0x119e', '0x1139', 'ctrl and enter on the call');
  follow(rowIn('main', '0x1197'), 'jump 0x11a5', mod);
  await until(() => currentIn('side') === '0x11a5' && headingIn('side') === 'dbg.main', 'the target of a jump beside it');
  await until(() => address() === '0x119e', 'the call still selected', seen);
  follow(rowIn('side', '0x11a3'), 'jump 0x11a8', mod);
  await until(() => address() === '0x11a8' && currentIn('main') === '0x11a8' && currentIn('side') === '0x11a5', 'a jump of the pane in the main view', seen);
  go('sym.sum');
  await until(() => address() === '0x1139', 'the called function');
  await view('Xrefs');
  await rowChoice(() => all('[aria-label="Cross-references records"] tbody tr').find(row => row.querySelector('[aria-label="Source 0x1152"]')), 'Open 0x1152 in second pane');
  await until(() => currentIn('side') === '0x1152' && headingIn('side') === 'dbg.sum' && shown() === 'Xrefs', 'the reference beside its list');

  await pane('decompiler');
  await until(() => /0x0*1152/.test(second().textContent) && second().querySelector('[aria-current=true], [aria-current=location]'), 'the place in the other listing',
    () => ': ' + second().textContent.slice(0, 200));
  await pane('disasm');
  await until(() => currentIn('side') === '0x1152', 'the place in the disassembly');
  await view('Disasm');
  await until(() => second() && currentIn('main') === '0x1139', 'both listings');
  button('Follow address', second()).click();
  await both('0x1139', '0x1139', 'following the main view');
  rowIn('main', '0x1144').click();
  await both('0x1144', '0x1144', 'a click while the pane follows');
  find('[aria-label="Close pane"]').click();
  await until(() => !second(), 'one pane');
});

check('a comparison stays beside the code', async () => {
  await workspace('debug-pie', await fixture('debug-pie'));
  await workspace('edited', await fixture('edited'));
  await pane('none');
  await view('Disasm');
  const labeled = (name, tag) => all('label').find(node => node.textContent.trim().startsWith(name))?.querySelector(tag);
  const compare = () => runCommand('Compare analysis');
  await compare();
  const baseline = await until(() => labeled('Baseline project', 'select'), 'comparison');
  const option = (list, name) => [...list.options].find(node => node.textContent.trim().startsWith(name))?.value;
  choose(baseline, await until(() => option(baseline, 'debug-pie,'), 'the other project'));
  const revision = await until(() => option(labeled('Saved version', 'select'), 'analysis,'), 'its analysis');
  choose(labeled('Saved version', 'select'), revision);
  button('Compare').click();
  choose(await until(() => labeled('Scope', 'select'), 'differences'), 'functions');
  type(find('[aria-label="Filter Analysis differences"]'), 'dbg.');
  const list = () => all('[aria-label="Analysis differences records"] tbody tr').map(row => row.textContent).join('\n');
  await until(() => list().split('\n').length === 4 && list().includes('dbg.extra'), 'the four functions', () => ': ' + list());
  const rows = list();
  button('Open in second pane').click();
  await until(() => !find('[role=dialog]') && second() && list() === rows, 'the same list in the second pane', () => ': ' + list());

  const goToCurrent = name => rowChoice(() => all('[aria-label="Analysis differences records"] tbody tr').find(row => row.textContent.includes(name)), 'Go to current');
  for (const [name, at] of [['dbg.main', '0x1182'], ['dbg.extra', '0x1139']]) {
    await goToCurrent(name);
    await until(() => address() === at && headingIn('main') === name, name + ' beside the list', seen);
    expect(list() === rows, 'the list has changed to ' + list());
  }
  await add('tables compared', await fixture('tables'));
  await analyzed(await entered('tables compared'));
  expect(!second(), 'the list is open in another tab');
  await show('edited');
  await until(() => second() && list() === rows, 'the list after another tab', () => ': ' + list());
  await until(() => labeled('Scope', 'select').value === 'functions' && labeled('Saved version', 'select').value === revision, 'the same choices',
    () => ': ' + [labeled('Scope', 'select').value, labeled('Baseline project', 'select').value, labeled('Saved version', 'select').value]);
  await goToCurrent('dbg.main');
  await until(() => address() === '0x1182' && headingIn('main') === 'dbg.main', 'the first function again', seen);

  expect(!says('changed after the comparison'), 'an unchanged project counts as changed');
  await comment('0x1182', 'seen beside the list');
  button('Save comment').click();
  await until(() => says('changed after the comparison'), 'a word about the change');
  await comment('0x1182', '');
  button('Clear comment').click();

  await compare();
  await until(() => find('[role=dialog]') && !second() && list() === rows, 'the same list in the dialog');
  await goToCurrent('dbg.extra');
  await until(() => !find('[role=dialog]') && address() === '0x1139', 'the function from the dialog');
});

check('a new tab starts at the entry point of its own file', async () => {
  await home();
  await launch('tables first', await fixture('tables'));
  await view('Disasm');
  await until(() => line(address()), 'the entry point');
  await add('pie second', await fixture('debug-pie'));
  await entered('pie second');
  await view('Disasm');
  await until(() => line(address()), 'the entry point of the second file', () => ', but ' + all('[data-offset]')[0]?.textContent);
});

check('a file shown again keeps its answers, and what changed meanwhile is read again', async () => {
  await workspace('left alone', await fixture('tables'));
  const engine = engines.get('left alone');
  const main = await select('main');
  const name = await until(() => headingIn('main'), 'the function of the first file', seen);
  await add('in front', await fixture('debug-pie'));
  await analyzed(await entered('in front'));
  await show('left alone');
  await until(() => headingIn('main') === name, 'the first file', seen);
  await settled(engine);
  const asked = () => ['getFunctionDetails', 'describeInstruction', 'getXrefs', 'readComment'].map(engine.count, engine).join();
  const before = asked();
  await show('in front');
  await pause(500);
  await show('left alone');
  await until(() => headingIn('main') === name, 'the function again', seen);
  await pause(500);
  await settled(engine);
  expect(asked() === before, 'an unchanged file is read again: ' + before + ' became ' + asked());

  await pane('terminal');
  await settled(engine);
  const commands = engine.count('executeCommand');
  engine.hold();
  submit('afn renamed_meanwhile @ ' + main);
  await show('in front');
  engine.release();
  await until(() => engine.count('executeCommand') > commands, 'the new name');
  await settled(engine);
  await show('left alone');
  await until(() => headingIn('main') === 'renamed_meanwhile', 'the name from meanwhile', seen);
});

check('a function shown again has its rows while the engine is busy, and what changed is read again', async () => {
  const engine = await tables();
  await view('Disasm');
  const main = await select('main');
  await until(() => line(main), 'main', seen);
  await settled(engine);
  open('_init');
  await until(() => address() === '0x401000' && line('0x401000'), 'another function', seen);
  await settled(engine);
  engine.hold();
  open('main');
  await until(() => address() === main && line(main) && headingIn('main') === 'main', 'main while the engine is busy', seen);
  engine.release();
  await settled(engine);

  await pane('terminal');
  open('_init');
  await until(() => address() === '0x401000' && line('0x401000'), 'the other function again', seen);
  await ask(engine, 'CCu changed_meanwhile @ ' + main);
  await settled(engine);
  open('main');
  await until(() => line(main)?.textContent.includes('changed_meanwhile'), 'the comment from meanwhile', seen);
  await pane('none');
});

check('the first of forty places has its rows again while the engine is busy', async () => {
  const engine = await tables();
  await view('Disasm');
  const places = Array.from({ length: 40 }, (_, step) => '0x' + (0x400280 - 16 * step).toString(16));
  for (const place of places) {
    go(place);
    await until(() => address() === place && line(place), 'the code at ' + place, seen);
  }
  await settled(engine);
  engine.hold();
  go(places[0]);
  await until(() => address() === places[0] && line(places[0]), 'the first place while the engine is busy', seen);
  engine.release();
  await settled(engine);
});

async function kernel(count) {
  const file = new DataView(await callChain(count).arrayBuffer());
  const base = 0xffffffff81000000n;
  for (const [at, value] of [[24, base + 0x1000n], [80, base], [88, base]]) file.setBigUint64(at, value, true);
  return new Blob([file]);
}

check('a file above 2^53 opens with its listing in front', async () => {
  await workspace('kernel', await kernel(8));
  const covered = () => find('[role=dialog]')?.textContent.slice(0, 80);
  const stands = async (where, step) => {
    await until(() => address() === where && line(where) && current() === where, where + ' after ' + step, seen);
    await settled(engines.get('kernel'));
    expect(!covered(), 'after ' + step + ' a dialog covers the page: ' + covered());
  };
  await view('Disasm');
  await stands('0xffffffff81001000', 'opening');
  go('18446744071578849328');
  await stands('0xffffffff81001030', 'a jump by number');
  window.prompt = () => 'deep';
  (await until(() => find('[title="Bookmark address"]'), 'the star')).click();
  await until(() => find('[title="Remove bookmark"]'), 'the bookmark');
  go('0xffffffff81001010');
  await stands('0xffffffff81001010', 'a jump');
  const marks = find('section[aria-label="Bookmarks and notes"]');
  if (!marks.querySelector('[data-open]')) marks.querySelector('[aria-expanded]').click();
  (await until(() => marks.querySelector('[data-open][title=deep]'), 'its row')).click();
  await stands('0xffffffff81001030', 'a bookmark');
  await runCommand('Inspect mapped bytes');
  await until(() => find('[aria-label="Mapped byte values"]')?.textContent.includes('ffffffff81001030'), 'the bytes there');
  await dismiss();
});

const path = () => find('nav[aria-label=Location]');
const words = () => [...path().querySelectorAll('button')].map(node => node.textContent).join(' ');
const visible = () => path() && getComputedStyle(path()).visibility === 'visible';
const is = (text, step) => until(() => visible() && words() === text, text + ' after ' + step, () => ', but ' + (visible() ? words() : 'nothing'));

check('the footer says where an address is, and each part leads there', async () => {
  const engine = await tables();
  await pane('none');
  await select('main');
  await is('.text main', 'opening a function');
  line('0x40110d').click();
  await is('.text main +0x7', 'a click on an instruction');
  for (const [text, where] of [
    ['0x402013', '.rodata str.north +0x1'], ['0x404045', '.bss +0x5'], ['0x400010', 'segment.LOAD0 +0x10'], ['0x500000', '0x500000'],
    ['main+4', '.text main +0x4'],
  ]) {
    go(text);
    await is(where, 'going to ' + text);
  }
  button('main', path()).click();
  await until(() => address() === '0x401106' && current() === '0x401106', 'the start of the function', seen);
  button('.text', path()).click();
  await until(() => address() === '0x401020', 'the start of the section', seen);
  expect(path().textContent.endsWith('r-x'), 'the footer does not say what the section allows');
  await runCommand('Start of the file');
  await until(() => shown() === 'Hex' && cursor() === 0, 'the start of the file', seen);
  await is('segment.LOAD0', 'the first byte');
  bytes().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await is('segment.LOAD0 +0x1', 'the next byte');

  engine.hold();
  go('0x401106');
  await until(() => address() === '0x401106' && !visible(), 'no path for an address that the engine has not looked at', () => ', but ' + words());
  engine.release();
  await is('.text main', 'the late answer');

  page.alter = data => {
    if (engine.sent.get(data.id) !== 'describeAddress') return;
    delete data.result;
    Object.assign(data, { ok: false, error: 'Function report exceeded 16 MiB.' });
  };
  go('main+4');
  await until(() => visible() && path().textContent.includes('Function report exceeded 16 MiB.') && words() === '', 'the reason why there is no path',
    () => ', but ' + (visible() ? path().textContent : 'nothing'));
  page.alter = null;
  go('0x401106');
  await is('.text main', 'an answer after the failed one');
});

check('the page stays where it is whatever the footer says', async () => {
  await tables();
  await pane('none');
  await select('main');
  const long = 'main_' + 'as_long_as_c_plus_plus_names_them_'.repeat(7);
  await rename('main', long);
  const footer = path().closest('footer');
  try {
    for (const width of [1400, 1250, 1000, 800]) {
      document.body.style.width = width + 'px';
      const heights = [];
      for (const [text, words] of [['0x500000', '0x500000'], ['0x402013', '.rodata str.north +0x1'], ['0x40110a', '.text ' + long + ' +0x4']]) {
        go(text);
        await is(words, 'going to ' + text);
        heights.push(footer.offsetHeight);
        const last = [...path().querySelectorAll('button')].pop();
        const chip = footer.querySelector('[title="What Rizin ran for this view"]');
        expect(width < 1024 || !chip || chip.scrollWidth <= chip.clientWidth, 'the command runs over its neighbor at ' + width + ' px');
        expect(last.scrollWidth <= last.clientWidth && last.getBoundingClientRect().right <= width, text + ' is cut off at ' + width + ' px');
      }
      expect(new Set(heights).size === 1, 'the footer is ' + heights + ' px high at ' + width + ' px');
    }
  } finally {
    document.body.style.width = '';
    await rename(long, 'main');
    await until(() => named('main'), 'the old name');
  }
});

check('the function list keeps its width, and a reset brings back the first layout', async () => {
  await tables();
  await pane('none');
  await view('Disasm');
  const boxes = { sidebar: 'aside[aria-label=Functions]', companion: 'section[aria-label="Second pane"]', drawer: 'section[aria-label="Terminal drawer"]' };
  const below = part => part === 'drawer' || part === 'companion' && matchMedia('(orientation: portrait)').matches;
  const extent = (part, box) => below(part) ? box.height : box.width;
  const size = (part, root = document) => {
    const box = root.querySelector(boxes[part])?.getBoundingClientRect();
    return box ? Math.round(extent(part, box)) : 0;
  };
  const share = () => Math.round(100 * size('companion') / (size('companion') + extent('companion', find('main').getBoundingClientRect())));
  const layout = () => size('sidebar') + ' px and ' + share() + ' %';
  const first = size('sidebar');
  const widen = async (part, label) => {
    const before = size(part);
    const separator = find('[role=separator][aria-label="' + label + '"]');
    separator.focus();
    stroke(separator, part === 'sidebar' ? 'ArrowRight' : below(part) ? 'ArrowUp' : 'ArrowLeft');
    await until(() => size(part) > before, 'a larger ' + part);
  };
  await widen('sidebar', 'Resize function list');
  const wide = size('sidebar');
  await pane('hex');
  await until(() => size('companion'), 'the second pane');
  const usual = share();
  await widen('companion', 'Resize second pane');

  const frame = document.createElement('iframe');
  Object.assign(frame.style, { position: 'fixed', inset: '0', width: '1100px', height: '700px', zIndex: 999 });
  frame.src = '/';
  document.body.append(frame);
  const inside = () => frame.contentDocument;
  type(await until(() => inside()?.querySelector('[aria-label="Search projects"]'), 'library in another window'), 'tables');
  (await until(() => saved('tables', inside()), 'the project there')).click();
  await until(() => size('sidebar', inside()) === wide, 'the same width in another window', () => ', but ' + size('sidebar', inside()));
  frame.remove();

  find('[aria-label="Hide function list"]').click();
  await until(() => !size('sidebar'), 'a hidden list');
  const kept = async () => JSON.stringify((await store('contexts', 'readonly', rows => request(rows.getAll()))).map(({ id, name, head, revisions }) => [id, name, head, revisions]));
  const projects = await kept();
  await pick('reset layout', 'Reset layout');
  await until(() => size('sidebar') === first && !second(), 'the first layout', () => ', but ' + layout());
  await pane('hex');
  await until(() => size('companion') && share() === usual, 'the usual width of the second pane', () => ', but ' + layout());

  await pane('none');
  find('[aria-label="Show terminal drawer"]').click();
  await until(() => size('drawer'), 'the drawer');
  const low = size('drawer');
  await widen('drawer', 'Resize terminal drawer');
  const high = size('drawer');
  find('[aria-label="Hide terminal drawer"]').click();
  await until(() => !size('drawer'), 'a closed drawer');
  find('[aria-label="Show terminal drawer"]').click();
  await until(() => size('drawer') === high, 'the same height again', () => ', but ' + size('drawer'));

  await widen('sidebar', 'Resize function list');
  const settings = () => JSON.parse(localStorage.getItem('rzweb-settings')).state;
  await runCommand('Settings');
  (await until(() => find('[role=dialog] input[value=nord]'), 'themes')).click();
  await until(() => settings().theme === 'nord', 'another theme');
  button('Reset layout').click();
  await until(() => size('sidebar') === first && !second() && !size('drawer') && settings().theme === 'nord', 'the first layout and the same theme', () => ', but ' + layout());
  find('[aria-label="Show terminal drawer"]').click();
  await until(() => size('drawer') === low, 'the first height of the drawer', () => ', but ' + size('drawer'));
  find('[aria-label="Hide terminal drawer"]').click();
  await widen('sidebar', 'Resize function list');
  asked.length = 0;
  button('Reset preferences').click();
  await until(() => asked.length && !find('[data-question]'), 'a question that was refused');
  expect(asked.length === 1 && /theme/.test(asked[0]) && /Projects/.test(asked[0]), 'the question is ' + asked);
  expect(settings().theme === 'nord', 'a refusal still resets');
  page.answer = true;
  button('Reset preferences').click();
  const usualTheme = matchMedia('(prefers-color-scheme: dark)').matches ? 'rizin-dark' : 'rizin-light';
  await until(() => settings().theme === 'system' && document.documentElement.dataset.theme === usualTheme, 'the first theme',
    () => ', but ' + settings().theme + ' shown as ' + document.documentElement.dataset.theme);
  page.answer = false;
  expect(size('sidebar') === wide, 'the layout went back with the preferences');
  button('Reset layout').click();
  button('Close').click();
  await until(() => !find('[role=dialog]') && size('sidebar') === first, 'the first layout again', () => ', but ' + layout());
  expect(await kept() === projects, 'the projects have changed');

  add('tables fresh', await fixture('tables'));
  await entered('tables fresh');
  expect(size('sidebar') === first && !second(), 'a new tab has ' + layout());
  await show('tables');
});

check('each view has one name in the tabs, the palette and the shortcuts', async () => {
  await tables();
  const titles = await views();
  expect(titles.length === 16, titles.length + ' views');
  const tabs = all('[role=tablist][aria-label=Views] [role=tab]').map(tab => tab.textContent.trim());
  const more = find('[aria-haspopup=menu][aria-controls], .tab[aria-haspopup=menu]');
  if (more) {
    more.click();
    const menu = await until(() => find('[role=menu][aria-label="More views"]'), 'the views without room');
    tabs.push(...[...menu.querySelectorAll('[role=menuitem] > .flex-1')].map(node => node.textContent));
    await dismiss();
  }
  expect([...tabs].sort().join() === [...titles].sort().join(), 'the tabs are called ' + tabs + ' and the menu says ' + titles);
  for (const title of titles) {
    await enter(title);
    await until(() => !searching() && shown() === title, title + ' from the palette', seen);
  }
  press('/', 'Slash', mod);
  await until(() => says('Keyboard shortcuts'), 'shortcuts');
  const group = all('[role=dialog] section').find(part => part.querySelector('h3').textContent === 'Views');
  const digits = [...group.querySelectorAll('dt')].map(node => node.textContent.replace('Go to ', ''));
  expect(digits.length === 9 && digits.every(title => titles.includes(title)), 'the shortcuts name ' + digits);
  await dismiss();
  press('3', 'Digit3', { altKey: true });
  await until(() => shown() === 'Hex', 'the third shortcut');
});

// the browser's own search would find only drawn rows.
const searches = () => ({
  Terminal: 'Find in terminal', Disasm: 'Search instructions', [listingName()]: 'Search listing', Hex: 'Search bytes', Graph: 'Filter graph nodes', 'Call graph': 'Filter graph nodes',
  Strings: 'Filter ', Xrefs: 'Filter ', Explorer: 'Filter ', Flags: 'Filter ', Imports: 'Filter ', Exports: 'Filter ', Sections: 'Filter ',
  Scripts: 'Find',
  Info: null, Assistant: null,
});
check('the key for a search does something in every view and pane', async () => {
  await tables();
  await pane('none');
  await select('main');
  await closeNotices();
  const nothing = 'Nothing to search in this view.' + (matchMedia('(max-width: 699.98px)').matches ? '' : ` ${mod.metaKey ? 'Cmd' : 'Ctrl'}+Shift+F searches the whole program.`);
  const main = () => find('main[data-pane]');
  const searchesFrom = async (what, part, name) => {
    await until(() => {
      const event = new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', bubbles: true, cancelable: true, ...mod });
      part().dispatchEvent(event);
      expect(event.defaultPrevented, `the browser searches in ${what}`);
      const field = document.activeElement;
      return name === null ? says(nothing) : field.matches('input') && part().contains(field) && (field.getAttribute('aria-label') ?? field.name).startsWith(name);
    }, 'search of ' + what, () => ', but the focus is on ' + document.activeElement.outerHTML.slice(0, 120));
    await closeNotices();
  };
  const titles = await views();
  const names = searches();
  expect([...titles].sort().join() === Object.keys(names).sort().join(), 'the views are ' + titles);
  for (const title of titles) {
    await view(title);
    await until(() => shown() === title, title);
    await searchesFrom(title, main, names[title]);
  }
  await view('Info');
  await searchesFrom('Info', main, null);
  await view('Strings');
  await until(() => !says(nothing), 'the end of the sentence', 1500);
  await view('Info');
  await until(() => shown() === 'Info', 'Info');
  const app = find('.app-height');
  app.style.width = '1050px';
  try {
    await pause(100);
    const { height } = find('main[data-pane]').getBoundingClientRect();
    await searchesFrom('Info', main, null);
    await pause(200);
    const line = all('footer[aria-label=Status] [aria-live]').find(node => node.textContent === nothing);
    expect(line && line.scrollWidth <= line.clientWidth && !find('[data-whole]'), 'the status line has no room for ' + nothing);
    expect(find('main[data-pane]').getBoundingClientRect().height === height, 'the message moves the view');
    await view('Strings');
    await until(() => !says(nothing), 'the end of the sentence', 1500);
    await view('Info');
    app.style.width = '700px';
    await searchesFrom('Info', main, null);
    const whole = await until(() => find('[data-whole]'), 'the whole sentence');
    expect(whole.textContent === nothing, 'above the status line stands ' + whole.textContent);
    const { top, bottom } = whole.getBoundingClientRect();
    const above = Math.max(...all('main[data-pane]').map(node => node.getBoundingClientRect().bottom)), below = find('footer[aria-label=Status]').getBoundingClientRect().top;
    expect(top >= above - 1 && bottom <= below + 1, `the sentence goes from ${top} to ${bottom}, the view to ${above}, the status line starts at ${below}`);
  } finally {
    app.style.width = '';
  }
  await view('Strings');
  for (const [kind, name] of Object.entries({ disasm: 'Search instructions', decompiler: 'Search listing', hex: 'Search bytes', graph: 'Filter graph nodes', terminal: 'Find in terminal' })) {
    await pane(kind);
    await until(() => second()?.dataset.beside === kind, kind + ' beside the strings');
    await searchesFrom(kind + ' in the second pane', second, name);
  }
  await pane('none');
  await searchesFrom('the function list', () => find('[aria-label="Search functions"]')?.closest('#functions, [data-pane]'), 'Search functions');
  await runCommand('Settings');
  const settings = await until(() => find('[role=dialog][data-state=open]'), 'settings');
  await searchesFrom('the settings', () => settings.querySelector('[role=tab][aria-selected=true]').closest('[role=dialog]'), 'Search settings');
  await dismiss();
});

const enterKey = (node, more) => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true, ...more }));

check('composed text is confirmed without running anything', async () => {
  const engine = await tables();
  await pane('terminal');
  const typed = () => /> ?(.*)$/.exec(prompt())?.[1];
  // webkit sends the confirming key after the composition, others inside it.
  for (const inside of [true, false]) {
    const input = insert('?e ');
    await until(() => typed() === '?e', 'an unfinished command', () => ', but ' + prompt());
    const before = engine.commands.length;
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    input.value += '日本';
    input.dispatchEvent(new CompositionEvent('compositionupdate', { data: '日本', bubbles: true }));
    await pause(20);
    const confirm = () => enterKey(input, { keyCode: 229, isComposing: inside });
    if (inside) confirm();
    input.dispatchEvent(new CompositionEvent('compositionend', { data: '日本', bubbles: true }));
    if (!inside) confirm();
    await until(() => typed() === '?e 日本', 'the composed text', () => ', but ' + prompt());
    await pause(100);
    expect(!engine.commands.slice(before).some(text => text.startsWith('?e')), 'the confirmation ran the command');
    enterKey(input);
    await until(() => engine.commands.slice(before).includes('?e 日本'), 'the finished command', () => ', but ' + engine.commands.slice(before));
    await until(() => typed() === '', 'the next prompt', () => ', but ' + prompt());
  }

  await pane('none');
  await view('Hex');
  choose(await until(() => find('[title="Search type"]'), 'search in the bytes'), 'string');
  const box = await until(() => find('[placeholder="text…"]'), 'text to search for');
  type(box, 'north');
  const composing = (node, key) => [true, false].forEach(isComposing => enterKey(node, { key, keyCode: 229, isComposing }));
  composing(box, 'Enter');
  await pause(300);
  const found = () => /^\d+\/\d+$/.test(all('span').find(node => /^\d+\/\d+$/.test(node.textContent))?.textContent ?? '');
  expect(!found(), 'the confirmation started the search');
  enterKey(box);
  await until(found, 'the text in the file');
  type(box, '');

  await select('main');
  await choice(() => named('main').querySelector('[title=More]'), 'Rename');
  const kept = async (what, field) => {
    const node = await until(field, 'the field for ' + what);
    type(node, '日本');
    for (const key of ['Enter', 'Escape']) {
      composing(node, key);
      await pause(300);
      expect(field()?.value === '日本' && !field().disabled, `composing ${what} ends with ${key}`);
    }
    enterKey(node, { key: 'Escape', keyCode: 27 });
    await until(() => !field(), 'the end of ' + what);
  };
  await kept('a name', () => find('[aria-label="New function name"]'));
  await comment('0x401106', '');
  await kept('a comment', () => find('[aria-label="Instruction comment"]'));
  await openPalette();
  await kept('a search', () => searching() && find('[aria-label="Go to virtual address"]'));
});

// a headless browser has no mouse, or always one.
async function onScreens(run) {
  const hover = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]).filter(rule => /hover: none|pointer: coarse/.test(rule.media?.mediaText)).map(rule => rule.media);
  const usual = hover.map(list => list.mediaText);
  try {
    await run(on => hover.forEach(list => { list.mediaText = on ? 'all' : 'not all'; }));
  } finally {
    hover.forEach((list, index) => { list.mediaText = usual[index]; });
    await pane('none');
  }
}

check('a touch screen gets the keys that its keyboard lacks', async () => {
  const engine = await tables();
  await pane('terminal');
  const keys = find('[aria-label="Terminal keys"]');
  await onScreens(async touch => {
    touch(false);
    await until(() => !keys.getClientRects().length, 'no keys beside a mouse');
    touch(true);
    await until(() => keys.getClientRects().length, 'the keys');
    const save = button('Save transcript').getBoundingClientRect();
    expect(save.bottom <= keys.getBoundingClientRect().top, 'the keys cover the terminal');
    const tap = name => {
      const node = keys.querySelector('[aria-label="' + name + '"]');
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      node.dispatchEvent(down);
      expect(down.defaultPrevented, name + ' takes the focus from the terminal');
      node.click();
    };
    const typed = () => /> ?(.*)$/.exec(prompt())?.[1];
    const is = (text, step) => until(() => typed() === text, text + ' after ' + step, () => ', but ' + prompt());
    submit('?e touched');
    await until(() => engine.commands.includes('?e touched'), 'the first command');
    await is('', 'the first command');
    tap('Up');
    await is('?e touched', 'the up key');
    tap('Left');
    insert('X');
    await is('?e toucheXd', 'typing beside the last letter');
    tap('Right');
    insert('Y');
    await is('?e toucheXdY', 'typing at the end');
    tap('Ctrl-C');
    await is('', 'ctrl-c');
    insert('pdf @ sym._ini');
    await is('pdf @ sym._ini', 'typing a part of a name');
    tap('Tab');
    await until(() => typed().startsWith('pdf @ sym._init'), 'the whole name', () => ', but ' + prompt());
    tap('Ctrl-C');
    await is('', 'ctrl-c');
    tap('Up');
    tap('Down');
    await is('', 'the down key');
  });
});

check('a touch screen shows the buttons that a mouse finds by pointing', async () => {
  await tables();
  await pane('none');
  await select('main');
  line('0x401107').click();
  await until(() => current() === '0x401107', 'the selected instruction', seen);
  const visible = node => node.checkVisibility({ checkOpacity: true });
  const buttons = () => ({
    listed: visible(named('main').querySelector('[title=More]')),
    selected: visible(line('0x401107').querySelector('[title=More]')),
    others: !!line('0x40110a').querySelector('button'),
  });
  const is = (wanted, step) => until(() => JSON.stringify(buttons()) === JSON.stringify(wanted), step, () => ', but ' + JSON.stringify(buttons()));
  await onScreens(async touch => {
    touch(false);
    document.activeElement.blur();
    await is({ listed: false, selected: true, others: false }, 'the button of a function that waits for a mouse');
    touch(true);
    await is({ listed: true, selected: true, others: false }, 'buttons of the function and the selected instruction');
  });
});

check('closing a tab moves the focus to the one that opens', async () => {
  await tables();
  for (const name of ['tables closing', 'tables unsaved']) {
    add(name, await fixture('tables'));
    const engine = await analyzed(await entered(name));
    if (name === 'tables unsaved') {
      await select('main');
      engine.hold();
      await comment('0x401106', 'never saved');
      button('Save comment').click();
    }
    const close = find('[aria-label="Close ' + name + '"]');
    close.focus();
    close.click();
    if (name === 'tables unsaved') {
      await until(question, 'a question about the comment');
      button('Close without saving', question()).click();
    }
    await until(() => !tab(name) && !question() && document.activeElement === tab('tables'), 'the focus on the open tab after closing ' + name,
      () => ', but on ' + document.activeElement.outerHTML.slice(0, 90));
  }
});

check('the keyboard stands on what a key or a closed part leads to', async () => {
  await tables();
  await pane('none');
  await go('disasm');
  const on = (node, step) => until(() => node() && document.activeElement === node(), step, () => ', but on ' + document.activeElement.outerHTML.slice(0, 90));
  const field = find('[aria-label="Search functions"]');
  field.focus();
  press('3', 'Digit3', { altKey: true });
  await on(bytes, 'the bytes after alt+3');
  press('2', 'Digit2', { altKey: true });
  await on(() => find('[role=grid][aria-label=Instructions]'), 'the listing after alt+2');
  const undo = new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', ...mod, bubbles: true, cancelable: true });
  document.activeElement.dispatchEvent(undo);
  expect(undo.defaultPrevented, 'the browser undoes what was typed in a field');
  await until(() => announced('Only byte edits can be undone'), 'the word about undo');
  const lock = find('[title="Unlock editing"]');
  lock.focus();
  lock.click();
  await until(() => lock.title === 'Lock editing', 'unlocked bytes');
  expect(document.activeElement === lock, 'the button for editing lost the focus');
  lock.click();
  await until(() => lock.title === 'Unlock editing', 'locked bytes');
});

check('a name or a comment that was typed gives the focus back', async () => {
  const engine = await tables();
  await pane('none');
  await select('main');
  const field = () => find('[aria-label="New function name"], [aria-label="Instruction comment"]');
  const row = name => named(name)?.querySelector('[data-open]');
  const grid = () => find('[role=grid][aria-label=Instructions]');
  const has = (node, step) => until(() => !field() && node() && document.activeElement === node(), 'the focus back after ' + step,
    () => ', but on ' + document.activeElement.outerHTML.slice(0, 90));
  const renaming = async name => {
    const node = await until(() => row(name), 'the row of ' + name);
    node.focus();
    stroke(node, 'n');
    return until(field, 'the field for the name');
  };
  const press = (key, node = field()) => node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

  await renaming('main');
  press('Escape');
  await has(() => row('main'), 'a rename that was given up');
  await renaming('main');
  button('Cancel', named('main')).focus();
  button('Cancel', named('main')).click();
  await has(() => row('main'), 'the cancel button');
  type(await renaming('main'), 'main_renamed');
  press('Enter');
  await has(() => row('main_renamed'), 'the new name');
  const filter = find('[aria-label="Search functions"]');
  type(filter, 'main');
  type(await renaming('main_renamed'), 'start');
  press('Enter');
  await has(() => filter, 'a name that the filter leaves out');
  type(filter, '');
  type(await renaming('start'), 'main');
  press('Enter');
  await has(() => row('main'), 'the old name');

  await comment('0x401106', 'typed');
  press('Escape');
  await has(grid, 'a comment that was given up');
  await comment('0x401106', 'typed');
  engine.hold();
  saveComment();
  const box = find('[aria-label="Go to virtual address"]');
  box.focus();
  engine.release();
  await until(() => !field() && line('0x401106').textContent.includes('; typed'), 'the comment');
  expect(document.activeElement === box, 'the listing took the focus from ' + document.activeElement.outerHTML.slice(0, 90));
  await comment('0x401106', '');
  saveComment();
  await has(grid, 'a comment that was removed');
});

check('a refused text stays in its field, with the reason beside it', async () => {
  await tables();
  await pane('none');
  await select('main');
  await closeNotices();
  const { prompt: answer } = window;
  const box = () => find('[data-question]');
  const typed = () => box()?.querySelector('input, textarea');
  const grid = () => find('[role=grid][aria-label=Instructions]');
  const refused = async (what, field, text, words) => {
    const node = await until(() => field()?.getAttribute('aria-invalid') === 'true' && field(), 'refusal of ' + what);
    const [why] = node.getAttribute('aria-describedby').split(' ').map(id => document.getElementById(id)).filter(note => note?.matches('[role=alert]'));
    expect(why?.textContent === words, `${what} says ${why?.textContent}, not ${words}`);
    expect(node.value === text, `${what} holds ${node.value}`);
    expect(document.activeElement === node, `after ${what} the focus is on ${document.activeElement.outerHTML.slice(0, 90)}`);
    expect(!notices().length, 'a notice says it again for ' + what);
    return node;
  };
  const asks = (text, open) => { window.prompt = () => text; return open(); };
  const taken = 'Another function is already named entry0. Choose another name.';
  try {
    await rename('main', 'entry0');
    stroke(await refused('a name in the list', () => find('[aria-label="New function name"]'), 'entry0', taken), 'Escape');
    await until(() => !find('[aria-label="New function name"]'), 'end of the name');

    grid().focus();
    await asks('entry0', () => stroke(grid(), 'n'));
    type(await refused('a function name', typed, 'entry0', taken), ' ');
    expect(!typed().getAttribute('aria-invalid'), 'the reason stays for a text that nobody tried');
    button('Rename', box()).click();
    type(await refused('an empty name', typed, ' ', 'Enter a name.'), 'שלום 函数');
    button('Rename', box()).click();
    await until(() => !box() && named('שלום 函数'), 'name in hebrew and han');
    await asks('مرحبا', () => stroke(grid(), 'n'));
    await until(() => !box() && named('مرحبا'), 'name in arabic');
    await asks('main', () => stroke(grid(), 'n'));
    await until(() => !box() && named('main'), 'old name');

    const [, next] = all('[data-offset]').filter(row => inMain(row)).map(row => '0x' + BigInt(row.dataset.offset).toString(16));
    await go(next);
    await closeNotices();
    await asks('a b', () => stroke(grid(), 'n'));
    await refused('a flag', typed, 'a b', 'Rizin keeps only the letters a to z and A to Z, digits, dots, colons, dashes and underscores in the name of a flag or a flag space. A dash cannot come first.');
    button('Cancel', box()).click();
    await asks(' ', () => runCommand('Bookmark address'));
    await refused('a bookmark', typed, ' ', 'Enter a name.');
    button('Cancel', box()).click();

    const long = 'x'.repeat(9000);
    await comment(next, long);
    saveComment();
    stroke(await refused('a comment', () => find('[aria-label="Instruction comment"]'), long, 'Comments can contain up to 8192 UTF-8 bytes.'), 'Escape');

    // the kit writes the name behind the file.
    await view('Hex');
    await asks('0x999999', () => stroke(bytes(), 'g', mod));
    await refused('an offset', typed, '0x999999', `Enter an offset from 0 to 0x${((await fixture('tables')).size + 'tables'.length - 1).toString(16)}.`);
    button('Cancel', box()).click();

    await view('Flags');
    type(await until(() => find('fieldset:not(:disabled) [aria-label="Flag or space name"]'), 'flag form'), 'a b');
    type(find('[aria-label="Flag address"]'), next);
    button('Create').click();
    const name = await until(() => find('form [role=alert]')?.closest('form').querySelector('[aria-label="Flag or space name"]'), 'reason in the flag form');
    expect(name.value === 'a b' && says('Rizin keeps only the letters'), 'the form of the flags lost its name');
    type(name, '');
  } finally {
    window.prompt = answer;
    if (box()) button('Cancel', box()).click();
  }
});

check('a field whose text is stored says which of its characters nobody would see', async () => {
  await tables();
  await pane('none');
  await select('main');
  await closeNotices();
  const { prompt: answer } = window;
  const box = () => find('[data-question]');
  const labelled = name => all('[role=dialog] label').find(node => node.firstElementChild?.textContent === name)?.querySelector('input, textarea, select');
  const notes = () => all('[role=status]').map(node => node.textContent).filter(text => text.startsWith('Has characters'));
  const told = async (what, field, text, words) => {
    const node = await until(field, what);
    expect(!notes().length, `${what} begins with ${notes()}`);
    type(node, text);
    await until(() => notes().join() === 'Has characters that the field cannot show: ' + words, 'the note for ' + what, () => ', but ' + notes());
    return node;
  };
  try {
    await choice(() => named('main').querySelector('[title=More]'), 'Rename');
    stroke(await told('a name in the list', () => find('[aria-label="New function name"]'), 'ma\u200bin', '\\u200b'), 'Escape');
    await until(() => !find('[aria-label="New function name"]'), 'end of the name');

    const [, next] = all('[data-offset]').filter(row => inMain(row)).map(row => '0x' + BigInt(row.dataset.offset).toString(16));
    await comment(next, '');
    await told('a comment', () => find('[aria-label="Instruction comment"]'), 'opens \u202egnp.exe\nsafe\n\u2066twice', '\\u202e in line 1, \\u2066 in line 3');
    button('Discard').click();
    await until(() => !find('[aria-label="Instruction comment"]'), 'end of the comment');

    window.prompt = () => ' ';
    await runCommand('Bookmark address');
    await until(() => box()?.querySelector('[role=alert]'), 'the question for a bookmark');
    await told('a question', () => box().querySelector('input'), 'a\u200dmark', '\\u200d');
    button('Cancel', box()).click();
    await until(() => !box(), 'end of the question');

    await view('Flags');
    const flag = () => all('[aria-label=Flags] tbody tr').find(row => [...row.cells].some(cell => cell.textContent === 'segment.LOAD0'));
    await rowChoice(flag, 'Edit flag segment.LOAD0');
    const form = () => find('form[aria-label^="Edit flag"] fieldset:not(:disabled)');
    await told('a flag', () => form()?.querySelector('[name=comment]'), 'here\u200b', '\\u200b');
    button('Cancel', form()).click();
    await until(() => !form(), 'end of the flag');

    if (!find('aside[aria-label=Inspector]')) await runCommand('Inspector');
    button('Edit', await until(() => find('aside[aria-label=Inspector]'), 'the inspector beside it')).click();
    button('Function', await until(() => find('[role=dialog]'), 'the inspector')).click();
    choose(await until(() => labelled('Function edit'), 'the edits'), 'rename-variable');
    await told('a variable', () => labelled('New variable name'), 'a\u200bb', '\\u200b');
    button('Close', find('[role=dialog]')).click();
    await until(() => !find('[role=dialog]'), 'end of the edits');

    await view('Explorer');
    await choice(() => button('More', find('main')), 'Import C header');
    await told('c text', () => labelled('C declarations'), 'typedef int\u2060 wide;\ntypedef int\u200b number;', '\\u2060 in line 1, \\u200b in line 2');
    type(labelled('C declarations'), '');
    button('Cancel', find('[role=dialog]')).click();
    await until(() => !find('[role=dialog]'), 'end of the c text');
    (await until(() => button('Write rules'), 'the button for rules')).click();
    await told('rules', () => labelled('Rules'), 'rule a {\n condition: true\u200b\n}\n', '\\u200b in line 2');
    type(labelled('Rules'), '');
    button('Cancel', find('[role=dialog]')).click();
    await until(() => !find('[role=dialog]'), 'end of the rules');
  } finally {
    window.prompt = answer;
    if (box()) button('Cancel', box()).click();
  }
});

check('the function list is one stop for the tab key, and the arrow keys move in it', async () => {
  await workspace('chain', callChain(60));
  await pane('none');
  await view('Disasm');
  const filter = find('[aria-label="Search functions"]');
  const rowOf = node => node.closest('[data-function-name]')?.dataset.functionAddress;
  const row = at => functions().find(node => node.dataset.functionAddress === at);
  const stops = () => [...new Set(functions().flatMap(node => [...node.querySelectorAll('button, input')]).filter(node => node.tabIndex >= 0).map(rowOf))].join(' ');
  const focused = () => rowOf(document.activeElement);
  const list = functions()[0].closest('[role=list]').parentElement;
  const visible = () => {
    const [mine, box] = [document.activeElement.closest('[data-function-name]'), list].map(node => node.getBoundingClientRect());
    return mine.top >= box.top - 1 && mine.bottom <= box.bottom + 1;
  };
  const is = (at, step) => until(() => focused() === at && stops() === at && visible(), at + ' after ' + step, () => ', but the focus is at ' + focused() + ' and the tab key stops at ' + stops());
  const key = name => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
    document.activeElement.dispatchEvent(event);
    return event.defaultPrevented;
  };

  await go('0x401010');
  await until(() => address() === '0x401010' && stops() === '0x401010', 'one stop at the open function', () => ', but ' + stops());
  row('0x401010').querySelector('button').focus();
  // webkit scrolls the focus into view a moment later, and it must still be this row.
  await pause(100);
  key('ArrowDown');
  await is('0x401020', 'the arrow down');
  expect(address() === '0x401010', 'an arrow key opens the function');
  key('End');
  await is('0x4013b0', 'the end key');
  key('ArrowDown');
  await is('0x4013b0', 'the arrow down at the end');
  const last = document.activeElement.closest('li');
  const ordinal = ['posinset', 'setsize'].map(name => last?.getAttribute('aria-' + name)).join(' of ');
  expect(ordinal === '60 of 60', 'the last function is ' + ordinal);
  key('PageUp');
  await until(() => Number(focused()) < 0x4013a0, 'a page up', () => ', but ' + focused());
  const place = focused();
  await pause(100);
  list.scrollTop = 0;
  await until(() => row('0x401000') && focused() === place, 'the focus on a row out of sight', () => ', but at ' + focused() + ' and not ' + place + ', the list is at ' + list.scrollTop + ' with ' + functions().map(rowOf));
  key('Home');
  await is('0x401000', 'the home key');
  key('ArrowDown');
  key('ArrowDown');
  await is('0x401020', 'two rows');
  document.activeElement.click();
  await until(() => address() === '0x401020' && stops() === '0x401020', 'the function that was opened', seen);

  key('n');
  await until(() => find('[aria-label="New function name"]') === document.activeElement, 'the field for the name');
  expect(!key('Home') && !key('ArrowDown') && document.activeElement.tagName === 'INPUT', 'a key moves out of the field');
  key('Escape');

  await go('0x401100');
  await until(() => stops() === '0x401100', 'one stop at the next open function', () => ', but ' + stops());
  type(filter, '4012');
  await until(() => functions().length > 1 && functions().every(node => node.dataset.functionAddress.includes('4012')) && stops() === '0x401200', 'one stop in the filtered list', () => ', but ' + stops());
  type(filter, '');
});

check('a screen reader gets a role and a name for everything it can reach', async () => {
  // without chromium's tree, use the usual name sources.
  const roleOf = node => node.computedRole ?? node.getAttribute('role') ?? node.tagName.toLowerCase();
  const nameOf = node => (node.computedName ?? [node.getAttribute('aria-label'), ...[...node.labels ?? []].map(label => label.textContent),
    node.title, node.placeholder, node.textContent].find(text => text?.trim()) ?? '').trim();
  const needs = new Set(('a link button input textbox searchbox select combobox listbox spinbutton textarea checkbox radio switch slider tab tablist ' +
    'summary table grid img image main aside complementary nav navigation region separator dialog alertdialog').split(' '));
  const wrong = [];
  const look = (where, root = document.body) => {
    const names = new Map();
    for (const node of root.querySelectorAll('a[href], button, input, select, textarea, summary, table, main, aside, nav, canvas, [role], [tabindex]')) {
      if (!node.checkVisibility() || node.closest('[aria-hidden=true], [inert]')) continue;
      const role = roleOf(node);
      const what = where + ': ' + role + ' ' + node.outerHTML.slice(0, 100);
      if (node.tabIndex > 0) wrong.push(what + ' jumps the queue');
      if (node.tagName === 'CANVAS' && !node.closest('[role=img], .xterm')) wrong.push(what + ' is a picture without words');
      if (!needs.has(role)) continue;
      const name = nameOf(node);
      if (!name) wrong.push(what + ' has no name');
      // talkback with chrome 152 reads all texts in a menu button, one in a pressed one, and no label of a box.
      if (node.hasAttribute('aria-label')) {
        const texts = [...node.childNodes].filter(child => child.textContent.trim() && child.getAttribute?.('aria-hidden') !== 'true');
        if (node.matches('[aria-haspopup=menu]') && !texts.length || node.matches('[aria-pressed]') && texts.length > 1) wrong.push(what + ' is nameless in talkback');
      } else if (node.matches('[type=checkbox]')) wrong.push(what + ' is nameless in talkback');
      if (/Android/.test(navigator.userAgent) && node.matches('input:not([type=file]), select, textarea')) {
        if (!node.title) wrong.push(what + ' has no title for talkback');
        const hidden = [...node.labels ?? []].flatMap(label => [...label.querySelectorAll('[aria-hidden=true]')]).map(({ textContent }) => textContent.trim());
        if (hidden.some(text => text && node.title.includes(text))) wrong.push(what + ' is read with a hidden text in talkback');
      }
      if (role === 'button' && node.closest('aside') && names.has(name)) wrong.push(what + ' is called like another one');
      names.set(name, node);
    }
  };

  await tables();
  spoken.length = 0;
  // these are gone before a look at the page.
  const bars = new Set();
  const watch = new MutationObserver(() => all('[role=progressbar]').forEach(bar => bars.add(nameOf(bar))));
  watch.observe(document.body, { subtree: true, childList: true });
  add('spoken', await fixture('tables'));
  await analyzed(await entered('spoken'));
  watch.disconnect();
  if (!bars.size || bars.has('')) wrong.push('the progress bars are called ' + JSON.stringify([...bars]));
  // the same words from an earlier file can still be there.
  const said = (text, from = 0) => spoken.findIndex(({ words, before }, index) => index >= from && words.split(text).length > before.split(text).length);
  await until(() => said('Starting analysis') >= 0 && said('Analysis complete', said('Starting analysis')) > 0, 'word about the start and the end of the analysis',
    () => ', but ' + spoken.map(({ words }) => words).join(' / '));

  for (const title of await views()) {
    await view(title);
    await until(() => shown() === title && !says('Loading'), title);
    await pause(400);
    look(title);
  }
  await pane('hex');
  await until(bytes, 'bytes in the second pane');
  look('second pane');
  await pane('none');

  await select('main');
  const grid = find('[role=grid][aria-label=Instructions]');
  grid.focus();
  grid.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
  await until(() => current() === '0x401107', 'the next instruction');
  const row = document.getElementById(grid.getAttribute('aria-activedescendant'));
  const words = row.computedName ?? row.getAttribute('aria-label');
  if (words !== '0x00401107 mov rbp, rsp') wrong.push('the instruction is read as ' + words);

  for (const title of ['Search workspace', 'Run analysis', 'Compare analysis', 'Project history', 'Settings']) {
    await runCommand(title);
    const dialog = await until(() => find('[role=dialog]'), title);
    for (const part of dialog.querySelectorAll('[role=tab]')) {
      part.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      await pause(200);
      look(title + ' ' + part.textContent);
    }
    await pause(200);
    look(title);
    await dismiss();
  }
  look('palette', (await openPalette()).closest('[role=search]'));
  await dismiss();
  expect(!wrong.length, wrong.length + ' flaws: ' + [...new Set(wrong)].slice(0, 40).join(' | '));
});

await run('navigation');
