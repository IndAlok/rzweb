// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-accept-wk2.mjs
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
const jobs = () => field('Running work'); const status = () => find('[title="Show running work"]');
const calls = n => { const c = new Uint8Array(n * 16).fill(0xcc); for (let i = 0; i < n; i++) c.set(i < n - 1 ? [0xe8, 11, 0, 0, 0, 0xc3] : [0xc3], i * 16); return K.program(c); };
const key = (name, o) => find('.xterm-helper-textarea').dispatchEvent(new KeyboardEvent('keydown', { key: name, keyCode: { Tab: 9, Enter: 13, Escape: 27, ArrowUp: 38 }[name] ?? name.toUpperCase().charCodeAt(0), bubbles: true, cancelable: true, ...o }));
const last = () => screen().trimEnd().split('\n').pop(); const prompt = () => /^\[0x[0-9a-f]+\]>$/.test(last());
const answer = async t => { await until(prompt, 'prompt before ' + t + ' at ' + last()); submit(t); await until(() => screen().replace(/\s/g, '').includes(t.replace(/\s/g, '')) && prompt(), 'answer of ' + t, 30000); const s = screen().trimEnd(); return s.slice(s.lastIndexOf('> ' + t) + 2 + t.length).split('\n').slice(0, -1).join('\n').trim(); };
check('isolation', async () => note('isolated, shared memory, agent', [crossOriginIsolated, !!globalThis.SharedArrayBuffer, navigator.userAgent]));
check('jobs of another tab are shown, cancelled there, and the rest goes on', async () => {
  await analyzed(await launch('led', await fixture('led1'))); const n = workers.length; await add('behind', calls(24000)); const e = await until(() => workers[n], 'second'); engines.set('behind', e); await until(() => tab('behind')?.textContent.includes('aaa'), 'stage'); await show('led'); await until(() => /other tab/.test(status().textContent), 'count'); await note('footer', status().textContent);
  const at = await select('fib'); await note('usable meanwhile', [at, status().textContent]); status().click(); await until(jobs, 'list'); await pause(300); await note('list', jobs().textContent);
  const c = button('Cancel', jobs()); if (!c) return note('no cancel, it had ended', jobs().textContent); const t = performance.now(); c.click(); await until(() => /Cancelling|Nothing/.test(jobs().textContent), 'word', 2000); await note('word after ms', [performance.now() - t, jobs().textContent]); await until(() => /Nothing is running/.test(jobs().textContent), 'end', 120000); await note('ended after ms', performance.now() - t); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await show('behind'); await until(() => functions().length, 'functions'); await note('after cancel', [flat(field('Analysis')?.textContent), projectState()]);
});
check('terminal: answers, history, completion, paste, export, wrong command', async () => {
  await home(); await workspace('led', await fixture('led1')); await pane('terminal'); await until(prompt, 'prompt');
  await note('sum', await answer('%v 0x1110+1')); await note('p8', await answer('p8 8 @ obj.oddity+3')); await note('wrong', await answer('nosuchthing')); await note('ascii', await answer('ps @ str.gr')); await note('pdj', (await answer('pdq 3 @ sym.fib')).slice(0, 300)); await note('dbg', await answer('ood')); await note('shell', await answer('!ls')); await note('timing', find('[aria-label=Status]')?.textContent);
  key('ArrowUp'); await pause(200); await note('up', last()); key('c', { ctrlKey: true }); await until(prompt, 'prompt'); insert('af'); key('Tab'); await pause(600); await note('completion', flat(screen()).slice(-300)); key('c', { ctrlKey: true }); await until(prompt, 'prompt');
  insert('%v 1+1\n%v 2+2\nwhat\n%v 4+4\n'); await press('Run 4 commands', dialog); await until(() => screen().includes('Not run:'), 'stop at a mistake'); await until(prompt, 'p'); await note('pasted', flat(screen()).slice(-260));
  const a = await answer('wx 90'); await note('write while read only', a);
});
check('ctrl-c without shared memory: restart keeps saved work, session goes on', async () => {
  await home(); const e = await workspace('big', calls(9000)); await until(() => functions().length > 5, 'functions'); const first = functions()[2].dataset.functionName.split('.').pop(); await rename(first, 'kept_name'); await until(() => named('kept_name'), 'rename'); await settled(e); await pane('terminal'); await until(prompt, 'prompt');
  const at = address(); submit('aaa @@s:0 0xffff 1'); await until(() => says('Running…'), 'running'); await pause(500); key('c', { ctrlKey: true }); const t = performance.now();
  await until(() => question() || prompt(), 'question or end', 30000); await note('after ctrl-c', [performance.now() - t, flat(question()?.textContent), flat(screen()).slice(-300)]); if (!question()) return;
  await note('choices', buttons(question())); button('Keep waiting', question()).click(); await pause(1500); expect(says('Running…'), 'not running any more'); key('c', { ctrlKey: true }); await until(question, 'question again'); const known = workers.length; [...question().querySelectorAll('button')].find(b => /Restart/.test(b.textContent)).click();
  await until(() => workers.length > known && e.ended, 'new engine'); engines.set('big', workers.at(-1)); await until(() => ready('big'), 'back'); await settled(workers.at(-1)); await until(() => named('kept_name'), 'the name after the restart, ' + said()); await note('restarted', [performance.now() - t, projectState(), said().slice(0, 300), at, address()]); await until(prompt, 'prompt after restart'); await note('goes on', await answer('%v 7*6')); await select('kept_name'); await rename('kept_name', 'after_restart'); await until(() => named('after_restart'), 'edit after'); await settled(workers.at(-1)); await home(); await settled(await resume('big')); expect(named('after_restart'), 'kept after reopen');
});
check('cancel of the analysis, then restart engine by the menu', async () => {
  await home(); const e = await launch('cut', calls(30000)); await until(() => field('Analysis')?.textContent.includes('aaa'), 'stage'); await note('bar', field('Analysis').textContent); const t = performance.now(); button('Cancel', field('Analysis')).click(); await pause(200); await note('bar after', [field('Analysis')?.textContent, buttons(field('Analysis') ?? document.createElement('p'))]);
  await until(() => e.count('startAnalysis') || button('Restart engine', field('Analysis') ?? document), 'end or a restart', 120000); await note('ms', [performance.now() - t, e.count('startAnalysis')]); const known = workers.length; const b = button('Restart engine', field('Analysis') ?? document); if (b) b.click(); else await runCommand('Restart engine'); await pause(300); if (question()) { await note('asks', flat(question().textContent)); [...question().querySelectorAll('button')].find(b => /Restart/.test(b.textContent)).click(); } await until(() => workers.length > known, 'new engine'); engines.set('cut', workers.at(-1)); await until(() => ready('cut'), 'back'); await settled(workers.at(-1)); await note('after restart', [functions().length, projectState(), said().slice(0, 300), flat(field('Analysis')?.textContent)]); await view('Disasm'); await until(() => all('[data-offset]').length, 'listing');
});

await run('accept-wk2');
