// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-accept-wk5.mjs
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
check('a project of the server opens here and goes back', async () => {
  give(await until(() => find('input[accept*=".zip"]'), 'input'), await fixture('from-server.rzwebprj'), 'from-server.rzwebprj'); await until(() => named('srv_walk') || saved('from-server') || /not|cannot/.test(said()), 'import'); await note('import', said()); if (!named('srv_walk')) await resume('from-server'); await until(() => named('srv_walk'), 'name of the server'); const at = await select('srv_walk'); expect(line(at).textContent.includes('größe 名前 srv'), 'comment of the server'); await note('opened', [functions().length, at, projectState()]);
  await rename('price', 'page_price'); await until(() => named('page_price'), 'rename'); const f = named('fib').dataset.functionAddress; await select('fib'); await comment(f, 'aus webkit — 名'); await press('Save comment'); await until(() => line(f)?.textContent.includes('aus webkit'), 'comment'); await settled(K.workers.at(-1)); await runCommand('Save project'); const d = await got(); const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', d))].map(b => b.toString(16).padStart(2, '0')).join('');
  const b = btoa([...d].map(x => String.fromCharCode(x)).join('')); await log('@size ' + d.length + ' ' + h); for (let i = 0; i < b.length; i += 6000) await log('@b ' + b.slice(i, i + 6000)); });

await run('accept-wk5');
