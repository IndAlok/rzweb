// the frame around the views, for every browser suite: its menus, its address field and its questions.
// served as /suite/frame-kit.mjs.
const later = ms => new Promise(resolve => setTimeout(resolve, ms));

async function soon(probe, step, limit = 20000) {
  const end = performance.now() + limit;
  for (;;) {
    const value = probe();
    if (value) return value;
    if (performance.now() > end) throw Error('no ' + step);
    await later(10);
  }
}

export function write(control, value) {
  const { HTMLInputElement, HTMLTextAreaElement, Event } = control.ownerDocument.defaultView;
  const { prototype } = control.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(control, value);
  control.dispatchEvent(new Event('input', { bubbles: true }));
}

// held for a command of the page.
export const mod = /mac|iphone|ipad/i.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
export const stroke = (control, key, more) => control.dispatchEvent(
  new (control.ownerDocument.defaultView.KeyboardEvent)('keydown', { key, bubbles: true, cancelable: true, ...more }));

// the app's questions get the answers that the suite gives to those of the browser.
export function answerQuestions(doc = document) {
  const view = doc.defaultView;
  const seen = new WeakSet();
  const answer = async box => {
    await later(20);
    if (!box.isConnected) return;
    const title = box.querySelector('h2').textContent;
    const words = [title, doc.getElementById(box.getAttribute('aria-describedby'))?.textContent].filter(Boolean).join(' ');
    const field = box.querySelector('input, textarea');
    const reply = field ? view.prompt(title, field.value) : view.confirm(words) ? '' : null;
    // a notice can stand above the two, with a button of its own.
    const [no, yes] = [...box.querySelectorAll('form button')].slice(-2);
    if (reply === null) return no.click();
    if (field) write(field, reply);
    await later(10);
    yes.click();
  };
  const look = () => {
    for (const box of doc.querySelectorAll('[data-question]')) {
      if (seen.has(box)) continue;
      seen.add(box);
      void answer(box);
    }
  };
  new view.MutationObserver(look).observe(doc.documentElement, { subtree: true, childList: true });
}

const entries = (doc, menu) => [...menu.querySelectorAll(':scope > [role^=menuitem]')];
const named = name => item => item.dataset.label === name.toLowerCase();

const titled = (doc, name) => [...doc.querySelectorAll('[data-menu]')].find(menu => menu.getAttribute('aria-label') === name);
async function opened(doc, control, name) {
  control.click();
  return soon(() => titled(doc, name), name + ' menu');
}

// looks through a menu and the groups in it.
async function itemIn(doc, menu, wanted) {
  const found = entries(doc, menu).find(wanted);
  if (found) return found;
  for (const group of entries(doc, menu).filter(item => item.getAttribute('aria-haspopup') && !item.getAttribute('aria-disabled'))) {
    const below = await opened(doc, group, group.querySelector('.flex-1').textContent);
    const inside = await itemIn(doc, below, wanted);
    if (inside) return inside;
    stroke(below, 'Escape');
  }
}

// a small screen has all menus behind one button.
const small = doc => doc.querySelector('button[aria-label="Main menu"]');
const menuButtons = doc => small(doc) ? [small(doc)] : [...doc.querySelectorAll('[role=menubar] > [role=menuitem]')];
const nameOf = control => control.getAttribute('aria-label') || control.textContent;

// the item of the menus with this name, on the screen.
export async function menuItem(name, doc = document) {
  for (const button of menuButtons(doc)) {
    const menu = await opened(doc, button, nameOf(button));
    const found = await itemIn(doc, menu, named(name));
    if (found) return found;
    stroke(menu, 'Escape');
  }
  throw Error('no command ' + name);
}

// the names of all views, in the order of the menu.
export async function views(doc = document) {
  const [first] = menuButtons(doc);
  const start = small(doc) ? entries(doc, await opened(doc, first, nameOf(first))).find(named('View')) : menuButtons(doc).find(node => node.textContent === 'View');
  const menu = await opened(doc, start, 'View');
  const names = [...menu.querySelectorAll(':scope > [role=menuitemradio] > .flex-1')].map(node => node.textContent);
  closeMenus(doc);
  return names;
}

export function closeMenus(doc = document) {
  doc.body.dispatchEvent(new (doc.defaultView.PointerEvent)('pointerdown', { bubbles: true }));
}

// why an item cannot be used, or an empty text.
const reasonOf = item => item.ownerDocument.getElementById(item.getAttribute('aria-describedby'))?.textContent ?? '';

// waits until the command can be used, and runs it.
export async function command(name, doc = document) {
  const end = performance.now() + 60000;
  for (;;) {
    const item = await menuItem(name, doc);
    if (!item.getAttribute('aria-disabled')) return item.click();
    const reason = reasonOf(item);
    closeMenus(doc);
    if (performance.now() > end) throw Error(`${name}: ${reason}`);
    await later(100);
  }
}

