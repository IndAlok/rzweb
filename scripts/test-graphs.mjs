// the graphs of functions and calls: mouse, keys, touch, list, menus and states.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-graphs.mjs npm run test:offline
import {
  find, all, button, says, check, expect, until, pause, painted, type, choose, fixture, address, workspace, analyzed, launch, home, view, named, open, line, page,
  select, go, pane, runCommand, stroke, choice, rowChoice, longFunction, callChain, program, run,
} from '/suite/page-kit.mjs';
import { closeMenus, mod } from '/suite/frame-kit.mjs';

const diagram = () => find('[data-graph]');
const list = () => find('[aria-label="Graph connections"]');
const said = () => find('main p[aria-live=polite].sr-only')?.textContent ?? '';
const zoom = () => Number(/\d+/.exec(find('[title="Actual size"]').textContent)[0]) / 100;
const box = shape => ['x', 'y', 'width', 'height'].map(name => Number(shape?.getAttribute(name)));
const near = (a, b, room = 1.5) => Math.abs(a - b) <= room;

const files = new Map();
HTMLAnchorElement.prototype.click = async function () {
  files.set(this.download, await (await fetch(this.href)).text());
};
const exported = async (kind, name) => {
  files.delete(name);
  await choice(() => button('Export'), kind);
  return until(() => files.get(name), name);
};
const model = async (variant = 'cfg') => JSON.parse(await exported('JSON', variant + '.json'));
const drawing = async (variant = 'cfg') => new DOMParser().parseFromString(await exported('SVG', variant + '.svg'), 'image/svg+xml');

// the graph with everything in its place. it is laid out beside the page.
const drawn = what => until(() => button('Map') ? diagram().getAttribute('aria-busy') === 'false' : button('Diagram')?.click(), what);
const shown = async (at, name = 'Graph') => {
  go(at);
  await until(() => address() === at, at);
  await view(name);
  await drawn(name + ' of ' + at);
  if (!find('[aria-label="Graph overview"]')) button('Map').click();
  await until(() => find('[aria-label="Graph overview"]'), 'the map');
  await painted();
  await painted();
};
// where a block stands on the screen. the map knows it.
const place = index => {
  const [left, top, width, height] = box(all('[aria-label="Graph overview"] g rect')[index]);
  const [x, y, wide] = box(find('[aria-label="Graph overview"] > rect'));
  const area = diagram().getBoundingClientRect();
  const scale = area.width / wide;
  return { left: area.left + (left - x) * scale, top: area.top + (top - y) * scale, right: area.left + (left + width - x) * scale, bottom: area.top + (top + height - y) * scale };
};
// an upright page has its second pane below the graph.
const room = () => diagram().clientWidth * diagram().clientHeight;
// a point in a row of a block, counted from its last one.
const point = (index, up = 0) => {
  const { left, bottom } = place(index);
  const row = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--row-min'));
  return [left + 40 * zoom(), bottom - (5 + (up + 0.5) * row) * zoom()];
};
const made = (kind, [clientX, clientY], more) => new (kind === 'wheel' ? WheelEvent : MouseEvent)(kind, { clientX, clientY, bubbles: true, cancelable: true, ...more });
const mouse = (...event) => diagram().dispatchEvent(made(...event));
const click = async (at, more) => {
  // a script that clicks does not give the focus.
  diagram().focus();
  mouse('click', at, more);
  await painted();
};
// two clicks of one hand, however long the page takes for the first. one just before would belong to them.
const twice = async at => {
  await pause(450);
  diagram().focus();
  for (const event of [made('click', at), made('click', at)]) diagram().dispatchEvent(event);
};
// the menu of a row, like that of a listing.
const pick = (at, name) => rowChoice(() => ({
  getBoundingClientRect: () => ({ left: at[0] - 8, bottom: at[1] + 4 }),
  dispatchEvent: event => {
    pointer('down', at, 1, 'mouse', 2);
    pointer('up', at, 1, 'mouse', 2);
    diagram().dispatchEvent(event);
  },
}), name);
const labels = () => all('[data-menu] [role^=menuitem]').map(node => node.dataset.label);
const key = (name, more) => stroke(diagram(), name, more);
const moved = (from, what) => until(() => address() !== from && address(), what);
// the colour of a point of the canvas.
const color = ([x, y]) => {
  const canvas = diagram().querySelector('canvas');
  const { left, top, width } = canvas.getBoundingClientRect();
  const ratio = canvas.width / width;
  return [...canvas.getContext('2d').getImageData((x - left) * ratio, (y - top) * ratio, 1, 1).data].slice(0, 3);
};
const themed = name => {
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style.color = `rgb(var(${name}))`;
  const found = getComputedStyle(probe).color.match(/\d+/g).map(Number);
  probe.remove();
  return found;
};
const alike = (a, b) => a.every((part, i) => near(part, b[i], 2));

