import { choice, write } from '/suite/frame-kit.mjs';

const { phase, transition, scripts, ...versions } = globalThis.upgradeFixture;
const { earlier, candidate } = versions;
const command = async name => {
  const response = await fetch('/.rzweb/test-upgrade-control?' + encodeURIComponent(name), { cache: 'no-store' });
  if (!response.ok) throw new Error('Upgrade fixture failed at ' + name);
  return response.json();
};
const wait = async (fn, description) => {
  const deadline = performance.now() + 240000;
  while (performance.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Timed out ' + description);
};
const assert = (value, message) => { if (!value) throw new Error(message); };
const version = async () => (await (await fetch('/VERSION')).text()).trim();
const request = operation => new Promise((ok, fail) => {
  operation.onsuccess = () => ok(operation.result);
  operation.onerror = () => fail(operation.error);
});
const PROJECTS = 'rzweb-projects';
const exists = name => new Promise(resolve => {
  const operation = indexedDB.open(name);
  let made = false;
  operation.onupgradeneeded = () => { made = true; operation.transaction.abort(); };
  operation.onsuccess = () => { operation.result.close(); resolve(true); };
  operation.onerror = event => { event.preventDefault(); resolve(!made); };
});
// a killed browser can lose the last localStorage write, but not a database one.
const APART = 'test-apart';
const apart = () => exists(APART);
const databaseOf = async release => release === 'earlier' && await apart() ? 'rzweb-contexts' : PROJECTS;
const pathOf = ({ url }) => new URL(url).pathname;
const releaseCaches = async () => (await caches.keys()).filter(key => /^rzweb-offline-[a-f0-9]{64}$/.test(key));

async function state() {
  if (!navigator.serviceWorker.controller) return null;
  const response = await fetch('/.rzweb/offline-status', { mode: 'same-origin', cache: 'no-store' });
  if (!response.ok) throw new Error('Offline worker did not report its state (' + response.status + ').');
  return response.json();
}

async function launch(release, beside = false) {
  if (!beside) for (const frame of document.querySelectorAll('iframe')) frame.remove();
  const frame = document.createElement('iframe');
  // webkit draws a frame outside of the window only every ten seconds.
  Object.assign(frame, { src: '/', width: 1280, height: 800, style: 'position:fixed;top:0;left:0' });
  document.body.append(frame);
  await wait(() => frame.contentDocument?.querySelector('[aria-label="File upload"]'), 'starting the ' + release + ' app');
  assert(frame.contentDocument.querySelector(`script[src="${scripts[release]}"]`), 'Another release started instead of the ' + release + ' one.');
  return frame.contentDocument;
}

const functionRow = page => page.querySelector('[data-function-name="entry0"]');

async function analyze(page, name, release = 'candidate') {
  const upload = page.querySelector('[aria-label="File upload"]');
  const files = new DataTransfer();
  files.items.add(new File([await (await fetch('/tiny')).blob(), name], name));
  upload.files = files.files;
  upload.dispatchEvent(new page.defaultView.Event('change', { bubbles: true }));
  (await wait(() => [...page.querySelectorAll('button')].find(node => node.textContent.trim() === 'Analyze' && !node.disabled),
    'the sample preview')).click();
  // code shows before the analysis ends, and leaving earlier gives a project without functions.
  await wait(() => functionRow(page), 'analyzing ' + name);
  if (release === 'earlier' && !await exists(PROJECTS)) (await request(indexedDB.open(APART))).close();
  const database = await request(indexedDB.open(await databaseOf(release)));
  await wait(async () => (await request(database.transaction('contexts').objectStore('contexts').getAll()))
    .some(context => context.name === name && context.currentRevisionId && context.job === 'idle'), 'saving ' + name);
  database.close();
}

async function openProject(page, name) {
  const project = await wait(() => page.querySelector(`[aria-label="Organize ${name}"]`), 'finding the project ' + name);
  (project.closest('tr') ?? project.parentElement).querySelector('button').click();
}

async function reopen(page, name) {
  await openProject(page, name);
  await wait(() => functionRow(page), 'reopening ' + name);
}

async function revisionsOf(name) {
  const database = await request(indexedDB.open(PROJECTS));
  const read = store => request(database.transaction(store).objectStore(store).getAll());
  const { id, currentRevisionId } = (await read('contexts')).find(context => context.name === name);
  const revisions = (await read('revisions')).filter(revision => revision.contextId === id)
    .map(revision => [revision.id, new TextDecoder().decode(revision.rzdb)]);
  database.close();
  return { current: currentRevisionId, texts: new Map(revisions) };
}

const stored = async name => {
  const { current, texts } = await revisionsOf(name);
  return JSON.stringify([current, ...texts]);
};
const now = async name => {
  const { current, texts } = await revisionsOf(name);
  return texts.get(current);
};
// rizin reads its own and every lower number.
const format = text => Number(/^version=(\d+)$/m.exec(text)[1]);

async function rename(page, to) {
  await choice(() => functionRow(page)?.querySelector('[title=More]'), 'Rename', page);
  const box = await wait(() => page.querySelector('[aria-label="New function name"]'), 'the field for a name');
  write(box, to);
  box.dispatchEvent(new page.defaultView.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}

async function choose(release) {
  const frame = document.createElement('iframe');
  frame.src = '/offline-recovery.html';
  document.body.append(frame);
  (await wait(() => [...(frame.contentDocument?.querySelectorAll('li') ?? [])]
    .find(row => row.textContent.includes(versions[release]) && !row.querySelector('button').disabled)?.querySelector('button'),
  'locating the ' + release + ' release')).click();
  await wait(async () => await version() === versions[release], 'selecting the ' + release + ' release');
  frame.remove();
}

const phases = {
  async install() {
    const registration = await navigator.serviceWorker.register('/offline.js');
    const initial = await wait(state, 'waiting for the initial controller');
    assert(initial.available.length === 1 && initial.available[0].version === earlier,
      'Expected the initial verified installation.');
    await analyze(await launch('earlier'), 'before upgrade', 'earlier');
    await command('OK initial installation behind a redirect');

    await command('break');
    let broken;
    registration.addEventListener('updatefound', () => { broken = registration.installing; }, { once: true });
    await registration.update();
    await wait(() => broken?.state === 'redundant', 'waiting for the rejected update');
    const afterFailure = await state();
    assert(afterFailure.available.length === 1 && afterFailure.selected === initial.selected,
      'A corrupt update changed the active installation.');
    // the app on the page may be trying once more.
    await wait(async () => (await releaseCaches()).length === 1, 'removing the install cache of a failed update');
    await command('disconnect');
    assert(await version() === earlier, 'Earlier release could not reopen offline.');
    await launch('earlier');
    await command('OK earlier installation after a corrupted engine');

    await command('stall');
    const half = wait(async () => (await command('requests')).some(path => path.endsWith('/rizin.wasm')), 'waiting for half an update');
    // after an update that the browser began by itself, this one waits for the end of that installation.
    await Promise.race([half, registration.update()]);
    await half;
    await command('RESTART with half an update');
  },

  async resume() {
    const { current } = await wait(state, 'waiting for the controller after the restart');
    const [half] = (await releaseCaches()).filter(key => key !== current);
    const kept = half ? (await (await caches.open(half)).keys()).map(pathOf) : [];
    assert(kept.length, 'The browser kept nothing of the stopped update.');
    await command('connect');
    const registration = await navigator.serviceWorker.getRegistration();
    await registration.update();
    await wait(() => registration.waiting?.state === 'installed', 'waiting for the verified update');
    const again = (await command('requests')).filter(path => kept.includes(path));
    assert(!again.length, 'The resumed update downloaded again: ' + again.join(', '));
    assert(await version() === earlier, 'The waiting worker replaced a live client.');
    const page = await launch('earlier');
    await wait(() => page.body.innerText.includes('A new version of RzWeb is ready'), 'the word about the waiting update');
    document.querySelector('iframe').remove();
    await command('OK resumed update kept ' + kept.length + ' files');
    window.location.replace(transition);
  },

  async activate() {
    const updated = await wait(async () => {
      const info = await state();
      return info?.available.find(item => item.id === info.current)?.version === candidate && info;
    }, 'waiting for the new controller');
    assert(updated.available.length === 2 && updated.available.some(item => item.version === earlier),
      'The earlier verified installation was discarded.');
    const cache = await caches.open(updated.current);
    const engine = (await cache.keys()).find(({ url }) => url.endsWith('/rizin.wasm'));
    const damaged = await cache.match(engine);
    const bytes = new Uint8Array(await damaged.arrayBuffer());
    bytes[bytes.length >> 1] ^= 1;
    await cache.put(engine, new Response(bytes, { headers: damaged.headers }));
    await reopen(await launch('candidate'), 'before upgrade');
    bytes[bytes.length >> 1] ^= 1;
    const repaired = new Uint8Array(await (await cache.match(engine)).arrayBuffer());
    assert(repaired.length === bytes.length && repaired.every((byte, index) => byte === bytes[index]), 'The damaged engine stayed in the cache.');
    await command('OK damaged engine replaced');

    await command('disconnect');
    assert(await version() === candidate, 'The upgraded app did not open offline.');
    await analyze(await launch('candidate'), 'after upgrade');
    await choose('earlier');
    if (await apart()) {
      const page = await launch('earlier');
      assert(!page.querySelector('[aria-label="Organize after upgrade"]'), 'The earlier release shows a project that it cannot read.');
      await analyze(page, 'after rollback', 'earlier');
      await command('OK rollback opens a program');
      await choose('candidate');
      for (const name of ['after rollback', 'before upgrade']) await reopen(await launch('candidate'), name);
      await command('OK what the earlier release saved came over');
      await command('RESTART offline');
      return;
    }
    const before = await stored('after upgrade');
    const page = await launch('earlier');
    const older = format(await now('before upgrade')) < format(await now('after upgrade'));
    if (older) {
      await openProject(page, 'after upgrade');
      await wait(() => page.body.innerText.includes('saved by a newer version of RzWeb'), 'the reason why the newer project stays closed');
      assert(await stored('after upgrade') === before, 'The earlier release changed a project that it cannot read.');
      await command('OK rollback leaves a project of the newer release');
    } else {
      await reopen(page, 'after upgrade');
      await command('OK rollback opens a project of the newer release');
    }
    const behind = await launch('earlier');
    await reopen(behind, 'before upgrade');
    await choose('candidate');
    const ahead = await launch('candidate', true);
    await reopen(ahead, 'before upgrade');
    const { texts } = await revisionsOf('before upgrade');
    await rename(ahead, 'from_the_candidate');
    await wait(async () => (await now('before upgrade')).includes('from_the_candidate'), 'saving a project of the earlier release');
    const saved = await stored('before upgrade');
    await rename(behind, 'from_the_earlier');
    await wait(() => behind.body.innerText.includes('changed in another tab'), 'the reason why the earlier page saves nothing over it');
    assert(await stored('before upgrade') === saved, 'The earlier page changed what the candidate saved.');
    const kept = (await revisionsOf('before upgrade')).texts;
    assert([...texts].every(([id, text]) => kept.get(id) === text), 'A revision of the earlier release was lost.');
    await command('OK both releases open beside each other');
    await command('RESTART offline');
  },

  async cold() {
    await wait(state, 'waiting for the controller after the restart');
    await reopen(await launch('candidate'), 'after upgrade');
    await command('OK offline restart');

    await command('retire');
    const registration = await navigator.serviceWorker.getRegistration();
    await registration.update();
    await wait(() => registration.waiting?.state === 'installed', 'waiting for the worker that removes offline use');
    assert(await version() === candidate, 'The installed app went away under an open page.');
    window.location.replace(transition);
  },

  async removed() {
    await wait(async () => !(await navigator.serviceWorker.getRegistration()) && !(await caches.keys()).some(key => key.startsWith('rzweb-offline-')),
      'removing the offline files');
    await reopen(await launch('candidate'), 'after upgrade');
    assert((await command('requests')).some(path => path.endsWith('/rizin.wasm')), 'The app did not come from the server.');
    await command('PASS install, rejected and resumed update, verified upgrade, rollback, offline restart and removal by the host');
  },
};

try {
  await phases[phase]();
} catch (error) {
  await command('FAIL ' + error.message + '\n' + (error.stack || ''));
}
