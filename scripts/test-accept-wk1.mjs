// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-accept-wk1.mjs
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
const listedNames = () => all('[aria-label^="Organize "]').map(n => n.getAttribute('aria-label').slice(9));
const total = () => find('#library-title + [role=status]')?.textContent;
const search = async t => type(await until(() => field('Search projects'), 'search'), t);
let S = {};
check('home: 30 projects made by hand, the oldest found, forked, exported, removed, reopened', async () => {
  await analyzed(await launch('oldest-led', await fixture('led1')));
  await until(() => named('walk'), 'walk'); const at = await select('walk'); S.at = at;
  await rename('walk', 'my_walk'); await until(() => named('my_walk'), 'renamed'); await comment(at, 'größe 名前 wk'); await press('Save comment'); await until(() => line(at)?.textContent.includes('größe'), 'comment');
  const t = performance.now();
  for (let i = 0; i < 29; i++) { await home(); give(await until(upload, 'home'), new Blob([await fixture('led2'), 'n' + i]), 'proj-' + i); await press('Open without analysis'); await settled(await entered('proj-' + i)); }
  await home(); await note('29 opened in s', String((performance.now() - t) / 1000)); expect((await library()).length === 30, 'stored ' + (await library()).length);
  await until(() => listedNames().length, 'rows'); await note('count, rows', [total(), listedNames().length, listedNames().slice(0, 3), listedNames().at(-1)]);
  await note('storage words', [...document.querySelectorAll('main *, footer *')].filter(n => !n.children.length && /[KMG]i?B/.test(n.textContent)).slice(0, 6).map(n => n.textContent));
  await search('oldest'); await until(() => listedNames().length === 1, 'one match'); await note('after search', total());
  await search('nothing-like-it'); await until(() => !listedNames().length, 'no match'); await note('no match says', flat(find('#library-title')?.closest('section')?.innerText).slice(-200));
  await search('oldest'); await projectChoice('oldest-led', 'Fork'); await until(() => listedNames().length === 2, 'fork'); const f = listedNames().find(n => n !== 'oldest-led'); await note('fork', f);
  await settled(await resume(f)); await rename('my_walk', 'fork_walk'); await until(() => named('fork_walk'), 'in fork'); await home();
  await settled(await resume('oldest-led')); expect(named('my_walk') && !named('fork_walk'), 'the original follows the fork'); await home();
  await search(f); await projectChoice(f, 'Export'); const zip = await got(); S.zip = zip; await note('export', [zip.length, String.fromCharCode(...zip.slice(0, 8))]);
  asked.length = 0; page.answer = false; await projectChoice(f, 'Delete project'); await until(() => asked.length, 'question'); await note('asks', asked[0]); await pause(200); expect(await project(f), 'deleted although refused');
  page.answer = true; await projectChoice(f, 'Delete project'); await until(async () => !await project(f), 'deleted'); page.answer = false;
  give(find('input[accept*=".zip"]'), new Blob([zip]), 'p.zip'); await until(async () => await project(f), 'back: ' + said()); await search(f); await settled(await resume(f)); await until(() => named('fork_walk'), 'the fork name'); await select('fork_walk'); expect(line(S.at).textContent.includes('größe 名前 wk'), 'comment after import'); await home();
});
check('home: archive, wrong import, two of a file recognised', async () => {
  await search('proj-3'); const before = total(); await projectChoice('proj-3', 'Archive'); await until(() => !listedNames().includes('proj-3'), 'archived'); await note('archive', [before, total(), said()]);
  await search(''); await libraryChoice('Show archived'); await until(() => listedNames().includes('proj-3'), 'in archive'); await projectChoice('proj-3', 'Unarchive'); await libraryChoice('Show active'); await until(() => listedNames().length > 5, 'active');
  const n = (await library()).length; give(find('input[accept*=".zip"]'), new Blob(['PK\x03\x04 broken']), 'broken.zip'); await pause(1500); await note('broken import', said()); expect((await library()).length === n, 'count changed'); await K.closeNotices();
  give(find('input[accept*=".zip"]'), new Blob([S.zip.slice(0, S.zip.length >> 1)]), 'cut.zip'); await pause(1500); await note('cut import', said()); expect((await library()).length === n, 'count changed'); await K.closeNotices();
  give(await until(upload, 'home'), new Blob([await fixture('led1'), 'oldest-led']), 'other-name'); await until(() => facts().length, 'facts'); await pause(400); await note('known file', flat(find('main').innerText).slice(0, 900));
});
const offered = async (name, data) => { await home(); give(await until(upload, 'home'), new Blob([data]), name); await until(() => says(name) && facts().length, 'facts of ' + name); };
check('picker: facts, wrong values', async () => {
  await offered('led', await fixture('led1')); await note('facts', facts());
  for (const v of ['-1', '0x', '12abc', '0x10000000000000000', '99999999999999999999999', '0xfffffffffffff000', '0x1', '']) { type(field('Base address'), v); await pause(900); const e = [...new Set(all('[role=alert],[aria-live] ,p').filter(n => /address|base|load/i.test(n.textContent)).map(n => flat(n.textContent)))].slice(0, 3); await note('base ' + v, [!!button('Analyze'), fact('Base address'), e]); }
});
check('picker: raw twice with two targets, no crossing', async () => {
  const raw = await fixture('raw.bin');
  const as = async (name, arch, bits, base, big) => { await offered(name, raw); pick(field('Target profile'), 'Another processor'); await until(() => field('Processor')?.options.length > 50, 'processors'); choose(field('Processor'), arch); await until(() => field('Bits'), 'bits'); choose(field('Bits'), String(bits)); if (big) choose(field('Byte order'), 'true');
    for (const wrong of ['', 'zz', '-4', '0x1ffffffffffffffff']) { type(field('Raw base address'), wrong); await pause(300); await note(name + ' raw base "' + wrong + '"', [!!button('Analyze'), says('unsigned 64-bit')]); }
    type(field('Raw base address'), base); await until(() => fact('Base address')[2] === base && button('Analyze'), 'target'); await press('Analyze'); await until(() => address() || dialog(), 'open'); const again = [...document.querySelectorAll('[role=dialog] button')].find(n => n.textContent === 'New project'); again?.click(); await settled(await entered(name)); await view('Disasm'); await until(() => all('[data-offset]').length, 'lines'); return [address(), all('[data-offset]').slice(0, 3).map(r => flat(r.textContent)).join(' / '), (await project(name)).target]; };
  const a = await as('raw-mips', 'mips', 32, '0x10000', true), b = await as('raw-arm', 'arm', 32, '0x8000'); await note('mips', a); await note('arm', b); await home();
  await settled(await resume('raw-mips')); await until(() => all('[data-offset]').length, 'lines'); const again = all('[data-offset]').slice(0, 3).map(r => flat(r.textContent)).join(' / '); await note('mips again', [address(), again]); expect(again === a[1], 'crossed');
});
check('picker: slices and members', async () => {
  for (const name of ['universal', 'two.a', 'samples.a']) { await home(); give(await until(upload, 'home'), await fixture(name), name); await until(() => field('Files inside') || facts().length || /cannot|not /.test(said()), 'inside ' + name); await pause(500); const m = [...field('Files inside')?.querySelectorAll('[role=option]') ?? []]; await note(name, [m.map(n => flat(n.textContent)), said().slice(0, 300)]);
    if (name !== 'universal') continue; for (const [i, x] of m.entries()) { if (i) { await home(); give(await until(upload, 'home'), await fixture(name), name); } const o = await until(() => field('Files inside')?.querySelectorAll('[role=option]')[i], 'slice'); const known = workers.length; o.click(); await until(() => workers.length > known && address(), 'slice opens'); await settled(workers.at(-1)); await view('Disasm'); await until(() => all('[data-offset]').length, 'lines'); await note('slice ' + i, [find('button[aria-pressed=true][title]').title, address(), all('[data-offset]').slice(0, 2).map(r => flat(r.textContent))]); } }
  await home(); give(await until(upload, 'home'), new Blob([]), 'empty'); await pause(1500); await note('empty file', [said(), !!button('Analyze')]);
});

await run('accept-wk1');
