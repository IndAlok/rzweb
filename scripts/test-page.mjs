// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-page.mjs npm run test:offline
import {
  log, find, all, button, says, pause, frame, painted, workers, engines, asked, check, page, expect, until, announced, request, store,
  project, type, choose, give, fixture, tab, active, address, ready, upload, saved, question, entered, launch, add,
  resume, show, home, settled, analyzed, workspace, view, listingName, functions, named, open, line, listing, heading,
  graph, byteAtCursor, select, go, pane, command, rename, comment, unlock, history, shortcut, openPalette, dismiss,
  callChain, longFunction, run, runCommand, atOnce, searching, choice, projectChoice, rowChoice, listed,
} from '/suite/page-kit.mjs';

check('every open view follows a rename', async () => {
  const engine = await workspace('alpha');
  const inc = named('inc').dataset.functionAddress;
  const main = await select('main');
  await pane('terminal');
  const read = {
    Disasm: listing,
    Graph: graph,
    [listingName()]: () => find('[aria-label="Function listing"]')?.textContent ?? '',
    Xrefs: () => find('[aria-label="Cross-references records"]')?.textContent ?? '',
    Flags: () => find('[aria-label="Flags records"]')?.textContent ?? '',
    'Call graph': graph,
  };
  const missed = [];
  const first = named('inc').dataset.functionName;
  let current = first;
  for (const [name, content] of Object.entries(read)) {
    await view(name);
    if (name === 'Flags') type(await until(() => find('[aria-label="Filter Flags"]'), 'flag filter'), inc);
    await until(() => content().includes(current), current + ' in ' + name).catch(() => missed.push(name + ' when opened'));
    current = 'step_' + name.replace(/\W/g, '_').toLowerCase();
    await command(engine, 'afn ' + current + ' @ ' + inc);
    await until(() => content().includes(current), current).catch(() => missed.push(name));
    expect(address() === main, name + ' moved to ' + address());
  }
  await command(engine, 'afn ' + first + ' @ ' + inc);
  await until(() => named('inc'), 'first name');
  expect(!missed.length, 'the old name stayed in ' + missed.join(', '));
});

check('listing, graph and hex show each edit, undo, redo and restore', async () => {
  const engine = await workspace('alpha');
  const main = await select('main');
  const inc = named('inc');
  const missed = [];
  const see = async (what, probe) => until(probe, what).catch(() => missed.push(what));
  await pane('terminal');
  await runCommand('Snapshot this project');
  await until(() => says('Snapshot saved'), 'saved snapshot');
  await unlock();
  // the listing request after the comment arrives with the rename already queued.
  engine.hold('getFunctionDetails');
  await command(engine, 'CCu held_note @ ' + main);
  await rename(inc.dataset.functionName.split('.').pop(), 'held_name');
  await pause(300);
  engine.release();
  await see('comment typed in the terminal', () => line(main)?.textContent.includes('held_note'));
  await see('name given in the function list', () => listing().includes('held_name'));
  await listed('Inspect selection');
  (await until(() => button('Decode overrides'), 'inspector')).click();
  const control = index => until(() => all('[role=dialog] form select')[index], 'override form');
  choose(await control(0), 'bits');
  for (const [bits, code] of [['16', 'push bp'], ['', 'push rbp']]) {
    choose(await control(1), bits);
    (await until(() => button('Apply override'), 'free form')).click();
    await see(code + ' after a decode override', () => line(main)?.textContent.includes(code));
  }
  await until(() => button('Apply override'), 'saved override');
  await dismiss();
  await command(engine, 'wx 90 @ ' + main);
  await see('patched instruction', () => line(main)?.textContent.includes('nop'));
  await view('Graph');
  await see('patched instruction in the graph', () => graph().includes('nop') && graph().includes('held_name'));
  await view('Disasm');
  await pane('hex');
  await runCommand('Undo byte edit');
  await see('undone patch', () => line(main)?.textContent.includes('push'));
  await runCommand('Redo byte edit');
  await see('patch done again', () => line(main)?.textContent.includes('nop'));
  await pane('terminal');
  await rowChoice(() => line(main), 'Show in hex');
  await until(() => byteAtCursor() === '90', 'patched byte in hex');
  await command(engine, 'wx cc @ ' + main);
  await see('typed byte in the open hex view', () => byteAtCursor() === 'cc');
  await history();
  button('Restore', all('[role=dialog] article').find(row => row.querySelector('strong').textContent.startsWith('Snapshot'))).click();
  await until(() => says('Restored snapshot'), 'restored revision');
  await see('restored byte in the open hex view', () => byteAtCursor() === '55');
  await dismiss();
  await view('Disasm');
  await see('restored listing', () => line(main)?.textContent.includes('push') && listing().includes('.inc') && !listing().includes('held_note'));
  await view('Graph');
  await see('restored graph', () => graph().includes('push') && !graph().includes('held_name'));
  expect(address() === main, 'moved to ' + address());
  expect(!missed.length, 'missing ' + missed.join(', '));
});

