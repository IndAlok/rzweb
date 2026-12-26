// the page while the browser translates it. run it with RZWEB_WORKBENCH=1 RZWEB_TRANSLATE=fonts (or texts)
// RZWEB_SUITE=scripts/test-translate.mjs npm run test:offline.
import {
  all, button, check, choose, comment, dismiss, expect, find, functions, give, home, line, listingName, named, openSettings, page, pane, pause, rename, run, runCommand,
  saved, select, settled, stroke, type, until, upload, view, workspace,
} from '/suite/page-kit.mjs';

// the texts that react wrote and that are not on the screen as it wrote them.
function stale() {
  const root = find('#root');
  const found = [];
  const own = Object.keys(root).find(key => key.startsWith('__reactContainer$'));
  const look = (fiber, parent) => {
    for (; fiber; fiber = fiber.sibling) {
      const host = fiber.stateNode instanceof Node ? fiber.stateNode : null;
      if (fiber.tag === 6) {
        if (!parent.textContent.includes(fiber.memoizedProps)) found.push(`${fiber.memoizedProps} is ${parent.textContent}`);
      } else look(fiber.child, fiber.tag === 4 ? fiber.stateNode.containerInfo : host?.nodeType === 1 ? host : parent);
    }
  };
  look(root[own].stateNode.current.child, root);
  return found;
}
const fresh = async step => {
  let wrong;
  await until(() => !(wrong = stale()).length, 'end of the translation', 5000).catch(() => { throw Error(`${step}: ${wrong.slice(0, 4).join('; ')}`); });
};

check('the page shows what it writes while a browser translates it', async () => {
  const engine = await workspace('words');
  await until(() => functions().length, 'functions');
  await fresh('open');
  const at = await select('main');
  await fresh('select');
  await rename('main', 'first_step');
  await until(() => named('first_step'), 'the new name');
  await comment(at, 'words of mine');
  stroke(find('[aria-label="Instruction comment"]'), 'Enter', { ctrlKey: true });
  await settled(engine);
  await fresh('rename and comment');
  for (const name of ['Strings', 'Imports', 'Sections', 'Graph', 'Disasm']) {
    await view(name);
    await pause(200);
    await fresh(name);
  }
  await openSettings();
  await pause(200);
  await fresh('settings');
  choose(find('#density'), 'large');
  await pause(200);
  choose(find('#density'), 'normal');
  await dismiss();
  await runCommand('Snapshot this project');
  await settled(engine);
  await fresh('snapshot');
  await pane('hex');
  await pause(300);
  await fresh('second pane');
  await pane('none');
  await fresh('one pane');
});

// what stands in the font of code is data, but for the heads of columns, the states in the status line and messages.
check('addresses, code, names and commands are not translated', async () => {
  await workspace('words');
  await select(named('first_step') ? 'first_step' : 'main');
  const seen = new Set();
  const look = where => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const { parentElement: node, data } = walker.currentNode;
      if (!/[a-z]/i.test(data) || !node.translate || !node.getClientRects().length || node.closest('script, style, [data-notice], [role=status], [aria-live]')) continue;
      const code = /mono/i.test(getComputedStyle(node).fontFamily) && !node.closest('[role=columnheader], header, footer');
      if (code || /\b(first_step|entry0|sym\.|0x[0-9a-f]{5})|^words$/.test(data)) seen.add(`${where}: ${data.trim().slice(0, 40)}`);
    }
  };
  for (const name of ['Disasm', 'Strings', 'Imports', 'Sections', 'Graph', listingName(), 'Exports', 'Flags', 'Xrefs', 'Info', 'Scripts', 'Terminal']) {
    await view(name);
    await pause(300);
    look(name);
  }
  for (const name of ['Go', 'File']) {
    button(name).click();
    await until(() => find('[role=menu]'), 'the menu ' + name);
    look('menu ' + name);
    await dismiss();
  }
  await home();
  await until(() => saved('words'), 'the library');
  await fresh('start page');
  look('start page');
  give(upload(), page.tiny, 'words');
  await until(() => find('[aria-label="File facts"]'), 'the facts of the file');
  await fresh('options of a file');
  look('options of a file');
  expect(!seen.size, seen.size + ' texts, ' + [...seen].slice(0, 12).join(', '));
});

await run('translate');