// a finger that was never on the screen cannot be captured.
const capture = Element.prototype.setPointerCapture;
Element.prototype.setPointerCapture = function (id) {
  if (id < 100) capture.call(this, id);
};
const pointer = (kind, [clientX, clientY], id = 1, pointerType = 'touch', button = 0) => diagram().dispatchEvent(new PointerEvent('pointer' + kind, {
  pointerId: 100 + id, pointerType, isPrimary: id === 1, clientX, clientY, button: kind === 'move' ? -1 : button, buttons: kind === 'up' ? 0 : button || 1, bubbles: true, cancelable: true,
}));

// the blocks of main in a small program, with their jumps and calls.
async function flow() {
  await workspace('pie', await fixture('debug-pie'));
  const main = await select('main');
  await shown(main);
  const { nodes, edges } = await model();
  const code = nodes.map(({ body }) => body.split('\n').filter(text => text.trim() && !/^\s*;/.test(text)));
  const calls = code.findIndex(rows => rows.some(text => /\bcall\b/.test(text)));
  const jumps = nodes.findIndex(({ id }) => edges.some(({ source, type }) => source === id && type === 'fail'));
  const at = id => '0x' + nodes.find(node => node.id === id).offset.toString(16);
  return {
    main, nodes, code, calls, jumps,
    call: code[calls].length - 1 - code[calls].findIndex(text => /\bcall\b/.test(text)),
    taken: at(edges.find(({ source, type }) => source === nodes[jumps].id && type === 'jump').target),
  };
}

check('keys go through the instructions and along the edges, and the page follows', async () => {
  const { main, nodes } = await flow();
  diagram().focus();
  key('ArrowDown');
  const second = await moved(main, 'the second instruction');
  await until(() => said().startsWith(second.slice(2)), 'the words for the second instruction, not ' + said());
  key('PageDown');
  const next = await moved(second, 'the next block');
  expect(nodes.some(node => '0x' + node.offset.toString(16) === next), next + ' is no block');
  await until(() => said().startsWith('Block ' + next.slice(2) + ', leads to '), 'the words for a block, not ' + said());
  key('End');
  await moved(next, 'the last instruction');
  key('Home');
  await until(() => address() === main, 'the entry');
  expect(document.activeElement === diagram(), 'the graph lost the focus');

  // space shows the same place in the listing and comes back.
  key(' ');
  await until(() => line(main) && find('[aria-label="Instructions"]') === document.activeElement, 'the listing with the focus');
  stroke(document.activeElement, ' ');
  await until(() => button('Map') && document.activeElement === diagram(), 'the graph with the focus');
  expect(address() === main, 'moved to ' + address());
});

check('a click selects a row, a second one follows it and ctrl opens it beside', async () => {
  const { main, calls, call, jumps, taken } = await flow();
  // a low window ends above that row.
  const below = point(jumps)[1] + 40 - diagram().getBoundingClientRect().bottom;
  if (below > 0) {
    const [x, y] = point(0);
    pointer('down', [x, y], 1, 'mouse');
    pointer('move', [x, y - below], 1, 'mouse');
    pointer('up', [x, y - below], 1, 'mouse');
    // the click that ends a drag selects nothing.
    pointer('down', [x, y - below], 1, 'mouse');
    pointer('up', [x, y - below], 1, 'mouse');
    await painted();
  }
  const jump = point(jumps);
  await click(jump);
  const from = await moved(main, 'the row of the jump');
  expect(alike(color([jump[0] - 30, jump[1] + 8]), themed('--ink')), 'the row has no cursor');
  await twice(jump);
  await until(() => address() === taken && button('Map'), 'the block where the jump leads');
  find('[aria-label="Previous address"]').click();
  await until(() => address() === from, 'the jump again');

  await click(point(calls, call));
  const site = await moved(from, 'the row of the call');
  await click(point(calls, call), mod);
  await until(() => find('[aria-label="Second pane"] [aria-label="Instructions"]'), 'the called function beside');
  expect(address() === site && button('Map'), 'the graph went away');
  const shared = room();
  await pane('none');
  await until(() => room() > shared, 'the whole room');
  await painted();
  await twice(point(calls, call));
  await until(() => address() !== site, 'the called function');
  await drawn('its graph');
  expect(!(await model()).nodes.some(node => node.body.includes(main)), 'the graph of the caller');
});

