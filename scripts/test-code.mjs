// listings, graphs, references and the decompiler of the production ui.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-code.mjs npm run test:offline
import {
  find, all, button, says, check, expect, until, pause, type, choose, fixture, address, workspace, settled, view, named, open, line,
  choice, comment, heading, linkIn, listed, painted, select, go, unlock, dismiss, pane, listingName, functions, callChain, longFunction, program, openPalette, offers, offer,
  rowChoice, runCommand, mod, stroke, run, page, home, give, upload, entered, closeNotices,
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
  // the paper and a marked row have no line around them.
  const nodes = xml.querySelectorAll('rect[stroke]').length, edges = xml.querySelectorAll('path').length - 1;
  return { nodes, edges, title: xml.querySelector('title').textContent, text: [...xml.querySelectorAll('text')].map(node => node.textContent).join('\n') };
};
const more = () => button('More for the graph');
const row = name => all('[aria-label="Graph connections"] article').find(node => node.querySelector('button').textContent === name);
// the diagram with everything in its place. it is laid out beside the page.
const drawn = what => until(() => button('Map') ? find('[data-graph]').getAttribute('aria-busy') === 'false' : button('Diagram')?.click(), what);
// the row alone says nothing, it can be on the page before.
const reach = async at => {
  go(at);
  return until(() => address() === at && line(at), 'code at ' + at);
};
const graphOf = async (at, name = 'Graph') => {
  await reach(at);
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
  const shown = (await reach('0x404040')).querySelectorAll('[title*=" from 0x"]').length;
  const more = link('0x404040', 'Show all in Xrefs');
  // below 1280 px there is no inspector, and all of them have room.
  if (innerWidth < 1280 && shown === 8) await view('Xrefs');
  else {
    expect(more?.textContent === ` and ${8 - shown} more`, `behind ${shown} references stands ` + more?.textContent);
    more.click();
  }
  const sites = () => all('[aria-label="Cross-references records"] tbody tr').map(row => row.textContent);
  await until(() => sites().length === 8, 'eight references');
  expect(sites().every(text => /(mov|cmp|sub) /.test(text)), 'a reference without its instruction in ' + sites().join(' | '));
  await view('Disasm');

  await reach('0x402012');
  await press('0x402012', 'str.north:');
  await until(() => find('[aria-label="Filter Flags"]')?.value === '0x402012', 'flags of the address');
  const names = () => all('[aria-label="Flags records"] tbody tr').map(row => row.textContent);
  await until(() => names().length === 1 && names()[0].includes('str.north'), 'only this flag');
  await view('Strings');
  await view('Flags');
  await until(() => find('[aria-label="Filter Flags"]')?.value === '' && names().length > 1, 'all flags again');
  find('[aria-label="Previous address"]').click();
  await until(() => find('[aria-label="Filter Strings"]'), 'the strings before them');
  find('[aria-label="Previous address"]').click();
  await until(() => find('[aria-label="Filter Flags"]')?.value === '0x402012' && names().length === 1, 'the flags of the address after going back');

  await workspace('alpha');
  const caller = await select('main');
  const inc = (await until(() => named('inc'), 'inc in the function list')).dataset.functionAddress;
  const call = all('[data-offset]').find(row => linkIn(row, 'call ' + inc)).dataset.offset;
  expect(!line(call).querySelector('[title^=fail]'), 'a call shows its return address as a target');
  await press(call, 'call ' + inc);
  await until(() => address() === inc && line(inc), 'the called function');
  await back(caller);
});

check('an object file of macos opens at its code', async () => {
  // rizin starts it at 0x278, a place in the file.
  await workspace('macos', await fixture('machintel.o'));
  await until(() => address() === '0x10' && line('0x10'), 'the code of main, not ' + address());
  expect(!says('No mapping contains this address'), 'the page stands where nothing is mapped');
  expect(find('[aria-label="Previous address"]').disabled, 'the way back leads to a place without memory');
  await home();
  give(await until(upload, 'home page'), new Blob([await fixture('machintel.o'), 'macos plain']), 'macos plain');
  await until(() => says('Header preview') && !says('Reading…'), 'header preview');
  (await until(() => button('Open without analysis'), 'the second button')).click();
  await entered('macos plain');
  await until(() => address() === '0x0' && line('0x0'), 'the first mapped address, not ' + address());
});

