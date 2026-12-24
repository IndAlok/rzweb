// test-devices.py runs it with real fingers.
// RZWEB_WINDOW=390x844 RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-phone.mjs npm run test:offline
import {
  address, all, button, check, choose, expect, find, fixture, give, insert, line, log, mod, openSettings, page, pause, pretendModel, project, projectRow, readTerminal, run, savedProject, screen, stroke, submit, type, until, upload, workers,
} from '/suite/page-kit.mjs';
import { choice, menuItem } from '/suite/frame-kit.mjs';

readTerminal();
const reloaded = sessionStorage.getItem('reloaded') === '1';
const shown = selector => all(selector).filter(node => node.getClientRects().length);
const labelled = name => [...shown('[data-menu] [role=menuitem]'), ...shown('button, [role=tab]').reverse()]
  .find(node => [node.getAttribute('aria-label'), node.dataset.label, node.textContent.trim()].some(text => text?.toLowerCase() === name.toLowerCase()));
const main = () => find('main')?.getAttribute('aria-label');
const place = () => find('nav[aria-label=Places] [aria-current]')?.textContent;
const middle = node => {
  const { left, top, width, height } = node.getBoundingClientRect();
  return [left + width / 2, top + height / 2];
};

async function real(from, to, ms) {
  globalThis.fingers = 'busy';
  await log('finger ' + JSON.stringify({ from, to, ms }));
  // longer than the runner waits for the driver, whose first touch can be slow.
  await until(() => globalThis.fingers === 'free', 'finger', 120000);
}
// ios counts from below the clock, not the page top. a touch on an overlay measures the offset.
async function above() {
  const glass = Object.assign(document.createElement('div'), { style: 'position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 9999' });
  document.body.append(glass);
  const landed = new Promise(resolve => { glass.onpointerdown = ({ clientY }) => resolve(clientY); });
  const at = Math.round(innerHeight / 2);
  let seen;
  try {
    await real([100, at], [100, at], 60);
    seen = await Promise.race([landed, pause(5000)]);
  } finally {
    glass.remove();
  }
  expect(seen, 'the finger did not arrive');
  return Math.round(at - seen);
}
let offset;
async function finger(from, { ms = 60, to = from } = {}) {
  if (globalThis.fingers) {
    offset ??= await above();
    const [start, end] = [from, to].map(([x, y]) => [Math.round(x), Math.round(y) + offset]);
    return real(start, end, ms);
  }
  const target = document.elementFromPoint(...from);
  const point = (kind, [clientX, clientY]) => target.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 5, isPrimary: true, clientX, clientY }));
  point('pointerdown', from);
  await pause(ms);
  if (to !== from) {
    point('pointermove', to);
    for (let box = target; box; box = box.parentElement) if (/auto|scroll/.test(getComputedStyle(box).overflowY)) box.scrollTop += from[1] - to[1];
  }
  point('pointerup', to);
  if (to === from && ms < 400) for (const kind of ['mousedown', 'mouseup', 'click']) target.dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true, detail: 1, clientX: to[0], clientY: to[1] }));
}
async function touch(node, more) {
  node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  // a finished-work line moves everything below it.
  let at;
  await until(async () => {
    const before = String(middle(node));
    await pause(globalThis.fingers ? 400 : 60);
    at = middle(node);
    return String(at) === before;
  }, 'rest around ' + node.textContent);
  const hit = document.elementFromPoint(...at);
  expect(node.contains(hit), `${node.getAttribute('aria-label') ?? node.textContent} lies below ${hit?.outerHTML.slice(0, 120)}`);
  await finger(at, more);
}
const tap = async name => touch(await until(() => labelled(name), name + ' among ' + shown('button').map(node => node.getAttribute('aria-label') ?? node.textContent.trim()).join(', ').slice(0, 300)));

function fits(what) {
  const out = shown('button, input, select, a, [role=menuitem], [role=tab]').filter(node => {
    const { left, right, width } = node.getBoundingClientRect();
    if (width < 2 || (right <= innerWidth + 1 && left >= -1)) return false;
    for (let box = node.parentElement; box; box = box.parentElement) if (/auto|scroll/.test(getComputedStyle(box).overflowX) && box.scrollWidth > box.clientWidth) return false;
    return true;
  }).map(node => node.getAttribute('aria-label') || node.title || node.textContent);
  const { scrollWidth } = document.documentElement;
  expect(!out.length && scrollWidth <= innerWidth, `${what} is ${scrollWidth} px wide in ${innerWidth}: ${out}`);
}
const small = () => find('nav[aria-label=Places]');
const opened = async name => {
  await until(() => document.title.startsWith(name) && address(), 'the listing of ' + name, 120000);
  await until(() => find('main [data-offset]'), 'instructions of ' + name);
};
const note = () => shown('.text-code-comment').map(node => node.textContent).join();

