// by hand, part ff2. RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-accept-ff2.mjs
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
const files = {};
const exported = async (kind, name) => { await choice(() => button('Export'), kind); return new TextDecoder().decode(await downloaded(name)); };
const key = (name, options) => find('.xterm-helper-textarea').dispatchEvent(new KeyboardEvent('keydown', { key: name, keyCode: { Tab: 9, Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39 }[name] ?? name.toUpperCase().charCodeAt(0), bubbles: true, cancelable: true, ...options }));
const lastLine = () => screen().trimEnd().split('\n').pop();
const more = () => button('More for the graph');
const drawn = what => until(() => button('Map') ? find('[data-graph]').getAttribute('aria-busy') === 'false' : button('Diagram')?.click(), what);
const graphOf = async (name, kind = 'Graph') => { await select(name); await view(kind); await drawn(kind + ' of ' + name); };
const relay = async () => workspace('relay', await sample('relay'));

check('T1 terminal: commands, wrong commands, scrollback, input of each tab, another file', async () => {
  let engine = await relay();
  await pane('terminal');
  for (const text of ['afl~sym', 's main', 'pdf~call', 'px 16 @ 0x402010', 'nosuchcommand', 'pd 1 @ nowhere', '?v 0x1337c0de+1', 'echo ναι ☂ 名前', 'afl~?']) {
    await command(engine, text); await until(() => lastLine().startsWith('[0x') && lastLine().endsWith('>'), 'prompt after ' + text);
  }
  await pause(300);
  await dump('terminal', screen());
  await dump('page stands at', [address(), 'main ' + named('main')?.dataset.functionAddress]);
  insert('half typed ναι');
  await add('second', await sample('zoo'));
  await analyzed(await entered('second'));
  await pane('terminal').catch(() => {}); await pause(500);
  await dump('terminal of the second', screen());
  await show('relay'); await pause(800);
  await dump('terminal of the first again', [screen().split('\n').slice(-6), lastLine()]);
  expect(lastLine().endsWith('half typed ναι'), 'the typed line is lost: ' + lastLine());
  key('c', { ctrlKey: true }); await pause(300);
  key('ArrowUp'); await pause(200); const up1 = lastLine(); key('ArrowUp'); await pause(200);
  await dump('history', [up1, lastLine()]); key('c', { ctrlKey: true });
});

check('T2 terminal: completion behind a unicode letter, timing, export, stderr', async () => {
  const engine = await relay(); await pane('terminal'); await until(() => lastLine().endsWith('>'), 'prompt');
  insert('echo ναι;pdf @ sym.dr'); await pause(200); key('Tab'); await pause(1500);
  await dump('completion', [lastLine(), all('[aria-label="Completions"] [role=option]').map(node => node.textContent)]);
  key('Escape'); key('c', { ctrlKey: true }); await pause(300);
  const labels = root => [...root.querySelectorAll('button')].map(node => node.getAttribute('aria-label') || node.title || node.textContent).filter(Boolean);
  const box = find('.xterm').closest('section, [aria-label]') ?? find('.xterm').parentElement.parentElement;
  await dump('controls beside the terminal', labels(box.parentElement));
  await dump('words around the terminal', seen(box.parentElement).slice(0, 700));
  for (const item of ['Export transcript', 'Save output', 'Export output', 'Save transcript', 'Transcript']) {
    const found = await menuItem(item).then(node => node.innerText, () => null); closeMenus(); if (found) await dump('menu has', found);
  }
});