check('the wheel zooms at the pointer, a drag moves the graph and both are kept', async () => {
  const { main } = await flow();
  find('[title="Actual size"]').click();
  await painted();
  const before = place(0);
  const hand = [before.left + 30, before.top + 30];
  const wheel = made('wheel', hand, { deltaY: -120 });
  diagram().dispatchEvent(wheel);
  await until(() => zoom() > 1.1, 'a larger graph');
  expect(wheel.defaultPrevented, 'the page zooms too');
  // a touchpad in safari.
  const first = zoom();
  for (const [kind, scale] of [['gesturestart', 1], ['gesturechange', 1.5]]) diagram().dispatchEvent(Object.assign(made(kind, hand), { scale }));
  await until(() => near(zoom(), first * 1.5, 0.02), 'a still larger graph');
  const larger = place(0);
  expect(near(hand[0], larger.left + 30 * zoom()) && near(hand[1], larger.top + 30 * zoom()), 'the point below the pointer moved');

  const at = address();
  pointer('down', hand, 1, 'mouse');
  for (const step of [10, 40, 60]) pointer('move', [hand[0] + step, hand[1] - step / 2], 1, 'mouse');
  pointer('up', [hand[0] + 60, hand[1] - 30], 1, 'mouse');
  mouse('click', [hand[0] + 60, hand[1] - 30]);
  await painted();
  const dragged = place(0);
  expect(near(dragged.left, larger.left + 60) && near(dragged.top, larger.top - 30), 'a drag of 60 and -30 moved it to ' + JSON.stringify([larger, dragged]));
  expect(address() === at, 'a drag selected ' + address());

  await view('Hex');
  await view('Graph');
  await drawn('the graph again');
  await painted();
  await painted();
  const again = place(0);
  expect(near(again.left, dragged.left) && near(again.top, dragged.top) && near(again.right, dragged.right), 'the graph stood at ' + JSON.stringify([dragged, again]));
  find('[title="Fit graph"]').click();
  await painted();
  const area = diagram().getBoundingClientRect();
  const outside = all('[aria-label="Graph overview"] g rect').map((_, i) => place(i)).filter(({ left, top, right, bottom }) => left < area.left || right > area.right || top < area.top || bottom > area.bottom);
  expect(!outside.length, outside.length + ' blocks are off the screen');
  expect(address() === main, 'moved to ' + address());
});

check('the cursor brings its block into view, a click leaves the graph where it is', async () => {
  const { main, nodes } = await flow();
  find('[title="Actual size"]').click();
  for (let i = 0; i < 6; i++) find('[title="Zoom in"]').click();
  await painted();
  diagram().focus();
  key('End');
  await moved(main, 'the last instruction');
  const area = diagram().getBoundingClientRect();
  const last = () => place(nodes.map((_, i) => place(i).bottom).reduce((low, bottom, i, all) => bottom > all[low] ? i : low, 0));
  await until(() => last().top < area.bottom && last().bottom > area.top, 'the last block');
  const before = last();
  key('ArrowUp');
  await painted();
  expect(near(last().top, before.top) && near(last().left, before.left), 'a step inside the view moved the graph');
  await click([Math.max(area.left, before.left) + 20, Math.max(area.top, before.top) + 20]);
  await pause(120);
  expect(near(last().top, before.top) && near(last().left, before.left), 'a click moved the graph');
});

