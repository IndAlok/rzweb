// listings, graphs, references and the decompiler of the production ui.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-code.mjs npm run test:offline
import {
  find, all, button, says, check, expect, until, type, choose, fixture, address, workspace, view, named, open, line,
  heading, linkIn, select, go, unlock, dismiss, pane, listingName, callChain, longFunction, openPalette, offers, offer, choice, run,
} from '/suite/page-kit.mjs';
import { closeMenus } from '/suite/frame-kit.mjs';

const link = (at, name) => linkIn(line(at), name);
const press = async (at, name) => (await until(() => link(at, name), name + ' at ' + at)).click();
// the first address of the listing.
const first = () => Number(find('[aria-label="Instructions"] [aria-rowindex="1"]')?.dataset.offset);
const back = async at => {
  find('[aria-label="Previous address"]').click();
  await until(() => address() === at, at + ' again');
};

const files = new Map();
HTMLAnchorElement.prototype.click = async function () {
  files.set(this.download, await (await fetch(this.href)).text());
};
const exported = async (kind, name) => {
  files.delete(name);
  await choice(() => button('Export'), kind);
  return until(() => files.get(name), name);
};
const model = async variant => JSON.parse(await exported('JSON', variant + '.json'));
const drawing = async variant => {
  const xml = new DOMParser().parseFromString(await exported('SVG', variant + '.svg'), 'image/svg+xml');
  const [nodes, edges] = ['rect', 'path'].map(shape => xml.querySelectorAll(shape).length - 1);
  return { nodes, edges, title: xml.querySelector('title').textContent, text: [...xml.querySelectorAll('text')].map(node => node.textContent).join('\n') };
};
const more = () => button('More for the graph');
const row = name => all('[aria-label="Graph connections"] article').find(node => node.querySelector('button').textContent === name);
// the diagram with everything in its place. it is laid out beside the page.
const drawn = what => until(() => button('Map') ? find('[data-graph]').getAttribute('aria-busy') === 'false' : button('Diagram')?.click(), what);
const graphOf = async (at, name = 'Graph') => {
  go(at);
  await until(() => address() === at && line(at), 'code at ' + at);
  await view(name);
  await drawn(name + ' of ' + at);
};

check('labels and references of the listing lead somewhere', async () => {
  await workspace('tables', await fixture('tables'));
  const main = await select('main');
  expect(line(main).querySelector('[title^="CODE from"], [title^="DATA from"]'), 'nothing refers to main');
  await press('0x401127', 'DATA 0x404020');
  await until(() => address() === '0x404020' && line('0x404020'), 'the data');
  expect(link('0x404020', 'obj.names:'), 'the data has no label');
  await press('0x404020', 'DATA from 0x401127');
  await until(() => address() === '0x401127' && heading().startsWith('main'), 'the instruction that reads it');
  await back('0x404020');

  // more references than fit in a row. each one shows the instruction behind it.
  go('0x404040');
  const shown = (await until(() => line('0x404040'), 'the variable')).querySelectorAll('[title*=" from 0x"]').length;
  await press('0x404040', ` and ${8 - shown} more`);
  const sites = () => all('[aria-label="Cross-references records"] tbody tr').map(row => row.textContent);
  await until(() => sites().length === 8, 'eight references');
  expect(sites().every(text => /(mov|cmp|sub) /.test(text)), 'a reference without its instruction in ' + sites().join(' | '));
  await view('Disasm');

  go('0x402012');
  await press('0x402012', 'str.north:');
  await until(() => find('[aria-label="Filter Flags"]')?.value === '0x402012', 'flags of the address');
  const names = () => all('[aria-label="Flags records"] tbody tr').map(row => row.textContent);
  await until(() => names().length === 1 && names()[0].includes('str.north'), 'only this flag');
  await view('Strings');
  await view('Flags');
  await until(() => find('[aria-label="Filter Flags"]')?.value === '' && names().length > 1, 'all flags again');

  await workspace('alpha');
  const caller = await select('main');
  const inc = named('inc').dataset.functionAddress;
  const call = all('[data-offset]').find(row => linkIn(row, 'call ' + inc)).dataset.offset;
  expect(!line(call).querySelector('[title^=fail]'), 'a call shows its return address as a target');
  await press(call, 'call ' + inc);
  await until(() => address() === inc && line(inc), 'the called function');
  await back(caller);
});