check('open forms survive a refresh', async () => {
  const engine = await workspace('alpha');
  const main = await select('main');
  await pane('terminal');
  await view('Flags');
  type(await until(() => find('[aria-label="Filter Flags"]'), 'filter'), main);
  await until(() => find('[aria-label="Flags records"]')?.textContent.includes(main), 'flags');
  type(find('[aria-label="Flag or space name"]'), 'half_typed');
  await command(engine, 'f+ follow_me @ ' + main);
  await until(() => find('[aria-label="Flags records"]').textContent.includes('follow_me'), 'new flag in the open view');
  expect(find('[aria-label="Flag or space name"]').value === 'half_typed', 'the flag form was cleared');
  expect(find('[aria-label="Filter Flags"]').value === main, 'the flag filter was cleared');
  await view(listingName());
  type(await until(() => find('[aria-label="Search listing"]'), 'listing search'), 'push');
  await command(engine, 'CCu seen_there @ ' + main);
  await until(() => find('[aria-label="Function listing"]')?.textContent.includes('seen_there'), 'comment in the listing');
  expect(find('[aria-label="Search listing"]').value === 'push', 'the listing search was cleared');
  await command(engine, 'CC- @ ' + main);
  await view('Graph');
  (await until(() => button('Map'), 'graph')).click();
  const mapped = () => until(() => Number(find('[aria-label="Graph overview"] > rect')?.getAttribute('width')), 'graph map');
  await mapped();
  // the height follows the window, which a new notice can shorten.
  const frame = () => [...find('[aria-label="Graph overview"] > rect').attributes]
    .filter(({ name }) => /^(x|y|width)$/.test(name)).map(({ value }) => Math.round(value)).join();
  const fitted = frame();
  find('[title="Zoom in"]').click();
  await until(() => frame() !== fitted, 'zoomed graph');
  await pause(200);
  // a zoomed graph rarely stands on a whole pixel.
  const place = () => ['x', 'y', 'width'].map(name => Number(find('[aria-label="Graph overview"] > rect').getAttribute(name)).toFixed(2)).join();
  const zoomed = place();
  const { functionName, functionAddress } = functions().find(row => /inc$|^step_/.test(row.dataset.functionName)).dataset;
  await command(engine, 'afn seen_zoomed @ ' + functionAddress);
  await until(() => graph().includes('seen_zoomed'), 'new name in the graph');
  button('Diagram').click();
  await mapped();
  expect(place() === zoomed, 'the graph moved from ' + zoomed + ' to ' + place());
  await command(engine, 'afn ' + functionName + ' @ ' + functionAddress);
});

check('a half-typed comment survives a row click and a refresh', async () => {
  const engine = await workspace('alpha');
  const main = await select('main');
  await pane('terminal');
  await comment(main, 'half typed');
  const loads = engine.count('getFunctionDetails');
  const other = all('[data-offset]')[2];
  other.click();
  await until(() => BigInt(address()) === BigInt(other.dataset.offset), 'the clicked row');
  await settled(engine);
  expect(find('[aria-label="Instruction comment"]')?.value === 'half typed', 'a row click dropped the text');
  expect(engine.count('getFunctionDetails') === loads, 'a row click read the function again');
  await command(engine, 'CCu elsewhere @ ' + BigInt(other.dataset.offset));
  await until(() => listing().includes('elsewhere'), 'the refreshed listing');
  expect(find('[aria-label="Instruction comment"]')?.value === 'half typed', 'a refresh dropped the text');
  open('main');
  await until(() => engine.count('getFunctionDetails') > loads + 1, 'a fresh listing after choosing the function again');
});

check('a finished edit never repaints another function or tab', async () => {
  const engine = await workspace('alpha');
  const main = named('main').dataset.functionAddress;
  const inc = await select('inc');
  const wrong = [];
  engine.hold('editAnnotation');
  await comment(inc, 'late note');
  button('Save comment').click();
  await until(() => engine.sent.size, 'sent comment');
  open('main');
  await pause(200);
  engine.release();
  await settled(engine);
  if (!heading().includes('main') || !line(main) || line(inc)) wrong.push('comment');
  await select('inc');
  engine.hold('editAnnotation');
  await rename('inc', 'late_name');
  open('main');
  await pause(200);
  engine.release();
  await settled(engine);
  if (!heading().includes('main') || !line(main) || line(inc)) wrong.push('rename');
  await until(() => named('late_name'), 'renamed function in the list');
  await add('beta');
  const beta = await analyzed(await entered('beta'));
  await select('inc');
  await show('alpha');
  await select('late_name');
  engine.hold('editAnnotation');
  await comment(inc, 'only in alpha');
  button('Save comment').click();
  await until(() => engine.sent.size, 'sent comment');
  await show('beta');
  engine.release();
  await settled(engine);
  await settled(beta);
  if (listing().includes('only in alpha') || !line(inc)) wrong.push('tab switch');
  expect(!wrong.length, 'the listing was replaced after a ' + wrong.join(', '));
});

check('a late listing is dropped when the address has moved on', async () => {
  const engine = await workspace('alpha');
  await select('main');
  const inc = named('_fini');
  engine.hold('getFunctionDetails');
  inc.querySelector('[aria-label^="Open function "]').click();
  await until(() => engine.held?.length, 'a slow listing');
  await view('Strings');
  await rowChoice(() => all('[aria-label="Strings records"] tbody tr').find(row => row.querySelector('[aria-label^="Virtual address "]')), 'References');
  const target = await until(() => address() !== inc.dataset.functionAddress && address(), 'the string address');
  engine.release();
  await settled(engine);
  await view('Disasm');
  await until(() => heading() || says('No instructions here'), 'the listing');
  await settled(engine);
  expect(!line(inc.dataset.functionAddress), 'the function at ' + inc.dataset.functionAddress + ' is shown at ' + target);
  expect(line(target), 'no listing at ' + target);
});

check('a jump opens the function that owns the address', async () => {
  const engine = await workspace('alpha');
  await select('main');
  const rows = all('[data-offset]').map(row => BigInt(row.dataset.offset));
  // with a block behind main, this function's range spans main.
  await pane('terminal');
  await command(engine, 'afb+ ' + named('_init').dataset.functionAddress + ' ' + (rows.at(-1) + 1n) + ' 1');
  await settled(engine);
  await select('entry0');
  go(rows[1]);
  await until(() => line(rows[1]) && heading(), 'listing at ' + rows[1]);
  expect(heading().includes('main'), 'an address in main opens ' + heading());
  await listed('Linear from selection');
  await until(() => heading().startsWith('Linear'), 'linear page');
  await view('Graph');
  await until(() => /mov\s+edi/.test(graph()), 'graph of main');
  const start = await select('deregister_tm_clones');
  const second = all('[data-offset]')[1].dataset.offset;
  line(second).click();
  await command(engine, 'af- @ ' + start);
  await until(() => heading().startsWith('Linear') && line(second), 'instructions of the removed function');
  expect(!line(start) && BigInt(address()) === BigInt(second), 'moved to ' + address());
});

