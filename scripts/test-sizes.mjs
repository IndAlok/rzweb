// how large a file a device opens and analyzes before it runs out of memory, and whether the page said so before. each size gets a page
// of its own, so this file runs once for each. it takes up to an hour, test-devices.py --parts sizes runs it on phones.
import { all, button, expect, find, give, log, pause, prepare, program, project, request, says, store, until, upload, workers } from '/suite/page-kit.mjs';

const MiB = 2 ** 20;
// mebibytes of a file with little code, and of code.
const steps = globalThis.sizes ?? ['file 10', 'file 25', 'file 50', 'file 99', 'file 200', 'file 400', 'file 1000', 'code 1', 'code 2', 'code 4', 'code 8', 'code 16'];
const kept = JSON.parse(sessionStorage.getItem('sizes') ?? '{"next":0,"ended":[],"lost":[],"early":[]}');
const keep = () => sessionStorage.setItem('sizes', JSON.stringify(kept));
const kind = step => step.split(' ')[0];
const messages = () => all('[role=alert], [role=alertdialog]').map(node => node.innerText.trim()).filter(Boolean).join(' / ');

// functions of 4 KiB with a branch in each 45 bytes. each calls the next one.
const LENGTH = 4096;
function functions(count) {
  const one = new Uint8Array(LENGTH).fill(0x90);
  one.set([0x55, 0x48, 0x89, 0xe5, 0xe8, ...new Uint8Array(Int32Array.of(LENGTH - 9).buffer)]);
  for (let at = 9; at < LENGTH - 50; at += 45) {
    one.set([0x83, 0xc0, 1, 0x85, 0xc0, 0x74, 3, 0x83, 0xe8, 1], at);
    for (let i = 10; i < 45; i += 5) one.set([0xb8, i, 0, 0, 0], at + i);
  }
  one.set([0x5d, 0xc3], LENGTH - 2);
  const code = new Uint8Array(count * LENGTH);
  for (let i = 0; i < count; i++) code.set(one, i * LENGTH);
  // the last one calls nothing.
  code.fill(0x90, (count - 1) * LENGTH + 4, (count - 1) * LENGTH + 9);
  return code;
}
function content(step) {
  const size = Number(step.split(' ')[1]);
  if (kind(step) === 'code') return program(functions(size * MiB / LENGTH));
  const filler = new Uint32Array(MiB / 4);
  for (let i = 0, x = 1; i < filler.length; i++) filler[i] = x = x * 48271 % 2147483647;
  // one piece that is there once. ios 15 does not live through 400 of its own.
  return new Blob([program(functions(4)), ...Array(size).fill(new Blob([filler]))]);
}

async function next() {
  await (await navigator.serviceWorker?.getRegistration())?.unregister();
  await log('server online');
  location.replace('/');
  await until(() => false, 'the next page');
}

async function open(step) {
  const name = step.replace(' ', '-');
  const file = content(step);
  // ios 15 ends the process that holds what a page makes when that is too much, and no request gets an answer. a file of the device
  // does not lie there.
  if (!await Promise.race([log('made ' + step).then(() => true, () => false), pause(30000)])) return '';
  give(await until(upload, 'the start page'), file, name);
  const start = await until(() => button('Analyze'), 'the button for the analysis', 120000);
  await until(() => find('[aria-label="File facts"]'), 'the facts of the file', 120000);
  await pause(300);
  kept.warned = says('The browser may close the page.') || says('this analysis may need more');
  keep();
  await log(`opens ${step}${kept.warned ? ', the page warned' : ''}`);
  const began = performance.now();
  start.click();
  let words = began, row;
  const outcome = await until(async () => {
    if (performance.now() - words > 60000) {
      words = performance.now();
      await log('still at work');
    }
    row = await project(name);
    // idle is also what a project is before its analysis starts.
    return workers.at(-1)?.count('startAnalysis') && row?.job === 'idle' && find('main [data-offset]') ? 'finished' : messages();
  }, 'end of the analysis', 600000).catch(error => error.message);
  // each function calls the next one, so an analysis that ended early has fewer.
  const saved = row && await store('analysisIndex', 'readonly', rows => request(rows.get('card:' + row.id)));
  const functions = kind(step) === 'code' ? Number(step.split(' ')[1]) * MiB / LENGTH : 4;
  const missing = outcome === 'finished' && saved?.functions !== functions ? `, with ${saved?.functions} of ${functions} functions,` : '';
  return `${missing ? 'ended' + missing : outcome.slice(0, 300)} after ${((performance.now() - began) / 1000).toFixed(0)} s`;
}

try {
  if (kept.now) {
    // nobody asked for this page: the browser threw the last one away.
    await log(`size ${kept.now}: the browser closed the page${kept.warned ? ', which had warned' : ' without a warning'}`);
    kept.lost.push(kind(kept.now));
    if (!kept.warned) kept.ended.push(kept.now);
    delete kept.now;
    keep();
  }
  if (kept.unmade) {
    await log(`size ${kept.unmade}: the browser cannot hold a test file of this size`);
    delete kept.unmade;
    keep();
  }
  // what is larger than a size that was too much does not fit either.
  while (kept.next < steps.length && kept.lost.includes(kind(steps[kept.next]))) kept.next++;
  if (kept.next < steps.length) {
    await prepare();
    // the browser loads the page again when it closed it, and only the server has it with this file.
    for (const name of await caches.keys()) if (name.startsWith('rzweb-offline-')) await caches.delete(name);
    await log('server online');
    const step = steps[kept.next++];
    kept.now = step;
    keep();
    const outcome = await open(step);
    delete kept.now;
    if (!outcome.startsWith('finished')) kept.lost.push(kind(step));
    if (outcome.startsWith('ended')) kept.early.push(`${step} ${outcome}`);
    if (!outcome) kept.unmade = step;
    keep();
    // a new page gets a new process.
    if (!outcome) {
      location.replace('/');
      await until(() => false, 'the next page');
    }
    await log(`size ${step}: ${outcome}${kept.warned ? ', the page had warned' : ''}`);
    await next();
  }
  expect(!kept.ended.length, 'the page was closed without a warning for ' + kept.ended.join(' and '));
  expect(!kept.early.length, 'an analysis stopped without a word: ' + kept.early.join(' and '));
  await log('PASS sizes');
} catch (error) {
  await log('FAIL ' + error.message);
}