check('a linear page names the functions in it and has one on each side', async () => {
  await workspace('tables', await fixture('tables'));
  open('_init');
  await view('Disasm');
  const start = '0x401000';
  await until(() => address() === start && heading().startsWith('sym._init'), 'the first function');
  button('Linear from selection').click();
  await until(() => heading().startsWith('Linear · 64') && link('0x401020', 'entry0'), 'the function that starts in the page');
  expect(link(start, 'sym._init') && line('0x401017').textContent.includes('No function'), 'no bounds around the first function');

  button('Next 64').click();
  await until(() => first() > Number(start), 'next page');
  button('Previous 64').click();
  await until(() => first() === Number(start), 'the same first row');
  // the next page behind the code is the next map.
  for (let pages = 0; first() < 0x402000; pages++) {
    expect(pages < 6 && button('Next 64'), 'the listing ends before the next map');
    const from = first();
    button('Next 64').click();
    await until(() => first() > from, 'a page behind ' + from);
  }
  expect(first() === 0x402000, 'the next map starts at ' + first());
  await until(() => line('0x402012')?.textContent.includes('.string "north"'), 'a string as one row');
  expect(!link('0x402012', 'No function'), 'data is not a function boundary');
});

check('a range marked as data shows as data', async () => {
  await workspace('tables', await fixture('tables'));
  const main = await select('main');
  await unlock();
  const at = '0x401107';
  const before = line(at).textContent;
  line(at).click();
  await until(() => address() === at, 'the selected row');
  const override = async (kind, bytes) => {
    button('Inspect selection').click();
    (await until(() => button('Decode overrides'), 'inspector')).click();
    choose(await until(() => all('[role=dialog] form select')[0], 'override form'), kind);
    if (bytes) type(await until(() => find('[role=dialog] form input[type=number]'), 'size'), String(bytes));
    (await until(() => button('Apply override'), 'free form')).click();
  };
  await override('mark-data', 8);
  await until(() => line(at)?.textContent.includes('.qword 0x8948fc7d89e58948'), 'the marked bytes');
  expect(heading().startsWith('main') && line(main) && line('0x401111') && !line('0x40110a'), 'the code around them changed');
  await dismiss();
  await override('clear-data');
  await until(() => line(at)?.textContent === before, 'the code again');
  await dismiss();
});

check('a long function is drawn around the current instruction', async () => {
  await workspace('long', longFunction(1600));
  const last = '0x' + (0x401000 + 1600 * 22 + 3).toString(16);
  await graphOf(last);
  await until(() => says('Showing 3000 of 3201 blocks'), 'how much is drawn');
  const { nodes, edges, title, text } = await drawing('cfg');
  expect(nodes === 3000 && text.includes(last) && !text.includes('0x401000'), nodes + ' blocks without the last one');
  expect(title.includes('Showing 3000 of 3201 blocks and ' + edges + ' of 4800 edges'), title);
  const complete = await model('cfg');
  expect(complete.nodes.length === 3201 && complete.edges.length === 4800 && !complete.truncated, 'a cut export');
  button('List and paths').click();
  await until(() => says('3201 blocks, 4800 edges'), 'the whole list');
  type(find('[aria-label="Filter graph nodes"]'), last);
  await until(() => row(last), 'the last block in the list');
  await graphOf('0x401000');
  await until(() => says('Showing 3000 of 3201 blocks'), 'the first blocks');
  expect((await drawing('cfg')).text.includes('0x401000'), 'the diagram stayed behind');
});