check('each tab keeps its own input, view, commands and lock', async () => {
  const alpha = await workspace('alpha');
  const main = await select('main');
  const wrong = [];
  await add('beta');
  const beta = await analyzed(await entered('beta'));
  await show('alpha');
  await view('Disasm');
  await choice(() => named('main').querySelector('[title=More]'), 'Rename');
  type(await until(() => find('[aria-label="New function name"]'), 'rename box'), 'typed_in_alpha');
  await show('beta');
  if (find('[aria-label="New function name"]')) wrong.push('the rename box moved to the other tab');
  await show('alpha');
  if (find('[aria-label="New function name"]')) button('Cancel').click();
  alpha.hold('setWriteMode');
  (find('[title="Unlock editing"]') ?? find('[title="Lock editing"]')).click();
  await until(() => alpha.sent.size, 'lock request');
  await show('beta');
  await settled(beta);
  alpha.release();
  await pause(150);
  if (!find('[title="Unlock editing"]')) wrong.push('the other tab shows an open edit lock');
  await show('alpha');
  const started = workers.length;
  await add('gamma', await fixture('debug-pie'));
  const gamma = await until(() => workers[started], 'third engine');
  gamma.hold('open');
  await until(() => gamma.held, 'slow opening', 60000);
  const palette = await openPalette();
  type(palette, '> echo typed_for_gamma');
  await pause(100);
  palette.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await until(() => !searching(), 'sent palette command');
  await show('alpha');
  await view('Terminal');
  await pause(900);
  const typed = engine => engine.commands.includes('echo typed_for_gamma');
  if (typed(alpha)) wrong.push('the command ran in the other tab');
  gamma.release();
  engines.set('gamma', gamma);
  await show('gamma');
  await until(() => typed(gamma), 'command in its own tab')
    .catch(() => wrong.push('the command never ran in its own tab'));
  if (address() === main) wrong.push('the new tab opened at the address of the other one');
  expect(!wrong.length, wrong.join(', '));
});

check('each tab keeps the filter and the place of its function list', async () => {
  await workspace('alpha');
  await add('pie', callChain(300));
  await analyzed(await entered('pie'));
  const search = () => find('[aria-label="Search functions"]');
  const list = () => functions()[0].closest('[role=list]').parentElement;
  const wrong = [];
  list().scrollTop = 90;
  // a scaled screen stops between pixels. the scroll event is late, sometimes after the next tab.
  const place = list().scrollTop;
  expect(Math.abs(place - 90) < 1, 'the list cannot scroll, it stands at ' + place);
  await show('alpha');
  if (list().scrollTop) wrong.push('the place moved to the other tab');
  type(search(), 'main');
  await until(() => functions().length === 1, 'filtered functions');
  await show('pie');
  if (search().value) wrong.push('the filter moved to the other tab');
  await until(() => list().scrollTop === place, 'the place', 3000).catch(() => wrong.push('the place was lost'));
  await show('alpha');
  if (search().value !== 'main' || functions().length !== 1) wrong.push('the filter was lost');
  expect(!wrong.length, wrong.join(', '));
});

check('each tab keeps the filter and the order of its tables', async () => {
  await workspace('alpha');
  await add('pie', callChain(300));
  await analyzed(await entered('pie'));
  await show('alpha');
  const filter = title => until(() => find('[aria-label="Filter ' + title + '"]'), 'the table of ' + title);
  const sorted = () => find('main th[aria-sort=ascending]')?.textContent;
  const wrong = [];
  for (const title of ['Strings', 'Exports', 'Sections', 'Imports', 'Flags']) {
    await view(title);
    type(await filter(title), 'a');
    find('main th button').click();
    const column = await until(sorted, 'an order of ' + title);
    await show('pie');
    await show('alpha');
    if ((await filter(title)).value !== 'a') wrong.push('the filter of ' + title);
    if (sorted() !== column) wrong.push('the order of ' + title);
  }
  expect(!wrong.length, wrong.join(', ') + ' was lost');
});

check('switching back and forth while a file opens', async () => {
  const alpha = await workspace('alpha');
  const main = await select('main');
  const started = workers.length;
  await add('slow', await fixture('debug-pie'));
  const slow = await until(() => workers[started], 'second engine');
  slow.hold('open');
  await until(() => slow.held, 'slow opening', 60000);
  engines.set('slow', slow);
  await show('alpha');
  await until(() => line(main), 'listing of the first tab');
  tab('slow').click();
  await until(() => active('slow') && says('Opening this binary'), 'loading panel');
  expect(!says('No functions yet'), 'a file that still opens is said to have no functions');
  await show('alpha');
  slow.release();
  await pause(300);
  await settled(alpha);
  expect(active('alpha') && line(main) && !says('Opening this binary'), 'the late tab took over the page');
  await show('slow');
  await analyzed(slow);
  expect(named('sum') && !named('inc'), 'functions of the wrong file');
  expect(BigInt(address()) < 0x10000n, 'address of the wrong file: ' + address());
  await home();
  await until(() => workers.every(worker => worker.ended), 'ended engines');
  expect(!alpha.sent.size && !slow.sent.size, 'unanswered requests');
});

