// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-home.mjs npm run test:offline
import {
  address, all, analyzed, button, check, choose, command, comment, dismiss, entered, expect, find, functions, give, history as openHistory, showExports, home, line, log, named, openSettings, page, project, projectChoice, projectRow, readTerminal, request, resume, run, runCommand, saved,
  says, screen, mod, stroke, store, tab, type, until, upload, view, workers, workspace,
} from '/suite/page-kit.mjs';

const SPONSOR = 'Hosting sponsored by Simafri (managed VPS)';
const sponsor = root => [...root.querySelectorAll('a')].filter(link => link.textContent.trim() === SPONSOR && link.getAttribute('href') === 'https://www.simafri.com/en/');
const search = () => find('[aria-label="Find a project or command"]');
const press = (key, more) => stroke(document.activeElement ?? document.body, key, more);
// a person's key comes after the page drew the last one.
const turn = () => new Promise(resolve => setTimeout(resolve));
const results = () => all('[role=listbox][aria-label=Results] [role=option]').map(row => row.textContent);

async function sized(width, height, use, early) {
  const frame = document.createElement('iframe');
  Object.assign(frame.style, { position: 'fixed', left: 0, top: 0, width: width + 'px', height: height + 'px', zIndex: 999, background: '#fff' });
  frame.src = '/';
  document.body.append(frame);
  early?.(frame.contentWindow);
  try {
    const inside = await until(() => frame.contentDocument?.querySelector('footer [aria-live]') && frame.contentDocument, 'the page at ' + width);
    await use(inside, frame.contentWindow);
  } finally {
    // its history entries stay in this tab, and back would only move the removed frame.
    const { contentWindow: view } = frame;
    const entries = view.history.state?.idx;
    let left = !entries;
    view.addEventListener('popstate', event => { event.stopImmediatePropagation(); left = true; }, { capture: true, once: true });
    if (entries) view.history.go(-entries);
    await until(() => left, 'the first entry of the page at ' + width).catch(error => log(error.message));
    frame.remove();
  }
}

function engineStarts(view) {
  const seen = { loaded: 0, sent: [] };
  const { addEventListener, postMessage } = view.Worker.prototype;
  view.Worker.prototype.postMessage = function (message, ...rest) {
    if (message?.control === 'init') {
      seen.sent.push(message);
      addEventListener.call(this, 'message', ({ data }) => { if (data?.event === 'runtime') seen.loaded++; });
    }
    return postMessage.call(this, message, ...rest);
  };
  return { seen, end: () => { view.Worker.prototype.postMessage = postMessage; } };
}

check('the engine is loaded once, at the latest from the moment that a person looks for a file', async () => {
  const { seen, end } = engineStarts(window);
  try {
    button('Choose file').click();
    give(upload(), new Blob([page.tiny, 'early way']), 'early way');
    (await until(() => button('Analyze'), 'the button')).click();
    await entered('early way');
    const ahead = seen.sent[0].runtime ? 1 : 0;
    expect(seen.loaded + ahead === 1, `it was loaded ${seen.loaded} times${ahead ? ' after the page had it already' : ''}`);
  } finally {
    end();
  }
});

check('a page with an offline copy has the engine ready before a file is chosen', async () => {
  let starts;
  await sized(1280, 800, async (inside, view) => {
    const { seen } = starts;
    await until(() => seen.loaded, 'the engine of the offline copy');
    expect(seen.sent.length === 1 && seen.sent[0].stored, 'the page started ' + seen.sent.length + ' engines');
    const chosen = new view.DataTransfer();
    chosen.items.add(new view.File([page.tiny, 'engine ahead'], 'engine ahead'));
    const input = inside.querySelector('[aria-label="File upload"]');
    input.files = chosen.files;
    input.dispatchEvent(new view.Event('change', { bubbles: true }));
    (await until(() => button('Analyze', inside), 'the button')).click();
    await until(() => seen.sent.length > 1, 'the engine for the file');
    expect(seen.sent.slice(1).every(message => message.runtime) && seen.loaded === 1, `it was loaded ${seen.loaded} times`);
  }, view => { starts = engineStarts(view); });
});

check('a large file is hashed once, and the page goes on meanwhile', async () => {
  const large = new Blob([page.tiny, new Uint8Array(9 * 2 ** 20)]);
  const { digest } = SubtleCrypto.prototype;
  const { postMessage } = Worker.prototype;
  let [longest, hashes] = [0, 0];
  SubtleCrypto.prototype.digest = function (name, data) {
    longest = Math.max(longest, data.byteLength);
    return digest.call(this, name, data);
  };
  Worker.prototype.postMessage = function (message, ...rest) {
    if (message?.kind === 'hash') hashes++;
    return postMessage.call(this, message, ...rest);
  };
  try {
    await home();
    give(upload(), large, 'large file');
    (await until(() => button('Analyze'), 'the button')).click();
    await entered('large file');
  } finally {
    SubtleCrypto.prototype.digest = digest;
    Worker.prototype.postMessage = postMessage;
  }
  expect(hashes === 1 && longest < 2 ** 20, `${hashes} hashes in a worker, and one of ${longest} bytes on the page`);
  const { artifactHash } = await project('large file');
  const wanted = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await large.arrayBuffer()))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  expect(artifactHash === wanted, 'the project says ' + artifactHash);
});