check('the diagram follows the filter, the path and the block text', async () => {
  await workspace('pie', await fixture('debug-pie'));
  const main = await select('main');
  await graphOf(main);
  const whole = await drawing('cfg');
  expect(whole.nodes === 7 && whole.edges === 8 && whole.text.includes('push rbp'), 'graph of main: ' + whole.title);
  await choice(more, 'Block text');
  await drawn('blocks without text');
  const bare = await drawing('cfg');
  expect(bare.nodes === 7 && bare.text.includes(main) && !bare.text.includes('push rbp'), 'the text stayed');
  await choice(more, 'Block text');

  // the file holds what the status says, also when it is asked for at once.
  let early;
  const watch = new MutationObserver(() => { if (says('Showing 2 of 7 blocks')) early ??= drawing('cfg'); });
  watch.observe(document.body, { subtree: true, childList: true, characterData: true });
  type(find('[aria-label="Filter graph nodes"]'), 'call');
  const calls = await until(() => early, 'the blocks with a call');
  watch.disconnect();
  expect(calls.nodes === 2 && (await model('cfg')).nodes.every(node => node.body.includes('call')), 'other blocks are drawn: ' + calls.title);
  type(find('[aria-label="Filter graph nodes"]'), 'nothing here');
  await until(() => says('Nothing matches this filter.'), 'an empty result');
  type(find('[aria-label="Filter graph nodes"]'), '');
  await until(() => says('7 blocks, 8 edges'), 'all blocks');

  // the path from the first block to the one that returns.
  button('List and paths').click();
  const [entry, exit] = [main, '0x11b7'];
  await until(() => row(exit), 'the list');
  button('From here', row(entry)).click();
  (await until(() => button('To here', row(exit)), 'a destination')).click();
  await until(() => says(', 2 edges'), 'the path');
  await drawn('the path as a diagram');
  const path = await drawing('cfg');
  expect(path.nodes === 3 && path.edges === 2, 'the path is drawn as ' + path.title);

  // the path belongs to this function.
  const recent = async () => {
    more().click();
    const menu = await until(() => find('[data-menu]'), 'the menu');
    const item = [...menu.children].find(node => node.dataset.label === 'recent graph paths');
    item?.click();
    return item ? until(() => find('[aria-label="Recent graph paths"]')?.querySelectorAll('[role=menuitem]'), 'the paths') : closeMenus();
  };
  const other = named('sum').dataset.functionAddress;
  await graphOf(other);
  expect(!button('Clear path') && !await recent(), 'a path of another function');
  await graphOf(main);
  const kept = await recent();
  expect(!button('Clear path') && kept?.length === 1, 'the path is lost');
  kept[0].click();
  await until(() => says(', 2 edges') && button('Clear path'), 'the path again');
  button('Clear path').click();
  await until(() => says('7 blocks, 8 edges'), 'the whole graph');
});

check('a jump out of the function leads to a marked block', async () => {
  await workspace('pie', await fixture('debug-pie'));
  await graphOf('0x1130');
  const { nodes, edges, text } = await drawing('cfg');
  expect(nodes === 2 && edges === 1 && text.includes('outside the function'), 'the target of the jump is missing');
  button('List and paths').click();
  await until(() => row('0x10b0')?.textContent.includes('Outside the function'), 'the mark in the list');
  row('0x10b0').querySelector('button').click();
  await until(() => address() === '0x10b0', 'the target');
});

const functionsIn = async () => (await model('call')).nodes.map(node => '0x' + node.offset.toString(16)).sort().join(' ');
// clicks a function in the diagram. the map knows where it is.
async function tap(at) {
  const index = (await model('call')).nodes.findIndex(node => node.offset === Number(at));
  if (!find('[aria-label="Graph overview"]')) button('Map').click();
  const place = shape => ['x', 'y', 'width', 'height'].map(name => Number(shape?.getAttribute(name)));
  const node = await until(() => {
    const box = place(all('[aria-label="Graph overview"] g rect')[index]);
    return box[2] && box;
  }, at + ' in the map');
  const view = place(find('[aria-label="Graph overview"] > rect'));
  const diagram = find('[data-graph]');
  const area = diagram.getBoundingClientRect();
  const [clientX, clientY] = [[area.left, area.width], [area.top, area.height]]
    .map(([from, length], axis) => from + (node[axis] + node[axis + 2] / 2 - view[axis]) / view[axis + 2] * length);
  diagram.dispatchEvent(new MouseEvent('click', { clientX, clientY, bubbles: true, button: 0 }));
}
const pressFor = async (at, name) => {
  await tap(at);
  (await until(() => button(name), name + ' for ' + at)).click();
};