check('a linear page names the functions in it and has one on each side', async () => {
  await workspace('tables', await fixture('tables'));
  open('_init');
  await view('Disasm');
  const start = '0x401000';
  await until(() => address() === start && heading().startsWith('sym._init'), 'the first function');
  button('Linear from selection').click();
  await until(() => heading().startsWith('Linear · 64') && link('0x401020', 'entry0'), 'the function that starts in the page');
  expect(link(start, 'sym._init') && all('[data-offset]').some(row => row.dataset.offset > BigInt(start) && row.dataset.offset < 0x401020 && row.textContent.includes('No function')), 'no bounds around the first function');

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
  // the graph learns the size of its pane with the next frame.
  await painted();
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
  (await until(() => find('[aria-label="Selected function"]')?.textContent.includes(at.slice(2)) && button(name), name + ' for ' + at)).click();
};

check('a call graph keeps its functions while they are visited', async () => {
  await workspace('chain', callChain(7));
  await graphOf('0x401020', 'Call graph');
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
  await view('Call graph');
  await drawn('the call graph again');
  await shows(['10', '20', '30', '40', '50'], 'the same functions');

  // another function gets its own graph.
  await graphOf('0x401000', 'Call graph');
  await shows(['00', '10'], 'the first function');
  await pressFor('0x401010', 'Center here');
  await shows(['00', '10', '20'], 'a new center');
  button('Callers').click();
  await shows(['00', '10'], 'its callers');
  button('Callees').click();
  await shows(['10', '20'], 'its callees');
  button('Whole program').click();
  await shows(['00', '10', '20', '30', '40', '50', '60'], 'the whole program');
  await pressFor('0x401050', 'Open');
  await until(() => address() === '0x401050' && line('0x401050'), 'the opened function');
});

check('one component of a call graph is drawn alone', async () => {
  await workspace('pie', await fixture('debug-pie'));
  await graphOf('0x1139', 'Call graph');
  button('Whole program').click();
  const parts = await until(() => find('[aria-label="Connected component"]'), 'components');
  await drawn('the whole program');
  // imports and other places are drawn too and counted by themselves.
  const beside = String.raw`(?:, (\d+) imports?)?(?:, (\d+) other places?)?`;
  const counts = async text => (await until(() => new RegExp(text).exec(find('[data-graph-head]').textContent), text)).slice(1).map(count => Number(count ?? 0));
  const [functions, ...others] = await counts(String.raw`(\d+) functions?${beside}, \d+ call`);
  const whole = await drawing('call');
  expect(whole.nodes === functions + others[0] + others[1], `${whole.nodes} places are drawn for ${functions} functions, ${others} others`);
  choose(parts, '1');
  const size = Number(/\((\d+)\)/.exec(parts.selectedOptions[0].textContent)[1]);
  const [own, known, ...rest] = await counts(String.raw`Showing (\d+) of (\d+) functions?${beside} and`);
  expect(own + rest[0] + rest[1] === size && known === functions, `${own} of ${known} functions, ${rest} others for ${size}`);
  const part = await drawing('call');
  if (!find('[aria-label="Graph overview"]')) button('Map').click();
  await until(() => all('[aria-label="Graph overview"] g rect').length === size, 'the map of the component');
  expect(part.nodes === size && size < whole.nodes, part.nodes + ' of ' + size + ' functions are drawn');
});

// what a copy wrote.
let copied;
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { copied = text; } } });
const copy = async how => {
  copied = undefined;
  await how();
  return until(() => copied, 'a copy');
};
const instructions = () => find('[aria-label="Instructions"]');
const picked = () => all('[aria-label="Instructions"] [aria-selected=true]').map(row => '0x' + Number(row.dataset.offset).toString(16)).join();
const point = (node, kind, more) => {
  const { left, top } = node.getBoundingClientRect();
  node.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, clientX: left + 4, clientY: top + 4, buttons: kind === 'pointermove' ? 1 : 0, ...more }));
};
const menuText = () => all('[data-menu] > [role^=menuitem]').map(item => item.dataset.label);
const menuOf = async (how, step) => {
  how();
  await until(() => find('[data-menu]'), 'the menu ' + step);
  const text = menuText();
  stroke(find('[data-menu]'), 'Escape');
  await until(() => !find('[data-menu]'), 'the closed menu');
  return text;
};