check('an opening can be left while the workbench still loads', async () => {
  for (const name of await globalThis.caches?.keys() ?? []) {
    const cache = await caches.open(name);
    for (const kept of await cache.keys()) if (kept.url.includes('/assets/AnalysisPage-')) await cache.delete(kept);
  }
  await log('hold AnalysisPage');
  try {
    await sized(1200, 800, async (inside, view) => {
      const named = label => [...inside.querySelectorAll('button')].find(node => node.textContent.trim() === label && !node.disabled);
      const entries = view.history.length;
      const field = await until(() => inside.querySelector('[aria-label="File upload"]'), 'the file field');
      const files = new view.DataTransfer();
      files.items.add(new view.File([page.tiny, 'left early'], 'left early'));
      field.files = files.files;
      field.dispatchEvent(new view.Event('change', { bubbles: true }));
      (await until(() => named('Analyze'), 'the button')).click();
      const cancel = await until(() => named('Cancel opening'), 'the way out');
      expect(view.location.pathname === '/', 'the workbench is there already');
      cancel.click();
      await until(() => inside.querySelector('[aria-label="File upload"]'), 'the start page again');
      await log('let go');
      const started = inside.querySelector('script[type=module][src*="/assets/"]');
      const [name] = /AnalysisPage-[\w-]+\.js/.exec(await (await fetch(started.src)).text());
      const code = inside.createElement('script');
      Object.assign(code, { type: 'module', nonce: 'suite', src: started.src.replace(/[^/]+$/, name) });
      await new Promise((resolve, reject) => {
        Object.assign(code, { onload: resolve, onerror: () => reject(Error('the code of the workbench does not load')) });
        inside.head.append(code);
      });
      await new Promise(resolve => setTimeout(resolve, 300));
      expect(view.location.pathname === '/' && inside.querySelector('[aria-label="File upload"]'), 'it stands at ' + view.location.pathname);
      expect(view.history.length === entries, 'the browser has one more page to go back to');
    });
  } finally {
    await log('let go');
  }
});

check('the page has its words and its sponsor before any script runs, and robots may read all of it', async () => {
  const sent = new DOMParser().parseFromString(await (await fetch('/index.html')).text(), 'text/html').querySelector('#root');
  expect(sent.querySelector('h1')?.textContent === 'Open a binary', 'the heading is ' + sent.querySelector('h1')?.textContent);
  expect(sponsor(sent).length === 1, 'the sponsor stands there ' + sponsor(sent).length + ' times');
  const robots = await (await fetch('/robots.txt')).text();
  expect(robots.trim() === 'User-agent: *\nAllow: /', 'robots.txt says ' + robots);
});

check('nothing is cut or pushed out of the page at any size, and the sponsor can be reached', async () => {
  await workspace('tiny');
  await home();
  for (const [width, height] of [[1600, 1000], [1280, 800], [900, 700], [700, 900], [390, 844], [320, 568], [844, 390]]) {
    await sized(width, height, async (inside, view) => {
      await until(() => projectRow('tiny', inside), 'the library at ' + width);
      const { scrollWidth } = inside.documentElement;
      expect(scrollWidth <= width, `${scrollWidth} px in a window of ${width}`);
      const wide = [...inside.querySelectorAll('header *, main *, footer *')].filter(node => node.getBoundingClientRect().right > width + 1);
      expect(!wide.length, wide.length + ' parts stand out at ' + width + ', the first is ' + wide[0]?.outerHTML.slice(0, 160));
      const [line, ...more] = sponsor(inside.querySelector('footer'));
      expect(line && !more.length, 'the footer has the sponsor ' + (line ? more.length + 1 : 0) + ' times at ' + width);
      line.scrollIntoView();
      const { x, y, width: wideness, height: tall } = line.getBoundingClientRect();
      const top = inside.elementFromPoint(x + wideness / 2, y + tall / 2);
      expect(top === line, 'over the sponsor lies ' + top?.outerHTML.slice(0, 160) + ' at ' + width);
      expect(view.getComputedStyle(line).visibility === 'visible' && wideness > 200 && tall >= 16, 'the sponsor cannot be seen at ' + width);
    });
  }
  await sized(844, 390, async (inside, view) => {
    await until(() => projectRow('tiny', inside), 'the library in a low window');
    inside.body.dispatchEvent(Object.assign(new view.Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: files([page.tiny, 'tiny']) }));
    await until(() => inside.querySelector('[aria-label="File facts"]')?.textContent.includes('0x'), 'the options in a low window', 180000);
    const { scrollHeight } = inside.documentElement;
    expect(scrollHeight <= 390, `the page itself scrolls, ${scrollHeight} px in 390`);
  });
});