check('a graph says what lies behind a jump that rizin could not follow', async () => {
  // a jump to rax hides the next block, which calls the function at the end.
  const code = new Uint8Array(0x26).fill(0xcc);
  code.set([0xe8, 27, 0, 0, 0, 0xff, 0xe0]);
  code.set([0xe8, 11, 0, 0, 0, 0xc3], 0x10);
  code.set([0xb8, 1, 0, 0, 0, 0xc3], 0x20);
  await workspace('computed', program(code));
  await shown('0x401000');
  const remark = text => all('[role=status]').find(node => node.innerText.includes(text));
  expect(remark('Blocks can be missing. Rizin did not find out where this jump leads: 0x401005.'), 'the graph says ' + all('[role=status]').map(node => node.innerText));
  expect((await model()).unresolved.join() === String(0x401005), 'the export has no jump');
  await shown('0x401020');
  expect(!remark('Blocks can be missing'), 'a function without a computed jump has a remark');
  await shown('0x401020', 'Call graph');
  const outside = await until(() => remark('1 call is in code that belongs to no function'), 'the call outside');
  expect(/0x401010 to \S+\.$/.test(outside.innerText.trim()), 'the call is ' + outside.innerText);
  expect((await model('call')).outside.map(({ from }) => from).join() === String(0x401010), 'the export has no call');
  button('0x401010', outside).click();
  await until(() => address() === '0x401010' && !diagram(), 'the listing of the call');
});

check('a graph that fits stays fitted in another pane, and nothing hides its cursor', async () => {
  const { main, nodes } = await flow();
  const fit = () => find('[title="Fit graph"]').click();
  const stands = () => { const { left, top, right } = place(0); return [left, top, right]; };
  const [wide, whole] = [diagram().clientWidth, room()];
  fit();
  await pane('hex');
  await until(() => room() < whole && (diagram().clientWidth === wide || find('[aria-label="Filter graph nodes"]').placeholder === 'Filter'), 'a smaller pane');
  await painted();
  const after = stands();
  fit();
  await painted();
  expect(stands().every((at, i) => near(at, after[i])), 'the graph stood at ' + JSON.stringify([after, stands()]));
  await pane('none');
  await until(() => room() === whole, 'the whole room');

  diagram().focus();
  key('PageDown');
  const next = await moved(main, 'the next block');
  key('Home');
  await until(() => address() === main, 'the entry');
  for (let i = 0; i < 12; i++) find('[title="Zoom out"]').click();
  await painted();
  const block = () => place(nodes.findIndex(({ offset }) => offset === Number(next)));
  const tools = button('Map').parentElement.getBoundingClientRect();
  const { left, top } = block();
  const start = [diagram().getBoundingClientRect().left + 5, diagram().getBoundingClientRect().bottom - 5];
  const end = [start[0] + tools.left + 60 - left, start[1] + tools.top + 6 - top];
  pointer('down', start, 1, 'mouse');
  pointer('move', end, 1, 'mouse');
  pointer('up', end, 1, 'mouse');
  await painted();
  const hidden = () => block().left > tools.left && block().right < tools.right && block().top > tools.top && block().bottom < tools.bottom;
  expect(hidden(), 'the block is not behind the tools but at ' + JSON.stringify(block()));
  key('PageDown');
  await until(() => !hidden(), 'the block in the open');
});

check('one finger moves the graph, two zoom it and a long press opens the menu', async () => {
  const { main, jumps } = await flow();
  find('[title="Fit graph"]').click();
  find('[title="Actual size"]').click();
  await painted();
  expect(getComputedStyle(diagram()).touchAction === 'none', 'the browser moves the page with the graph');
  const area = diagram().getBoundingClientRect();
  // a tall page has the graph above its middle, and two fingers below it would push it out.
  const lowest = Math.max(...all('[aria-label="Graph overview"] g rect').map((_, i) => place(i).bottom));
  const [x, y] = [area.left + area.width / 2, Math.min(area.top + area.height / 2, lowest)];
  const before = place(0);
  pointer('down', [x, y]);
  pointer('move', [x + 20, y + 10]);
  pointer('move', [x + 50, y + 30]);
  await painted();
  expect(near(place(0).left, before.left + 50) && near(place(0).top, before.top + 30), 'a finger moved it to ' + JSON.stringify([before, place(0)]));
  pointer('down', [x - 50, y + 30], 2);
  const [middle, held] = [[x, y + 30], place(0)];
  pointer('move', [x + 100, y + 30]);
  pointer('move', [x - 100, y + 30], 2);
  await painted();
  expect(near(zoom(), 2, 0.05), 'twice as far apart is ' + zoom());
  expect(near(place(0).left, middle[0] + (held.left - middle[0]) * 2, 3) && near(place(0).top, middle[1] + (held.top - middle[1]) * 2, 3), 'the point between the fingers moved');
  pointer('up', [x - 100, y + 30], 2);
  pointer('up', [x + 100, y + 30]);
  mouse('click', [x + 100, y + 30]);
  expect(address() === main, 'the fingers selected ' + address());

  find('[title="Fit graph"]').click();
  find('[title="Actual size"]').click();
  await painted();
  const jump = point(jumps);
  pointer('down', jump);
  await until(() => find('[data-menu]'), 'the menu of a long press');
  pointer('up', jump);
  mouse('click', jump);
  await pause(100);
  expect(find('[data-menu]') && labels().includes('show in listing'), 'the finger closed the menu');
  const at = await moved(main, 'the row below the finger');
  closeMenus();
  await until(() => !find('[data-menu]'), 'no menu');
  await pause(500);
  pointer('down', jump);
  pointer('up', jump);
  mouse('click', jump);
  expect(address() === at, 'one tap follows a jump');
  pointer('down', jump);
  pointer('up', jump);
  mouse('click', jump);
  await moved(at, 'the target after two taps');
});

