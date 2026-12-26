// by hand, part ff12. RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-accept-ff12.mjs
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
};
const relay = async () => workspace('relay', await sample('relay'));
const table = kind => explorer(kind).then(() => pause(700));
const shown = () => all('main [aria-label$=" records"] tbody tr').map(row => [...row.querySelectorAll('[data-column]')].map(cell => cell.textContent.trim()).join(' | '));
const heads = () => [...find('main [aria-label$=" records"]')?.tHead?.rows[0]?.cells ?? all('main [role=columnheader]')].map(cell => cell.textContent.trim()).join(' | ');
const rowWith = words => all('main [aria-label$=" records"] tbody tr').find(row => row.textContent.includes(words));
const inspect = async part => { await pressed('Inspect selection'); await pressed(part, undefined).catch(() => pressed(part, dialog())); };
const edit = async kind => choose(await until(() => labelled('Function edit'), 'the form'), kind);

const labelled = name => all('label').find(node => node.textContent.trim().startsWith(name))?.querySelector('input, select, textarea');
check('E0 the first table and what the properties hold', async () => {
  await relay(); await view('Explorer'); await recordType('iAj'); await pause(400); await dump('architectures', shown()); await recordType('Binary properties').catch(error => log('>> ' + error.message)); await pause(700); await dump('by title', [heads(), shown()]);
  await explorer('iIj').catch(error => log('>> ' + error.message)); await pause(700); await dump('properties', [field('Record type')?.innerText?.slice(0, 60), seen(find('main')).slice(-900)]);
});
check('Y1 a small header, a structure over data, an enum and a prototype', async () => {
  const engine = await relay(); await explorer('tsj');
  const form = () => labelled('C declarations');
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
  const put = (name, value) => { const node = labelled(name); type(node?.matches?.('input') ? node : node.querySelector('input'), value); };
  put('Name in prototype', 'by_flow'); put('Argument 1 type', 'struct pump *');
  put('Return type', 'no_such_type'); await pressed('Apply edit'); await pause(1200); await dump('wrong type', dialog().querySelector('[role=alert]')?.innerText ?? seen(dialog()).slice(0, 700));
  await edit('prototype'); put('Return type', 'enum valve'); await pressed('Apply edit'); await pause(1500);
  await dump('signature', dialog()?.querySelector('article .font-mono')?.textContent); await until(() => button('Instruction', dialog()), 'the end'); await dismiss();
  await runCommand('Save project'); await settled(engine); await pause(800); await home(); const next = await resume('relay'); await settled(next);
  await explorer('tsj', 'pump'); open = await details(() => rowWith('pump')); button('Type details', open)?.click(); await until(dialog, 'details'); await pause(500); await dump('pump after reopen', seen(dialog())); await dismiss();
  await select('by_flow'); await inspect('Function'); await pause(700); await dump('signature after reopen', dialog()?.querySelector('article .font-mono')?.textContent); await dismiss();
});

check('keep the log', async () => { throw new Error('only so that the log is kept'); });
await run('accept ff12');