check('rows are selected as a range and copied in three forms', async () => {
  await workspace('pages', longFunction(100));
  await select('entry0');
  const click = (at, more) => {
    point(line(at), 'pointerdown', more);
    line(at).dispatchEvent(new MouseEvent('click', { bubbles: true, ...more }));
  };
  click('0x401003');
  await until(() => picked() === '0x401003', 'the row of the first click');
  click('0x401009', { shiftKey: true });
  await until(() => picked() === '0x401003,0x401006,0x401009', 'the rows between two clicks');
  const rows = await copy(() => stroke(instructions(), 'c', mod));
  expect(/^0x0*401003 {2}add eax, \S+\n0x0*401006 {2}add .*\n0x0*401009 {2}add [^\n]*$/.test(rows), 'the copied rows are ' + rows);
  const bytes = await copy(() => rowChoice(() => line('0x401006'), 'With addresses and bytes'));
  expect(/^0x0*401003 {2}83c002 {2}add/.test(bytes) && bytes.split('\n').length === 3, 'the copied bytes are ' + bytes);
  const code = await copy(() => rowChoice(() => line('0x401006'), 'Instructions only'));
  expect(/^add [^\n]*\nadd [^\n]*\nadd [^\n]*$/.test(code), 'the copied instructions are ' + code);
  expect(await copy(() => rowChoice(() => line('0x401006'), 'Copy hex')) === '83 c0 02 83 c0 03 83 c0 04', 'the copied range is ' + copied);

  stroke(instructions(), 'ArrowDown', { shiftKey: true });
  await until(() => picked().endsWith('0x401009,0x40100c'), 'one row more');
  stroke(instructions(), 'Escape');
  await until(() => picked() === '0x40100c', 'one row again');

  // a drag that stays in its row selects the text of the row.
  const capture = Element.prototype.setPointerCapture;
  Element.prototype.setPointerCapture = () => {};
  point(line('0x401000'), 'pointerdown');
  point(line('0x401000'), 'pointermove');
  await until(() => picked() === '0x401000', 'the pressed row');
  point(line('0x40100c'), 'pointermove');
  point(line('0x401006'), 'pointermove');
  await until(() => picked() === '0x401000,0x401003,0x401006', 'the dragged rows');
  point(line('0x401006'), 'pointerup');
  Element.prototype.setPointerCapture = capture;
  await until(() => address() === '0x401006', 'the address at the end of the drag');
  // a menu on another row leaves the range and offers the way to it.
  await rowChoice(() => line('0x401012'), 'Select from 0x401006 to here');
  await until(() => picked().split(',').length === 5, 'the range from the menu');
});

check('the menu of a row opens by mouse, key and finger', async () => {
  await workspace('menus');
  const main = await select('main');
  const call = Number(all('[aria-label="Instructions"] [role=row]').find(row => row.querySelector('[title^="call 0x"]')).dataset.offset);
  const { left, top } = line(call).getBoundingClientRect();
  const byMouse = await menuOf(() => line(call).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: left + 9, clientY: top + 9 })), 'of the right button');
  for (const wanted of ['open in second pane', 'references', 'comment', 'rename', 'set type', 'highlight', 'bookmark address', 'show in hex', 'decode overrides', 'copy address', 'copy instruction']) {
    expect(byMouse.includes(wanted), wanted + ' is not in ' + byMouse);
  }
  expect(/^go to 0x/.test(byMouse[0]) && byMouse.some(name => name.startsWith('select from ' + main)), 'the menu has ' + byMouse);
  expect(Number(address()) === call, 'the menu belongs to another row');
  const byKey = await menuOf(() => instructions().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })), 'of the menu key');
  const byButton = await menuOf(() => line(call).querySelector('[data-more]').click(), 'of the button');
  const byFinger = await menuOf(() => point(line(call), 'pointerdown', { pointerType: 'touch' }), 'of a long press');
  point(line(call), 'pointerup', { pointerType: 'touch' });
  // until then, a menu that the browser asks for belongs to the same finger.
  await pause(400);
  for (const other of [byKey, byButton, byFinger]) expect(other.join() === byMouse.filter(name => !name.startsWith('select from')).join(), 'another menu: ' + other);

  await rowChoice(() => line(call), 'Yellow');
  await until(() => line(call).querySelector('.tinted'), 'the highlighted row');
  await rowChoice(() => line(call), 'No highlight');
  await until(() => !line(call).querySelector('.tinted'), 'the row without it');

  // the comment stands where it is written, and its lines make the row higher.
  const high = line(main).offsetHeight;
  go(main);
  await until(() => address() === main, 'main');
  stroke(instructions(), ';');
  const field = () => find('[aria-label="Instruction comment"]');
  type(await until(field, 'the field'), 'never kept');
  button('Discard').click();
  await until(() => !field(), 'the closed field');
  stroke(instructions(), ';');
  expect((await until(field, 'the field again')).value === '', 'the text came back');
  type(field(), 'the first line\nand another');
  stroke(field(), 'Enter');
  await until(() => !field() && line(main).textContent.includes('; the first line'), 'the comment');
  expect(line(main).textContent.includes('and another') && line(main).offsetHeight > high, 'the second line has no row');
  expect(document.activeElement === instructions(), 'the focus is not on the listing');
  stroke(instructions(), ';');
  type(await until(field, 'the field of the comment'), '');
  button('Clear comment').click();
  await until(() => !line(main).textContent.includes('the first line') && line(main).offsetHeight === high, 'no comment');
});