check('the search finds projects and commands with the keyboard alone', async () => {
  await workspace('tiny');
  await home();
  await until(() => projectRow('tiny'), 'the library');
  const start = button('More for the library');
  start.focus();
  press('k', mod);
  await until(() => document.activeElement === search() && results().length, 'the search');
  expect(results().includes('tiny'), 'offers ' + results());
  press('Escape');
  await until(() => !results().length && document.activeElement === start, 'the way back');
  press('k', mod);
  await until(() => document.activeElement === search(), 'the search again');
  type(search(), 'shortc');
  await until(() => results().length === 1 && results()[0].startsWith('Keyboard shortcuts'), 'one command');
  press('Enter');
  await until(() => find('[role=dialog]')?.textContent.includes('Keyboard shortcuts'), 'the shortcuts');
  press('Escape');
  await until(() => !find('[role=dialog]'), 'the page alone');
  press(',', mod);
  await until(() => find('[role=dialog]')?.textContent.includes('Settings'), 'the settings');
  press('Escape');
  await until(() => !find('[role=dialog]'), 'the page again');
});

check('the theme changes from the menu', async () => {
  await home();
  const dark = () => document.documentElement.classList.contains('dark');
  const { theme } = document.documentElement.dataset;
  await runCommand('Carbon');
  await until(() => dark(), 'a dark page');
  await runCommand('Rizin Light');
  await until(() => !dark(), 'a light page');
  await runCommand('Follow the system');
  expect(document.documentElement.dataset.theme === theme, 'the theme is ' + document.documentElement.dataset.theme);
});

const kept = async name => (await store('contexts', 'readonly', rows => request(rows.getAll()))).filter(row => row.name === name).length;
const files = (...given) => {
  const data = new DataTransfer();
  given.forEach(([bytes, name]) => data.items.add(new File([bytes], name)));
  return data;
};
const send = (type, more) => document.body.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), more));

check('a file that is dropped or pasted shows how it begins and what it is', async () => {
  await home();
  const begins = () => find('[role=img][aria-label^="It begins with "]')?.getAttribute('aria-label') ?? '';
  button('Choose file').focus();
  send('drop', { dataTransfer: files([page.tiny, 'dropped.elf'], ['second', 'left out']) });
  await until(() => begins().startsWith('It begins with 7f 45 4c 46 02 01'), 'the first bytes');
  expect(begins().split(' ').length === 3 + 96, 'shows ' + begins());
  expect(says('dropped.elf') && says('ELF, x86-64, 64-bit') && !says('left out'), 'the words for the file');
  expect(says('Took dropped.elf, the first of 2 files.'), 'nothing says that one file was left out');
  await until(() => find('[aria-label="File facts"]')?.textContent.includes('0x'), 'what the engine says');
  expect(document.activeElement === button('Analyze'), 'the focus is on ' + document.activeElement.outerHTML.slice(0, 200));
  send('paste', { clipboardData: files([new Uint8Array([0x4d, 0x5a, 1]), 'pasted.bin']) });
  await until(() => begins() === 'It begins with 4d 5a 01' && says('pasted.bin') && !says('dropped.elf'), 'the pasted file');
  button('Clear file').click();
  await until(() => !begins() && document.activeElement === button('Choose file'), 'the empty field');
});

check('a file opens without analysis, and as raw bytes with the processor that was found', async () => {
  await home();
  give(upload(), new Blob([page.tiny, 'raw way']), 'raw way');
  await until(() => find('[aria-label="File facts"]')?.textContent.includes('0x'), 'what the engine says');
  button('As raw bytes').click();
  const processor = await until(() => document.activeElement?.matches('[aria-label=Processor]') && document.activeElement, 'the focus on the processor');
  await until(() => processor.value === 'x86' && find('[aria-label=Bits]')?.value === '64', 'the processor that was found');
  expect(find('[aria-label="Raw base address"]').value === '0x0', 'another base');
  button('As raw bytes').click();
  await until(() => !find('[aria-label=Processor]') && find('[aria-label="Target profile"]').value === '-1', 'the file as it is');
  button('Open without analysis').click();
  const engine = await entered('raw way');
  expect(!engine.count('startAnalysis'), 'it was analyzed');
  expect((await project('raw way')).analysisDepth === 0, 'the project has another depth');
});

readTerminal();
const options = (root = document) => [...root.querySelectorAll('label')].find(node => node.textContent.startsWith('Rizin options'))?.control;