check('the menu of a row has the way to the listing, copies and paths', async () => {
  const copied = [];
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { copied.push(text); } } });
  const { main, nodes, code, jumps, calls } = await flow();
  diagram().focus();
  key('ContextMenu');
  mouse('contextmenu', [diagram().getBoundingClientRect().left + 4, diagram().getBoundingClientRect().top + 4]);
  const menu = await until(() => find('[data-menu]'), 'the menu of the current row');
  expect(near(menu.getBoundingClientRect().left, place(0).left + 16, 3), 'the menu stands somewhere else');
  for (const name of ['references', 'rename', 'comment', 'show in hex', 'highlight', 'path from here']) expect(labels().includes(name), 'no ' + name + ' in ' + labels());
  expect(!labels().includes('path to here'), 'a path ends before it starts');
  stroke(menu, 'Escape');
  await until(() => !find('[data-menu]') && document.activeElement === diagram(), 'the graph with the focus');

  await pick(point(jumps), 'Copy block');
  (await until(() => all('[data-menu] [role^=menuitem]').find(node => node.dataset.label === 'instructions only'), 'the ways to copy')).click();
  await until(() => copied.length === 1, 'the copy');
  expect(copied[0].trim().split('\n').length === code[jumps].length, 'copied ' + copied[0]);
  key('c', { ctrlKey: true });
  await until(() => copied.length === 2, 'the copy of a row');
  expect(copied[1].trim().split('\n').length === 1 && copied[1].includes(address().slice(2)), 'copied ' + copied[1]);

  await pick([place(0).left + 20, place(0).top + 8], 'Path from here');
  await until(() => says('Select a destination.'), 'the start of a path');
  await pick(point(calls), 'Path to here');
  await until(() => button('Clear path') && !says('Select a destination.') && /\d+ edges?/.test(find('[data-graph]').closest('.flex-col').textContent), 'the path');
  await until(() => says(' of ' + nodes.length + ' blocks'), 'the graph of the path');
  const path = (await drawing()).querySelectorAll('rect').length - 1;
  expect(path > 1 && path < nodes.length, 'the path has ' + path + ' of ' + nodes.length + ' blocks');
  button('Clear path').click();
  await until(() => says(nodes.length + ' blocks, '), 'the whole graph');
  await painted();
  await painted();
  await pick(point(jumps), 'Show in listing');
  await until(() => line(address()) && address() !== main, 'the listing');
});

check('the list has the same place as the graph', async () => {
  const { main, nodes, jumps } = await flow();
  await click(point(jumps));
  const at = await moved(main, 'the jump');
  button('List and paths').click();
  await until(list, 'the list');
  const current = () => list().querySelector('article[aria-current]');
  expect(current().querySelector('button').textContent === nodes[jumps].label, 'the list marks ' + current()?.textContent.slice(0, 40));
  const articles = [...list().querySelectorAll('article')];
  expect(articles.length === nodes.length, articles.length + ' blocks in the list');
  const first = articles[0].querySelector('button');
  first.focus();
  stroke(first, 'ArrowDown');
  expect(document.activeElement === articles[1].querySelector('button'), 'the arrow leads to ' + document.activeElement.textContent);
  document.activeElement.click();
  await until(() => address() !== at && current() === articles[1], 'another block');
  button('Diagram').click();
  await painted();
  const [left, top] = [place(1).left, place(1).top];
  expect(alike(color([left + 30 * zoom(), top + 2]), themed('--ink')), 'the graph marks another block');
});

