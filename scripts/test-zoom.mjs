// every place of the page in a window of 1280 by 1024 at 400 %, and in one of 1280 by 800 at 200 %, each also with the wide text that a reader may set.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-zoom.mjs npm run test:offline
import { check, expect, fixture, give, log, menuItem, pause, run, runCommand, stroke, type, until, view, views } from '/suite/page-kit.mjs';
import { closeMenus, functionList } from '/suite/frame-kit.mjs';

const frame = document.createElement('iframe');
Object.assign(frame.style, { position: 'fixed', left: 0, top: 0, border: 0, zIndex: 999 });
const doc = () => frame.contentDocument;
const q = selector => doc().querySelector(selector);
const each = (selector, root = doc()) => [...root.querySelectorAll(selector)].filter(node => node.getClientRects().length);
const nameOf = node => (node.getAttribute('aria-label') || node.innerText || node.title || node.placeholder || node.tagName).trim().slice(0, 40).replace(/\s+/g, ' ');
const control = name => each('button, a, [role^=menuitem], [role=tab], [role=option]').find(node => [node.getAttribute('aria-label'), node.textContent.trim(), node.title].includes(name));
const boxNow = () => each('[role=dialog], [role=alertdialog]').pop();
const search = () => q('[role=search] [role=combobox][aria-expanded=true]')?.closest('[role=search]');

const kind = (style, axis) => /auto|scroll/.test(style['overflow' + axis]) ? 'scrolls' : /hidden|clip/.test(style['overflow' + axis]) ? 'cuts' : '';
const boxesAbove = node => {
  const found = [];
  for (let box = node.parentElement; box; box = box.parentElement) {
    found.push(box);
    if (getComputedStyle(box).position === 'fixed') break;
  }
  return found;
};
const titleOf = box => box.id || box.getAttribute('aria-label') || box.tagName + ' ' + box.getAttribute('class')?.slice(0, 40);

// why somebody who brings a control into the window cannot use it there.
function unusable(node) {
  const boxes = boxesAbove(node).map(box => ({ box, style: getComputedStyle(box), scrollLeft: box.scrollLeft, scrollTop: box.scrollTop }));
  node.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  // only what scrolls for the reader counts.
  for (const { box, style, ...before } of boxes) {
    for (const [axis, at] of [['X', 'scrollLeft'], ['Y', 'scrollTop']]) {
      if (kind(style, axis) === 'cuts' && Math.abs(box[at] - before[at]) > 1) {
        box[at] = before[at];
        return 'cut off by ' + titleOf(box);
      }
    }
  }
  const { left, top, width, height } = node.getBoundingClientRect();
  const { innerWidth, innerHeight } = frame.contentWindow;
  const [x, y] = [left + Math.min(width, innerWidth) / 2, top + Math.min(height, innerHeight) / 2];
  if (left < -3 || top < -3 || left + Math.min(width, 100) > innerWidth + 3 || y > innerHeight) return `outside of the window at ${Math.round(left)}, ${Math.round(top)}`;
  const hit = doc().elementFromPoint(x, y);
  if (hit && !node.contains(hit) && !hit.contains(node) && !hit.closest('label')?.contains(node)) return 'covered by ' + titleOf(hit);
}