check('T3 the same recipe in terminal and script', async () => {
  const lines = ['aa', 'afr @ 0x401233', 'afn lift @ 0x401233', 'afl~lift', 'pdf @ lift~imul,lea', 'izz~pump'];
  await home();
  const run1 = async (name, use) => {
    await home(); give(await until(upload, 'home'), new Blob([await sample('relay-stripped')]), name);
    await until(() => facts().length && !says('Reading…'), 'facts'); choose(depthOf(), '0'); await pressed('Open');
    await until(() => ready(name) || dialog(), 'open'); if (dialog()) (button('New project', dialog()) ?? button('New project')).click();
    const engine = await entered(name); await settled(engine); await use(engine); await settled(engine); await pause(600);
    return functions().map(row => row.dataset.functionAddress + ' ' + row.dataset.functionName).join(', ');
  };
  let out1, out2;
  const a = await run1('by terminal', async engine => { await pane('terminal'); for (const text of lines) await command(engine, text); await pause(500); out1 = screen(); });
  const b = await run1('by script', async engine => {
    await view('Scripts'); const source = lines.join('\n');
    give(await until(() => find('input[type=file][accept*=".js"]'), 'script upload'), source, 'recipe.rz');
    await until(() => field('Script name')?.value === 'recipe.rz', 'the script'); await pressed('Run');
    await until(() => engine.count('runScript') && button('Run'), 'the end'); out2 = field('Script output')?.textContent;
  });
  await dump('terminal printed', out1); await dump('script printed', out2);
  await dump('functions', [a === b, a]); expect(a === b, 'other functions: ' + b);
});

check('T4 a javascript script: results, an error with its line, an endless one', async () => {
  const engine = await relay();
  const play = async (name, source) => {
    await view('Scripts'); const before = engine.count('runScript');
    give(await until(() => find('input[type=file][accept*=".js"]'), 'script upload'), source, name);
    await until(() => field('Script name')?.value === name, name); await pressed('Run');
    await until(() => engine.count('runScript') > before && button('Run'), 'the end of ' + name); await pause(200);
    return field('Script output')?.innerText;
  };
  await dump('script api', seen(find('main')).slice(0, 1200));
  await dump('js', await play('one.js', 'const list = await rz.cmdj("aflj");\nprint(list.length, list.map(f => f.name).join(" "));\nprint(await rz.cmd("?v 1+1"));'));
  await dump('js error', await play('two.js', 'print("before");\nconst x = null;\nx.y;\nprint("after");'));
  await dump('syntax', await play('three.js', 'print("a"\nprint("b")'));
  expect(!engine.ended, 'the engine is gone');
});

check('G1 graph of name(): blocks, labels of the edges, filter, minimap', async () => {
  await relay(); await graphOf('name');
  const model = JSON.parse(await exported('JSON', 'cfg.json'));
  await dump('model', { nodes: model.nodes.map(node => node.offset.toString(16)), edges: model.edges.map(edge => [edge.source, edge.target, edge.type, edge.label].map(v => typeof v === 'number' ? v.toString(16) : v).join(' ')) });
  await dump('keys of the model', [Object.keys(model), Object.keys(model.nodes[0]), Object.keys(model.edges[0])]);
  const svg = await exported('SVG', 'cfg.svg');
  const xml = new DOMParser().parseFromString(svg, 'image/svg+xml');
  await dump('svg', [xml.querySelector('title')?.textContent, xml.querySelectorAll('rect').length, xml.querySelectorAll('path').length, [...xml.querySelectorAll('text')].map(node => node.textContent).slice(0, 30)]);
  await dump('graph words', seen(find('[data-graph]').closest('section') ?? find('main')).slice(0, 700));
  type(field('Filter graph nodes'), 'flood'); await pause(700); await dump('filter flood', seen(find('main')).slice(0, 300));
  type(field('Filter graph nodes'), 'RET'); await pause(700); await dump('filter RET', seen(find('main')).slice(0, 300));
  type(field('Filter graph nodes'), '0x401199'); await pause(700); await dump('filter 0x401199', seen(find('main')).slice(0, 300));
  type(field('Filter graph nodes'), ''); await pause(500);
  if (!field('Graph overview')) button('Map').click();
  const map = await until(() => field('Graph overview'), 'map');
  find('[title="Actual size"]')?.click(); await pause(300);
  const frame = () => [...map.querySelector(':scope > rect').attributes].filter(({ name }) => /^(x|y|width|height)$/.test(name)).map(({ value }) => Math.round(value)).join();
  const at = [frame()];
  const { left, top, width, height } = map.getBoundingClientRect();
  const id = { pointerId: 1, bubbles: true, isPrimary: true, button: 0, buttons: 1 };
  map.setPointerCapture = () => { map.held = true; }; map.hasPointerCapture = () => map.held;
  for (const [kind, dx, dy] of [['pointerdown', .5, .1], ['pointermove', .5, .5], ['pointermove', .5, .9], ['pointerup', .5, .9]]) { map.dispatchEvent(new PointerEvent(kind, { ...id, clientX: left + width * dx, clientY: top + height * dy })); await pause(120); at.push(kind + ' ' + frame()); }
  await dump('minimap', [map.querySelectorAll('g rect').length, at]);
  expect(map.querySelectorAll('g rect').length === model.nodes.length, 'the map has other blocks');
  expect(new Set(at.slice(1).map(text => text.split(' ')[1])).size > 1, 'the map does not move');
});

