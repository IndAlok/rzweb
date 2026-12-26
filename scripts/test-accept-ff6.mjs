// by hand, part ff6. RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-accept-ff6.mjs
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
  'relay-stripped': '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',
};
const kinds = ['relay', 'relay2', 'relay-stripped', 'zoo'];
const names = Array.from({ length: 30 }, (_, i) => `ship ${String(i + 1).padStart(2, '0')} ${kinds[i % 4]}`);
const search = async text => type(await until(() => field('Search projects'), 'the search'), text);
const rows = () => all('[aria-label^="Organize "]').map(node => node.getAttribute('aria-label').slice(9));
const count = () => document.querySelector('#library-title + [role=status]')?.textContent;

check('L0 three projects', async () => {
  for (const name of ['ship 07 relay-stripped', 'ship 10 plain', 'ship 11 plain', 'ship 12 plain']) { await home(); const engine = await launch(name, await sample('relay-stripped')); await analyzed(engine); await pause(1200); await settled(engine); }
});
check('L4 the older one is forked, exported, removed and opened again', async () => {
  await home();
  await search('ship 07');
  await until(() => saved('ship 07 relay-stripped'), 'the older one');
  let engine = await (async () => { saved('ship 07 relay-stripped').click(); return entered('ship 07 relay-stripped'); })();
  await settled(engine);
  await until(() => functions().length, 'functions');
  const before = functions().map(row => row.dataset.functionName);
  await dump('functions stripped', functions().map(row => row.dataset.functionAddress + ' ' + row.dataset.functionName));
  await select('fcn.00401126');
  await rename('fcn.00401126', 'steer');
  await until(() => named('steer'), 'the new name');
  await comment(address(), 'kept — ναι');
  await pressed('Save comment');
  await until(() => says('kept — ναι'), 'comment');
  await runCommand('Save project');
  await settled(engine); await pause(1000);
  await home();
  await search('ship 07');
  await projectChoice('ship 07 relay-stripped', 'Fork');
  await until(async () => (await allProjects()).length === 5, 'the fork');
  const all1 = await allProjects();
  const fork = all1.find(row => /copy|fork/i.test(row.name)) ?? all1.filter(row => row.name === 'ship 07 relay-stripped')[1];
  await dump('fork', [fork?.name, fork?.tags, rows(), told()]);
  await projectChoice('ship 07 relay-stripped', 'Export');
  await until(() => dialog() || told(), 'export');
  await pause(500);
  if (dialog()) await dump('export dialog', seen(dialog()));
  const data = await downloaded();
  await dump('exported', [data.length, String.fromCharCode(...data.subarray(0, 40))]);
  page.answer = true; asked.length = 0;
  await projectChoice('ship 07 relay-stripped', 'Delete project');
  await until(async () => !await project('ship 07 relay-stripped'), 'deleted');
  await dump('asked', asked); page.answer = false;
  await search('');
  give(find('input[accept*=".zip"]'), new Blob([data]), 'back.rzweb.zip');
  await until(() => project('ship 07 relay-stripped').then(row => row || dialog()), 'the import');
  await pause(500);
  await dump('after import', [told(), alerts(), dialog() ? seen(dialog()) : '', address() ?? 'home']);
  await dismiss(); await home();
  engine = await resume('ship 07 relay-stripped');
  await settled(engine);
  await until(() => named('steer'), 'the name after the import');
  await select('steer');
  expect(says('kept — ναι'), 'the comment is lost');
  expect(functions().length === before.length, `functions ${before.length} -> ${functions().length}`);
  // the fork has its own names.
  await rename('steer', 'other'); await until(() => named('other'), 'other');
  await runCommand('Save project'); await settled(engine); await pause(800);
  await home();
  if (fork) { engine = await resume(fork.name); await settled(engine); await until(() => functions().length, 'functions of the fork'); await dump('fork has', functions().map(row => row.dataset.functionName).filter(name => /steer|other|1126/.test(name))); }
});
check('L5 archive, storage report, export of a selection, sorting', async () => {
  await home(); await search('ship 1');
  const some = rows().slice(0, 3);
  for (const name of some) { await projectChoice(name, 'Archive'); await until(() => !projectRow(name), 'archived'); }
  await dump('after archive', [count(), told()]);
  await search(some[0]); await pause(200);
  await dump('an archived one is searched among the active', seen(field('Search projects').closest('section') ?? document.body).slice(0, 400));
  await search('ship 1');
  await libraryChoice('Show archived'); await until(() => projectRow(some[0]), 'the archive');
  await dump('archive', [count(), rows()]);
  saved(some[0]).click(); await settled(await entered(some[0])); await home(); await pause(300);
  await dump('after opening an archived one', [count(), rows().length, (await project(some[0])).archived]);
  await runCommand('Project storage');
  const box = await until(() => all('details').find(node => node.open && node.innerText.startsWith('Project storage')), 'storage'); await pause(2500);
  await dump('storage', seen(box)); await dump('where it stands', [box.getBoundingClientRect().top, box.getBoundingClientRect().bottom, innerHeight]);
  await dump('estimate', await navigator.storage.estimate());
  await dismiss();
});
check('L6 private workspace leaves nothing and says so', async () => {
  await home(); await search('');
  const before = (await allProjects()).length;
  const stores = async () => { const db = await request(indexedDB.open('rzweb-contexts')); const out = {}; for (const name of db.objectStoreNames) out[name] = await request(db.transaction(name).objectStore(name).count()); db.close(); return out; };
  const had = await stores();
  privately().click();
  await until(() => says('stay in memory'), 'private');
  await dump('private words', all('label').find(node => node.innerText.includes('Private workspace')).parentElement.innerText);
  const engine = await launch('hidden hold', await sample('relay-stripped'));
  await analyzed(engine);
  await select('fcn.00401126'); await rename('fcn.00401126', 'secret_course'); await until(() => named('secret_course'), 'the name');
  await dump('state private', [find('[title^="Project state"]')?.title, seen(find('footer') ?? document.body).slice(0, 400)]);
  await runCommand('Save project').catch(error => log('>> save in private: ' + error.message)); await pause(800);
  await dump('after save', [alerts(), told(), dialog() ? seen(dialog()) : '']); await dismiss();
  expect((await allProjects()).length === before, 'a private project was saved');
  await dump('stores', [had, await stores()]);
  asked.length = 0; page.answer = true; find('[title="Back to home"]').click(); await until(upload, 'home'); page.answer = false;
  await dump('asked on leaving', asked);
  const keys = Object.keys(localStorage).filter(key => localStorage[key].includes('hidden hold') || localStorage[key].includes('secret_course'));
  const caches1 = []; for (const name of await caches.keys()) for (const kept of await (await caches.open(name)).keys()) if (kept.url.includes('hidden')) caches1.push(kept.url);
  await dump('left behind', [keys, caches1, await stores(), says('hidden hold')]);
  if (privately().checked) privately().click();
});
check('L8 slices of a universal file and two targets of one raw file', async () => {
  const inside = async () => { await home(); give(await until(upload, 'home'), new Blob([await fixture('universal')]), 'two in one'); return until(() => { const found = [...field('Files inside')?.querySelectorAll('[role=option]') ?? []]; return found.length === 2 && found; }, 'both files'); };
  await inside(); await dump('page', seen(find('main')).slice(0, 900));
  for (const at of [0, 1]) {
    const row = (await inside())[at]; const text = row.innerText; row.click(); await pause(1500);
    await dump('chosen ' + text, [facts(), all('button').map(node => node.textContent.trim()).filter(Boolean).filter(text => /open|analy/i.test(text))]);
    await pressed('Analyze'); await until(() => address() && functions().length, 'functions of ' + text); await pause(600);
    await dump('functions of it', functions().map(row => row.dataset.functionAddress + ' ' + row.dataset.functionName).slice(0, 12));
    await view('Disasm'); await until(() => listing(), 'listing'); await dump('listing', [document.title, listing().slice(0, 400)]);
  }
  // the outer file has no format of its own to open.
  await inside(); await pressed('Analyze'); await pause(4000); await dump('the outer file itself', [document.title, address(), functions().length, alerts(), dialog() ? seen(dialog()) : '']); await dismiss().catch(() => {});
  // e3a00001 e12fff1e: mov r0,1; bx lr for arm. the same eight bytes for mips.
  const raw = new Blob([Uint8Array.from([1, 0, 0xa0, 0xe3, 0x1e, 0xff, 0x2f, 0xe1, 0x01, 0, 0xa0, 0xe3, 0x1e, 0xff, 0x2f, 0xe1])]);
  for (const [name, arch, bits, base] of [['raw as arm', 'arm', '32', '0x8000'], ['raw as mips', 'mips', '32', '0x40000']]) {
    await offered(name, raw);
    choose(field('Target profile'), [...field('Target profile').options].find(option => option.textContent.includes('Another processor')).value);
    type(await until(() => field('Raw base address'), 'base'), base);
    await until(() => field('Processor')?.options.length > 50, 'processors'); choose(field('Processor'), arch);
    await until(() => field('Bits'), 'bits'); choose(field('Bits'), bits); await pause(1000);
    await dump(name, facts());
    choose(depthOf(), '0'); await pressed('Open');
    // the second one meets the first saved project of these bytes.
    await until(() => ready(name) || dialog(), 'the workspace or a question');
    if (dialog()) { await dump('question', seen(dialog())); (button('New project', dialog()) ?? button('New project')).click(); }
    await settled(await entered(name)); await view('Disasm'); await until(() => listing(), 'listing');
    await dump(name + ' listing', [address(), listing().slice(0, 300)]);
  }
  for (const name of ['raw as arm', 'raw as mips']) { await home(); await settled(await resume(name)); await view('Disasm'); await until(() => listing(), 'listing'); await dump(name + ' again', [address(), listing().slice(0, 160)]); }
});

check('keep the log', async () => { throw new Error('only so that the log is kept'); });
await run('accept ff6');
