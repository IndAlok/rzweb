// a file that may not fit into the memory of a small computer: it opens or the page says why, and what was saved before stays.
// this file runs a second time after a reload. run it with
// RZWEB_MEMORY_MAX=2048M RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-memory.mjs npm run test:offline
import {
  add, all, analyzed, button, callChain, check, comment, expect, functions, launch, line, log, project, ready, resume, run, select, settled, until,
} from '/suite/page-kit.mjs';

const MiB = 2 ** 20;
const reloaded = sessionStorage.getItem('reloaded') === '1';
let main;
const note = () => line(main)?.querySelector('.text-code-comment')?.textContent ?? '';
const messages = () => all('[role=alert], [role=alertdialog], [data-toast]').map(node => node.innerText.trim()).filter(Boolean).join(' / ');

async function before() {
  await analyzed(await launch('small'));
  main = await select('main');
  const first = (await project('small')).currentRevisionId;
  await comment(main, 'kept');
  (await until(() => button('Save comment'), 'save comment')).click();
  await until(async () => note().includes('kept') && (await project('small')).currentRevisionId !== first, 'the saved edit');
  sessionStorage.setItem('reloaded', '1');
  const filler = new Uint32Array(MiB / 4);
  for (let i = 0, x = 1; i < filler.length; i++) filler[i] = x = x * 48271 % 2147483647;
  await add('large', new Blob([await callChain(6), ...Array(50).fill(filler)]));
  const outcome = await until(async () => (await project('large'))?.job === 'idle' && ready('large') && functions().length ? 'finished' : messages(), 'the large file or the reason', 240000);
  await log('the large file: ' + outcome);
  // the page comes from the server again, with this file in it.
  await (await navigator.serviceWorker.getRegistration()).unregister();
  await log('server online');
  location.replace('/');
  await until(() => false, 'the reload');
}
async function after() {
  await settled(await resume('small'));
  main = await select('main');
  expect((await until(note, 'the comment')).includes('kept'), 'the comment is ' + note());
}

check('a file of 50 MiB opens or the page says why, and an earlier edit is there after a reload', reloaded ? after : before);

await run('low memory');