check('a comment on a file is still there after a reload', async () => {
  if (reloaded) {
    (await until(() => savedProject('kept'), 'the project after the reload')).click();
    await opened('kept');
    await until(() => note().includes('from a finger'), 'the comment after the reload', 60000);
    return;
  }
  give(await until(upload, 'the start page'), await fixture('tables'), 'kept');
  fits('the start page');
  await tap('Analyze');
  await opened('kept');
  await until(async () => (await project('kept'))?.job === 'idle', 'the end of the analysis', 120000);
  const first = (await project('kept')).currentRevisionId;
  window.prompt = () => 'from a finger';
  await tap('Comment');
  await until(() => note().includes('from a finger'), 'the comment');
  await until(async () => (await project('kept')).currentRevisionId !== first, 'the saved comment');
  sessionStorage.setItem('reloaded', '1');
  await (await navigator.serviceWorker?.getRegistration())?.unregister();
  await log('server online');
  location.replace('/');
  await until(() => false, 'the reload');
});

check('the page fills the screen and no more', async () => {
  expect(innerWidth < 700, 'this is no small screen: ' + innerWidth);
  await until(small, 'the places');
  const { top, bottom } = find('.app-height').getBoundingClientRect();
  expect(Math.abs(top) < 2 && Math.abs(bottom - innerHeight) < 2, `the page goes from ${top} to ${bottom} in ${innerHeight}`);
  const bar = small().getBoundingClientRect();
  expect(bar.bottom <= innerHeight + 1, 'the places end at ' + bar.bottom);
  const low = [...small().querySelectorAll('button')].filter(node => node.getBoundingClientRect().height < 44);
  expect(!low.length, 'too low for a finger: ' + low.map(node => node.textContent));
});

check('every place opens and nothing is wider than the screen', async () => {
  expect(small().textContent === 'CodeFunctionsDataTerminalMore', 'the places are ' + small().textContent);
  fits('the listing');
  await tap('Functions');
  await until(() => find('aside[aria-label=Functions]') && place() === 'Functions', 'the functions');
  fits('the functions');
  await tap('Data');
  await until(() => shown('[role=tab]').some(node => node.textContent === 'Strings'), 'the tables');
  await tap('Strings');
  await until(() => main() === 'Strings' && all('main tbody [aria-rowindex]').length, 'the strings');
  fits('the strings');
  await tap('Imports');
  await until(() => main() === 'Imports' && all('main tbody [aria-rowindex]').length, 'the imports');
  fits('the imports');
  await tap('More');
  await until(() => main() === 'Xrefs', 'the other views');
  fits('the references');
  await tap('Code');
  await until(() => main() === 'Disasm' && find('main [data-offset]'), 'the listing again');
});

check('a function opens from the list', async () => {
  await tap('Functions');
  await touch(await until(() => shown('[aria-label^="Open function main "]')[0], 'main in the list'));
  await until(() => !find('aside') && address() === '0x401106', 'main');
  await until(() => line('0x401106'), 'its listing');
  await tap('Graph');
  await until(() => find('[data-graph]'), 'its graph');
  fits('the graph');
  await tap('Hex');
  await until(() => find('[aria-label="File bytes"]') || main() === 'Hex', 'its bytes');
  fits('the bytes');
  await tap('Disasm');
  await until(() => line('0x401106'), 'the listing');
});

check('a message covers neither the view nor what can be done with a row', async () => {
  await touch(await until(() => line('0x401107'), 'an instruction'));
  const bar = await until(() => find('main ~ [role=toolbar], .app-height > [role=toolbar]'), 'what can be done with the row');
  stroke(document.activeElement, 'z', mod);
  const whole = await until(() => find('[data-whole]'), 'a message');
  const [view, message, row] = [find('main'), whole, bar].map(node => node.getBoundingClientRect());
  expect(message.top >= view.bottom - 1 && message.bottom <= row.top + 1, `the view ends at ${view.bottom}, the message goes from ${message.top} to ${message.bottom}, the row starts at ${row.top}`);
  await until(() => !find('[data-whole]'), 'the end of the message', 10000);
});

check('a finger that rests opens the menu of a row', async () => {
  await touch(await until(() => line('0x401107'), 'an instruction'));
  await until(() => address() === '0x401107', 'the row that was touched');
  await touch(line('0x40110a'), { ms: 900 });
  const menu = await until(() => find('[data-menu]'), 'the menu of the row');
  await pause(600);
  expect(menu.isConnected, 'the menu went away with the finger');
  fits('the menu');
  await tap('References');
  await until(() => main() === 'Xrefs' || find('aside, [role=dialog]'), 'the references');
  if (!labelled('Disasm')) await tap('Code');
  await until(() => find('main [data-offset]') || labelled('Code'), 'the listing');
});

