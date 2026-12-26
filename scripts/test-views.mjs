// a picture of the start page and of every view, in both themes. a person compares them, nothing here does.
// run it with RZWEB_SUITE=scripts/test-views.mjs npm run test:offline, or with run-suites.py: then the pictures are in suite-logs/views-1/
import { analyzed, check, closeNotices, complete, expect, fixture, home, launch, log, notices, open, painted, pause, run, runCommand, settled, view, views } from '/suite/page-kit.mjs';

// nothing moves, and the status line does not say how long something took and when it was saved.
const still = document.createElement('style');
still.textContent = `*, ::before, ::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
[aria-label=Status] > :not([aria-label=Location]) { visibility: hidden; }`;

async function picture(name) {
  if (notices().length) await closeNotices();
  await document.fonts.ready;
  await complete(name);
  await painted();
  await pause(300);
  const file = document.documentElement.dataset.theme + '-' + name.toLowerCase().replace(/\W+/g, '-');
  expect((await log('view ' + file)).ok, 'no picture of ' + file);
}

check('every view has its picture', async () => {
  document.head.append(still);
  const themes = ['Rizin Dark', 'Rizin Light'];
  for (const theme of themes) {
    await runCommand(theme);
    await picture('home');
  }
  const engine = await analyzed(await launch('example', await fixture('debug-pie')));
  open('main');
  await settled(engine);
  const names = await views();
  expect(names.length > 5, 'the menu has only ' + names);
  for (const theme of themes) {
    await runCommand(theme);
    for (const name of names) {
      await view(name);
      await settled(engine);
      await picture(name);
    }
  }
  await home();
});

await run('views');
