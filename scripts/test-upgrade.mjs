const { phase, transition, scripts, ...versions } = globalThis.upgradeFixture;
const { earlier, candidate } = versions;
const command = async name => {
  const response = await fetch('/.rzweb/test-upgrade-control?' + encodeURIComponent(name), { cache: 'no-store' });
  if (!response.ok) throw new Error('Upgrade fixture failed at ' + name);
  return response.json();
};
const wait = async (fn, description) => {
  const deadline = performance.now() + 60000;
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
const pathOf = ({ url }) => new URL(url).pathname;
const releaseCaches = async () => (await caches.keys()).filter(key => /^rzweb-offline-[a-f0-9]{64}$/.test(key));

async function state() {
  if (!navigator.serviceWorker.controller) return null;
  const response = await fetch('/.rzweb/offline-status', { mode: 'same-origin', cache: 'no-store' });
  if (!response.ok) throw new Error('Offline worker did not report its state (' + response.status + ').');
  return response.json();
}

// starts the app like a new window would.
async function launch(release) {
  document.querySelector('iframe')?.remove();
  const frame = document.createElement('iframe');
  Object.assign(frame, { src: '/', width: 1280, height: 800 });
  document.body.append(frame);
  await wait(() => frame.contentDocument?.querySelector('[aria-label="File upload"]'), 'starting the ' + release + ' app');
  assert(frame.contentDocument.querySelector(`script[src="${scripts[release]}"]`), 'Another release started instead of the ' + release + ' one.');
  return frame.contentDocument;
}

async function analyze(page, name) {
  const upload = page.querySelector('[aria-label="File upload"]');
  const files = new DataTransfer();
  // the app would ask what to do with a file that it already has.
  files.items.add(new File([await (await fetch('/tiny')).blob(), name], name));
  upload.files = files.files;
  upload.dispatchEvent(new page.defaultView.Event('change', { bubbles: true }));
  (await wait(() => [...page.querySelectorAll('button')].find(node => node.textContent.trim() === 'Analyze' && !node.disabled),
    'the sample preview')).click();
  await wait(() => page.body.innerText.includes('entry0'), 'analyzing ' + name);
  const database = await request(indexedDB.open('rzweb-contexts'));
  await wait(async () => (await request(database.transaction('contexts').objectStore('contexts').getAll()))
    .find(context => context.name === name)?.currentRevisionId, 'saving ' + name);
  database.close();
}

async function reopen(page, name) {
  const project = await wait(() => page.querySelector(`[aria-label="Organize ${name}"]`), 'finding the project ' + name);
  (project.closest('tr') ?? project.parentElement).querySelector('button').click();
  await wait(() => page.body.innerText.includes('entry0'), 'reopening ' + name);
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

const began = performance.now();
let before;
const look = async () => {
  const r = await navigator.serviceWorker.getRegistration();
  const seen = JSON.stringify({ installing: r?.installing?.state, waiting: r?.waiting?.state, active: r?.active?.state, controller: navigator.serviceWorker.controller?.state,
    same: navigator.serviceWorker.controller === r?.active, status: await state().then(s => s && [s.current?.slice(14, 20), s.available?.map(a => a.version.slice(0, 40))], e => e.message),
    clients: await fetch('/.rzweb/offline-clients').then(r => r.ok ? r.json() : r.status, e => e.message) });
  if (seen !== before) await command('OK look ' + phase + ' ' + Math.round(performance.now() - began) + ' ' + seen);
  before = seen;
};
const phases = {
  async install() {
    const registration = await navigator.serviceWorker.register('/offline.js');
    const initial = await wait(state, 'waiting for the initial controller');
    assert(initial.available.length === 1 && initial.available[0].version === earlier,
      'Expected the initial verified installation.');
    await analyze(await launch('earlier'), 'before upgrade');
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
    await registration.update();
    await wait(async () => (await command('requests')).some(path => path.endsWith('/rizin.wasm')), 'waiting for half an update');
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
    await look();
    await command('OK resumed update kept ' + kept.length + ' files');
    window.location.replace(transition);
  },

  async activate() {
    const updated = await wait(async () => {
      await look();
      const info = await state();
      if (performance.now() - began > 20000 && Number(localStorage.away ?? 0) < 3) {
        localStorage.away = Number(localStorage.away ?? 0) + 1;
        await command('OK away again ' + localStorage.away);
        window.location.replace(transition);
        await new Promise(() => {});
      }
      return info?.available.find(item => item.id === info.current)?.version === candidate && info;
    }, 'waiting for the new controller');
    assert(updated.available.length === 2 && updated.available.some(item => item.version === earlier),
      'The earlier verified installation was discarded.');
    const cache = await caches.open(updated.current);
    const engine = (await cache.keys()).find(({ url }) => url.endsWith('/rizin.wasm'));
    const stored = await cache.match(engine);
    const bytes = new Uint8Array(await stored.arrayBuffer());
    bytes[bytes.length >> 1] ^= 1;
    await cache.put(engine, new Response(bytes, { headers: stored.headers }));
    await reopen(await launch('candidate'), 'before upgrade');
    bytes[bytes.length >> 1] ^= 1;
    const repaired = new Uint8Array(await (await cache.match(engine)).arrayBuffer());
    assert(repaired.length === bytes.length && repaired.every((byte, index) => byte === bytes[index]), 'The damaged engine stayed in the cache.');
    await look();
    await command('OK damaged engine replaced');

    await command('disconnect');
    assert(await version() === candidate, 'The upgraded app did not open offline.');
    await analyze(await launch('candidate'), 'after upgrade');
    await choose('earlier');
    await reopen(await launch('earlier'), 'after upgrade');
    await command('OK rollback opens a project of the newer release');
    await choose('candidate');
    await reopen(await launch('candidate'), 'before upgrade');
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

  // the host went back to a build without offline use.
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