check('a removed function stays away after reopening and after another analysis', async () => {
  const engine = await workspace('removed');
  await pane('terminal');
  const inc = named('inc').dataset.functionAddress;
  const main = named('main').dataset.functionAddress;
  await command(engine, 'af- @ ' + inc);
  await until(() => !named('inc'), 'removed function');
  await unlock();
  await command(engine, 'wx 90 @ ' + main);
  await until(() => says('Project changes pending'), 'pending save', 5000).catch(() => undefined);
  await until(() => !says('Project changes pending'), 'saved project');
  await home();
  const told = announced('Project restored');
  const reopened = await resume('removed');
  await pause(1500);
  await settled(reopened);
  expect(!reopened.count('startAnalysis'), 'analysis started by itself');
  expect(named('main') && !named('inc'), 'the removed function is back');
  expect(announced('Project restored') > told, 'no word about the restored project');
  expect(says('has been edited') && says('What you named, marked or removed stays as it is.'), 'no word about a new analysis');
  (await until(() => button('Continue analysis'), 'a control to analyze again')).click();
  await analyzed(reopened);
  await until(() => !button('Continue analysis') && says('A function that you removed was found again and removed.'), 'the finished analysis');
  expect(named('main') && !named('inc'), 'the analysis brought the removed function back');
});

check('an unfinished analysis is shown and can be continued', async () => {
  // the last stage cannot be cancelled, so a late click retries with another file.
  let name, late;
  page.alter = data => { late ||= data.job?.phase === 'aaa'; };
  for (let i = 0; !i || late; i++) {
    expect(i < 5, 'the last stage ran after each cancel');
    late = false;
    name = 'stopped-' + i;
    await home();
    const engine = await launch(name, longFunction(624));
    await until(() => says('Running aa.') && button('Cancel'), 'first stage', 60000);
    button('Cancel').click();
    await until(() => engine.count('startAnalysis'), 'cancelled job', 60000);
  }
  page.alter = null;
  const before = functions().length;
  // a stage stopped midway is undone.
  await until(() => /Analysis (cancelled between stages|was stopped)/.test(find('[aria-label="Analysis"]')?.innerText), 'the reason in the page');
  await home();
  const reopened = await resume(name);
  await pause(500);
  expect(!reopened.count('startAnalysis'), 'analysis started by itself');
  expect(functions().length === before, 'functions of the last finished stage');
  (await until(() => button('Continue analysis'), 'a control to continue')).click();
  await analyzed(reopened);
  await until(() => !button('Continue analysis') && says('Analysis complete'), 'finished analysis');
});

check('a failed analysis is marked, kept in view and announced once', async () => {
  await workspace('alpha');
  const reason = 'aaa failed: out of memory. The results of aa were kept.';
  page.alter = (data, worker) => {
    if (worker !== engines.get('broken')) return;
    for (const job of [data.job, data.state?.job, data.result?.job]) {
      if (job && job.status === 'idle') Object.assign(job, { status: 'failed', phase: 'failed', message: reason });
    }
  };
  const started = workers.length;
  await add('broken');
  const engine = await until(() => workers[started], 'second engine');
  engines.set('broken', engine);
  engine.hold('job');
  await until(() => ready('broken') && engine.held, 'running job', 60000);
  await show('alpha');
  const plain = tab('broken').innerText;
  engine.release();
  await analyzed(engine);
  await until(() => tab('broken').textContent.includes('Analysis failed'), 'a mark on the background tab');
  expect(tab('broken').title.split('\n')[0] === 'broken' && tab('broken').innerText.startsWith(plain), 'the tab lost its name');
  const earlier = announced(reason);
  await show('broken');
  await until(() => says(reason), 'the reason after returning');
  await pause(300);
  expect(announced(reason) - earlier === 1, 'announced ' + (announced(reason) - earlier) + ' times');
  page.alter = null;
  (await until(() => button('Continue analysis'), 'a control to continue')).click();
  await until(() => !says(reason) && !tab('broken').textContent.includes('Analysis failed'), 'cleared failure');
});

const wall = /\b\d{1,2}:\d{2}\b/;
async function asksAfter(step, act) {
  const start = performance.now();
  act();
  const dialog = await until(question, 'question after ' + step);
  const seconds = (performance.now() - start) / 1000;
  await until(() => wall.test(dialog.textContent), 'time of the last save after ' + step);
  expect(all('[role=alertdialog]').length === 1, 'more than one question after ' + step);
  return seconds;
}
async function keepOpen() {
  button('Keep open', question()).click();
  await until(() => !question(), 'closed question');
  await pause(200);
  expect(!question() && find('[title="Back to home"]'), 'asked again or left the page');
}

check('leaving with an engine that never answers', async () => {
  const engine = await workspace('alpha');
  const main = await select('main');
  await pane('terminal');
  await add('beta');
  await analyzed(await entered('beta'));
  await show('alpha');
  await pane('terminal');
  await command(engine, 'CCu late_note @ ' + main);
  engine.hold();
  const missed = [];
  const waited = [];
  const ways = {
    'closing the tab': () => find('[aria-label="Close alpha"]').click(),
    'going home': () => find('[title="Back to home"]').click(),
    'browser back': () => window.history.back(),
  };
  for (const [name, act] of Object.entries(ways)) {
    try {
      waited.push(await asksAfter(name, act));
      await keepOpen();
      expect(tab('alpha') && tab('beta'), 'a tab closed after ' + name);
    } catch (error) {
      missed.push(error.message);
      if (upload()) break;
    }
  }
  expect(!missed.length, missed.join(', '));
  expect(waited.every(seconds => seconds < 7.5), 'waited ' + waited.map(Math.round) + ' s');
  // the next way out can come before the last one's end is drawn.
  await asksAfter('going home once more', ways['going home']);
  const again = atOnce(() => !question(), ways['going home']);
  button('Keep open', question()).click();
  await again;
  await until(question, 'question after going home again at once', 7500);
  await keepOpen();
  await asksAfter('closing again', ways['closing the tab']);
  const asks = asked.length;
  button('Close without saving', question()).click();
  await until(() => !tab('alpha') && ready('beta'), 'the other tab');
  expect(engine.ended, 'the engine is still running');
  const places = [];
  const { pushState, replaceState } = window.history;
  Object.assign(window.history, Object.fromEntries(Object.entries({ pushState, replaceState }).map(([name, act]) => [name, function (...args) {
    places.push(args[2]);
    return act.apply(this, args);
  }])));
  find('[title="Back to home"]').click();
  await until(upload, 'home page');
  engine.release();
  await pause(500);
  Object.assign(window.history, { pushState, replaceState });
  expect(places.length === 1, 'navigated ' + places.length + ' times');
  expect(asked.length === asks && !question(), 'asked again');
  await resume('alpha');
  await select('main');
});

