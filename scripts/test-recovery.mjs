// two windows share one database. only the first worker gets the server's one refused write.
import { answerQuestions, command, rowChoice, savedProject } from '/suite/frame-kit.mjs';

const log = text => fetch('/log?' + encodeURIComponent(text));
const errors = [];
const workers = new Set();
const query = (selector, doc = document) => doc.querySelector(selector);
const button = (label, doc = document) => [...doc.querySelectorAll('button')]
  .find(node => (node.textContent.trim() || node.getAttribute('aria-label')) === label && !node.matches(':disabled, [aria-disabled=true]'));
const request = operation => new Promise((ok, fail) => {
  operation.onsuccess = () => ok(operation.result);
  operation.onerror = () => fail(operation.error);
});
window.addEventListener('unhandledrejection', event => errors.push(String(event.reason)));
answerQuestions();
window.Worker = class extends Worker {
  constructor(url, options) {
    const track = String(url).includes('rizin.worker-') && options?.name !== 'preview';
    super(track ? '/fixture.worker.js' : url, options);
    if (track) workers.add(this);
  }
  terminate() {
    workers.delete(this);
    super.terminate();
  }
};

async function wait(check, name, doc = document) {
  const deadline = performance.now() + 60000;
  do {
    if (errors.length) throw new Error(errors.join(', '));
    const result = await check();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 70));
  } while (performance.now() < deadline);
  throw Error(name + ' timeout ' + doc.body.innerText.slice(0, 430));
}

const stateReads = text => wait(() => query('[title^="Project state\\a "]')?.title.endsWith('\nProject: ' + text), 'the state ' + text);

async function selectMain(doc) {
  const row = await wait(() => [...doc.querySelectorAll('[data-function-name]')]
    .find(item => /^(dbg\.)?main$/.test(item.dataset.functionName)), 'function list', doc);
  row.querySelector('[aria-label^="Open function "]').click();
  const selector = '[data-offset="' + BigInt(row.dataset.functionAddress) + '"]';
  await wait(() => query(selector, doc), 'main instructions', doc);
  return () => query(selector, doc);
}

async function typeComment(doc, line, text) {
  await rowChoice(line, 'Comment', doc);
  const field = await wait(() => query('[aria-label="Instruction comment"]', doc), 'comment', doc);
  Object.getOwnPropertyDescriptor(doc.defaultView.HTMLTextAreaElement.prototype, 'value').set.call(field, text);
  field.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
  return wait(() => button('Save comment', doc), 'save comment', doc);
}

async function setComment(doc, line, text) {
  (await typeComment(doc, line, text)).click();
  await wait(() => line()?.querySelector('.text-code-comment')?.textContent.includes(text), 'comment readback', doc);
}

