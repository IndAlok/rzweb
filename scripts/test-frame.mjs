// the frame around the views: its menus, search field, docks, band, status line and messages, in the production ui.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-frame.mjs npm run test:offline
import {
  find, all, check, expect, until, pause, workspace, view, comment, command, go, settled, address, longFunction, run,
} from '/suite/page-kit.mjs';

const inspector = () => find('aside[aria-label=Inspector]');
const part = name => inspector()?.querySelector(`section[aria-label="${name}"]`)?.textContent ?? '';
// moves the cursor of the listing by a key and waits for the page to follow.
async function step(key) {
  const rows = await until(() => find('main [data-offset]') && find('main [role=grid]'), 'a listing');
  const before = address();
  rows.focus();
  press(key, rows);
  await until(() => address() !== before, 'another row after ' + key);
}
const press = (key, target = document.activeElement, more = {}) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true, ...more }));

check('a step of the cursor leaves the rest of the frame alone', async () => {
  const engine = await workspace('long', longFunction(40));
  await view('Disasm');
  await until(() => all('[data-offset]').length > 20, 'instructions');
  await settled(engine);
  const tabs = find('[role=tablist][aria-label=Views]');
  const still = { menus: find('[role=menubar]'), files: find('[aria-label="Open binaries"]'), views: tabs, functions: find('aside[aria-label=Functions]') };
  const touched = [];
  const watch = new MutationObserver(changes => {
    for (const { target } of changes) touched.push(Object.keys(still).find(name => still[name].contains(target)));
  });
  for (const node of Object.values(still)) watch.observe(node, { subtree: true, childList: true, attributes: true, characterData: true });
  let measured = 0;
  const { get } = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  for (const tab of tabs.children) Object.defineProperty(tab, 'offsetWidth', { configurable: true, get() { measured++; return get.call(this); } });
  for (let i = 0; i < 5; i++) await step('ArrowDown');
  await settled(engine);
  watch.disconnect();
  expect(!touched.length, touched.length + ' changes in ' + [...new Set(touched)]);
  expect(!measured, 'the tabs were measured again ' + measured + ' times');
});

check('the inspector shows the comment of the address, and follows a change', async () => {
  const engine = await workspace('tiny');
  await go('entry0');
  await view('Disasm');
  // rizin wrote one of its own at the start of the section.
  await until(() => part('Comment').includes('named .text'), 'the comment of rizin');
  await step('ArrowDown');
  const at = address();
  await until(() => part('Comment').includes('Nothing written here.'), 'an address without a comment');
  await comment(at, 'the first words');
  press('Enter', find('[aria-label="Instruction comment"]'));
  await until(() => part('Comment').includes('the first words'), 'the comment in the inspector');
  await step('ArrowDown');
  await until(() => part('Comment').includes('Nothing written here.'), 'the next row without a comment');
  await step('ArrowUp');
  await until(() => part('Comment').includes('the first words'), 'the comment again');
  await view('Terminal');
  await until(() => find('.xterm-helper-textarea'), 'terminal');
  await pause(500);
  await command(engine, 'CC- @ ' + at);
  await until(() => part('Comment').includes('Nothing written here.'), 'the comment removed in the terminal');
});

await run('frame');
