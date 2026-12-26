// by hand, part ff3. RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-accept-ff3.mjs
import * as kit from '/suite/page-kit.mjs';
import { closeMenus, details, menuItem } from '/suite/frame-kit.mjs';
const { page, find, all, button, says, workers, engines, asked, check, expect, until, pause, type, choose, give, fixture, project, tab, tabs, ready, address, upload, saved, entered, launch, add,
  resume, home, settled, analyzed, functions, named, view, line, select, comment, unlock, submit, history, dismiss, byteCommand, request, store, workspace, run, runCommand, openSettings, projectState,
  notices, projectChoice, projectRow, libraryChoice, log, choice, rowChoice, pane, screen, readTerminal, readDownloads, command, rename, go, show, stroke, mod, explorer, records, graph, listing, heading, offer, offers, openPalette, listed, listingName, linkIn, bytesAt, byteAtCursor, recordType, insert, shortcut, reads } = kit;
readTerminal();
const downloaded = readDownloads();
const field = (name, root = document) => root.querySelector('[aria-label="' + name + '"]');
const dialog = () => find('[role=dialog]');
const pressed = async (name, root) => (await until(() => button(name, root), 'button ' + name)).click();
const facts = () => [...field('File facts')?.tBodies[0].rows ?? []].map(row => [...row.cells].map(cell => cell.textContent.trim()).join(' | '));
const depthOf = (root = document) => [...root.querySelectorAll('label')].find(label => label.textContent.startsWith('Analysis depth'))?.querySelector('select');
// what stands there, in parts that fit in a request.
const dump = async (name, value) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  for (let at = 0; at < Math.max(text.length, 1); at += 1500) await log(`>> ${name}${at ? ' +' + at : ''}: ${text.slice(at, at + 1500).replaceAll('\n', ' ¶ ')}`);
};
const seen = (root = document.body) => root.innerText.replace(/\s*\n\s*/g, ' ¶ ');
const alerts = () => all('[role=alert], [data-notice]').map(node => node.innerText.trim()).filter(Boolean);
const text64 = data => { let out = ''; for (let i = 0; i < data.length; i += 3000) out += btoa(String.fromCharCode(...data.subarray(i, i + 3000))); return out; };
const sample = async name => new Response(new Blob([Uint8Array.from(atob(packed[name]), c => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).blob();
const allProjects = () => store('contexts', 'readonly', rows => request(rows.getAll()));
const told = () => document.querySelector('footer [aria-live]')?.textContent ?? '';
async function offered(name, data) {
  await home();
  give(await until(upload, 'home page'), new Blob([data]), name);
  await until(() => says(name) && facts().length, 'facts of ' + name);
}
const privately = () => all('label').find(node => node.innerText.includes('Private workspace'))?.querySelector('input');
const printed = part => screen().includes(part);
const packed = {
  'relay': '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',
  'zoo': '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',
  'relay-stripped': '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',
};
const relay = async () => workspace('relay', await sample('relay'));
const table = kind => explorer(kind).then(() => pause(700));
const shown = () => all('main [aria-label$=" records"] tbody tr').map(row => [...row.querySelectorAll('[data-column]')].map(cell => cell.textContent.trim()).join(' | '));
const heads = () => [...find('main [aria-label$=" records"]')?.tHead.rows[0].cells ?? []].map(cell => cell.textContent.trim()).join(' | ');
const rowWith = words => all('main [aria-label$=" records"] tbody tr').find(row => row.textContent.includes(words));
const inspect = async part => { await pressed('Inspect selection'); await pressed(part, undefined).catch(() => pressed(part, dialog())); };
const edit = async kind => choose(await until(() => find('select[aria-label="Function edit"]'), 'the form'), kind);

check('E1 every table of the explorer on a program of my own', async () => {
  await relay(); await view('Explorer');
  const types = await until(() => field('Record type'), 'types');
  const kinds = [...types.querySelectorAll('option, [data-table]')].map(node => [node.dataset.table ?? node.value, node.textContent.trim()]);
  await dump('kinds', kinds);
  for (const [kind, title] of kinds) {
    await explorer(kind).catch(error => log('>> ' + kind + ' ' + error.message)); await until(() => !find('main [aria-busy=true]'), 'rows', 15000).catch(() => {}); await pause(350);
    const list = shown(); await dump(`${kind} ${title}`, [list.length, heads(), ...(/isj|iSj|iSSj|irj|iij|iej|ilj|iEj/.test(kind) ? list.slice(0, 50) : list.slice(0, 5))].join(' ¶ '));
  }
});

check('E2 a row leads to file and memory: spare, .bss, greek', async () => {
  await relay();
  for (const name of ['spare', 'greek', 'level', 'orphan']) {
    await explorer('isj', name); const open = await details(() => rowWith(name));
    await dump(name, [reads(rowWith(name)), [...open.querySelectorAll('button')].map(node => node.textContent).filter(Boolean)]);
    if (button('File bytes', open)) { button('File bytes', open).click(); await until(() => bytesAt(), 'bytes'); await pause(400); await dump(name + ' file bytes', [bytesAt(), byteAtCursor()]); }
  }
});

check('E3 classes of zoo', async () => {
  await workspace('zoo', await sample('zoo'));
  for (const kind of ['icj', 'isj']) { await table(kind).catch(error => log('>> ' + error.message)); await dump('zoo ' + kind, shown().filter(text => kind === 'icj' || /zoo|Bird|Crab|Animal/.test(text)).slice(0, 40)); }
});

check('Y1 a small header, a structure over data, an enum and a prototype', async () => {
  const engine = await relay(); await explorer('tsj');
  const form = () => find('textarea[aria-label="C declarations"]');
  await choice(() => button('More', find('main')), 'Import C header'); await until(form, 'the form');
  type(form(), 'struct pump { unsigned char id; int state; '); await pressed('Import declarations', dialog()); await until(() => dialog()?.querySelector('[role=alert]'), 'why not', 15000).catch(() => {}); await dump('broken header', dialog() ? dialog().querySelector('[role=alert]')?.innerText ?? seen(dialog()) : 'closed');
  type(form(), 'enum valve { VALVE_SHUT, VALVE_HALF = 4, VALVE_OPEN = 9 };\nstruct pump { unsigned char id; enum valve state; unsigned int flow; char label[12]; struct pump *next; };\ntypedef unsigned int litres_t;\n');
  await pressed('Import declarations', dialog()); await until(() => !dialog(), 'import'); await pause(500);
  for (const kind of ['tsj', 'tej', 'ttj']) { await table(kind).catch(error => log('>> ' + error.message)); await dump(kind, shown()); }
  await explorer('tsj', 'pump'); let open = await details(() => rowWith('pump')); button('Type details', open)?.click(); await until(dialog, 'details'); await pause(500); await dump('pump', seen(dialog())); await dismiss();
  await pane('terminal').catch(() => {}); await command(engine, 'tp pump @ 0x404040'); await pause(500); await dump('tp', screen().split('\n').slice(-12)); await pane('none');
  // the overlay
  await go('0x404040'); await view('Disasm'); await until(() => line('0x404040'), 'data'); await pressed('Inspect selection'); await until(dialog, 'inspector'); await pause(500);
  await dump('inspector tabs', [...dialog().querySelectorAll('[role=tab], button')].map(node => node.textContent.trim()).filter(Boolean)); await dismiss();
  await select('by_flow'); await inspect('Function'); await edit('prototype'); await pause(500);
  await dump('prototype form', [...dialog().querySelectorAll('input, select')].map(node => (node.getAttribute('aria-label') ?? node.labels?.[0]?.innerText) + '=' + (node.type === 'checkbox' ? node.checked : node.value)));
  type(field('Name in prototype'), 'by_flow'); const one = all('[role=dialog] form label').find(node => node.textContent.startsWith('Argument 1'));
  if (one) type(one.querySelector('input'), 'struct pump *');
  type(field('Return type'), 'no_such_type'); await pressed('Apply edit'); await pause(1200); await dump('wrong type', dialog().querySelector('[role=alert]')?.innerText ?? seen(dialog()).slice(0, 700));
  await edit('prototype'); type(field('Return type'), 'enum valve'); await pressed('Apply edit'); await pause(1500);
  await dump('signature', dialog()?.querySelector('article .font-mono')?.textContent); await until(() => button('Instruction', dialog()), 'the end'); await dismiss();
  await runCommand('Save project'); await settled(engine); await pause(800); await home(); const next = await resume('relay'); await settled(next);
  await explorer('tsj', 'pump'); open = await details(() => rowWith('pump')); button('Type details', open)?.click(); await until(dialog, 'details'); await pause(500); await dump('pump after reopen', seen(dialog())); await dismiss();
  await select('by_flow'); await inspect('Function'); await pause(700); await dump('signature after reopen', dialog()?.querySelector('article .font-mono')?.textContent); await dismiss();
});

check('A1 single passes, a function made and removed, marks, and what they cost', async () => {
  const engine = await workspace('relay-stripped', await sample('relay-stripped'));
  await dump('functions before', functions().map(row => row.dataset.functionAddress));
  const items = []; for (const name of ['Analyze', 'Analysis', 'Analyze again', 'Analysis controls', 'Run analysis', 'Analyze a range', 'Analyze deeper']) { await menuItem(name).then(node => items.push(name + ': ' + node.innerText), () => {}); closeMenus(); } await dump('menu', items);
  await go('0x401233'); await view('Disasm'); await until(() => line('0x401233'), 'the orphan'); await pressed('Inspect selection'); await until(dialog, 'inspector'); await pause(400);
  await dump('inspector at the orphan', seen(dialog()).slice(0, 900));
  for (const node of [...dialog().querySelectorAll('[role=tab], button')].filter(node => /Function|overrid/i.test(node.textContent))) { node.click(); await pause(400); await dump('part ' + node.textContent.trim(), [...dialog().querySelectorAll('select')].map(list => [list.getAttribute('aria-label'), [...list.options].map(option => option.value).join()])); }
  await dismiss();
});

check('S1 searches with hits that are known: overlaps, zero, last byte, none', async () => {
  await relay(); await runCommand('Search workspace'); await until(() => field('Search in'), 'the search');
  const scopes = [...field('Search in').options].map(option => option.value + '=' + option.textContent); await dump('scopes', scopes);
  await dump('search form', seen(dialog()).slice(0, 900));
  for (const [scope, query] of [['bytes', '61 58 61 58 61'], ['bytes', '6158615861'], ['bytes', '7f454c46'], ['bytes', 'dec03713'], ['bytes', 'de..3713'], ['bytes', '61 5'], ['bytes', 'ffeeddccbbaa99'], ['text', 'aXaXa'], ['text', 'αντλία'], ['strings', 'pump'], ['symbols', 'pump'], ['regex', 'a(X)a'], ['regex', 'a('], ['instructions', 'imul'], ['number', '0x1337c0de'], ['comments', 'x'], ['references', '0x404040']]) {
    const value = scopes.map(text => text.split('=')[0]).find(name => name === scope || name.startsWith(scope.slice(0, 5))); if (!value) { await dump('no scope', scope); continue; }
    choose(field('Search in'), value); await pause(150); type(field('Search query'), query); await pause(100);
    const find1 = button('Find', dialog()); if (!find1) { await dump(scope + ' ' + query, 'cannot be pressed: ' + seen(dialog()).slice(0, 500)); continue; }
    find1.click(); await pause(300); await until(() => button('Find', dialog()), 'the end', 30000).catch(() => {}); await pause(400);
    await dump(`${scope} ${query}`, [[...field('Workspace matches records')?.tBodies[0].rows ?? []].slice(0, 8).map(row => row.innerText.replace(/\s+/g, ' ')), all('[role=dialog] [role=status], [role=dialog] [role=alert]').map(node => node.innerText)]);
  }
  await dismiss();
});

check('keep the log', async () => { throw new Error('only so that the log is kept'); });
await run('accept ff3');
