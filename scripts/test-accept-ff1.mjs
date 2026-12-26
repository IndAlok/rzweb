// by hand, part ff1. RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-accept-ff1.mjs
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
  'relay2': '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',
  'relay-stripped': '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',
  'zoo': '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',
};
const kinds = ['relay', 'relay2', 'relay-stripped', 'zoo'];
const names = Array.from({ length: 30 }, (_, i) => `ship ${String(i + 1).padStart(2, '0')} ${kinds[i % 4]}`);
const search = async text => type(await until(() => field('Search projects'), 'the search'), text);
const rows = () => all('[aria-label^="Organize "]').map(node => node.getAttribute('aria-label').slice(9));
const count = () => document.querySelector('#library-title + [role=status]')?.textContent;

check('L1 thirty files opened one after another by the page', async () => {
  const data = { relay: await sample('relay'), relay2: await sample('relay2'), 'relay-stripped': await sample('relay-stripped'), zoo: await sample('zoo') };
  for (const [i, name] of names.entries()) {
    await home();
    give(await until(upload, 'home'), new Blob([data[kinds[i % 4]], name]), name);
    await until(() => says(name) && facts().length && !says('Reading…'), 'facts');
    choose(await until(() => depthOf(), 'depth'), i === 6 ? '2' : '0');
    await pressed(i === 6 ? 'Analyze' : 'Open');
    const engine = await entered(name);
    if (i === 6) await analyzed(engine); else await settled(engine);
  }
  await home();
  await until(() => rows().length >= 30 || field('Search projects'), 'library');
  await dump('count and rows', [count(), rows().length, rows().slice(0, 4), rows().at(-1)]);
  await dump('page', seen().slice(0, 2500));
  expect((await allProjects()).length === 30, 'projects ' + (await allProjects()).length);
  if (rows().length < 30) await dump('buttons', all('button').map(node => node.textContent.trim() || node.getAttribute('aria-label')).filter(text => /more|next|show/i.test(text)));
});

check('L2 search by name, tag, hash, format, notes and nothing', async () => {
  await home();
  window.prompt = () => ' Harbour , north , harbour';
  await projectChoice('ship 07 relay-stripped', 'Edit tags');
  await until(async () => (await project('ship 07 relay-stripped')).tags?.length, 'tags');
  window.prompt = () => null;
  const old = await project('ship 07 relay-stripped');
  await dump('tags', old.tags);
  const out = {};
  for (const text of ['ship 0', 'SHIP 07', 'harbour', '#north', '#nort', old.artifactHash.slice(0, 12), 'elf', 'zoo', '   ', 'no such ship', '.*', '#']) {
    await search(text); await pause(250);
    out[text] = [count(), rows().length, rows()[0]];
  }
  await dump('searches', out);
  await search('no such ship'); await pause(200);
  await dump('empty answer', seen(field('Search projects').closest('section') ?? document.body).slice(0, 600));
});

check('L3 rename to nothing, long, a name that exists, and markup', async () => {
  await search('ship 0');
  for (const [i, to] of [' ', 'ship 02 relay2', '<b>x</b> "q"', 'n'.repeat(400)].entries()) {
    const from = names[2 + i];
    window.prompt = () => to;
    await projectChoice(from, 'Rename'); await pause(600);
    const now = (await allProjects()).map(row => row.name);
    await dump(`rename ${from} to ${to.slice(0, 20)}`, [now.includes(from), now.filter(name => name === to).length, told(), alerts()]);
    if (!now.includes(from)) {
      window.prompt = () => from;
      if (now.filter(name => name === to).length === 1) { await search(to.slice(0, 60)); await projectChoice(to, 'Rename'); await until(() => project(from), 'the first name again'); await search('ship 0'); }
      else await dump('left as', to);
    }
  }
  window.prompt = () => null;
  await dump('names after', (await allProjects()).map(row => row.name.slice(0, 40)).sort());
});