check('a graph that is read, missing or failed says so', async () => {
  const { main } = await flow();
  const other = named('sum').dataset.functionAddress;
  page.alter = (data, worker) => {
    if (worker.sent.get(data.id) !== 'getFunctionDetails') return;
    delete data.result;
    Object.assign(data, { ok: false, error: 'Out of luck.' });
  };
  const open = async at => {
    go(at);
    await until(() => address() === at, at);
    await view('Graph');
  };
  await open(other);
  await until(() => says('Out of luck.') && button('Retry'), 'the reason');
  expect(!button('Export') && !button('Map'), 'controls for no graph');
  page.alter = null;
  button('Retry').click();
  await drawn('the graph after a second try');
  const begins = async at => expect((await model()).nodes.some(node => '0x' + node.offset.toString(16) === at), 'not the graph of ' + at);
  await begins(other);

  await open(main);
  await drawn('the graph of main');
  await begins(main);
  await open('0x2000');
  await until(() => says('No graph data available.'), 'a place without a function');
  button('Show in listing').click();
  await until(() => line('0x2000'), 'the listing of the place');
});

check('a diagram that is asked for before it is there is the one of its function', async () => {
  const { main } = await flow();
  const { postMessage } = Worker.prototype;
  const held = [];
  Worker.prototype.postMessage = function (message, ...rest) {
    if (message.sizes) held.push(() => postMessage.call(this, message, ...rest));
    else postMessage.call(this, message, ...rest);
  };
  try {
    // no other check draws this one.
    const name = 'deregister_tm_clones';
    const other = named(name).dataset.functionAddress;
    const ask = async () => {
      open(name);
      await until(() => address() === other && says('arranging'), 'a graph without places');
      files.clear();
      await choice(() => button('Export'), 'SVG');
    };
    await ask();
    open('main');
    await until(() => address() === main, main);
    await drawn('the graph of main');
    await painted();
    expect(!files.size, 'a file of another function: ' + files.get('cfg.svg')?.slice(0, 200));
    await ask();
    held.splice(0).forEach(send => send());
    const xml = new DOMParser().parseFromString(await until(() => files.get('cfg.svg'), 'the file'), 'image/svg+xml');
    expect(xml.documentElement.textContent.includes(other.slice(2)), 'another graph than ' + other);
  } finally {
    Worker.prototype.postMessage = postMessage;
  }
});

check('a graph of calls goes from function to function', async () => {
  await workspace('pie', await fixture('debug-pie'));
  const main = await select('main');
  await shown(main, 'Call graph');
  const { nodes, edges } = await model('call');
  const xml = await drawing('call');
  const fills = new Set([...xml.querySelectorAll('tspan')].map(node => node.getAttribute('fill')));
  expect(fills.has('#1d5fa9'), 'no function is blue in ' + [...fills]);
  const own = nodes.findIndex(({ offset }) => offset === Number(main));
  const called = edges.filter(({ source }) => source === nodes[own].id).map(({ target }) => nodes.find(node => node.id === target));
  expect(called.length && place(own).top < place(nodes.indexOf(called[0])).top, 'main stands below what it calls');
  diagram().focus();
  key('PageDown');
  const next = await moved(main, 'a called function');
  await until(() => said().includes('called by '), 'the words for a function, not ' + said());
  expect(button('Map') && (await model('call')).nodes.length === nodes.length, 'another graph');
  key('Enter');
  await until(() => line(next) || !button('Neighborhood'), 'the function after enter');
  expect(address() === next, 'enter opened ' + address());
  await view('Call graph');
  await drawn('the call graph again');
  await painted();
  const other = nodes.findIndex(({ offset }) => offset === Number(next));
  await pick([place(other).left + 20, place(other).top + 8], 'Center here');
  await painted();
  await drawn('the graph around ' + next);
  const around = (await model('call')).nodes.map(({ offset }) => offset);
  expect(around.length < nodes.length && around.includes(Number(next)) && around.includes(Number(main)), 'around it stand ' + around);
  expect(address() === next, 'moved to ' + address());

  // the letters of the listing work here too.
  diagram().focus();
  key(' ');
  await until(() => !button('Neighborhood') && button('Map'), 'the blocks of the function');
});

