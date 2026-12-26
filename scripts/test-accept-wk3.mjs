// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-accept-wk3.mjs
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
const map = () => field('Graph overview'); const box = n => ['x', 'y', 'width', 'height'].map(k => +n.getAttribute(k));
check('graph: edges of a switch and a loop, minimap drag, list, export', async () => {
  await analyzed(await launch('led', await fixture('led1'))); const at = await select('kind'); await view('Graph'); await until(() => button('Map'), 'graph'); if (!map()) button('Map').click(); await until(map, 'map'); await pause(500);
  const r = () => box(map().querySelector(':scope > rect')).map(Math.round); const a = r(), m = map().getBoundingClientRect(); await note('map', [a, map().querySelectorAll('g rect').length, Math.round(m.width)]);
  for (const [k, x, y] of [['pointerdown', .9, .9], ['pointermove', .8, .8], ['pointerup', .8, .8]]) map().dispatchEvent(new PointerEvent(k, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, button: 0, buttons: k === 'pointerup' ? 0 : 1, clientX: m.left + m.width * x, clientY: m.top + m.height * y })); await pause(400); await note('map after drag', r()); expect(r().join() !== a.join(), 'the map does not move the graph');
  await choice(() => button('Export'), 'JSON'); const g = JSON.parse(text(await got('cfg.json'))); await note('graph json', [Object.keys(g), g.nodes?.length ?? g.blocks?.length, g.edges?.length]); await note('list', K.graph().slice(0, 900));
  await view('Call Graph').catch(async e => note('views', await F.views())); await pause(1500); await note('call graph', flat(K.graph()).slice(0, 900));
});
check('listing, decompiler label, interior row, follow and back', async () => {
  const at = await select('orphan'); await note('head', heading()); await note('listing name', K.listingName()); await view(K.listingName()); await pause(1500); await note('decompiler', flat(find('main').innerText).slice(0, 600)); await select('price'); await note('lines', all('[data-offset]').slice(0, 5).map(x => flat(x.textContent)));
  await go('0x7fffffff0000'); await pause(1200); await note('unmapped', flat(find('main').innerText).slice(-200));
});
check('strings and flags', async () => {
  await view('Strings'); await until(() => trows().length, 'strings'); for (const q of ['größe', 'wide wk', 'two wk']) { type(field('Filter Strings'), q); await pause(500); await note(q, trows().map(cells)); }
  await view('Flags'); await until(() => trows().length, 'flags'); choose(await until(() => find('fieldset:not(:disabled) [aria-label="Flag operation"]'), 'form'), 'add'); type(field('Flag or space name'), 'wk mark;1'); type(await until(() => field('Flag address'), 'address'), '0x1180'); await pause(200); button('Create')?.click(); await pause(900); await note('bad flag name', said()); type(field('Flag or space name'), 'wk_mark'); type(field('Flag address'), '0x1181'); await press('Create'); type(field('Filter Flags'), 'wk'); await until(() => trows().some(r => r.textContent.includes('wk_mark')), 'flag'); await note('flags', trows().map(cells));
});
check('explorer: every table opens', async () => {
  await view('Explorer'); const types = await until(() => field('Record type'), 'types'); const ks = [...types.querySelectorAll('[data-table],option')].map(n => n.dataset.table ?? n.value).filter(Boolean); const out = [];
  for (const k of ks) { try { const t = await F.recordType(k); await until(() => t.isConnected && (trows().length || !/Loading|Reading/.test(find('main').innerText)), k, 15000); await pause(60); out.push(k + ' ' + (t.getAttribute('aria-rowcount') ?? trows().length)); } catch (e) { out.push(k + ' ! ' + e.message + flat(find('main').innerText).slice(-120)); } } await note('tables', out.join(', '));
  await explorer('isj', 'oddity'); await note('oddity', trows().map(cells)); });
check('types: header import and layout', async () => {
  await runCommand('Types').catch(() => view('Types')); await pause(1500); await note('types', [buttons(dialog() ?? find('main')).slice(0, 700), flat((dialog() ?? find('main')).innerText).slice(0, 300)]); type(find('input[aria-label*="ilter"],input[type=search]'), 'ledger'); await pause(900); await note('ledger', flat((dialog() ?? find('main')).innerText).slice(0, 700)); if (dialog()) await dismiss();
});
check('search: exact sets', async () => {
  const s = async (k, f, q) => { await runCommand('Search workspace').catch(async () => K.shortcut === 0); await until(() => field('Search query'), 'search form'); choose(field('Search in'), k); await pause(100); if (f) choose(field('Format'), f); type(field('Search query'), q); await press('Find'); await until(() => /match(es)? across|No match|not valid|Enter |Use /.test(document.body.innerText), 'result of ' + q, 20000); await pause(300); await note([k, f, q].join(' '), [/[^\n]*match[^\n]*across[^\n]*|No match[^\n]*|[^\n]*not valid[^\n]*/.exec(document.body.innerText)?.[0], all('[aria-label="Workspace matches records"] tbody tr').slice(0, 5).map(cells)]); await dismiss(); };
  const d = new Uint8Array(await new Blob([await fixture('led1'), 'led']).arrayBuffer()); const count = p => { let n = 0; for (let i = 0; i + p.length <= d.length; i++) if (p.every((b, j) => d[i + j] === b)) n++; return n; }; await note('expected 0000, last led, magic', [count([0, 0, 0, 0, 0, 0, 0, 0]), count([108, 101, 100]), count([0x88, 0x77, 0x66])]);
  await s('bytes', 'hex', '0000000000000000'); await s('bytes', 'hex', '6c6564'); await s('bytes', 'hex', '887766'); await s('bytes', 'hex', 'zz'); await s('mapped', 'regex', 'w[io].e? wk'); await s('mapped', 'regex', 'ld['); await s('bytes', 'hex', 'deadbeefcafe');
});

await run('accept-wk3');