check('a save that finishes in time needs no question', async () => {
  const engine = await workspace('alpha');
  const main = await select('main');
  await pane('terminal');
  const asks = asked.length;
  await command(engine, 'CCu kept_note @ ' + main);
  window.history.back();
  await until(upload, 'home page after browser back');
  await resume('alpha');
  await select('main');
  await until(() => listing().includes('kept_note'), 'the change made just before leaving');
  // an idle engine has nothing to lose, so nothing asks.
  await settled(engines.get('alpha'));
  engines.get('alpha').hold();
  const start = performance.now();
  find('[aria-label="Close alpha"]').click();
  await until(upload, 'home page after closing');
  expect(performance.now() - start < 1000, 'waited ' + Math.round(performance.now() - start) + ' ms with nothing to save');
  expect(asked.length === asks && !question(), 'asked although everything was saved');
});

check('private tabs are asked about once on every way out', async () => {
  await home();
  find('input[type=checkbox]').click();
  await until(() => says('stay in memory'), 'private mode');
  const engine = await launch('secret');
  await analyzed(engine);
  const start = asked.length;
  window.location.hash = 'here';
  await pause(300);
  window.history.back();
  await pause(300);
  expect(!upload() && !window.location.hash && asked.length === start, 'another hash of the same page counts as a way out');
  window.history.back();
  await pause(600);
  expect(!upload(), 'browser back dropped the private tab');
  expect(asked.length === start + 1, 'asked ' + (asked.length - start) + ' times');
  page.answer = true;
  window.history.back();
  await until(upload, 'home page');
  page.answer = false;
  expect(asked.length === start + 2, 'asked twice');
  await until(() => engine.ended, 'ended private engine');
  if (find('input[type=checkbox]').checked) find('input[type=checkbox]').click();
});

check('an endless script can be stopped and the last save reopened', async () => {
  const engine = await workspace('alpha');
  const main = await select('main');
  await pane('terminal');
  await command(engine, 'CCu before_the_loop @ ' + main);
  await until(() => says('Project changes pending'), 'pending save', 5000).catch(() => undefined);
  await until(() => !says('Project changes pending'), 'saved project');
  await pane('none');
  await view('Scripts');
  give(await until(() => find('input[type=file][accept*=".js"]'), 'script upload'), 'for (;;) {}', 'endless.js');
  await pause(300);
  (await until(() => button('Run'), 'run button')).click();
  const bar = () => find('[aria-label="Analysis"]');
  await until(() => bar()?.textContent.includes('Rizin is still working'), 'word about the busy engine');
  // it never checks for a stop.
  button('Stop', bar())?.click();
  await until(() => button('Restart engine', bar()), 'the offer to restart');
  await asksAfter('restart', () => button('Restart engine', bar()).click());
  button('Keep waiting', question()).click();
  await until(() => !question(), 'closed question');
  button('Restart engine', bar()).click();
  (await until(() => question() && button('Stop and reopen', question()), 'question')).click();
  const reopened = await until(() => ready('alpha') && workers.at(-1) !== engine && workers.at(-1), 'reopened project');
  engines.set('alpha', reopened);
  expect(engine.ended, 'the blocked engine is still running');
  await settled(reopened);
  expect(!reopened.count('startAnalysis'), 'analysis started by itself');
  await select('main');
  expect(listing().includes('before_the_loop'), 'the saved change is gone');
  expect(!bar(), 'the busy bar stayed');
});

check('a file opened after browser back joins the open tabs', async () => {
  await workspace('alpha');
  window.history.back();
  await until(upload, 'home page');
  await launch('second');
  expect(active('second'), 'the chosen file is not shown');
  expect(tab('alpha'), 'the first file is gone');
  find('[aria-label="Close second"]').click();
  await until(() => ready('alpha'), 'first file');
  window.history.back();
  await until(upload, 'home page');
  window.history.forward();
  await until(() => ready('alpha'), 'first file again');
  expect(!tab('second'), 'a closed file came back');
});