check('a narrow pane has the files and the parts of a graph in its menu', async () => {
  await workspace('pie', await fixture('debug-pie'));
  await shown(await select('main'), 'Call graph');
  button('Global (capped)').click();
  await until(() => find('[aria-label="Connected component"]'), 'the parts');
  await pane('hex');
  // on an upright page only the inspector takes room from the side.
  const inspector = find('[aria-label="Resize inspector"]');
  if (inspector) stroke(inspector, 'End');
  await until(() => !find('[aria-label="Connected component"]') && !button('Export'), 'a short line');
  const deeper = async (...names) => {
    button('More for the graph').click();
    for (const name of names) (await until(() => all('[data-menu] [role^=menuitem]').filter(node => node.dataset.label === name).pop(), name)).click();
  };
  files.clear();
  await deeper('export', 'json');
  const { nodes } = JSON.parse(await until(() => files.get('call.json'), 'the file'));
  button('More for the graph').click();
  (await until(() => all('[data-menu] [role^=menuitem]').find(node => node.dataset.label === 'connected component'), 'the parts in the menu')).click();
  const part = await until(() => all('[data-menu] [role=menuitemradio]').find(node => node.dataset.label.startsWith('component 1 ')), 'the first part');
  const size = Number(/\((\d+)\)/.exec(part.dataset.label)[1]);
  part.click();
  // imports and data are no functions.
  const known = nodes.filter(({ kind }) => !kind).length;
  const share = await until(() => all('[role=status]').map(node => node.textContent).find(text => text.startsWith('Showing ') && text.includes(` of ${known} functions`)), 'one part');
  const drawn = /^Showing (\d+) of \d+ functions(?:, (\d+) imports?)?(?:, (\d+) other places?)? and /.exec(share)?.slice(1).reduce((sum, count) => sum + Number(count ?? 0), 0);
  expect(known < nodes.length && drawn === size, `${size} places in the menu, but ${share}`);
  if (inspector) stroke(inspector, 'Enter');
  await pane('none');
  choose(await until(() => find('[aria-label="Connected component"]'), 'the parts again'), '');
});

check('the controls stay while another function is read, and nothing of the last one comes back', async () => {
  await workspace('chain', callChain(20));
  const head = () => find('[aria-label="Filter graph nodes"]');
  const share = () => all('[role=status]').map(node => node.textContent).find(text => /functions|blocks|Loading/.test(text)) ?? '';
  for (const name of ['Graph', 'Call graph']) {
    await shown('0x401000', name);
    const old = share();
    const seen = [];
    const watch = new MutationObserver(() => seen.push(head() ? share() : 'no controls'));
    watch.observe(document.body, { childList: true, characterData: true, subtree: true });
    try {
      open('004010a0');
      await until(() => address() === '0x4010a0', 'the other function');
      await drawn(name + ' of the other function');
      await until(() => !share().includes('Loading') && (name === 'Graph' || share() !== old), 'what is shown of it');
    } finally {
      watch.disconnect();
    }
    expect(!seen.includes('no controls'), 'the controls went away in the ' + name);
    const left = seen.findIndex(text => text !== old);
    expect(name === 'Graph' || !seen.slice(left).includes(old), 'the last function came back: ' + seen.join(' | '));
  }
});

check('the list starts again when the next graph is shorter', async () => {
  await workspace('chain60', callChain(60));
  await shown('0x401000', 'Call graph');
  button('Global (capped)').click();
  await until(() => says('60 functions'), 'the whole program');
  button('List and paths').click();
  await until(list, 'the list');
  // the function list only holds the rows on the screen.
  const search = find('[aria-label="Search functions"]');
  type(search, '4013b0');
  (await until(() => named('004013b0'), 'the last function')).querySelector('[aria-label^="Open function "]').click();
  type(search, '');
  await until(() => list().querySelector('[aria-current]')?.textContent.includes('004013b0'), 'the last function in the list');
  button('Callers').click();
  await until(() => says('1 function'), 'the callers of the first one');
  await until(() => list().querySelectorAll('article').length === 1, 'the only function in the list');
  button('Neighborhood').click();
  button('Diagram').click();
});

check('another theme changes the graph at once', async () => {
  await flow();
  const covered = name => {
    const { left, top, width, height } = diagram().getBoundingClientRect();
    const points = Array.from({ length: 200 }, (_, i) => color([left + width * (i * 0.618 % 1), top + height * (i + 0.5) / 200]));
    return points.filter(point => alike(point, themed(name))).length / points.length;
  };
  for (const theme of ['Rizin Dark', 'Rizin Light']) {
    await runCommand(theme);
    await until(() => covered('--sheet') > 0.2, 'the ground of ' + theme);
  }
});

await run('graphs');