check('a table follows the finger', async () => {
  await tap('Data');
  await tap('Strings');
  let box = await until(() => main() === 'Strings' && all('main tbody [aria-rowindex]')[5], 'the strings');
  while (box && !(box.scrollHeight > box.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  expect(box, 'nothing scrolls');
  const first = box.scrollTop;
  const { left, top, width, height } = box.getBoundingClientRect();
  await finger([left + width / 2, top + height * 0.8], { ms: 300, to: [left + width / 2, top + height * 0.3] });
  await until(() => box.scrollTop > first + 40, 'movement of the strings');
  expect(!find('[data-menu]'), 'the movement opened a menu');
  await tap('Code');
});

check('the terminal answers, and has the keys that a phone lacks', async () => {
  await tap('Terminal');
  await until(() => find('.xterm-helper-textarea'), 'the terminal');
  const [engine] = workers.filter(worker => !worker.ended).slice(-1);
  await until(() => />\s*$/.test(screen()), 'the prompt');
  submit('%v 0x1234+1');
  await until(() => screen().includes('0x1235'), 'the answer');
  fits('the terminal');
  if (matchMedia('(pointer: coarse)').matches) {
    const keys = await until(() => find('[aria-label="Terminal keys"]'), 'the keys');
    await touch(keys.querySelector('[aria-label=Up]'));
    await until(() => (screen().match(/%v 0x1234\+1/g) ?? []).length > 1, 'the last command after the up key');
    await touch(keys.querySelector('[aria-label=Ctrl-C]'));
  }
  insert('');
  expect(engine && !engine.ended, 'the engine ended');
  await tap('Code');
  await until(() => find('main [data-offset]'), 'the listing');
});

check('menus, search and state open and close', async () => {
  await tap('Main menu');
  await until(() => find('[role=menu]'), 'the menus');
  fits('the menus');
  await tap('Close');
  await until(() => !find('[role=menu]'), 'no menu');
  await tap('Search');
  const box = await until(() => find('[aria-label="Go to virtual address"][aria-expanded=true]'), 'the search');
  type(box, 'main');
  await touch(await until(() => shown('[role=search] [role=option]').find(node => node.textContent.startsWith('main')), 'main in the search'));
  await until(() => address() === '0x401106', 'the function that was found');
  await tap('Status');
  await until(() => find('[role=dialog]')?.textContent.includes('Engine'), 'the state');
  fits('the state');
  await tap('Close');
  await until(() => !find('[role=dialog]'), 'no state');
});

check('what comes up from the lower edge gives the focus back', async () => {
  const back = async (name, up) => {
    const opener = labelled(name);
    opener.focus();
    opener.click();
    const sheet = await until(() => find(up), name);
    await until(() => sheet.contains(document.activeElement), 'the focus in ' + name);
    labelled('Close').click();
    await until(() => !find(up) && document.activeElement === opener, () => 'focus back on ' + name + ', but on ' + document.activeElement.outerHTML.slice(0, 90), 15000);
  };
  await back('Status', '[role=dialog]');
  await back('Main menu', '[role=menu]');
});

check('the assistant and its settings fit', async () => {
  (await menuItem('Ask the assistant')).click();
  await touch(await until(() => shown('button').find(node => node.textContent.trim() === 'Set up a provider'), 'the view of the assistant'));
  const provider = await until(() => find('#assistant-provider'), 'the settings of the assistant');
  choose(provider, 'openrouter');
  await until(() => find('a[href^="https://openrouter.ai/auth?"]') && find('#assistant-model-hint, [for=assistant-model]'), 'the rows of a provider');
  fits('the settings of the assistant');
  const { heard, end } = await pretendModel(['set_comment', { address: address(), text: 'a comment that is long enough to need more than one line on a phone' }], 'As you like.');
  try {
    await tap('Close');
    await until(() => !find('[role=dialog]'), 'no settings');
    fits('the assistant');
    page.answer = true;
    type(await until(() => find('textarea[placeholder="Ask about this program"]'), 'the field'), 'document it');
    await touch(await until(() => button('Ask')?.disabled === false && button('Ask'), 'a question that can be sent'));
    const skip = await until(() => find('[aria-label="Proposed change"]') && button('Skip'), 'a proposal');
    fits('a proposal');
    await touch(skip);
    await until(() => find('article[data-end=done]'), 'the answer');
    expect(JSON.stringify(heard.at(-1).messages).includes('did not want this'), 'the model reads ' + JSON.stringify(heard.at(-1).messages));
    fits('the answer');
    await openSettings('Assistant');
    choose(await until(() => find('#assistant-provider'), 'the settings'), '');
    await tap('Close');
    await until(() => !find('[role=dialog]'), 'no settings');
  } finally {
    page.answer = false;
    end();
  }
});

check('a project is removed from the start page', async () => {
  (await menuItem('Back to home')).click();
  await until(() => projectRow('kept'), 'the start page');
  fits('the library');
  page.answer = true;
  await choice(() => find('[aria-label="Organize kept"]'), 'Delete project');
  await until(async () => !await project('kept'), 'the end of the project');
});

run('phone');
