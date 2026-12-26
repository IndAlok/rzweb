// each item of the menus once, with what a person expects from it. an item without a line here fails.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-menus.mjs npm run test:offline
import {
  active, address, all, announced, blocked, button, byteCommand, check, command, dismiss, engines, expect, find, fixture, functions, home, launch, line, named, open, pane, pause,
  program, question, run, saved, says, select, settled, stroke, submit, type, until, upload, view, workers, workspace,
} from '/suite/page-kit.mjs';
import { answers, askable, at, beside, chosen, closed, dialog, download, each, entries, file, given, labelled, now, reason, shows, words } from '/suite/press-kit.mjs';

const asks = globalThis.crossOriginIsolated && !!globalThis.SharedArrayBuffer;
const field = () => labelled('Go to virtual address');

const menuOf = name => until(() => all('[data-menu]').find(menu => menu.getAttribute('aria-label') === name), 'the menu ' + name);
// an item by the names of its menus.
async function item(...path) {
  const title = all('[role=menubar] > [role=menuitem]').find(node => node.textContent === path[0]);
  title.click();
  let menu = await menuOf(path[0]);
  for (const name of path.slice(1, -1)) {
    entries(menu).find(node => words(node) === name).click();
    menu = await menuOf(name);
  }
  return entries(menu).find(node => words(node) === path.at(-1)) ?? expect(false, 'no item ' + path.join(' > '));
}
async function take(...path) {
  const end = performance.now() + 30000;
  for (;;) {
    const found = await item(...path);
    if (!found.getAttribute('aria-disabled')) return found.click();
    const why = reason(found);
    await closed();
    expect(performance.now() < end, path.join(' > ') + ' cannot be used: ' + why);
    await pause(100);
  }
}
const marked = async (...path) => {
  const found = (await item(...path)).getAttribute('aria-checked') === 'true';
  await closed();
  return found;
};
// the items of a menu and of the groups in it that can be opened.
async function itemsOf(...path) {
  const last = path.at(-1);
  if (path.length === 1) all('[role=menubar] > [role=menuitem]').find(node => node.textContent === last).click();
  else (await item(...path)).click();
  const rows = entries(await menuOf(last)).map(node => ({ path: [...path, words(node)], group: node.hasAttribute('aria-haspopup'), off: !!node.getAttribute('aria-disabled') }));
  await closed();
  const found = [];
  for (const { path, group, off } of rows) {
    found.push(path.slice(1).join(' > '));
    if (group && !off) found.push(...await itemsOf(...path));
  }
  return found;
}

const entry = async () => { await take('Go', 'Entry point'); await settled(engines.get('menus')); return address(); };
// a switch does it, and the second time it is as before.
const turns = (look, ...path) => async () => {
  const before = !!look();
  await take(...path);
  await until(() => !!look() !== before, path.at(-1) + ' to change');
  await take(...path);
  await until(() => !!look() === before, path.at(-1) + ' to change back');
};
// goes through one menu. a line is [what is chosen, what it does, what has to be there first]. a line without a name for the item does it itself.
async function goThrough(menu, lines, others = []) {
  const known = [...lines.keys(), ...others];
  const unknown = (await itemsOf(menu)).filter(name => !known.some(one => one instanceof RegExp ? one.test(name) : one === name));
  expect(!unknown.length, 'nothing says what these do: ' + unknown.join(', '));
  await each(lines, async ([name, { before, itself, effect }]) => {
    await before?.();
    if (!itself) await take(menu, ...name.split(' > '));
    await effect();
  }, ([name]) => name);
}
const table = lines => new Map(Object.entries(lines).map(([name, line]) => [name, typeof line === 'function' ? { effect: line } : line]));
const programOpen = async () => {
  const engine = await workspace('menus', await fixture('debug-pie'));
  await pane('none');
  await select('main');
  now.engine = engine;
  return engine;
};

check('each item of the file menu does what it says', async () => {
  await programOpen();
  const original = (await fixture('debug-pie')).size + 'menus'.length;
  await goThrough('File', table({
    'Open another binary': chosen('Add binary'),
    'Open project file': chosen(/rzwebprj/),
    'Open in another way': dialog('Open menus'),
    'Save project': file('menus.rzwebprj', original / 4),
    'Save binary': async () => { const data = await download('menus.patched'); expect(data.length === original, `${data.length} bytes instead of ${original}`); },
    'Export > Export without file': file('menus.without-file.rzwebprj'),
    'Export > Export v1': file('menus.v1.rzwebprj'),
    'Export > Export .rzdb': file('menus.rzdb'),
    'Export > Export .rzdb for 0.9': file('menus.rizin-0.9.rzdb'),
    'Snapshot this project': async () => { await until(() => announced('Snapshot saved'), 'the word about the snapshot'); },
    'Project history': dialog('Project history', 'article'),
    'Close tab': async () => { await until(() => upload() && saved('menus'), 'the start page with the project'); await programOpen(); },
    'Back to home': async () => { await until(() => upload() && saved('menus'), 'the start page with the project'); },
  }), ['Export']);
});