check('G2 the path between two blocks, the recent one and expand in the graph of calls', async () => {
  await relay(); await graphOf('drain');
  button('List and paths').click(); await until(() => field('Graph connections'), 'list');
  const items = () => [...field('Graph connections').querySelectorAll('article')];
  await dump('connections of drain', items().map(node => node.innerText.replaceAll('\n', ' ')));
  const at = items().map(node => node.querySelector('button').textContent);
  button('From here', items()[0]).click(); await pause(100); (await until(() => button('To here', items().at(-1)), 'to')).click(); await pause(800);
  await dump('path', seen(find('main')).slice(0, 400));
  const there = /, \d+ edges/.exec(document.body.innerText)?.[0];
  await graphOf('depth'); expect(!button('Clear path'), 'a path of another function');
  await graphOf('drain'); more().click();
  const menu = await until(() => find('[data-menu]'), 'menu'); await dump('graph menu', [...menu.children].map(node => node.innerText));
  const item = [...menu.children].find(node => node.dataset.label === 'recent graph paths'); expect(item, 'no recent paths'); item.click();
  const recent = await until(() => field('Recent graph paths')?.querySelectorAll('[role=menuitem]'), 'the paths'); await dump('recent', [...recent].map(node => node.textContent));
  recent[0].click(); await until(() => button('Clear path'), 'the path again');
  expect(/, \d+ edges/.exec(document.body.innerText)?.[0] === there, 'another path'); button('Clear path').click();
  await graphOf('main', 'Call graph');
  const names = async () => JSON.parse(await exported('JSON', 'callgraph.json').catch(() => exported('JSON', 'calls.json')));
  const around = await names().catch(error => ({ error: error.message }));
  await dump('calls around main', around.nodes?.map(node => node.name ?? node.label ?? node.title) ?? around);
  await dump('edges', around.edges?.map(edge => [edge.source, edge.target, edge.type, edge.label, edge.sites?.length ?? edge.count].join(' ')));
  (button('Global (capped)') ?? all('button').find(node => /Global/.test(node.textContent)))?.click(); await pause(1200); await drawn('all calls');
  const whole = await names().catch(error => ({ error: error.message }));
  await dump('all calls', [whole.nodes?.map(node => node.name ?? node.label), whole.edges?.map(edge => [edge.source, edge.target, edge.type].join(' '))]);
  await dump('words', seen(find('main')).slice(0, 500));
});

check('H1 command help with words, unknown words and markup', async () => {
  await relay();
  const box = await openPalette(); const out = {};
  for (const text of ['?recursion', '?hexdump', '?basic blocks', '?zzzz', '?<b>', '?wx', '?ood', '?aaa', '??', '?']) { type(box, text); await pause(500); out[text] = offers().slice(0, 4).map(node => node.innerText.replaceAll('\n', ' ')); if (!offers().length) out[text] = seen(field('Go to virtual address').closest('[role=search]')).slice(0, 200); }
  await dump('help', out); stroke(box, 'Escape');
});

check('keep the log', async () => { throw new Error('only so that the log is kept'); });
await run('accept ff2');