check('a call graph keeps its functions while they are visited', async () => {
  await workspace('chain', callChain(7));
  await graphOf('0x401020', 'Call Graph');
  const shows = (list, what) => {
    const wanted = list.map(n => '0x4010' + n).join(' ');
    return until(async () => await functionsIn() === wanted, what);
  };
  await shows(['10', '20', '30'], 'the neighbours');
  if (!find('[aria-label="Graph overview"]')) button('Map').click();
  const seen = await until(() => Number(find('[aria-label="Graph overview"] > rect')?.getAttribute('width')), 'the map');
  expect(seen >= find('[data-graph]').clientWidth - 1, 'three functions are drawn larger than their size');
  await pressFor('0x401030', 'Expand neighbors');
  await shows(['10', '20', '30', '40'], 'one more');
  await pressFor('0x401040', 'Expand neighbors');
  await shows(['10', '20', '30', '40', '50'], 'two more');

  button('List and paths').click();
  const caller = await until(() => all('[aria-label="Graph connections"] article').find(node => node.textContent.includes('0x401030')), 'its row in the list');
  caller.querySelectorAll('details').forEach(node => { node.open = true; });
  (await until(() => button('Site 0x401030', caller), 'a call site')).click();
  await until(() => address() === '0x401030' && line('0x401030'), 'the call');
  await view('Call Graph');
  await drawn('the call graph again');
  await shows(['10', '20', '30', '40', '50'], 'the same functions');

  // another function gets its own graph.
  await graphOf('0x401000', 'Call Graph');
  await shows(['00', '10'], 'the first function');
  await pressFor('0x401010', 'Center here');
  await shows(['00', '10', '20'], 'a new center');
  button('Callers').click();
  await shows(['00', '10'], 'its callers');
  button('Callees').click();
  await shows(['10', '20'], 'its callees');
  button('Global (capped)').click();
  await shows(['00', '10', '20', '30', '40', '50', '60'], 'the whole program');
  await pressFor('0x401050', 'Open');
  await until(() => address() === '0x401050' && line('0x401050'), 'the opened function');
});

check('one component of a call graph is drawn alone', async () => {
  await workspace('pie', await fixture('debug-pie'));
  await graphOf('0x1139', 'Call Graph');
  button('Global (capped)').click();
  const parts = await until(() => find('[aria-label="Connected component"]'), 'components');
  await drawn('the whole program');
  const whole = await drawing('call');
  choose(parts, '1');
  const size = Number(/\((\d+)\)/.exec(parts.selectedOptions[0].textContent)[1]);
  await until(() => says('Showing ' + size + ' of ' + whole.nodes + ' functions'), 'one component');
  const part = await drawing('call');
  if (!find('[aria-label="Graph overview"]')) button('Map').click();
  await until(() => all('[aria-label="Graph overview"] g rect').length === size, 'the map of the component');
  expect(part.nodes === size && size < whole.nodes, part.nodes + ' of ' + size + ' functions are drawn');
});

check('the listing and the assembly beside it follow each other', async () => {
  // 802 instructions make five pages of lines.
  await workspace('pages', longFunction(100));
  await select('entry0');
  const search = () => find('[aria-label="Search listing"]');
  const lines = () => all('[aria-label="Function listing"] [title^="Open instruction at "]');
  const marked = () => all('[aria-label="Function listing"] [aria-current] button').map(node => node.textContent).join();
  const visible = (node, frame) => {
    const [inner, outer] = [node, node.closest(frame)].map(element => element.getBoundingClientRect());
    return inner.top >= outer.top && inner.bottom <= outer.bottom;
  };
  // the instruction is selected in the assembly, its line is marked in the listing, and both are on screen.
  const both = at => address() === at && marked() === at && line(at)?.getAttribute('aria-selected') === 'true'
    && visible(line(at), '[data-scroll]')
    && visible(find('[aria-label="Function listing"] [aria-current]'), '[aria-label="Function listing"]');
  await pane('decompiler');
  await until(() => both('0x401000'), 'the listing beside the assembly');
  line('0x401003').click();
  await until(() => both('0x401003'), 'the line of a selected instruction');
  go('0x40152b');
  await until(() => both('0x40152b'), 'a line on another page');

  // the listing in front, the assembly beside it.
  await view(listingName());
  await pane('disasm');
  await until(() => both('0x40152b'), 'the assembly beside the listing');
  choose(find('[aria-label="Listing engine"]'), 'pseudo');
  await until(() => both('0x40152b'), 'the listing of the chosen engine');
  // the jump at 0x4016f4 is the only line with this address.
  type(search(), '0x4016f9');
  (await until(() => says('1 / 1') && lines().find(node => node.textContent === '0x4016f4'), 'the match')).click();
  await until(() => both('0x4016f4'), 'the assembly at the pressed line');
  expect(search().value === '0x4016f9', 'the search was cleared');

  // a page opened by hand stays until an instruction is selected, also when the listing was closed.
  button('Next').click();
  await until(() => !marked() && says('801–803 of 803'), 'the last page');
  await view('Strings');
  await until(() => !search() && line('0x4016f4'), 'the assembly beside another view');
  await view(listingName());
  await until(() => lines().length && says('801–803 of 803'), 'the page that was open');
  expect(search().value === '0x4016f9' && find('[aria-label="Listing engine"]').value === 'pseudo', 'the search or the engine is gone');
  line('0x4016f4').click();
  await until(() => both('0x4016f4'), 'the page of the selected instruction');
  await pane('none');
});