check('each item of the edit menu does what it says', async () => {
  const engine = await programOpen();
  const bytes = () => find('[role=grid][aria-label="File bytes"] [role=gridcell][id$="-0"], [role=grid][aria-label="File bytes"] [role=gridcell][id]')?.textContent;
  await goThrough('Edit', table({
    'Unlock editing': async () => { await until(() => find('[title="Lock editing"]'), 'open editing'); },
    'Undo byte edit': {
      before: async () => {
        await view('Hex');
        await until(bytes, 'the bytes');
        await answers('0x0', () => byteCommand('Go to offset'));
        await until(() => find('[data-bytes]')?.textContent === '0x0' && bytes() === '7f', 'the first byte');
        const grid = find('[role=grid][aria-label="File bytes"]');
        grid.focus();
        stroke(grid, 'Enter');
        type(await until(() => labelled('Edit byte'), 'the field of the byte'), '41');
        stroke(labelled('Edit byte'), 'Enter');
        await until(() => bytes() === '41', 'the edited byte');
      },
      effect: async () => { await until(() => bytes() === '7f', 'the byte of the file'); },
    },
    'Redo byte edit': async () => { await until(() => bytes() === '41', 'the edited byte again'); await take('Edit', 'Undo byte edit'); await until(() => bytes() === '7f', 'the byte of the file'); },
    'Lock editing': async () => { await until(() => find('[title="Unlock editing"]'), 'closed editing'); },
    Rename: { before: () => select('main'), itself: true, effect: async () => {
      await answers('of_the_menu', () => take('Edit', 'Rename'));
      await until(() => named('of_the_menu'), 'the new name in the list');
      await settled(engine);
      await answers('main', () => take('Edit', 'Rename'));
      await until(() => named('main'), 'the old name in the list');
    } },
    Comment: { itself: true, effect: async () => { await answers('said by the menu', () => take('Edit', 'Comment')); await until(() => line(address())?.textContent.includes('said by the menu'), 'the comment in the listing'); } },
    'Set type': dialog('Analysis at'),
    'Copy address': async () => { await until(() => given.copied === address(), 'the address, not ' + given.copied); },
    'Copy bytes': async () => { await until(() => /^([0-9a-f]{2} ?)+$/.test(given.copied), 'the bytes of the instruction, not ' + given.copied); },
    'Find in this view': { before: () => view('Strings'), effect: async () => { await until(() => document.activeElement === labelled('Filter Strings'), 'the filter with the focus'); } },
  }));
});

const themes = { 'Rizin Dark': 'rizin-dark', Midnight: 'midnight', Nord: 'nord', Dracula: 'dracula', Carbon: 'carbon', 'High Contrast Dark': 'contrast-dark', 'Rizin Light': 'rizin-light', 'Solarized Light': 'solarized-light', 'High Contrast Light': 'contrast-light' };
check('each item of the view menu does what it says', async () => {
  await programOpen();
  const row = () => find('main [data-offset]')?.textContent;
  const names = ['Disasm', 'Graph', find('[role=tablist][aria-label=Views]').textContent.includes('Decompiler') ? 'Decompiler' : 'Pseudo-disassembly', 'Hex', 'Strings', 'Imports', 'Exports', 'Sections', 'Flags', 'Explorer', 'Xrefs', 'Call graph', 'Info', 'Assistant', 'Terminal', 'Scripts'];
  const style = document.documentElement.dataset;
  const column = name => ({ itself: true, before: () => select('main'), effect: async () => {
    const before = row(), was = await marked('View', 'Columns of the listing', name);
    await take('View', 'Columns of the listing', name);
    await until(() => row() && row() !== before, 'another listing');
    expect(await marked('View', 'Columns of the listing', name) !== was, 'the mark stays');
    await take('View', 'Columns of the listing', name);
    await until(() => row() === before, 'the listing as before');
  } });
  await goThrough('View', table({
    ...Object.fromEntries(names.map(name => [name, shows(name)])),
    'Second pane > Comparison': { before: () => view('Disasm'), effect: beside('comparison') },
    'Second pane > Assistant': beside('assistant'),
    'Second pane > Terminal': beside('terminal'),
    'Second pane > Hex': beside('hex'),
    'Second pane > Graph': beside('graph'),
    [`Second pane > ${names[2]}`]: beside('decompiler'),
    'Second pane > Disasm': beside('disasm'),
    'Second pane > Single pane': beside('none'),
    'Function list': { itself: true, effect: turns(() => find('aside[aria-label=Functions]'), 'View', 'Function list') },
    Inspector: { itself: true, effect: turns(() => find('aside[aria-label=Inspector]'), 'View', 'Inspector') },
    'Terminal drawer': { itself: true, effect: turns(() => find('.xterm-helper-textarea'), 'View', 'Terminal drawer') },
    ...Object.fromEntries(Object.entries(themes).map(([name, id]) => ['Theme > ' + name, async () => { await until(() => style.theme === id, 'the theme ' + id); }])),
    'Theme > Follow the system': async () => { await until(() => style.theme.startsWith('rizin-'), 'a theme of the system'); expect(await marked('View', 'Theme', 'Follow the system'), 'it is not marked'); },
    ...Object.fromEntries(['Large', 'Compact', 'Normal'].map(name => ['Rows and controls > ' + name, async () => { await until(() => style.density === name.toLowerCase(), 'the size ' + name); }])),
    'Columns of the listing > Addresses': column('Addresses'),
    'Columns of the listing > Bytes': column('Bytes'),
    'Columns of the listing > Source lines': column('Source lines'),
    'Hide search hits': {
      before: async () => {
        await view('Hex');
        type(await until(() => labelled('Search bytes'), 'the search'), 'ELF');
        stroke(labelled('Search bytes'), 'Enter');
        await until(async () => !await blocked('Hide search hits'), 'hits in the band');
      },
      effect: async () => { expect(await blocked('Hide search hits') === 'The band shows none.', 'the hits stay'); },
    },
    'Reset layout': { before: () => pane('hex'), effect: beside('none') },
  }), ['Second pane', 'Theme', 'Rows and controls', 'Columns of the listing']);
});