const controls = 'button, a[href], input, select, textarea, summary, [role=tab], [role^=menuitem], [role=option]';
function faults() {
  const found = [];
  const { innerWidth } = frame.contentWindow;
  const { scrollWidth } = doc().scrollingElement;
  if (scrollWidth > innerWidth + 1) found.push(`the page is ${scrollWidth} wide`);
  const top = each('[data-menu], [role=dialog], [role=alertdialog]').pop() ?? search() ?? doc().body;
  // one row speaks for all rows.
  const rows = new Set();
  const like = node => {
    const row = node.closest('[role=row], li, [role=option], tr');
    if (!(row?.parentElement.childElementCount > 6)) return false;
    if (rows.has(row.parentElement) && !rows.has(row)) return true;
    rows.add(row.parentElement).add(row);
    return false;
  };
  for (const node of each(controls, top)) {
    if (like(node)) continue;
    if (node.disabled || node.closest('[aria-hidden=true], [inert]') || node.offsetWidth < 3 || getComputedStyle(node).visibility === 'hidden') continue;
    const reason = unusable(node);
    if (reason) found.push(`${nameOf(node)}: ${reason}`);
  }
  // text that ends without a sign that it goes on.
  const walker = doc().createTreeWalker(top, NodeFilter.SHOW_TEXT);
  const range = doc().createRange();
  while (walker.nextNode()) {
    const text = walker.currentNode;
    const node = text.parentElement;
    if (!text.data.trim() || !node.getClientRects().length || like(node) || node.closest('[aria-hidden=true], .sr-only, .xterm, .cm-editor')) continue;
    range.selectNodeContents(text);
    const place = range.getBoundingClientRect();
    if (place.width < 2) continue;
    const words = JSON.stringify(text.data.trim().slice(0, 40));
    let ends = false;
    for (const box of [node, ...boxesAbove(node)]) {
      const style = getComputedStyle(box);
      const edge = box.getBoundingClientRect();
      ends ||= style.textOverflow === 'ellipsis' || style.webkitLineClamp > 0;
      if (style.display === 'inline') continue;
      const [x, y] = [kind(style, 'X'), kind(style, 'Y')];
      const below = place.top < edge.bottom && place.bottom > edge.top;
      const beside = place.left < edge.right && place.right > edge.left;
      if (y === 'cuts' && x !== 'scrolls' && !ends && below && (place.top < edge.top - 3 || place.bottom > edge.bottom + 3)) found.push(words + ': lines are cut by ' + titleOf(box));
      if (x === 'cuts' && y !== 'scrolls' && !ends && beside && (place.left < edge.left - 3 || place.right > edge.right + 3)) found.push(words + ': cut at the side by ' + titleOf(box));
      if (x === 'scrolls' || y === 'scrolls') break;
    }
  }
  return [...new Set(found)];
}

const wide = 'wide-text';
const spaced = `.${wide} * { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important } .${wide} p { margin-bottom: 2em !important }`;
const wrong = [];
const seen = new Set();
async function look(place) {
  await pause(200);
  // the last message lies over the page for a moment.
  await until(() => !each('[role=status]').some(node => getComputedStyle(node).position === 'absolute' && node.offsetWidth > 9 && node.textContent), 'the end of the message', 20000);
  for (const text of ['', ' with wide text']) {
    doc().documentElement.classList.toggle(wide, !!text);
    await pause(150);
    for (const fault of faults()) {
      if (seen.has(fault)) continue;
      seen.add(fault);
      wrong.push(place + text + ': ' + fault);
    }
  }
  doc().documentElement.classList.remove(wide);
}

async function report() {
  const found = wrong.splice(0);
  seen.clear();
  for (const text of found) await log('  ' + text.slice(0, 220));
  expect(!found.length, found.length + ' places');
}

async function press(name, limit = 60000) {
  const node = await until(() => control(name), name + ' to press', limit);
  if (node.getAttribute('role') === 'tab') node.dispatchEvent(new (frame.contentWindow.MouseEvent)('mousedown', { bubbles: true, button: 0 }));
  node.click();
}
async function tabsOf(box, place) {
  await look(place);
  for (const name of each('[role=tab]', box).map(node => node.textContent.trim()).slice(1)) {
    await press(name);
    await look(place + ', ' + name);
  }
}
async function leave() {
  for (let box = boxNow(); box; box = boxNow()) {
    stroke(doc().activeElement ?? box, 'Escape');
    await until(() => boxNow() !== box, 'end of ' + nameOf(box), 5000);
  }
}
const listed = () => each('[data-menu]').at(-1);
const labels = menu => each(':scope > [role=menuitem]:not([aria-haspopup]):not([aria-disabled=true])', menu).map(node => node.querySelector('.flex-1').textContent);