check('a project that cannot open offers its history and its original', async () => {
  const engine = await workspace('damaged');
  await rename('inc', 'older_name');
  await until(() => named('older_name'), 'saved name');
  await settled(engine);
  await select('main');
  await comment(named('main').dataset.functionAddress, 'newest');
  button('Save comment').click();
  await until(() => says('Comment set'), 'saved comment');
  await home();
  const { id, currentRevisionId } = await project('damaged');
  await store('revisions', 'readwrite', rows => request(rows.delete(currentRevisionId)));
  (await until(() => saved('damaged'), 'damaged project')).click();
  const panel = await until(() => all('[role=alert]').find(node => node.textContent.includes('Could not open')), 'error panel');
  expect(panel.textContent.includes('damaged'), 'the panel does not name the project');
  await view('Strings');
  const covered = [...panel.querySelectorAll('h2, p')].filter(node => {
    const { left, top, height } = node.getBoundingClientRect();
    return !panel.contains(document.elementFromPoint(left + 4, top + height / 2));
  });
  expect(!covered.length, 'under the view: ' + covered.map(node => node.textContent).join(' | '));
  expect(!says('No functions yet'), 'a file that is not open is said to have no functions');
  (await until(() => button('Project history', panel), 'history in the error panel')).click();
  const revision = await until(() => all('[role=dialog] article')
    .find(row => button('Fork', row) && !row.querySelector('strong').textContent.includes('current')), 'older revisions');
  expect([...revision.querySelectorAll('button')].find(node => node.textContent === 'Restore').disabled, 'restore is offered');
  button('Fork', revision).click();
  await until(() => named('older_name'), 'the older revision in the workspace', 60000);
  expect(find('[title="Back to home"]') && !tab('damaged'), 'the broken tab stayed');
  await dismiss().catch(() => undefined);
  await home();
  (await until(() => saved('damaged'), 'damaged project')).click();
  (await until(() => button('Start again from the original'), 'the original file')).click();
  await until(() => named('inc'), 'a fresh project', 60000);
  expect((await project('damaged')).id === id, 'the damaged project was replaced');
});

check('history marks the current revision, not the newest date', async () => {
  const engine = await workspace('damaged-order');
  await rename('inc', 'one');
  await until(() => named('one'), 'first name');
  await rename('one', 'two');
  await until(() => named('two'), 'second name');
  await settled(engine);
  const { id, currentRevisionId } = await project('damaged-order');
  await store('analysisIndex', 'readwrite', async rows => {
    const entry = await request(rows.get(id));
    entry.history.reverse();
    await request(rows.put(entry));
  });
  await history();
  const marked = all('[role=dialog] article').filter(row => row.querySelector('strong').textContent.includes('current'));
  const shown = marked.map(row => row.querySelector('dd').textContent);
  await dismiss();
  expect(shown.length === 1 && shown[0] === currentRevisionId, 'current is ' + currentRevisionId + ', marked ' + shown);
});

check('binary info badges and long lists', async () => {
  await home();
  // no fixture has lists this long.
  page.alter = data => {
    const info = (data.analysis ?? data.result?.analysis)?.info;
    if (!info || info.relocations?.length === 100) return;
    info.relocations = Array.from({ length: 100 }, (_, i) =>
      Object.fromEntries(Array.from({ length: 11 }, (_, field) => ['field' + field, 'value-' + i + '-' + field])));
  };
  await analyzed(await launch('pie', await fixture('debug-pie')));
  page.alter = null;
  await view('Info');
  const fact = name => all('[aria-label="Binary info"] dt').find(node => node.textContent === name)?.nextElementSibling;
  await until(() => fact('NX'), 'protections');
  const wrong = [];
  if (fact('PIE')?.textContent !== 'on') wrong.push('PIE is shown as off');
  if (!/^(partial|full)$/.test(fact('RELRO')?.textContent)) wrong.push('RELRO does not say which kind');
  if (!/cannot be executed/.test(fact('NX').parentElement.title)) wrong.push('nothing says what NX means');
  const list = () => all('section').find(node => node.querySelector('h3')?.textContent === 'Relocations');
  if (!/\d of 100 items/.test(list().innerText)) wrong.push('the list does not say that it is cut');
  if (!list().textContent.includes('value-0-10')) wrong.push('the last field is missing');
  for (let step = 0; step < 6 && !list().textContent.includes('value-99-0'); step++) {
    [...list().querySelectorAll('button')].find(node => /^Show \d+ more$/.test(node.textContent.trim()))?.click();
    await pause(100);
  }
  if (!list().textContent.includes('value-99-0')) wrong.push('the last entry cannot be reached');
  await add('windows', await fixture('pe64.exe'));
  await entered('windows');
  await view('Info');
  await until(() => fact('Class')?.textContent === 'PE32+' && fact('NX'), 'protections');
  if (fact('RELRO')) wrong.push('RELRO is shown for a file that has none');
  expect(!wrong.length, wrong.join(', '));
});

check('home page: empty file, link name and recent files', async () => {
  await home();
  const wrong = [];
  const link = find('a[href$="/rzweb"]');
  if (!(link.getAttribute('aria-label') || link.title || link.textContent.trim())) wrong.push('the source link has no name');
  // the reason can show before the button is usable.
  const press = root => until(() => button('Analyze', root) ?? says('An empty file cannot be opened.'), 'analyze button').then(node => node.click?.());
  give(upload(), new Blob([]), 'empty.bin');
  await until(() => says('Header preview'), 'preview');
  await press();
  await until(() => says('An empty file cannot be opened.'), 'the reason').catch(() => wrong.push('no reason for the empty file'));
  if (find('[data-notice=error]')?.textContent.includes('empty file')) wrong.push('the reason stays when another file opens');
  if (await project('empty.bin')) wrong.push('the empty file became a project');
  await home();
  await launch('kept');
  await home();
  await launch('deleted');
  give(find('[aria-label="Add binary"]'), new Blob([]), 'empty.txt');
  await press(await until(() => find('[role=dialog]'), 'the question for the empty file'));
  await until(async () => tab('empty.txt') || await project('empty.txt'), 'project', 5000)
    .then(() => wrong.push('the empty file opened in the workspace'), () => undefined);
  await dismiss();
  await home();
  page.answer = true;
  await projectChoice('deleted', 'Delete project');
  await until(() => !saved('deleted'), 'deleted project');
  page.answer = false;
  if (!saved('kept')) wrong.push('the other project is gone');
  if (localStorage.getItem('rzweb-files')) wrong.push('the names of opened files are kept beside the library');
  expect(!wrong.length, wrong.join(', '));
});