check('each item of the go menu does what it says', async () => {
  const engine = await programOpen();
  const main = address(), names = () => functions().map(row => row.dataset.functionAddress);
  await goThrough('Go', table({
    'Entry point': async () => { await until(() => address() !== main, 'another place'); expect(address() === functions().find(row => row.dataset.functionName === 'entry0').dataset.functionAddress, 'it goes to ' + address()); await settled(engine); },
    'Previous address': () => at(main),
    'Next address': async () => { await until(() => address() !== main, 'the entry point again'); await settled(engine); },
    'Next function': { before: () => select('main'), effect: async () => { await until(() => address() !== main && names().includes(address()), 'the start of another function'); await settled(engine); } },
    'Previous function': () => at(main),
    'Address or name': async () => { await until(() => field()?.getAttribute('aria-expanded') === 'true' && document.activeElement === field(), 'the search field'); await dismiss(); },
    'Start of the file': async () => { await until(() => find('[data-bytes]')?.textContent === '0x0', 'the first byte'); await settled(engine); },
    References: { before: () => select('main'), effect: shows('Xrefs') },
    'Show in hex': { before: () => select('main'), effect: shows('Hex') },
    'Bookmark address': { itself: true, effect: async () => { await select('main'); await answers('kept place', () => take('Go', 'Bookmark address')); await until(() => labelled('Remove bookmark'), 'the bookmark'); } },
    'Bookmarks > kept place': { before: entry, effect: () => at(main) },
    'Remove bookmark': async () => { await until(() => labelled('Bookmark address'), 'no bookmark'); expect(await blocked('Bookmarks') === 'No address has a bookmark yet.', 'it is still in the list'); },
    'Recent locations': { itself: true, effect: async () => {
      const start = await entry();
      await select('main');
      const [recent] = (await itemsOf('Go', 'Recent locations')).map(name => name.split(' > ').at(-1));
      expect(recent?.includes('entry0'), 'the last place is ' + recent);
      await take('Go', 'Recent locations', recent);
      await at(start);
    } },
    'Search workspace': dialog('Search workspace'),
  }), [/^Recent locations > /, 'Bookmarks']);
});

