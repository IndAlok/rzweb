// the page from the dev server, whose engine starts in a module worker, or from a published site.
// run it with RZWEB_DEV=1 or RZWEB_SITE=<address> npm run test:offline
import { analyzed, button, check, command, expect, find, functions, launch, listing, openSettings, page, pane, pretendModel, readTerminal, run, screen, select, type, until, workspace } from '/suite/page-kit.mjs';

readTerminal();

check('a file opens, is analyzed and answers in the terminal', async () => {
  expect(globalThis.site || performance.getEntriesByType('resource').some(({ name }) => name.includes('/src/main.tsx')), 'this is not the dev server');
  const engine = await analyzed(await launch('dev', page.tiny));
  await until(() => functions().length, 'functions');
  await select('main');
  expect(listing().includes('ret'), 'the listing is ' + listing());
  await pane('terminal');
  await command(engine, '%v 0x1200+0x34');
  await until(() => screen().includes('0x1234'), 'the answer');
});

check('the script with the tools loads when the assistant asks for one', async () => {
  await workspace('dev', page.tiny);
  page.answer = true;
  await openSettings('Assistant');
  const { heard, end } = await pretendModel(['list_functions', {}], 'It has a main.');
  try {
    find('[role=dialog] [aria-label="Close"]').click();
    await until(() => !find('[role=dialog]'), 'the closed settings');
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', bubbles: true, cancelable: true }));
    type(await until(() => find('textarea[placeholder="Ask about this program"]'), 'the assistant'), 'what is in it?');
    (await until(() => button('Ask')?.disabled === false && button('Ask'), 'a question that can be sent')).click();
    await until(() => find('article[data-end=done], article[data-end=problem]'), 'the answer');
    expect(heard.at(-1).messages.some(({ role, content }) => role === 'tool' && content.includes('main')), 'the tool answered ' + find('[aria-label="Conversation"]').textContent);
  } finally {
    end();
  }
});

await run(globalThis.site || 'dev server');