for (const [width, height] of [[320, 256], [640, 400]]) {
  const where = `${width} by ${height}: `;

  check(`${where}the start page, its settings and the options of a file`, async () => {
    Object.assign(frame.style, { width: width + 'px', height: height + 'px' });
    frame.src = '/?' + width;
    document.body.append(frame);
    await until(() => frame.contentWindow.innerWidth === width && q('[aria-label="File upload"]') && !q('[aria-label="File upload"]').disabled, 'the start page');
    doc().head.append(Object.assign(doc().createElement('style'), { textContent: spaced }));
    await look('start page');
    await runCommand('Settings', doc());
    await tabsOf(await until(boxNow, 'the settings'), 'settings');
    await leave();
    await runCommand('Formats and processors', doc());
    await until(boxNow, 'the formats');
    await look('formats');
    await leave();
    give(q('[aria-label="File upload"]'), await fixture('tables'), 'tables ' + width);
    await until(() => control('Analyze') && !control('Analyze').disabled && !doc().body.innerText.includes('Reading…'), 'the options of the file');
    await look('options of the file');
    await report();
  });

  check(`${where}every view`, async () => {
    await press('Analyze');
    const listing = () => each('[role=tablist][aria-label=Views] [role=tab]').length && q('main [data-offset]');
    // the window before left a project of the same file.
    await until(() => listing() || control('New context'), 'the workspace', 180000);
    if (!listing()) await press('New context');
    await until(listing, 'the listing', 180000);
    await until(() => !/Running aa|analysis is running/i.test(doc().body.innerText), 'the end of the analysis', 180000);
    for (const name of (await views(doc())).slice(0, 1)) {
      await view(name, doc());
      await until(() => q('main')?.getAttribute('aria-label') === name, name);
      // a new terminal moves its input to the cursor with the first prompt.
      if (name === 'Terminal') await until(() => q('.xterm-helper-textarea')?.style.left, 'its prompt');
      await pause(500);
      await look(name);
    }
    await view('Disasm', doc());
    await functionList(doc());
    await look('functions');
    await press(control('Code') ? 'Code' : 'Hide function list');
    await report();
  });

  check(`${where}the menus, what they open and the search`, async () => {
    const small = !!control('Main menu');
    const names = [];
    // a small screen shows one menu in the place of the other.
    const heads = () => small ? [control('Main menu')] : each('[role=menubar] > [role=menuitem]');
    async function menuOf(steps) {
      closeMenus(doc());
      await until(() => !q('[data-menu]'), 'no menu');
      heads()[steps[0]].click();
      for (const step of steps.slice(1)) {
        await until(listed, 'a menu');
        each(':scope > [role^=menuitem]', listed())[step].click();
        await pause(150);
      }
      return until(listed, 'the menu');
    }
    async function walk(steps, place) {
      const menu = await menuOf(steps);
      await look(place);
      names.push(...labels(menu));
      const groups = each(':scope > [role^=menuitem]', menu).flatMap((node, at) => node.getAttribute('aria-haspopup') && !node.getAttribute('aria-disabled') ? [[at, nameOf(node)]] : []);
      for (const [at, name] of groups) await walk([...steps, at], place + ', ' + name);
    }
    names.push('Address or name');
    closeMenus(doc());
    // what takes the file away, asks the system for one or saves one is no place to look at.
    const others = /^(Open another|Open project|Save|Export|Close|Back|Restart|Cancel|Reset|Licenses|Lock|Unlock|Read strings|Snapshot|Next|Previous|Start|Entry|Copy|Continue)/;
    for (const name of new Set(names.filter(name => !others.test(name)))) {
      const blocked = (await menuItem(name, doc())).getAttribute('aria-disabled');
      closeMenus(doc());
      if (blocked) continue;
      await runCommand(name, doc());
      const box = await until(boxNow, name, 2000).catch(() => undefined);
      const state = async when => {
        const list = q('[role=search] [role=listbox]');
        const rows = [...list.querySelectorAll('[role=option]')];
        await log(`state ${when}: list client ${list.clientWidth} offset ${list.offsetWidth} scroll ${list.scrollWidth} left ${list.scrollLeft} at ${Math.round(list.getBoundingClientRect().left)}, height ${list.clientHeight} of ${list.scrollHeight}, rows ${[...new Set(rows.map(row => row.offsetWidth + '/' + row.scrollWidth))]}`);
        for (const node of list.querySelectorAll('*')) {
          const r = node.getBoundingClientRect(), l = list.getBoundingClientRect();
          if (r.right > l.left + list.clientWidth + 1) await log(`  beyond ${node.tagName} ${r.left} ${r.right} ${node.className.slice(0, 60)} ${node.textContent.slice(0, 40)}`);
        }
      };
      if (!box) {
        const sheet = doc().head.appendChild(doc().createElement('style'));
        const list = '[role=search] [role=listbox]', panel = `:has(> [role=listbox])`;
        const ways = { 'as it is': '', scroll: `${list} { overflow-y: scroll !important }`, gutter: `${list} { scrollbar-gutter: stable }`, auto: `${list} { flex: 0 1 auto !important }`,
          'no basis': `${list} { flex: 1 1 0px !important }`, hidden: `${list} { overflow-x: hidden !important }`, grid: `[role=search] > ${panel} { display: grid !important; grid-template-rows: minmax(0, 1fr) }`,
          contain: `${list} { contain: layout }`, relative: `${list} { position: relative }`, block: `${list} > * { display: flow-root }`, width: `${list} > * { width: 100% }` };
        for (const [way, css] of Object.entries(ways)) {
          stroke(q('[role=search] [role=combobox]'), 'Escape'); await pause(200);
          sheet.textContent = css;
          await runCommand(name, doc()); await pause(300);
          const l = q(list);
          const one = `client ${l.clientWidth} scroll ${l.scrollWidth} row ${l.querySelector('[role=option]').offsetWidth} height ${l.clientHeight} of ${l.scrollHeight}`;
          type(q('[role=search] [role=combobox]'), 'm'); await pause(600);
          const typed = `client ${l.clientWidth} scroll ${l.scrollWidth} height ${l.clientHeight} of ${l.scrollHeight}`;
          await log(`way ${way}: ${one}; typed ${typed}`);
        }
        stroke(q('[role=search] [role=combobox]'), 'Escape'); await pause(200); sheet.remove(); await runCommand(name, doc());
        await pause(300);
        await state('open');
        const rows = [...q('[role=search] [role=listbox]').querySelectorAll('[role=option]')];
        rows[0].scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        await state('first row in the middle');
        doc().documentElement.classList.add(wide); await pause(300); await state('wide text');
        rows.at(-1).scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); await state('wide, last row');
        doc().documentElement.classList.remove(wide); await pause(300); await state('normal text');
        rows[0].scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); await state('normal, first row');
        await log('NOTE keep');
      }
      if (box) await tabsOf(box, name);
      else await look('after ' + name);
      await leave();
      if (search()) stroke(q('[role=search] [role=combobox]'), 'Escape');
    }
    if (control('Search')) await press('Search');
    const field = await until(() => q('[aria-label="Go to virtual address"]'), 'the search');
    field.click();
    type(field, 'm');
    await until(() => each('[role=search] [role=option]').length, 'offers');
    await look('the search');
    stroke(field, 'Escape');
    if (small) {
      await press('Status');
      await tabsOf(await until(boxNow, 'the state'), 'state');
      await leave();
    }
    await report();
  });
}

await run('zoom');