check('a comment that is not saved waits for its function', async () => {
  const engine = await workspace('unsaved');
  const field = () => find('[aria-label="Instruction comment"]');
  const main = await select('main');
  await comment(main, 'for main');
  await until(() => document.activeElement === field(), 'the keyboard in the field');
  const other = functions().map(node => node.dataset.functionName.split('.').pop()).find(name => name !== 'main');
  const at = await select(other);
  expect(!field(), 'the field stands in another function');
  stroke(instructions(), ';');
  type(await until(field, 'the field of ' + other), 'for the other');
  await view('Strings');
  await until(() => !instructions(), 'the strings');
  await select(other);
  expect(field()?.value === 'for the other', 'the text is lost with the view');
  await select('main');
  expect(field()?.value === 'for main', 'the text is lost with the function');
  expect(document.activeElement !== field(), 'the field took the keyboard');
  stroke(instructions(), ';');
  expect(document.activeElement === field(), 'the letter leads to the field');
  expect(field().selectionStart === 'for main'.length, 'the caret is not behind the text');
  // it is saved while another view is open.
  engine.hold('editAnnotation');
  stroke(field(), 'Enter');
  await until(() => engine.held, 'the comment on its way');
  await view('Strings');
  engine.release();
  await until(() => engine.done.includes('editAnnotation'), 'the saved comment');
  await runCommand('Comment');
  const words = await until(() => find('[role=dialog] textarea'), 'the comment in a dialog');
  expect(words.value === 'for main', 'the comment is ' + words.value);
  type(words, 'changed since');
  words.closest('form').querySelector('[type=submit]').click();
  await select('main');
  await until(() => line(main).textContent.includes('; changed since'), 'the changed comment');
  expect(!field(), 'the saved text came back as an open one');
  // escape closes the field and keeps the text on its row, until it is saved or dropped.
  await select(other);
  stroke(field(), 'Escape');
  await until(() => !field() && line(at).textContent.includes('Draft: for the other'), 'the draft on its row');
  await view('Strings');
  await select(other);
  expect(!field() && line(at).textContent.includes('Draft: for the other'), 'the draft went with the view');
  // the question of the other views has the same text and the same keys.
  await view('Graph');
  await runCommand('Comment');
  const draft = await until(() => find('[role=dialog] textarea'), 'the comment in a dialog');
  expect(draft.value === 'for the other' && find('[role=dialog]').textContent.includes('Enter: save. Shift+Enter: new line. Esc: keep as a draft.'), 'the dialog has ' + draft.value + ' in ' + find('[role=dialog]').textContent);
  type(draft, 'for the other, later');
  stroke(draft, 'Enter', { shiftKey: true });
  expect(draft.isConnected, 'shift and enter save');
  stroke(draft, 'Escape');
  await until(() => !find('[role=dialog]'), 'the closed dialog');
  await view('Disasm');
  await until(() => line(at)?.textContent.includes('Draft: for the other, later'), 'the later draft');
  stroke(instructions(), ';');
  expect((await until(field, 'the field again')).value === 'for the other, later', 'the field has ' + field().value);
  button('Discard').click();
  await until(() => !field() && !line(at).textContent.includes('for the other'), 'no draft');
  await runCommand('Comment');
  const last = await until(() => find('[role=dialog] textarea, [aria-label="Instruction comment"]'), 'the comment once more');
  // rizin itself writes one at the start of a section.
  expect(!last.value.includes('for the other'), 'a dropped text is back: ' + last.value);
  type(last, 'by enter');
  stroke(last, 'Enter');
  await until(() => !last.isConnected && line(at).textContent.includes('; by enter'), 'the comment that enter saves');
});