try {
  const upload = await wait(() => query('[aria-label="File upload"]'), 'file picker');
  await navigator.serviceWorker.ready;
  await wait(() => navigator.serviceWorker.controller, 'controlled page');
  const transfer = new DataTransfer();
  transfer.items.add(new File([await (await fetch('/tiny')).blob()], 'two-windows'));
  upload.files = transfer.files;
  upload.dispatchEvent(new Event('change', { bubbles: true }));
  (await wait(() => button('Analyze'), 'analyze')).click();
  const line = await selectMain(document);
  const database = await request(indexedDB.open('rzweb-projects'));
  const readAll = store => request(database.transaction(store).objectStore(store).getAll());
  const project = async name => (await readAll('contexts')).find(ctx => ctx.name === name);
  const head = async () => (await project('two-windows')).currentRevisionId;
  const snapshot = async () => {
    await command('Snapshot this project');
  };
  const source = await project('two-windows');
  const initial = source.currentRevisionId;
  await snapshot();
  await wait(async () => await head() !== initial, 'manual head');
  const previous = await head();
  const history = async () => (await readAll('revisions')).map(row => row.id).sort().join('/');
  const before = await history();
  const [worker] = workers;
  worker.postMessage({ control: 'fixture-quota' });
  await snapshot();
  await wait(() => button('Retry save'), 'quota warning');
  if (await head() !== previous || await history() !== before) throw Error('partial commit after quota failure');
  button('Retry save').click();
  await wait(async () => !button('Retry save') && await head() !== previous, 'retry');
  await log('quota failure, atomic rollback and retry OK');

  // no autosaves here, so another project gives up its oldest.
  const full = await head();
  const row = (await readAll('revisions')).find(({ id }) => id === full);
  const spare = Array.from({ length: 6 }, (_, i) => ({
    ...row, id: 'spare ' + i, contextId: 'spare', parentId: i ? 'spare ' + (i - 1) : null, reason: i ? 'edits' : 'open', createdAt: i + 1,
  }));
  const write = (store, use) => request(use(database.transaction(store, 'readwrite').objectStore(store)));
  for (const revision of spare) await write('revisions', rows => rows.put(revision));
  await write('contexts', rows => rows.put({ ...source, id: 'spare', name: 'spare', currentRevisionId: spare.at(-1).id }));
  worker.postMessage({ control: 'fixture-quota' });
  await snapshot();
  (await wait(() => button('Free space'), 'quota warning')).click();
  window.confirm = message => /^Permanently remove \d older autosaves?\?/.test(message);
  (await wait(() => button('Remove autosaves'), 'autosaves that can go')).click();
  await wait(async () => !query('[role=dialog]') && !button('Retry save') && await head() !== full, 'save after the cleanup');
  const left = (await readAll('revisions')).filter(({ contextId }) => contextId === 'spare').map(({ id }) => id).sort();
  if (left.length > 5 || left[0] !== 'spare 0' || left.includes('spare 1') || left.at(-1) !== 'spare 5') throw Error('left of the other project: ' + left);
  if (!(await readAll('revisions')).some(({ id }) => id === previous)) throw Error('a snapshot of this project was removed');
  await write('contexts', rows => rows.delete('spare'));
  for (const id of left) await write('revisions', rows => rows.delete(id));
  await log('room made from another project and save after it OK');
  await setComment(document, line, 'before second window');
  const startingHead = await head();

  const frame = document.createElement('iframe');
  frame.width = '1280';
  frame.height = '800';
  frame.src = location.pathname;
  document.body.appendChild(frame);
  const there = await wait(() => frame.contentDocument && savedProject('two-windows', frame.contentDocument), 'second library');
  const other = frame.contentDocument;
  answerQuestions(other);
  there.click();
  const peerLine = await selectMain(other);
  await wait(() => peerLine()?.textContent.includes('before second window'), 'peer reads latest head', other);
  await setComment(other, peerLine, 'other window edit');
  const peerHead = await head();
  if (startingHead === peerHead) throw Error('second window did not commit');

  await snapshot();
  await wait(() => button('Save as new project'), 'conflicting revision');
  await stateReads('another window saved a newer version');
  if (await head() !== peerHead) throw Error('older worker replaced peer revision');
  window.prompt = () => 'separate project';
  // the closed dialog returns focus, and in the frame would close the next menu.
  const separate = button('Save as new project');
  separate.focus();
  separate.click();
  const copy = await wait(async () => await project('separate project'), 'saved local fork');
  const copyHead = (await readAll('revisions')).find(row => row.id === copy.currentRevisionId);
  if (copyHead.identity.derivedFrom?.revisionId !== startingHead || await head() !== peerHead)
    throw Error('incorrect fork ancestry');
  await wait(() => query('button[title^="separate project\\a "]') && !button('Save as new project'), 'fork activation');
  await wait(() => !query('[data-question]'), 'the end of the question');
  await stateReads('saved');
  const separateLine = await selectMain(document);
  await wait(() => separateLine()?.textContent.includes('before second window'), 'local copy');
  await setComment(document, separateLine, 'local copy after fork');
  if (await head() !== peerHead || !peerLine().textContent.includes('other window edit'))
    throw Error('edits crossed contexts');
  await log('two browser windows, stale save, live fork and separate edits OK');

  const [current] = workers;
  current.dispatchEvent(new ErrorEvent('error', { message: 'fixture worker exit' }));
  (await wait(() => button('Retry opening'), 'stopped worker')).click();
  const restarted = await selectMain(document);
  await wait(() => restarted()?.textContent.includes('local copy after fork'), 'recovered last saved revision');
  if (workers.size !== 1 || workers.has(current)) throw Error('worker not replaced exactly once');
  await log('worker failure, restart and confirmed edits OK');
  query('[title="Back to home"]').click();
  (await wait(() => savedProject('two-windows'), 'original in library')).click();
  const original = await selectMain(document);
  await wait(() => original()?.textContent.includes('other window edit'), 'original preserved');
  await setComment(other, peerLine, 'second peer revision');
  const newer = await head();
  window.dispatchEvent(new Event('focus'));
  await wait(() => button('Reload saved version'), 'proactive conflict');
  let asked = '';
  window.confirm = message => { asked = message; return false; };
  button('Reload saved version').click();
  await wait(() => asked && !query('[data-question]'), 'the question about the changes');
  if (!/^Reopen the latest saved version\? The changes in this window are lost\.$/.test(asked)) throw Error('asked ' + asked);
  if (!original()?.textContent.includes('other window edit')) throw Error('cancel discarded edits');
  window.confirm = message => message === asked;
  await stateReads('another window saved a newer version');
  (await wait(() => button('Reload saved version'), 'the conflict after the question')).click();
  await wait(() => !button('Reload saved version') && document.body.innerText.includes('entry0'), 'reloaded head');
  const refreshed = await selectMain(document);
  await wait(() => refreshed()?.textContent.includes('second peer revision'), 'peer revision after reload');
  await stateReads('saved');
  if (await head() !== newer) throw Error('reload published a revision');

  const sides = [{ doc: document, line: refreshed, text: 'saved here' }, { doc: other, line: peerLine, text: 'saved there' }];
  const presses = [];
  for (const { doc, line, text } of sides) presses.push(await typeComment(doc, line, text));
  for (const press of presses) press.click();
  const refused = () => sides.filter(({ doc }) => button('Save as new project', doc));
  await wait(() => refused().length, 'one save is refused');
  await wait(async () => await head() !== newer, 'the other one is saved');
  const first = await head();
  const won = (await readAll('revisions')).find(({ id }) => id === first);
  if (refused().length !== 1 || won.parentId !== newer) throw Error(refused().length + ' windows were refused');
  const [{ doc: late, line: lateLine, text: lateText }] = refused();
  late.defaultView.prompt = () => 'late save';
  button('Save as new project', late).click();
  await wait(() => project('late save'), 'the refused changes as a project');
  await wait(() => !refused().length && lateLine()?.textContent.includes(lateText), 'the refused window goes on', late);
  if (await head() !== won.id) throw Error('the refused window changed the project');
  await log('two saves in the same moment, one refused and kept OK');
  frame.remove();
  database.close();
  await log('PASS cross-window recovery, quota, fork, crash and reload');
} catch (error) {
  await log('FAIL ' + error);
}