check('project storage names leftovers, debug files and known recoveries', async () => {
  await workspace('alpha');
  await home();
  const { id, artifactHash } = await project('alpha');
  const summary = all('summary').find(node => node.textContent === 'Project storage');
  summary.click();
  await until(() => says('Original files'), 'storage report');
  const hash = 'f'.repeat(64);
  await store('artifacts', 'readwrite', rows => request(rows.put({
    hash, data: new Uint8Array(5000), fileName: 'left-behind', fileSize: 5000, createdAt: Date.now(),
  })));
  await store('analysisIndex', 'readwrite', rows => request(rows.put({
    contextId: 'debug:' + id, records: 'x'.repeat(300000),
  })));
  await store('analyses', 'readwrite', rows => request(rows.put({
    hash: artifactHash, fileName: 'known-file', fileSize: 20, dataSize: 10, timestamp: 5,
  })), 'rzweb-analysis-cache');
  const wrong = [];
  const panel = summary.parentElement;
  button('Refresh storage').click();
  await until(() => find('[aria-label="Recovery name for known-file"]'), 'legacy file');
  if (!panel.innerText.includes('left-behind')) wrong.push('the unused original is not listed');
  if (!/debug file/i.test(panel.innerText)) wrong.push('debug files are not mentioned');
  const entry = find('[aria-label="Recovery name for known-file"]').closest('form');
  if (!/alpha/.test(entry.textContent)) wrong.push('the recovery does not say that the file is already a project');
  page.answer = true;
  const remove = find('[aria-label="Remove left-behind"]');
  remove?.click();
  await until(() => !panel.innerText.includes('left-behind'), 'removed original').catch(() => wrong.push('the original stayed'));
  page.answer = false;
  if (await store('artifacts', 'readonly', rows => request(rows.get(hash)))) wrong.push('the original is still stored');
  expect(!wrong.length, wrong.join(', '));
});

check('every view scrolls in one place, in the colours of the theme', async () => {
  const engine = await workspace('pie', await fixture('debug-pie'));
  const titles = ['Disasm', 'Graph', listingName(), 'Hex', 'Strings', 'Imports', 'Exports', 'Sections', 'Flags', 'Explorer', 'Xrefs', 'Call graph', 'Info', 'Assistant', 'Terminal', 'Scripts'];
  const wrong = [];
  for (const [theme, scheme] of [['Rizin Light', 'light'], ['Rizin Dark', 'dark']]) {
    await runCommand(theme);
    // firefox has color-scheme since 96.
    if (globalThis.old !== 'firefox78' && 'colorScheme' in document.body.style) await until(() => getComputedStyle(find('main')).colorScheme === scheme, scheme + ' controls').catch(error => wrong.push(error.message));
    // firefox knows ::-webkit-scrollbar since 153, but none of its parts.
    if (!CSS.supports('selector(::-webkit-scrollbar-thumb)') && getComputedStyle(find('main')).scrollbarColor === 'auto') wrong.push(scheme + ' scrollbars of the system');
  }
  for (const name of titles) {
    await view(name);
    await settled(engine);
    for (let node = find('main'); node; node = node.firstElementChild) {
      const moves = /auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight;
      if (moves && node.querySelector('.overflow-auto, .overflow-y-auto')) wrong.push(name + ' scrolls twice');
    }
  }
  expect(!wrong.length, wrong.join(', '));
});

check('names and values for assistive technology', async () => {
  await home();
  const values = [];
  const watch = setInterval(() => {
    for (const bar of all('[role=progressbar]')) values.push(bar.getAttribute('aria-valuenow'));
  }, 20);
  await launch('named');
  await analyzed(engines.get('named'));
  clearInterval(watch);
  const nameless = all('button').filter(node => node.getClientRects().length &&
    !(node.textContent.trim() || node.title || node.getAttribute('aria-label')));
  expect(values.length && values.every(value => value !== null), 'progress without a value');
  expect(!nameless.length, 'buttons without a name: ' + nameless.map(node => node.outerHTML.slice(0, 90)));
  expect(announced('Analysis complete') >= 1, 'the finished analysis was not announced');

  const parts = () => all('header, h1, main, aside, footer, nav').filter(node => !/HEADER|FOOTER/.test(node.tagName) || !node.closest('main, aside'))
    .map(node => (node.tagName.toLowerCase() + ' ' + (node.getAttribute('aria-label') ?? (node.tagName === 'H1' ? node.textContent : ''))).trim()).join(', ');
  await view('Strings');
  // no room for the inspector below 1280 px.
  const wanted = `h1 named, header, aside Functions, main Strings, ${innerWidth < 1280 ? '' : 'aside Inspector, '}footer Status, nav Location`;
  await until(() => parts() === wanted, 'landmarks').catch(() => expect(false, 'the landmarks are ' + parts()));
});

