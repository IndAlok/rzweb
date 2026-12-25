// a reload past every cache while an edit is on its way and an analysis runs.
// this file runs a second time after it. run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-reload.mjs npm run test:offline
import {
  add, analyzed, button, check, comment, expect, launch, line, log, longFunction, named, page, project, projectRow, resume, run, saved, select, settled, until, workers,
} from '/suite/page-kit.mjs';

let main;
const reloaded = sessionStorage.getItem('reloaded') === '1';
page.uncontrolled = reloaded;
const firefox = navigator.userAgent.includes('Firefox');
const note = () => line(main)?.querySelector('.text-code-comment')?.textContent ?? '';
const head = async () => (await project('reloaded')).currentRevisionId;
async function write(text) {
  await comment(main, text);
  (await until(() => button('Save comment'), 'save comment')).click();
}

async function before() {
  const engine = await analyzed(await launch('reloaded'));
  main = await select('main');
  const first = await head();
  await write('saved before the reload');
  await until(async () => note().includes('saved before the reload') && await head() !== first, 'the saved edit');
  await settled(engine);
  // its answer never reaches the page.
  engine.hold();
  await write('on its way');
  await until(() => engine.sent.size, 'the second edit');
  const started = workers.length;
  await add('cut off', longFunction(6000));
  // a fast engine would be done before the page is gone.
  (await until(() => workers[started], 'the second engine')).hold('startAnalysis');
  await until(async () => (await project('cut off'))?.job === 'analyzing', 'the running analysis');
  expect(!window.dispatchEvent(new Event('beforeunload', { cancelable: true })), 'the page does not warn before it closes');
  sessionStorage.setItem('reloaded', '1');
  // the page comes from the server this time.
  await log('server online');
  // firefox still takes this wish from a page.
  if (firefox) location.reload(true);
  else await fetch('/reload');
  await until(() => false, 'hard reload');
}

async function after() {
  expect(performance.getEntriesByType('navigation')[0].type === 'reload', 'this is no reload');
  expect(!navigator.serviceWorker.controller, 'the page came from the offline copy');
  // the engine of the page before can take a moment to end.
  await until(() => projectRow('cut off')?.innerText.includes('Analysis ended unexpectedly'), 'word of the analysis that ended');
  await resume('reloaded');
  await until(() => named('main'), 'functions');
  main = await select('main');
  // the second edit was saved or it was not, but the first one is there.
  const kept = await until(note, 'the comment');
  expect(/saved before the reload|on its way/.test(kept), 'the comment is ' + kept);
  expect(!button('Save as new project') && !button('Reload saved revision'), 'the project has a conflict');
  const now = await head();
  await write('after the reload');
  await until(async () => note().includes('after the reload') && await head() !== now, 'another edit');
  // the next visit needs no server again.
  await log('cached copy again');
  // in firefox the frames of such a page pass by the caches too.
  const next = firefox ? window.open(location.pathname)
    : document.body.appendChild(Object.assign(document.createElement('iframe'), { src: location.pathname, width: 1280, height: 800 })).contentWindow;
  expect(next, 'the browser opened no window');
  await until(() => next.document.body && saved('reloaded', next.document), 'the library on the next visit');
  expect(next.navigator.serviceWorker.controller, 'the next visit is not served by the offline copy');
}

check('a hard reload keeps what was saved, says which analysis it ended, and the next visit works offline', reloaded ? after : before,
  /AppleWebKit/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent) && 'this browser cannot be told from outside to pass by its caches');

await run('hard reload');