check('the line of options and the other choices say the same', async () => {
  await home();
  give(upload(), new Blob([page.tiny, 'typed line']), 'typed line');
  const facts = () => find('[aria-label="File facts"]')?.textContent ?? '';
  await until(() => facts().includes('0x401020'), 'what the engine says');
  type(options(), '-n -a mips -b 16 -m 0x8000');
  await until(() => find('[aria-label=Processor]')?.value === 'mips' && find('[aria-label=Bits]').value === '16', 'the processor of the line');
  expect(find('[aria-label="Raw base address"]').value === '0x8000', 'another base');
  await until(() => facts().includes('0x8000'), 'the facts for raw bytes');
  options().focus();
  options().blur();
  button('As raw bytes').click();
  await until(() => !options().value.includes('-n'), 'the line without raw bytes, it has ' + options().value);
  type(options(), '-Y');
  await until(() => find('[role=alert]')?.textContent.startsWith('-Y: '), 'the reason under the field');
  expect(button('Open without analysis')?.disabled !== false && button('Analyze')?.disabled !== false, 'it opens with a wrong line');
  type(options(), '-e nosuch.name=1');
  await until(() => says('-e nosuch.name=1: '), 'the refusal of the engine');
  type(options(), '-k nosuch');
  await until(() => says('-k nosuch: Rizin has no system of this name. It knows '), 'the names of the systems');
});

check('a file opens with the options of the line and keeps them, then -c runs', async () => {
  await home();
  give(upload(), new Blob([page.tiny, 'with options']), 'with options');
  await until(() => find('[aria-label="File facts"]')?.textContent.includes('0x401020'), 'what the engine says');
  type(options(), "-B 0x700000 -e asm.syntax=att -c 'e asm.syntax; s'");
  await until(() => find('[aria-label="File facts"]').textContent.includes('0x701020'), 'the facts at the other base');
  button('Open').click();
  const engine = await entered('with options');
  await until(() => /^att$/m.test(screen()) && /^0x701020$/m.test(screen()), 'the answers of -c');
  expect(!engine.count('startAnalysis'), 'it was analyzed');
  const kept = await until(() => project('with options'), 'the project');
  expect(kept.options?.line === '-e asm.syntax=att' && BigInt(kept.loadBase) === 0x700000n, 'the project keeps ' + JSON.stringify([kept.options, kept.loadBase]));
});

check('a project with options opens again the same way, or with others as a second project', async () => {
  await home();
  const engine = await resume('with options');
  await view('Terminal');
  await until(() => screen().includes('[0x701020]>'), 'the prompt at the other base');
  await command(engine, 'e asm.syntax');
  await until(() => /^att$/m.test(screen()), 'the setting of the line');
  await home();
  await projectChoice('with options', 'Open in another way');
  const dialog = await until(() => find('[role=dialog]'), 'the dialog');
  await until(() => options(dialog)?.value === '-B 0x700000 -e asm.syntax=att', 'the line of the project');
  type(options(dialog), "-e asm.syntax=masm -c 'e asm.syntax; s'");
  await until(() => dialog.querySelector('[aria-label="Base address"]').value === '', 'the base of the file');
  (await until(() => button('Open', dialog), 'a file that opens')).click();
  await entered('with options');
  await until(() => /^masm$/m.test(screen()) && /^0x401020$/m.test(screen()), 'the answers for the other options');
  const kept = await store('contexts', 'readonly', rows => request(rows.getAll()));
  const lines = kept.filter(({ name }) => name.startsWith('with options')).map(({ options }) => options.line).sort();
  expect(lines.join() === '-e asm.syntax=att,-e asm.syntax=masm', 'the projects keep ' + lines);
});

check('another file takes the place of a line that is still typed', async () => {
  await home();
  give(upload(), new Blob([page.tiny, 'typed before']), 'typed before');
  const facts = () => find('[aria-label="File facts"]')?.textContent ?? '';
  await until(() => facts().includes('0x401020'), 'what the engine says');
  options().focus();
  type(options(), '-B 0x700000 -e asm.syntax=att');
  await until(() => facts().includes('0x701020'), 'the facts at the other base');
  send('drop', { dataTransfer: files([new Blob([page.tiny, 'dropped after']), 'dropped after']) });
  await until(() => says('dropped after') && facts().includes('0x401020') && !facts().includes('0x701020'), 'the facts of the other file');
  expect(options().value === '-A', 'the options of the file before, the line says ' + options().value);
});

check('the start script of the settings runs before each new file, -N leaves it out', async () => {
  localStorage.setItem('rzweb-scripts', JSON.stringify({ state: { scripts: [{ id: 'own', name: 'my start.rz', content: 'e asm.syntax=att\nf begun @ 0x40', updatedAt: 1 }] }, version: 0 }));
  dispatchEvent(new StorageEvent('storage', { key: 'rzweb-scripts' }));
  await home();
  await openSettings('Storage');
  const choice = () => document.getElementById('start-script');
  expect(choice().value === '', 'a start script is chosen from the beginning');
  choose(choice(), 'own');
  await dismiss();
  for (const [name, line, wanted] of [['begun', "-c 'e asm.syntax; fl~begun~?'", 'att 1'], ['bare', "-N -c 'e asm.syntax; fl~begun~?'", 'intel 0']]) {
    await home();
    give(upload(), new Blob([page.tiny, name]), name);
    await until(() => find('[aria-label="File facts"]')?.textContent.includes('0x401020'), 'what the engine says');
    type(options(), line);
    await until(() => button('Open'), 'a file that opens');
    button('Open').click();
    await entered(name);
    await until(() => screen().replace(/\s+/g, ' ').includes(` ${wanted} `), wanted);
    expect((await project(name)).options?.line === (name === 'begun' ? "-I 'my start.rz'" : undefined), 'the project keeps something else');
  }
  await openSettings('Storage');
  choose(choice(), '');
  await dismiss();
});