check('the address box takes a name', async () => {
  await workspace('tables', await fixture('tables'));
  const box = find('[aria-label="Go to virtual address"]');
  await select('main');
  for (const [name, at] of [['str.north', '0x402012'], ['names', '0x404020'], ['main', '0x401106']]) {
    go(name);
    await until(() => address() === at && line(at), name);
    expect(box.value === '', name + ' stayed in the box');
  }
  go('nosuch');
  await until(() => says('No function, flag or symbol is named “nosuch”'), 'an unknown name');
  go('0x10000000000000000');
  await until(() => says('Use a decimal or 0x unsigned 64-bit address'), 'a number that is no address');
  expect(address() === '0x401106' && box.value === '0x10000000000000000', 'a wrong name moved the page');
  await dismiss();

  await workspace('pie', await fixture('debug-pie'));
  // the relocation with this name comes first, because it has an address.
  type(await openPalette(), '_ITM_deregisterTMCloneTable');
  await until(() => offers()[0]?.textContent.startsWith('reloc._ITM_deregisterTMCloneTable'), 'the relocation');
  offer('place').click();
  await until(() => says('“_ITM_deregisterTMCloneTable” has no address in this file'), 'a name without an address');
  await dismiss();
  // two symbols are called so. the search shows both.
  await workspace('rv', await fixture('rv.o'));
  go('$d');
  const places = () => all('[aria-label="Workspace matches records"] tbody tr');
  await until(() => places().length === 2, 'both places');
  button('0x8000088', places()[1]).click();
  await until(() => address() === '0x8000088' && !find('[role=dialog]'), 'the chosen one');
});

for (const [name, type, last] of [['dwarf', 'Point', 'shape'], ['names', 'P<1u>', '`s 1`']]) check('the types of a function open their records: ' + type, async () => {
  const data = new Uint8Array(await (await fixture('dwarf4')).arrayBuffer());
  // names of the same length that c cannot spell. the second one is a command for rizin.
  const text = new TextDecoder('latin1').decode(data);
  for (const [old, next] of [['Point', type], ['shape', last]]) data.set(new TextEncoder().encode(next), text.indexOf('\0' + old + '\0') + 1);
  await workspace(name, data);
  await select('area');
  button('Inspect selection').click();
  (await until(() => button('Function'), 'the inspector')).click();
  const inspector = await until(() => find('[aria-label="Function variables"]')?.closest('[role=dialog]'), 'the variables');
  const members = () => [...find('[aria-label="Native type record"]')?.querySelectorAll('tbody tr') ?? []].map(row => row.cells[2].textContent + ' ' + row.cells[1].textContent).join();
  // the argument in the table and the one in the signature.
  const links = await until(() => {
    const found = [...inspector.querySelectorAll('button')].filter(link => link.title === 'Open ' + type);
    return found.length === 2 && found;
  }, 'both links');
  expect(!inspector.querySelector('[title="Open int"]'), 'a plain number is a link');
  for (const link of links) {
    link.click();
    await until(() => members() === `x 4,y 4,${last} 4`, 'the members of the type');
    find('[aria-label="Native type record"]').closest('[role=dialog]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await until(() => !find('[aria-label="Native type record"]'), 'the closed type');
    expect(link.isConnected && inspector.isConnected, 'the inspector closed with the type');
  }
  await dismiss();
});

await run('code');