const take = async (doc, name) => (await soon(() => [...doc.querySelectorAll('[data-menu] [role^=menuitem]')].find(named(name)), name + ' in the menu')).click();

// opens the menu of a button and takes one of its entries.
export async function choice(control, name, doc = document) {
  (await soon(control, 'button for ' + name, 60000)).click();
  await take(doc, name);
}

// the same for the menu of a row, also for an entry in a group.
export async function rowChoice(row, name, doc = document) {
  const node = await soon(row, 'row for ' + name, 60000);
  const { left, bottom } = node.getBoundingClientRect();
  (node.cells?.[0] ?? node).dispatchEvent(new (doc.defaultView.MouseEvent)('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: left + 8, clientY: bottom - 4 }));
  const item = await itemIn(doc, await soon(() => doc.querySelector('[data-menu]'), 'menu of the row'), named(name));
  if (!item) throw Error(name + ' is not in the menu of the row');
  item.click();
}

// a saved project on the start page: its row, the button that opens it, and what its menu offers.
const organize = (name, doc) => doc.querySelector(`[aria-label="Organize ${CSS.escape(name)}"]`);
export const projectRow = (name, doc = document) => organize(name, doc)?.closest('li, tr');
export const savedProject = (name, doc = document) => projectRow(name, doc)?.querySelector('button');
export const projectChoice = (name, action, doc = document) => choice(() => organize(name, doc), action, doc);
export const libraryChoice = (action, doc = document) => choice(() => doc.querySelector('[aria-label="More for the library"]'), action, doc);

// the open details of a table row.
export async function details(row) {
  const grid = (await soon(row, 'row for the details', 60000)).closest('table');
  row().cells[0].dispatchEvent(new (grid.ownerDocument.defaultView.MouseEvent)('mousedown', { bubbles: true, cancelable: true }));
  await soon(() => row()?.id === grid.getAttribute('aria-activedescendant'), 'cursor on the row');
  const open = () => grid.closest('section').querySelector('[aria-label^="Details of "]');
  if (!open()) stroke(grid, ' ');
  return soon(open, 'details');
}

// the table for one type of record in the explorer. the types are a list, and a select where there is no room for one.
export async function recordType(kind, doc = document) {
  const types = await soon(() => doc.querySelector('[aria-label="Record type"]'), 'types of the explorer', 60000);
  const option = types.querySelector(`[value="${kind}"], [data-table="${kind}"]`);
  if (types.tagName === 'SELECT') {
    types.value = kind;
    types.dispatchEvent(new (doc.defaultView.Event)('change', { bubbles: true }));
  } else option.click();
  return soon(() => doc.querySelector(`[aria-label="${option.textContent} records"]`), option.textContent);
}

// a view by its tab, or from the menu when the tab has no room.
export async function openView(name, doc = document) {
  const tabs = () => [...doc.querySelectorAll('[role=tablist][aria-label=Views] [role=tab]')];
  // its tabs are away while the list of functions is open.
  await soon(() => tabs().length || doc.querySelector('[aria-label=Places] [aria-current]'), 'views', 60000);
  const tab = tabs().find(node => node.textContent.trim() === name);
  if (!tab) return command(name, doc);
  tab.dispatchEvent(new (doc.defaultView.MouseEvent)('mousedown', { bubbles: true, button: 0 }));
  tab.click();
}

// the list of functions, which needs a click where it has no room beside the view.
export async function functionList(doc = document) {
  const list = () => doc.querySelector('aside[aria-label=Functions]');
  if (!list()) (doc.querySelector('[aria-label="Show function list"]') ?? [...doc.querySelectorAll('[aria-label=Places] button')].find(node => node.textContent === 'Functions')).click();
  return soon(list, 'function list');
}

// why a command cannot be used now, or an empty text.
export async function blocked(name, doc = document) {
  const reason = reasonOf(await menuItem(name, doc));
  closeMenus(doc);
  return reason;
}

export const field = (doc = document) => doc.querySelector('[aria-label="Go to virtual address"]');
export const offers = (doc = document) => [...doc.querySelectorAll('[role=search] [role=option]')];

// the bookmarks and recent places that the field shows before anything is typed.
export async function places(kind, doc = document) {
  (await soon(() => field(doc)?.matches(':enabled') && field(doc), 'search field')).click();
  await soon(() => offers(doc).length, 'offers');
  const rows = offers(doc).filter(row => row.dataset.value.startsWith(kind)).map(row => [...row.children].map(part => part.textContent).join(' '));
  stroke(field(doc), 'Escape');
  return rows;
}

// types into the address field, and takes the first offer with the enter key.
export async function goTo(text, doc = document) {
  write(field(doc), String(text));
  await soon(() => offers(doc).length, 'offers for ' + text);
  await later(0);
  stroke(field(doc), 'Enter');
}