check('the code of a file stands before its analysis begins, which keeps the engine busy', async () => {
  await home();
  const answers = [];
  page.alter = (data, worker) => answers.push(worker.sent.get(data.id) ?? data.event);
  give(upload(), new Blob([page.tiny, 'code first']), 'code first');
  (await until(() => button('Analyze'), 'the button')).click();
  await analyzed(await entered('code first'));
  page.alter = null;
  const [code, analysis] = ['getFunctionDetails', 'startAnalysis'].map(method => answers.indexOf(method));
  expect(code >= 0 && code < analysis, `the answers came as ${answers.join(', ')}`);
});

check('opening names its stages and can be cancelled, the project stays', async () => {
  await home();
  const before = workers.length;
  give(upload(), new Blob([page.tiny, 'slow way']), 'slow way');
  await until(() => button('Analyze') && says('ELF, x86-64, 64-bit'), 'the file');
  button('Analyze').click();
  const engine = await until(() => workers[before], 'the engine');
  engine.hold('open');
  await until(() => find('[aria-current=step]')?.textContent.startsWith('Opening the file'), 'the last stage');
  expect(find('h1').textContent === 'Opening slow way' && document.activeElement === find('h1'), 'the screen says ' + find('h1').textContent);
  expect(says('Downloading Rizin') && says('Initializing Rizin'), 'the stages before it');
  button('Cancel opening').click();
  await until(upload, 'the start page');
  await until(() => projectRow('slow way'), 'the project');
  engine.release();
  await until(() => engine.ended, 'the end of the engine');
});

check('opening can be cancelled while the workbench is on its way', async () => {
  await home();
  await sized(1280, 800, async (inside, view) => {
    let cancelled = 0;
    new view.MutationObserver(() => {
      if (cancelled || !button('Cancel opening', inside)) return;
      cancelled++;
      button('Cancel opening', inside).click();
    }).observe(inside.body, { subtree: true, childList: true });
    const sample = () => button('Try a sample', inside);
    (await until(sample, 'the sample')).click();
    await until(() => cancelled, 'the screen that names the stages');
    await until(() => sample() && !sample().matches(':disabled, [aria-disabled=true]'), 'the sample, ready to be opened again');
    await until(() => projectRow('harbour', inside), 'the project that was saved before');
  }, view => { view.requestIdleCallback = () => 0; view.cancelIdleCallback = () => {}; });
});

check('a file that is taken away while it is saved does not open', async () => {
  await home();
  const ready = async name => {
    await until(() => says(name) && find('[aria-label="File facts"]')?.textContent.includes('0x') && button('Analyze'), 'the file ' + name);
  };
  give(upload(), new Blob([page.tiny, 'taken away']), 'taken away');
  await ready('taken away');
  button('Analyze').click();
  button('Clear file').click();
  await until(() => projectRow('taken away'), 'its project in the library');
  expect(upload() && button('Choose file'), 'the workspace opened');
  give(upload(), new Blob([page.tiny, 'first of two']), 'first of two');
  await ready('first of two');
  button('Analyze').click();
  send('drop', { dataTransfer: files([page.tiny, 'second of two']) });
  await until(() => projectRow('first of two'), 'the project of the first file');
  await ready('second of two');
  expect(upload() && !await project('second of two'), 'a file opened that nobody asked for');
  button('Clear file').click();
});

check('a file that the browser cannot read any more is not called unsaved', async () => {
  await home();
  const file = new Blob([page.tiny, 'moved away']);
  give(upload(), file, 'moved away');
  await until(() => find('[aria-label="File facts"]')?.textContent.includes('0x') && button('Analyze'), 'the file');
  const { arrayBuffer } = Blob.prototype;
  Blob.prototype.arrayBuffer = function () {
    return this.size === file.size ? Promise.reject(new DOMException('gone', 'NotReadableError')) : arrayBuffer.call(this);
  };
  try {
    button('Analyze').click();
    await until(() => says('The file was changed, moved or deleted while it was read. Open it again.'), 'the reason');
    expect(!says('could not be saved') && !button('Open without saving'), 'it offers another way to open what it cannot read');
  } finally {
    Blob.prototype.arrayBuffer = arrayBuffer;
  }
  button('Close message').click();
  button('Clear file').click();
});

