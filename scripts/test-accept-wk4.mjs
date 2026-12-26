// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-accept-wk4.mjs
import * as K from '/suite/page-kit.mjs';
import * as F from '/suite/frame-kit.mjs';
const { active, add, address, all, analyzed, asked, bytesAt, byteAtCursor, byteCommand, button, check, choice, choose, command, comment, details, dismiss, engines, entered, expect, explorer, fillDisk, find, fixture, frame, functions, give, go, graph, heading, history, home, insert, launch, libraryChoice, line, listed, listing, log, menuItem, named, notices, offer, offers, open, openPalette, openSettings, page, pane, pause, places, problems, project, projectChoice, projectRow, projectState, question, readDownloads, readTerminal, ready, records, reads, rename, request, resume, rowChoice, run, runCommand, saved, says, screen, select, settled, show, spoken, store, stroke, submit, tab, tabs, type, unlock, until, upload, view, workers, workspace } = K;
readTerminal();
const got = readDownloads();
const field = (n, r = document) => r.querySelector('[aria-label="' + n + '"]');
const dialog = () => find('[role=dialog]');
const flat = s => (s ?? '').replace(/\s+/g, ' ').trim();
const note = (k, v) => log('# ' + k + ': ' + flat(typeof v === 'string' ? v : JSON.stringify(v)).slice(0, 1500));
const library = () => store('contexts', 'readonly', r => request(r.getAll()));
const press = async (name, root = () => document) => (await until(() => root() && button(name, root()), 'button ' + name)).click();
const label = (name, tag = 'select', root = document) => [...root.querySelectorAll('label')].find(n => flat(n.textContent).startsWith(name))?.querySelector(tag);
const pick = (sel, words) => choose(sel, [...sel.options].find(o => o.textContent.includes(words)).value);
const said = () => flat([...notices(), ...all('[role=alert]'), ...all('[role=status]')].map(n => n.textContent).join(' | '));
const buttons = (r = document) => [...new Set([...r.querySelectorAll('button,select,input')].filter(n => n.getClientRects().length).map(n => (n.tagName[0] === 'B' ? '' : n.tagName + ':') + flat(n.getAttribute('aria-label') || n.title || n.textContent).slice(0, 40)))].join(' ; ');
const facts = () => [...field('File facts')?.tBodies[0].rows ?? []].map(row => [...row.cells].map(c => flat(c.textContent)));
const fact = l => facts().find(r => r[0] === l) ?? [];
const text = d => new TextDecoder().decode(d);
const trows = () => all('main [aria-label$=" records"] tbody tr');
const cells = r => [...r.querySelectorAll('[data-column]')].map(c => flat(c.textContent)).join(' | ');
check('companions: source lines, wrong and right debug file', async () => {
  await analyzed(await launch('strip', await fixture('led-stripped'))); await view('Explorer'); await note('functions before', functions().length); await runCommand('Project files').catch(e => note('no command', e.message)); await pause(800); const where = () => field('Files of this project') ?? dialog() ?? find('main'); await note('files', [flat(where().innerText).slice(0, 500), buttons(where()).slice(0, 400), all('input[type=file]').map(n => n.getAttribute('aria-label'))]);
  const inp = () => [...where().querySelectorAll('input[type=file]')][0] ?? all('input[type=file]').find(n => /debug|companion|project file/i.test(n.getAttribute('aria-label') ?? '')); if (!inp()) return note('no input', '');
  give(inp(), await fixture('other.debug'), 'other.debug'); await pause(2500); await note('wrong', [flat(where().innerText).slice(0, 600), said().slice(0, 300)]); give(inp(), await fixture('led.debug'), 'led.debug'); await pause(4000); await note('right', [flat(where().innerText).slice(0, 700), said().slice(0, 300), functions().slice(0, 40).map(r => r.dataset.functionName)]); await dismiss().catch(() => 0);
});
check('comparison of two builds', async () => {
  await home(); await analyzed(await launch('one', await fixture('led1'))); await add('two', await fixture('led2')); await analyzed(await entered('two')); await runCommand('Compare analysis'); const p = await until(() => label('Baseline project'), 'form'); const id = await until(() => [...p.options].find(o => o.textContent.startsWith('one,'))?.value, 'one'); choose(p, id); const rv = await until(() => [...label('Baseline revision').options].find(o => o.textContent.startsWith('analysis,'))?.value, 'revision'); choose(label('Baseline revision'), rv); await press('Compare'); const sc = await until(() => label('Scope'), 'differences'); choose(sc, 'functions'); await pause(700); await note('functions', records('Analysis differences').map(c => c.slice(0, 5).join(' '))); await note('warnings', all('[aria-label="Before you read this comparison"] li').map(n => n.textContent)); await dismiss();
});
check('full storage: a save and a new file, then room', async () => {
  await home(); await settled(await resume('one')); await until(() => named('price'), 'price'); const free = fillDisk(); try { await rename('price', 'priced'); await pause(3500); await note('page side only, state', [projectState(), said().slice(0, 400)]); await home(); await note('home after', said().slice(0, 300)); give(await until(upload, 'home'), new Blob([await fixture('led2'), 'full']), 'nofit'); await until(() => button('Analyze'), 'analyze'); button('Analyze').click(); await pause(4000); await note('new file', [said().slice(0, 500), !!await project('nofit'), !!tab('nofit')]); } finally { free(); } if (!upload()) await home();
});
check('project file from the page and back, original bytes', async () => {
  await home(); const e = await resume('one'); await settled(e); await note('name after full storage', functions().map(r => r.dataset.functionName).filter(n => /pric/.test(n))); await runCommand('Save project'); const f = await got(); await fetch('/log?' + 'size ' + f.length); await note('head', String.fromCharCode(...f.slice(0, 8)));
  await home(); page.answer = true; await projectChoice('one', 'Delete project'); await until(async () => !await project('one'), 'gone'); page.answer = false; give(find('input[accept*=".zip"]'), new Blob([f]), 'one.rzwebprj'); await until(() => named('main') || saved('one'), 'back ' + said()); if (upload()) await resume('one'); await until(() => named('main'), 'main'); await note('same name', functions().map(r => r.dataset.functionName).filter(n => /pric/.test(n)));
  if (!upload()) await home(); const n = (await library()).length; give(find('input[accept*=".zip"]'), new Blob([f.slice(0, 900)]), 'cut.rzwebprj'); await pause(1500); await note('cut project file', [said().slice(0, 300), (await library()).length - n]);
});

await run('accept-wk4');