check('a saved comment is on its row before the listing is read again', async () => {
  const engine = await workspace('at once');
  const field = () => find('[aria-label="Instruction comment"]');
  const main = await select('main');
  await settled(engine);
  engine.hold('getFunctionDetails');
  await comment(main, 'just saved');
  stroke(field(), 'Enter');
  await until(() => !field(), 'the saved comment');
  await until(() => engine.held, 'the listing on its way');
  expect(line(main).textContent.includes('; just saved'), 'after it was saved stands ' + line(main).textContent);
  stroke(instructions(), ';');
  expect(field().value === 'just saved', 'the field opens with ' + field().value);
  stroke(field(), 'Escape');
  engine.release();
  await until(() => !engine.held, 'the listing');
  expect(line(main).textContent.includes('; just saved'), 'the listing has another comment');
});

check('a narrow listing leaves out bytes, arrows and comments', async () => {
  await workspace('pages', longFunction(100));
  const noted = await select('entry0');
  await comment(noted, 'a note');
  stroke(find('[aria-label="Instruction comment"]'), 'Enter');
  await until(() => line(noted).textContent.includes('; a note'), 'the comment');
  const cells = () => all('[aria-label="Instructions"] [role=gridcell]').map(cell => cell.textContent);
  const has = () => [
    cells().some(text => /^[\da-f]{2,}\u2026? $/.test(text)) && 'bytes',
    instructions().querySelector('svg:not(.lucide)') && 'arrows',
    line(noted).textContent.includes('; a note') && 'comments',
  ].filter(Boolean).join(' ');
  const main = find('main');
  const seen = [has()];
  // with a finger a long comment is scrolled to, so it stays.
  const last = matchMedia('(pointer: coarse)').matches ? 'comments' : 'comments > ';
  for (let width = 900; width >= 220; width -= 20) {
    main.style.width = width + 'px';
    await until(() => instructions().offsetWidth === width, 'a listing of ' + width);
    await painted();
    if (has() !== seen.at(-1)) seen.push(has());
  }
  expect(seen.join(' > ') === 'bytes arrows comments > arrows comments > ' + last, 'the columns go like this: ' + seen.join(' > '));
  expect(line(noted).querySelector('[title="a note"]'), 'the comment is not in the title');
  main.style.width = '';
  await until(() => has() === seen[0], 'all columns');
  // each column can be hidden.
  await runCommand('Bytes');
  await until(() => has() === 'arrows comments', 'no bytes');
  await runCommand('Bytes');
  await until(() => has() === seen[0], 'the bytes again');
});

const lineTitle = '[title^="Open instruction at "]';
const decompiled = () => find('[aria-label="Function listing"]');
const lines = () => [...decompiled()?.querySelectorAll(lineTitle) ?? []];
const search = () => find('[aria-label="Search listing"]');
// a narrow pane has the engines in a menu. the head names the one that wrote the lines, unless it is the chosen one.
async function choosePseudo() {
  await until(() => lines().length && decompiled().getAttribute('aria-busy') === 'false', 'the first listing');
  const field = find('[aria-label="Listing engine"]');
  if (field) choose(field, 'pseudo');
  else {
    await choice(() => find('[aria-label="More for the listing"]'), 'Listing engine');
    (await until(() => find('[data-menu] [data-label="pseudo-disassembly"]'), 'the engines')).click();
  }
  const written = () => decompiled().parentElement.parentElement.querySelector('[data-head] [role=status]').textContent;
  await until(() => decompiled().getAttribute('aria-busy') === 'false' && !written().includes('jsdec') && (field || written().includes('Pseudo-disassembly')), 'the lines of rizin');
}

