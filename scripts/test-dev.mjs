// the page from the dev server, whose engine starts in a module worker, or from a published site.
// run it with RZWEB_DEV=1 or RZWEB_SITE=<address> npm run test:offline
import { analyzed, check, command, expect, functions, launch, listing, page, pane, readTerminal, run, screen, select, until } from '/suite/page-kit.mjs';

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

await run(globalThis.site || 'dev server');