check('a project file and an export of the library are no binaries when they are dropped', async () => {
  const saves = new Map();
  const { click } = HTMLAnchorElement.prototype;
  HTMLAnchorElement.prototype.click = function () {
    fetch(this.href).then(async answer => saves.set(this.download, new Blob([await answer.arrayBuffer()])));
  };
  try {
    await workspace('tiny');
    await openHistory();
    await showExports();
    button('Export project', find('[role=dialog]')).click();
    await until(() => saves.get('tiny.rzwebprj'), 'the project file');
    await dismiss();
    await home();
    await until(() => projectRow('tiny'), 'the library');
    await projectChoice('tiny', 'Export');
    await until(() => saves.get('rzweb-projects.zip'), 'the export');
    await until(() => !find('[role=dialog]'), 'the end of the packing');
  } finally {
    HTMLAnchorElement.prototype.click = click;
  }
  send('drop', { dataTransfer: files([saves.get('rzweb-projects.zip'), 'Moved.ZIP']) });
  await until(() => says('1 already in the library') || button('Clear file'), 'what became of the export');
  expect(!button('Clear file'), 'the export was taken as a binary');
  await until(() => !find('[role=dialog]'), 'the end of the reading');
  const drop = name => send('drop', { dataTransfer: files([saves.get('tiny.rzwebprj'), name]) });
  drop('TINY.RZWEBPRJ');
  await until(() => find('[role=dialog]')?.textContent.includes('is already in the library') || button('Clear file'), 'the question for a project that is there');
  expect(!button('Clear file'), 'the project file was taken as a binary');
  press('Escape');
  await until(() => !find('[role=dialog]'), 'the page');
  const choice = all('label').find(node => node.textContent.includes('Private workspace')).querySelector('input');
  choice.click();
  drop('tiny.rzwebprj');
  await until(() => says('A project file cannot be opened privately.'), 'the refusal');
  choice.click();
});

check('a project that another window deleted is not opened', async () => {
  await workspace('tiny');
  const source = await project('tiny');
  const id = crypto.randomUUID();
  await store('contexts', 'readwrite', rows => request(rows.put({ ...source, id, name: 'gone elsewhere', currentRevisionId: null })));
  await home();
  await until(() => projectRow('gone elsewhere'), 'the library');
  await store('contexts', 'readwrite', rows => request(rows.delete(id)));
  saved('gone elsewhere').click();
  await until(() => says('It was deleted in another window.'), 'the reason');
  await until(() => !projectRow('gone elsewhere'), 'the library without it');
  expect(upload(), 'the workspace opened');
});

check('the library shows what another window changed as soon as this one is used again', async () => {
  await workspace('tiny');
  await home();
  const source = await project('tiny');
  const [id, gone] = [crypto.randomUUID(), crypto.randomUUID()];
  for (const [key, name] of [[id, 'made elsewhere'], [gone, 'deleted elsewhere']]) {
    await store('contexts', 'readwrite', rows => request(rows.put({ ...source, id: key, name, currentRevisionId: null })));
  }
  window.dispatchEvent(new Event('focus'));
  await until(() => projectRow('made elsewhere') && projectRow('deleted elsewhere'), 'the new projects');
  await store('contexts', 'readwrite', rows => request(rows.delete(gone)));
  await store('contexts', 'readwrite', rows => request(rows.put({ ...source, id, name: 'renamed elsewhere', currentRevisionId: null })));
  window.dispatchEvent(new Event('focus'));
  await until(() => projectRow('renamed elsewhere') && !projectRow('made elsewhere') && !projectRow('deleted elsewhere'), 'the library as it is now');
  await store('contexts', 'readwrite', rows => request(rows.delete(id)));
});

check('a project that is renamed while it is open has the new name in its tab', async () => {
  await workspace('before');
  const moves = [];
  const moved = () => moves.push(history.state?.idx + ' ' + location.pathname);
  addEventListener('popstate', moved);
  history.back();
  await until(upload, 'the start page after browser back').catch(error => {
    throw Error(`${error.message}, it stands at ${location.pathname} with ${JSON.stringify(history.state)} of ${history.length}, moved by ${moves.join(', ') || 'nothing'}`);
  });
  removeEventListener('popstate', moved);
  const { prompt } = window;
  window.prompt = () => 'after';
  await projectChoice('before', 'Rename');
  (await until(() => saved('after'), 'the new name')).click();
  window.prompt = prompt;
  await until(() => tab('after'), 'the tab with the new name');
  expect(!tab('before'), 'the old name has a tab');
  await home();
});

check('browser back in the moment a comment is saved ends at the start page and keeps the comment and the place', async () => {
  await workspace('tiny');
  const place = await until(() => line(address()) && address(), 'the code');
  for (const wait of [0, 40, 120]) {
    const text = 'kept after ' + wait;
    await until(() => line(address()), 'the code');
    await comment(address(), text);
    (await until(() => button('Save comment'), 'the button')).click();
    await new Promise(resolve => setTimeout(resolve, wait));
    history.back();
    await until(upload, 'the start page after browser back');
    await resume('tiny');
    expect(address() === place, 'it opens at ' + address() + ' instead of ' + place);
    await until(() => says(text), text);
  }
});