// functions that call the next one. a full analysis of them takes seconds.
function calls(count) {
  const one = [0x55, 0x48, 0x89, 0xe5, 0x83, 0xff, 0x05, 0x7e, 0x05, 0xe8, 2, 0, 0, 0, 0x5d, 0xc3];
  const code = new Uint8Array(count * one.length + 1);
  for (let i = 0; i < count; i++) code.set(one, i * one.length);
  code[count * one.length] = 0xc3;
  return program(code);
}
check('each item of the analysis menu does what it says', async () => {
  await programOpen();
  await goThrough('Analysis', table({
    'Run analysis': async () => {
      (await until(() => find('[role=dialog] button[type=submit]:not(:disabled)'), 'the start of the analysis')).click();
      await until(() => announced('Analysis complete'), 'the end of the analysis');
      await settled(engines.get('menus'));
    },
    'Analysis at this address': dialog('Analysis at'),
    'Evaluate from here': dialog('Analysis at'),
    'Import C declarations': dialog('Import C declarations'),
    'Attach debug file': chosen('Debug file'),
    'Find debug file': dialog('Find debug file'),
    'Read strings again': async () => { await until(() => announced('Strings read'), 'the word about the strings'); },
    'Compare analysis': dialog('Compare'),
  }), ['Continue analysis', 'Restart engine']);

  // these three need something that runs.
  await home();
  const engine = await launch('long run', calls(1000));
  await until(() => says('Running aaa'), 'the second stage');
  await take('Analysis', 'Cancel analysis');
  await until(() => engine.count('startAnalysis'), 'the end of the analysis');
  if (asks) {
    await take('Analysis', 'Continue analysis');
    await until(() => engine.count('startAnalysis') > 1, 'the second end of the analysis', 120000);
    await until(async () => await blocked('Continue analysis') === 'Every stage has finished.', 'a finished analysis');
  }
  await settled(engine);
  await pane('terminal');
  engine.hold('executeCommand');
  submit('aflc');
  await take('Analysis', 'Restart engine');
  (await until(() => question() && button('Stop and reopen', question()), 'the question')).click();
  const next = await until(() => workers.at(-1) !== engine && active('long run') && address() && workers.at(-1), 'the new engine');
  engines.set('long run', next);
  await settled(next);
  expect(engine.ended, 'the engine before still runs');
  await pane('none');
});

check('each item of the tools menu does what it says', async () => {
  await programOpen();
  await askable();
  const typed = start => async () => { await until(() => field()?.value.startsWith(start), start + ' in the field, not ' + field()?.value); await dismiss(); };
  await goThrough('Tools', table({
    'Run a Rizin command': typed('>'),
    'Engine log': dialog('Engine log'),
    'Inspect mapped bytes': dialog('Mapped bytes'),
    Types: { effect: async () => { await shows('Explorer')(); await until(() => labelled('Types records'), 'the types'); } },
    'Read as a format': dialog('Read as a format'),
    'Ask the assistant': { before: () => select('main'), effect: async () => { await until(() => all('textarea').some(node => /^What does .*main at 0x/.test(node.value)), 'the question about the function'); await pane('none'); } },
    'Link an AI client': dialog('Link an AI client'),
    'Calculate or assemble': typed('='),
    'Write a script': shows('Scripts'),
    Settings: dialog('Settings', '[role=tablist]'),
  }));
});

check('each item of the help menu does what it says', async () => {
  await programOpen();
  await goThrough('Help', table({
    'Keyboard shortcuts': dialog('Keyboard shortcuts'),
    'Find a Rizin command': async () => { await until(() => field()?.value.startsWith('?'), 'the help sign in the field'); await dismiss(); },
    'Formats and processors': dialog('Formats and processors'),
    'Engine report': dialog('Settings', 'Rizin'),
    'Report a problem': dialog('Report a problem'),
    Licenses: async () => { await until(() => given.visited === 'licenses.txt', 'the licences'); },
  }));
});

check('each item of the menus of the start page does what it says', async () => {
  await programOpen();
  await home();
  const style = document.documentElement.dataset;
  const goes = where => async () => { await until(() => given.visited === where || given.visited.replace(/\/$/, '') === where, where + ', not ' + given.visited); };
  await goThrough('File', table({
    'Open a file': chosen('File upload'),
    'Open project file': chosen(/rzwebprj/),
    'Export all projects': async () => { const data = await download(); expect(data.length > 100, 'an empty file'); },
  }));
  await goThrough('View', table({
    'Theme > Nord': async () => { await until(() => style.theme === 'nord', 'the theme'); },
    'Theme > Follow the system': async () => { await until(() => style.theme !== 'nord', 'another theme'); },
    'Rows and controls > Large': async () => { await until(() => style.density === 'large', 'large rows'); },
    'Rows and controls > Normal': async () => { await until(() => style.density === 'normal', 'normal rows'); },
  }), [/^Theme/, /^Rows and controls/]);
  await goThrough('Tools', table({ 'Project storage': async () => { await until(() => find('main').textContent.match(/\d (KiB|MiB)/), 'how much is stored'); }, Settings: dialog('Settings', '[role=tablist]') }));
  await goThrough('Help', table({
    'Keyboard shortcuts': dialog('Keyboard shortcuts'),
    'Formats and processors': dialog('Formats and processors'),
    'Engine report': dialog('Settings', 'Rizin'),
    'Report a problem': dialog('Report a problem'),
    Licenses: goes('licenses.txt'),
    'RzWeb on GitHub': goes('https://github.com/IndAlok/rzweb'),
    IndAlok: goes('https://github.com/IndAlok'),
    Rizin: goes('https://rizin.re'),
    'Secured with Snyk': goes('https://snyk.io'),
  }));
});

await run('menus');