check('L4 the older one is forked, exported, removed and opened again', async () => {
  await home();
  await search('#north');
  await until(() => saved('ship 07 relay-stripped'), 'the older one');
  let engine = await (async () => { saved('ship 07 relay-stripped').click(); return entered('ship 07 relay-stripped'); })();
  await settled(engine);
  await until(() => functions().length, 'functions');
  const before = functions().map(row => row.dataset.functionName);
  await dump('functions stripped', functions().map(row => row.dataset.functionAddress + ' ' + row.dataset.functionName));
  await select('main').catch(error => log('no main: ' + error.message));
  await rename('main', 'steer');
  await until(() => named('steer'), 'the new name');
  await comment(address(), 'kept — ναι');
  await pressed('Save comment');
  await until(() => says('kept — ναι'), 'comment');
  await runCommand('Save project');
  await settled(engine); await pause(1000);
  await home();
  await search('#north');
  await projectChoice('ship 07 relay-stripped', 'Fork');
  await until(async () => (await allProjects()).length === 31, 'the fork');
  const all1 = await allProjects();
  const fork = all1.find(row => row.name.includes('07') && row.name !== 'ship 07 relay-stripped') ?? all1.filter(row => row.name === 'ship 07 relay-stripped')[1];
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
  if (fork) { engine = await resume(fork.name); await settled(engine); await until(() => functions().length, 'functions of the fork'); await dump('fork has', functions().map(row => row.dataset.functionName).filter(name => /steer|other|main/.test(name))); }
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
  await until(dialog, 'storage'); await pause(1500);
  await dump('storage', seen(dialog()));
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
  await select('main'); await rename('main', 'secret_course'); await until(() => named('secret_course'), 'the name');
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

check('L7 facts, wrong values and depths', async () => {
  await offered('zoo.elf', await sample('zoo'));
  await dump('facts zoo', facts());
  for (const value of ['zz', '-1', '0x123', '4096', '0xfffffffffffff000', '0x10000000000000000', '1e3', ' 0x500000 ']) {
    type(field('Base address'), value); await pause(1200);
    await dump('base ' + value, [facts().filter(row => /Base|Entry/.test(row)), Boolean(button('Analyze')), alerts(), all('[id$=error], [aria-invalid=true]').map(node => node.textContent || node.value), all('p').map(node => node.innerText).filter(text => /address|loaded|base/i.test(text)).slice(0, 4)]);
  }
  type(field('Base address'), '');
  const made = {};
  for (const [depth, name] of [['0', 'depth none'], ['1', 'depth aa'], ['2', 'depth aaa'], ['3', 'depth aaaa']]) {
    await offered(name, new Blob([await sample('zoo'), name]));
    if (depth === '0') await dump('depths', [...depthOf().options].map(node => node.value + ' ' + node.textContent));
    choose(depthOf(), depth); await pressed(depth === '0' ? 'Open' : 'Analyze');
    const engine = await entered(name); if (depth === '0') await settled(engine); else await analyzed(engine);
    await pause(300);
    made[name] = functions().map(row => row.dataset.functionAddress + ' ' + row.dataset.functionName);
  }
  await dump('functions by depth', Object.entries(made).map(([name, list]) => name + ' ' + list.length));
  await dump('aaaa of zoo', made['depth aaaa']);
});

check('L8 slices of a universal file and two targets of one raw file', async () => {
  await offered('two in one', await fixture('universal'));
  await dump('facts universal', facts());
  const slices = all('select').filter(node => node.getClientRects().length).map(node => [node.getAttribute('aria-label') ?? node.labels?.[0]?.innerText.split('\n')[0], [...node.options].slice(0, 6).map(option => option.textContent)]);
  await dump('selects', slices);
  const slice = all('select').find(node => [...node.options].some(option => /arm/i.test(option.textContent) && /x86/i.test([...node.options].map(o => o.textContent).join())) && node.options.length < 5);
  const files = [...field('Files inside')?.querySelectorAll('[role=option]') ?? []].map(node => node.innerText);
  await dump('inside', files);
  if (slice) for (const option of [...slice.options]) {
    await offered('slice ' + option.textContent, new Blob([await fixture('universal')]));
    const again = all('select').find(node => node.options.length === slice.options.length && node.options[0].textContent === slice.options[0].textContent);
    choose(again, option.value); await pause(1200); await dump('slice ' + option.textContent, facts());
    await pressed('Analyze'); await analyzed(await entered('slice ' + option.textContent)); await pause(300);
    await dump('functions of it', functions().map(row => row.dataset.functionAddress + ' ' + row.dataset.functionName).slice(0, 12));
    if (functions().length) { await view('Disasm'); await until(() => heading(), 'listing'); await dump('listing', listing().slice(0, 400)); }
  }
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
await run('accept ff1');