check('the search keeps the focus when the row that had it goes', async () => {
  await workspace('tiny');
  const source = await project('tiny');
  const ids = [];
  for (const name of ['kept row', 'lost row']) {
    ids.push(crypto.randomUUID());
    await store('contexts', 'readwrite', rows => request(rows.put({ ...source, id: ids.at(-1), name, currentRevisionId: null })));
  }
  await home();
  await until(() => projectRow('lost row'), 'the library');
  saved('lost row').focus();
  document.activeElement.blur();
  const field = find('[aria-label="Search projects"]');
  field.focus();
  type(field, 'kept row');
  await until(() => !projectRow('lost row'), 'the filtered rows');
  expect(document.activeElement === field, 'the focus is on ' + document.activeElement.outerHTML.slice(0, 200));
  type(field, '');
  for (const id of ids) await store('contexts', 'readwrite', rows => request(rows.delete(id)));
});

check('the focus goes on to the next project, however late the question gives it back', async () => {
  await workspace('tiny');
  const source = await project('tiny');
  for (const name of ['late a', 'late b', 'late c']) await store('contexts', 'readwrite', rows => request(rows.put(
    { ...source, id: crypto.randomUUID(), name, currentRevisionId: null, tags: ['late'] })));
  await home();
  type(await until(() => find('[aria-label="Search projects"]'), 'the library'), '#late');
  await until(() => projectRow('late b'), 'the rows');
  const { setTimeout: soon } = window;
  window.setTimeout = (work, delay = 0, ...more) => soon(work, delay + 300, ...more);
  page.answer = true;
  try {
    for (let left = 3; left > 1; left--) {
      const [row] = all('[role=grid][aria-label=Projects] tbody tr');
      const name = row.querySelector('button').textContent;
      await projectChoice(name, 'Delete project');
      await until(() => !projectRow(name), 'the deleted ' + name);
      const next = find('[role=grid][aria-label=Projects] tbody button');
      expect(document.activeElement === next, 'the focus is on ' + document.activeElement.outerHTML.slice(0, 200));
    }
  } finally {
    window.setTimeout = soon;
  }
  await projectChoice(find('[role=grid][aria-label=Projects] tbody button').textContent, 'Delete project');
  await until(() => button('Clear filter'), 'the empty list');
  page.answer = false;
  button('Clear filter').click();
});

check('the library is sorted, walked through and used with the keyboard', async () => {
  await workspace('tiny');
  const source = await project('tiny');
  const names = ['keys a', 'keys b', 'keys c'];
  for (const [i, name] of names.entries()) await store('contexts', 'readwrite', rows => request(rows.put(
    { ...source, id: crypto.randomUUID(), name, fileSize: 3000 - i * 1000, updatedAt: source.updatedAt + i, currentRevisionId: null, tags: ['keys'] })));
  await home();
  const table = () => find('[role=grid][aria-label=Projects]');
  const order = () => [...table().tBodies[0].rows].map(row => row.querySelector('button').textContent);
  const head = name => [...table().tHead.querySelectorAll('button')].find(node => node.textContent === name);
  type(await until(() => find('[aria-label="Search projects"]'), 'the library'), '#keys');
  await until(() => table()?.tBodies[0].rows.length === 3, 'the filtered rows');
  expect(order().join() === 'keys c,keys b,keys a', 'the last opened first: ' + order());
  head('Name').click();
  await until(() => order().join() === names.join(), 'names in order');
  expect(head('Name').parentElement.getAttribute('aria-sort') === 'ascending', 'the head does not say so');
  head('Name').click();
  await until(() => order().join() === 'keys c,keys b,keys a', 'names the other way round');
  head('Size').click();
  await until(() => order().join() === names.join(), 'the largest first');

  head('Size').focus();
  press('ArrowLeft');
  expect(document.activeElement === head('Functions'), 'the focus is on ' + document.activeElement.outerHTML);
  press('ArrowDown');
  const at = () => document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent;
  const walk = [[null, 'keys a'], ['ArrowDown', 'keys b'], ['End', 'keys c'], ['ArrowDown', 'keys c'], ['ArrowUp', 'keys b'], ['ArrowRight', 'Organize keys b'], ['Home', 'Organize keys a'], ['ArrowDown', 'Organize keys b'], ['ArrowLeft', 'keys b']];
  for (const [key, name] of walk) {
    if (key) press(key);
    await turn();
    expect(at() === name, `after ${key} the focus is on ${at()}`);
    expect(table().tBodies[0].querySelectorAll('[tabindex="0"]').length === 1, 'more than one tab stop');
  }
  page.answer = true;
  await projectChoice('keys b', 'Delete project');
  await until(() => !projectRow('keys b'), 'the deleted project');
  page.answer = false;
  await until(() => at() === 'keys c', 'the focus on the next project');
  press('F6', { shiftKey: true });
  await until(() => document.activeElement.closest('[aria-labelledby="open-title"]'), 'the focus in the open part');
  press('F6');
  await until(() => at() === 'keys c', 'the focus in the library');
  for (const name of ['keys a', 'keys c']) {
    page.answer = true;
    await projectChoice(name, 'Delete project');
    await until(() => !projectRow(name), 'the deleted ' + name);
    page.answer = false;
  }
  await until(() => says('No project matches “#keys”.'), 'the reason for the empty list');
  button('Clear filter').click();
  await until(() => projectRow('tiny'), 'all projects');
});