check('the listing and the assembly beside it follow each other', async () => {
  // 802 instructions, of which a screen shows a few.
  const engine = await workspace('pages', longFunction(100));
  await select('entry0');
  const marked = () => [...new Set(all('[aria-label="Function listing"] [aria-current] ' + lineTitle).map(node => node.title.split(' ').pop()))].join();
  const visible = (node, frame) => {
    const [inner, outer] = [node, node.closest(frame)].map(element => element.getBoundingClientRect());
    // a phone scrolls in pixels of its screen, which are fractions of these.
    return inner.top > outer.top - 1 && inner.bottom < outer.bottom + 1;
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
  await until(() => both('0x40152b'), 'a line further down');

  // the listing in front, the assembly beside it.
  await view(listingName());
  await pane('disasm');
  await until(() => both('0x40152b'), 'the assembly beside the listing');
  // half of the page has the engines in a menu, when there are several.
  const several = listingName() === 'Decompiler';
  if (several) await choosePseudo();
  await until(() => both('0x40152b'), 'the listing of the chosen engine');
  // the jump at 0x4016f4 is the only line with this address. it is found as well while another text comes in.
  engine.hold('getDecompilation');
  await comment('0x40152b', 'another text');
  stroke(find('[aria-label="Instruction comment"]'), 'Enter');
  await until(() => engine.held, 'the text with the comment');
  type(search(), '0x4016f9');
  engine.release();
  await until(() => decompiled().getAttribute('aria-busy') === 'false' && says('1 / 1') && both('0x4016f4'), 'the match and its instruction');
  expect(search().value === '0x4016f9', 'the search was cleared');

  // a place found by scrolling stays until an instruction is selected, also when the listing was closed.
  const away = () => decompiled()?.scrollTop === 0 && lines()[0]?.title.endsWith('0x401000');
  decompiled().scrollTop = 0;
  await until(away, 'the first lines');
  await view('Strings');
  await until(() => !search() && line('0x4016f4'), 'the assembly beside another view');
  await view(listingName());
  await until(away, 'the place that was scrolled to');
  expect(search().value === '0x4016f9', 'the search is gone');
  line('0x4016f4').click();
  await until(() => both('0x4016f4'), 'the line of the selected instruction');
  await pane('none');
  if (several) await until(() => find('[aria-label="Listing engine"]')?.value === 'pseudo', 'the chosen engine');
});

check('the find line of the instructions goes through rows that are not drawn', async () => {
  // 802 instructions, of which a screen shows a few.
  const engine = await workspace('pages', longFunction(100));
  await select('entry0');
  await closeNotices();
  const grid = () => find('[aria-label="Instructions"]');
  const field = () => find('[aria-label="Search instructions"]');
  const state = () => field().parentElement.querySelector('[role=status]')?.textContent;
  const marks = at => [...line(at)?.querySelectorAll('.found') ?? []].map(node => node.textContent).join('|');
  const at = (words, place, boxes) => until(() => state() === words && address() === place && line(place)?.getAttribute('aria-selected') === 'true' && marks(place) === boxes,
    `${words} at ${place} with ${boxes}, not ${state()} at ${address()} with ${marks(address())}`);
  grid().focus();
  stroke(grid(), 'f', mod);
  await until(() => document.activeElement === field(), 'the find line');
  // from the mnemonic on into the operands.
  type(field(), 'TEST eax');
  await at('1 / 100', '0x401012', 'test|eax');
  stroke(field(), 'Enter', { shiftKey: true });
  await at('100 / 100', '0x401894', 'test|eax');
  stroke(field(), 'Enter');
  await at('1 / 100', '0x401012', 'test|eax');
  type(field(), 'ret');
  await at('1 / 1', '0x40189b', 'ret');
  expect(document.activeElement === field(), 'the find line lost the keyboard');
  // a comment and what stands above a row are found as well.
  type(field(), 'test');
  await at('1 / 100', '0x401012', 'test');
  await comment('0x401003', 'the second step');
  stroke(find('[aria-label="Instruction comment"]'), 'Enter');
  await until(() => !find('[aria-label="Instruction comment"]') && line('0x401003').textContent.includes('the second step'), 'comment');
  await settled(engine);
  type(field(), 'second');
  await at('1 / 1', '0x401003', 'second');
  type(field(), 'entry0');
  await until(() => state() === '1 / 1' && address() === '0x401000' && marks('0x401000').startsWith('entry0'), 'the name of the function');

  // another view keeps the search, and the assembly beside it has the same one.
  await view('Strings');
  await view('Disasm');
  await until(() => field()?.value === 'entry0', 'the search again');
  field().focus();
  type(field(), 'nothing like this');
  await until(() => state() === 'No matches', 'no match');
  stroke(field(), 'Enter');
  const said = `No match in this function. ${mod.metaKey ? 'Cmd' : 'Ctrl'}+Shift+F searches the whole program.`;
  await until(() => says(said), 'what to do without a match');
  stroke(field(), 'Escape');
  await until(() => document.activeElement === grid() && !field().value && !find('.found'), 'the rows');
  await closeNotices();
});

check('a pane that becomes lower keeps the selected line on screen', async () => {
  await workspace('pages', longFunction(100));
  await select('entry0');
  const drawer = async does => (await until(() => find(`[aria-label="${does} terminal drawer"]:enabled`), 'the button of the drawer')).click();
  for (const [name, box, row] of [['Disasm', () => find('[data-scroll]'), '[data-offset]'], [listingName(), decompiled, '[role=row]']]) {
    await view(name);
    const inside = node => node.getBoundingClientRect().bottom < box().getBoundingClientRect().bottom + 1;
    const at = node => node.dataset.offset ? '0x' + BigInt(node.dataset.offset).toString(16) : node.querySelector(lineTitle)?.title.split(' ').pop();
    const last = await until(() => box() && [...box().querySelectorAll(row)].filter(node => at(node) && inside(node)).pop(), 'the last line on screen');
    // a scroll bar that comes late takes a part of clientHeight.
    const [wanted, height] = [at(last), box().offsetHeight];
    last.click();
    await until(() => address() === wanted, 'the selected line');
    await drawer('Show');
    await until(() => box()?.offsetHeight < height, 'the drawer');
    await until(() => [...box()?.querySelectorAll(row) ?? []].some(node => at(node) === wanted && inside(node)), wanted + ' on screen in ' + name, 5000);
    await drawer('Hide');
    await until(() => box()?.offsetHeight === height, 'the whole pane');
  }
});

check('the decompiled lines are searched, followed and copied', async () => {
  await workspace('pages', longFunction(100));
  const start = await select('entry0');
  await view(listingName());
  if (listingName() === 'Decompiler') await choosePseudo();
  await until(() => lines().length && decompiled().getAttribute('aria-busy') === 'false', 'the lines');
  const hit = () => find('[role=search] [role=status]')?.textContent;
  const current = () => document.getElementById(decompiled().getAttribute('aria-activedescendant'));
  stroke(decompiled(), 'f', mod);
  expect(document.activeElement === search(), 'ctrl+f leaves the search alone');
  type(search(), 'JZ ');
  await until(() => hit() === '1 / 100' || hit() === '1 / 101', 'the first match, not ' + hit());
  const first = current().textContent;
  stroke(search(), 'Enter');
  await until(() => hit().startsWith('2 / ') && current().textContent !== first, 'the next match');
  stroke(search(), 'Enter', { shiftKey: true });
  await until(() => hit().startsWith('1 / '), 'the first match again');
  stroke(search(), 'Enter', { shiftKey: true });
  await until(() => /^(\d+) \/ \1$/.test(hit()), 'the last match before the first');
  type(search(), 'no such line');
  await until(() => hit() === 'No matches', 'a search without matches');
  stroke(search(), 'Escape');
  await until(() => document.activeElement === decompiled() && !search().value, 'the lines after the search');

  // keys move over the lines, and enter goes where the line leads.
  stroke(decompiled(), 'Home');
  await until(() => current().getAttribute('aria-rowindex') === '1', 'the first line');
  while (!current().querySelector('[title^="jump 0x"]')) {
    stroke(decompiled(), 'ArrowDown');
    await pause(20);
  }
  const target = current().querySelector('[title^="jump 0x"]').dataset.to;
  stroke(decompiled(), 'Enter');
  await until(() => Number(address()) === Number(target) && current().querySelector(lineTitle).dataset.to === target, 'the target of the jump');
  stroke(decompiled(), 'ArrowDown', { shiftKey: true });
  await until(() => decompiled().querySelectorAll('[aria-selected=true]').length === 2, 'two selected lines');
  const two = await copy(() => stroke(decompiled(), 'c', mod));
  expect(two.split('\n').length === 2 && !/0x0*4010/.test(two.split(' ')[0]), 'the copied lines are ' + two);
  const whole = await copy(() => listed('Copy all'));
  expect(whole.split('\n').length === Number(decompiled().getAttribute('aria-rowcount')) && whole.includes(two), 'not all lines were copied');

  // the margin goes with the addresses of the listing.
  await runCommand('Addresses');
  await until(() => decompiled().querySelector('[role=row]') && !lines().length, 'lines without addresses');
  await runCommand('Addresses');
  await until(() => lines().length, 'the addresses again');
  lines().find(({ dataset }) => Number(dataset.to) === Number(start)).click();
  await until(() => address() === start && line(start), 'the instruction in the listing');
});

check('names in a decompiled line are renamed there', async () => {
  // push rbp; mov rbp, rsp; sub rsp, 16; mov [rbp-4], edi; mov eax, [rbp-4]; add eax, 1; mov [rbp-8], eax; call 0x40101b; leave; ret; xor eax, eax; ret
  await workspace('variables', program(new Uint8Array([0x55, 0x48, 0x89, 0xe5, 0x48, 0x83, 0xec, 0x10, 0x89, 0x7d, 0xfc, 0x8b, 0x45, 0xfc, 0x83, 0xc0, 1,
    0x89, 0x45, 0xf8, 0xe8, 2, 0, 0, 0, 0xc9, 0xc3, 0x31, 0xc0, 0xc3])));
  await select('entry0');
  await view(listingName());
  const row = word => [...decompiled()?.querySelectorAll('[role=row]') ?? []].filter(node => new RegExp(`\\b${word}\\b`).test(node.textContent)).pop();
  const rename = async (word, name, question, next) => {
    const { prompt } = window;
    let asked;
    window.prompt = (...words) => { asked = words.join(': '); return next; };
    try {
      await rowChoice(() => row(word), name);
      await until(() => row(next) && !row(word), next + ' in every line');
    } finally { window.prompt = prompt; }
    expect(asked === question + ': ' + name, 'the question was ' + asked);
  };
  await rename('var_ch', 'var_ch', 'New name of var_ch', 'counter');
  await rename('fcn[._]0040101b', 'fcn.0040101b', 'New function name', 'clear');
  await until(() => named('clear'), 'the new name in the list');
});

check('retry finds the function again after the question for it failed', async () => {
  await workspace('chain', callChain(4));
  await select('entry0');
  await view(listingName());
  await until(() => lines().length && decompiled().getAttribute('aria-busy') === 'false', 'the first function');
  page.alter = (data, worker) => {
    if (worker.sent.get(data.id) !== 'describeFunction') return;
    delete data.result;
    Object.assign(data, { ok: false, error: 'no answer about the function' });
  };
  const other = functions().find(node => Number(node.dataset.functionAddress) !== Number(address()));
  try {
    other.querySelector('[aria-label^="Open function "]').click();
    await until(() => find('[role=alert]')?.textContent.includes('no answer about the function'), 'the reason');
  } finally {
    page.alter = null;
  }
  [...find('[role=alert]').querySelectorAll('button')].find(node => node.textContent === 'Retry').click();
  await until(() => !says('no answer about the function') && Number(lines()[0]?.dataset.to) === Number(other.dataset.functionAddress), 'the other function', 15000);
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
  // several symbols are called so. the search shows each of them.
  await workspace('rv', await fixture('rv.o'));
  go('$d');
  const places = () => all('[aria-label="Workspace matches records"] tbody tr');
  await until(() => places().length > 1, 'every place');
  const second = [...places()[1].querySelectorAll('button')].find(node => /^0x/.test(node.textContent));
  const place = second.textContent;
  second.click();
  await until(() => address() === place && !find('[role=dialog]'), 'the chosen one');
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
  const members = () => [...find('[aria-label="Type from Rizin"]')?.querySelectorAll('tbody tr') ?? []].map(row => row.cells[2].textContent + ' ' + row.cells[1].textContent).join();
  // the argument in the table and the one in the signature.
  const links = await until(() => {
    const found = [...inspector.querySelectorAll('button')].filter(link => link.title === 'Open ' + type);
    return found.length === 2 && found;
  }, 'both links');
  expect(!inspector.querySelector('[title="Open int"]'), 'a plain number is a link');
  for (const link of links) {
    link.click();
    await until(() => members() === `x 4,y 4,${last} 4`, 'the members of the type');
    find('[aria-label="Type from Rizin"]').closest('[role=dialog]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await until(() => !find('[aria-label="Type from Rizin"]'), 'the closed type');
    expect(link.isConnected && inspector.isConnected, 'the inspector closed with the type');
  }

  // a key that comes before the next frame belongs to the dialog that just opened.
  links[0].click();
  await null;
  const opened = all('[role=dialog]').at(-1);
  expect(opened !== inspector, 'the type is not open yet');
  opened.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await until(() => !opened.isConnected, 'the closed type');
  expect(inspector.isConnected, 'a quick key closed the inspector too');
  await dismiss();
});

await run('code');