check('dialogs have names, close one at a time and give the focus back', async () => {
  await workspace('alpha');
  const wrong = [];
  const field = find('[aria-label="Search functions"]');
  const escape = () => document.activeElement
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
  const settings = () => all('[role=dialog][data-state=open]').find(node => node.querySelector('[role=tab]'));
  const openSettings = () => {
    shortcut(',', 'Comma');
    return until(settings, 'settings');
  };
  const closes = async (selector, step) => {
    // a dialog takes keys a few frames after opening.
    await pause(300);
    escape();
    await until(() => !find(selector), step);
    await pause(100);
  };
  const focused = (node, message) => until(() => document.activeElement === node, message).catch(() => wrong.push(message));

  field.focus();
  const palette = await openPalette();
  if (palette.closest('[role=search]')?.getAttribute('aria-label') !== 'Go to') wrong.push('the palette is not a named search');
  await focused(palette, 'the palette has no focus');
  await closes('[role=search] [role=listbox]', 'closed palette');
  await focused(field, 'the palette kept the focus');

  field.focus();
  await openSettings();
  const nameless = [];
  for (const tab of settings().querySelectorAll('[role=tab]')) {
    tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    const panel = await until(() => settings().querySelector('[role=tabpanel][data-state=active][aria-labelledby="' + tab.id + '"]'), tab.textContent);
    for (const control of panel.querySelectorAll('input, select, textarea, [role=combobox]')) {
      if (!control.labels?.length && !control.getAttribute('aria-label')) nameless.push(control);
    }
  }
  if (nameless.length) wrong.push(nameless.length + ' settings without a name');
  const stops = [...settings().querySelectorAll('[role=tab]')].filter(tab => tab.tabIndex === 0);
  if (stops.length !== 1 || stops[0].dataset.state !== 'active') wrong.push('the tab key stops at ' + stops.map(tab => tab.textContent) + ' in the settings');

  shortcut('k', 'KeyK');
  await pause(100);
  if (searching() || !settings()) wrong.push('the palette opened behind the settings');
  await closes('[role=dialog]', 'closed settings');
  await focused(field, 'the settings kept the focus');
  expect(!wrong.length, wrong.join(', '));
});

// five times the idle budget, to catch a slow page and not a busy machine.
check('code and views that were open before come back in time', async () => {
  await workspace('tiny');
  const times = {};
  const measure = async (kind, act, there) => {
    const start = performance.now();
    act();
    await until(there, kind);
    await painted();
    (times[kind] ??= []).push(performance.now() - start);
  };
  for (let run = 0; run < 6; run++) {
    const target = run % 2 ? '0x401115' : '0x40110d';
    await measure('an address', () => go(target), () => line(target) && address() === target);
    await view('Strings');
    await until(() => find('[aria-label="Strings records"]'), 'the strings');
    await measure('a view', () => void view('Disasm'), () => line(target));
  }
  for (const [kind, values] of Object.entries(times)) {
    const middle = values.sort((a, b) => a - b)[values.length >> 1];
    expect(middle < 1000, `${kind} took ${Math.round(middle)} ms`);
  }
});

check('a function of 5,000 instructions', async () => {
  await home();
  const engine = await analyzed(await launch('long', longFunction(624)));
  await until(() => functions().length, 'function', 60000);
  const row = functions()[0];
  const at = row.dataset.functionAddress;
  let start = performance.now();
  row.querySelector('[aria-label^="Open function "]').click();
  await frame();
  const feedback = performance.now() - start;
  expect(says('Loading disassembly') || line(at), 'no feedback in the first frame');
  await until(() => line(at), 'first instructions', 90000);
  const first = performance.now() - start;
  await until(() => /499\d|500\d/.test(heading()), 'the whole listing', 90000);
  await painted();
  const whole = performance.now() - start;
  await settled(engine);
  const nodes = all('[data-offset]').length;
  await view('Strings');
  await until(() => find('[aria-label="Strings records"]'), 'strings');
  await painted();
  start = performance.now();
  await view('Disasm');
  await until(() => line(at), 'warm listing');
  await painted();
  const warm = performance.now() - start;
  const last = '0x' + (0x401000 + 624 * 22 + 3).toString(16);
  start = performance.now();
  go(last);
  await until(() => line(last)?.getClientRects().length, 'last instruction');
  await settled(engine);
  await until(() => line(last)?.getClientRects().length, 'last instruction');
  await painted();
  const seek = performance.now() - start;
  const end = line(last).getBoundingClientRect();
  const numbers = { feedback, first, whole, warm, seek };
  await log('long listing ' + JSON.stringify({ rows: nodes, ...Object.fromEntries(
    Object.entries(numbers).map(([name, ms]) => [name + 'Ms', Math.round(ms)])) }));
  expect(end.top >= 0 && end.bottom <= innerHeight, 'the last instruction is off screen');
  expect(nodes < 400, nodes + ' rows in the page');
  // the idle budgets are 100 and 200 ms.
  expect(feedback < 500, 'no feedback for ' + Math.round(feedback) + ' ms');
  expect(warm < 1000, 'returning took ' + Math.round(warm) + ' ms');
});

check('a cut or missing listing says why', async () => {
  await home();
  const post = window.Worker.prototype.postMessage;
  window.Worker.prototype.postMessage = function (message, ...rest) {
    if (message.method === 'open') message.config.maxOutputBytes = 1024 * 1024;
    return post.call(this, message, ...rest);
  };
  const engine = await analyzed(await launch('cut', longFunction(620)));
  window.Worker.prototype.postMessage = post;
  const wrong = [];
  const row = await until(() => functions()[0], 'function');
  row.querySelector('[aria-label^="Open function "]').click();
  await until(() => heading(), 'listing', 60000);
  await until(() => says('output limit'), 'the reason above the listing').catch(() => wrong.push('no reason above the listing'));
  await view('Graph');
  await until(() => says('output limit'), 'the reason in the graph').catch(() => wrong.push('no reason in the graph'));
  page.alter = data => {
    if (engine.sent.get(data.id) !== 'getFunctionDetails') return;
    delete data.result;
    Object.assign(data, { ok: false, error: 'Function report exceeded 16 MiB.' });
  };
  await view('Disasm');
  row.querySelector('[aria-label^="Open function "]').click();
  await until(() => says('Function report exceeded'), 'the failure in the listing');
  await view('Graph');
  await until(() => says('Function report exceeded'), 'the failure in the graph').catch(() => wrong.push('no failure in the graph'));
  await view('Terminal');
  await pane('graph');
  await until(() => says('Function report exceeded'), 'the failure in the second pane').catch(() => wrong.push('no failure in the second pane'));
  page.alter = null;
  expect(!wrong.length, wrong.join(', '));
});

await run('page');