check('the library shows what a file holds, also for a project that was saved before it did', async () => {
  await workspace('tiny');
  const { id } = await project('tiny');
  const card = () => store('analysisIndex', 'readonly', rows => request(rows.get('card:' + id)));
  await until(async () => (await card())?.kinds, 'the fingerprint', 90000);
  const count = functions().length;
  await home();
  const cells = () => [...projectRow('tiny').cells].map(cell => cell.querySelector('[role=img]')?.getAttribute('aria-label') ?? cell.textContent);
  await until(() => projectRow('tiny'), 'the library');
  const [contents, , format, number] = cells();
  expect(/\d %/.test(contents) && contents.includes('functions'), 'it holds ' + contents);
  expect(format === 'ELF x86-64, executable', 'the format is ' + format);
  expect(parseInt(number, 10) === count, `${number} functions, the workbench has ${count}`);

  await store('analysisIndex', 'readwrite', rows => request(rows.delete('card:' + id)));
  await projectChoice('tiny', 'Pin');
  await until(() => cells()[0] === 'Its parts are known once it was opened' && cells()[2] === format && cells()[3] === number, 'the same without the workbench');
  await projectChoice('tiny', 'Unpin');
});

check('notes and history of a project open from the library', async () => {
  await workspace('tiny');
  await home();
  await until(() => projectRow('tiny'), 'the library');
  await projectChoice('tiny', 'Notes and history');
  const box = await until(() => find('[role=dialog]')?.querySelector('article') && find('[role=dialog]'), 'the history');
  type(await until(() => box.querySelector('textarea:enabled'), 'the notes'), 'seen from the library');
  await until(async () => (await project('tiny')).notes === 'seen from the library', 'the saved notes');
  press('Escape');
  await until(() => !find('[role=dialog]') && projectRow('tiny').textContent.includes('seen from the library'), 'the notes in the row');
});

check('the sample opens with one click and stays one project', async () => {
  await home();
  button('Try a sample').click();
  await analyzed(await entered('harbour'));
  for (const name of ['main', 'find_light', 'test_lamps']) expect(named(name), name + ' is missing');
  await home();
  await until(() => saved('harbour'), 'the sample in the library');
  button('Try a sample').click();
  await entered('harbour');
  expect(await kept('harbour') === 1, 'the sample was saved again');
});

check('the formats and processors can be searched', async () => {
  await home();
  button('Show all').focus();
  button('Show all').click();
  const field = await until(() => find('[aria-label="Search formats and processors"]'), 'the list');
  const titles = () => [...find('[role=dialog]').querySelectorAll('h3')].map(node => node.textContent).join();
  const total = titles();
  expect(/^\d\d file formats,\d\d processors/.test(total), 'the list has ' + total);
  type(field, 'risc-v');
  await until(() => titles() === '1 processor', 'one processor');
  type(field, 'no such thing');
  await until(() => says('Nothing here is called “no such thing”.'), 'the answer');
  type(field, '');
  await until(() => titles() === total, 'everything again');
  press('Escape');
  await until(() => !find('[role=dialog]') && document.activeElement === button('Show all'), 'the page with its focus');
});

check('browser back never leads to a workbench without files', async () => {
  const stands = async (view, how, entry) => {
    await until(() => view.document.querySelector('[aria-label="File upload"]') && view.location.pathname === '/', 'the start page after ' + how);
    await new Promise(resolve => setTimeout(resolve, 300));
    const now = view.history.state.idx + ' at ' + view.location.pathname;
    expect(now === entry + ' at /', `after ${how} it is entry ${now}, not ${entry}`);
  };
  await home();
  const entry = history.state.idx - Number(Boolean(history.state.overHome));
  for (const name of ['closed again', 'closed once more']) {
    // the same bytes would offer the existing project.
    give(upload(), new Blob([page.tiny, name]), name);
    (await until(() => [button('Analyze')].find(node => node && !node.disabled), 'the button')).click();
    (await until(() => find(`[aria-label="Close ${name}"]`), 'the tab of ' + name)).click();
    await stands(window, 'the last tab was closed', entry + 1);
  }
  for (const [way, at] of [['back', entry], ['forward', entry + 1]]) {
    let moved = false;
    addEventListener('popstate', () => { moved = true; }, { once: true });
    history[way]();
    await until(() => moved, 'entry after browser ' + way);
    await stands(window, 'browser ' + way, at);
  }
  // a new document would end this suite.
  await sized(1200, 800, async (inside, view) => {
    view.location.href = '/analyze';
    await until(() => view.document !== inside, 'the next document');
    await stands(view, 'the address of the workbench', 0);
  });
});

await run('home');
