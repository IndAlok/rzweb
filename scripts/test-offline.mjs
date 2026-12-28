import { answerQuestions, choice, command, details, goTo, libraryChoice, offers, openView, places, projectChoice, projectRow, recordType, rowChoice, savedProject } from '/suite/frame-kit.mjs';

const base = location.pathname;
const log = (v) => fetch('/log?' + encodeURIComponent(v));
const until = async (f, name, timeoutMs = 60000) => {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    const v = await f();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error(name + ' timeout ' + document.body.innerText.slice(-650));
};
const named = (b, s) => (b.getAttribute('aria-label') ?? b.textContent).trim() === s;
const btn = (s) => [...document.querySelectorAll('button')].find((b) => named(b, s) && !b.matches(':disabled, [aria-disabled=true]'));
const sel = (s) => document.querySelector(s);
const set = (e, v) => {
  Object.getOwnPropertyDescriptor(e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(e, v);
  e.dispatchEvent(new Event('input', { bubbles: true }));
};
const bookmarks = () => places('Bookmarks');
answerQuestions();
const downloads = new Map();
const projectFiles = new Map();
HTMLAnchorElement.prototype.click = async function () {
  if (!this.download) return;
  const response = await fetch(this.href);
  if (this.download.endsWith('.rzwebprj')) projectFiles.set(this.download, await response.blob());
  else downloads.set(this.download, await response.text());
};
const paste = (text) => {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', text);
  const event = new ClipboardEvent('paste', {
    clipboardData,
    bubbles: true,
    cancelable: true,
    dataType: 'text/plain',
    data: text,
  });
  sel('.xterm-helper-textarea').dispatchEvent(event);
};
try {
  await until(() => sel('[aria-label="File upload"]'), 'home');
  await navigator.serviceWorker.ready;
  await until(() => navigator.serviceWorker.controller, 'active worker');
  const key = (await caches.keys()).find((k) => /^rzweb-offline-[a-f0-9]{64}/.test(k));
  const cache = await caches.open(key);
  await log('cached ' + (await cache.keys()).length + ' assets');
  const urls = await cache.keys();
  if (!urls.some(({ url }) => /\/assets\/harbour-[^/]+\.elf$/.test(url))) throw Error('the sample needs the network');
  const workerUrl = urls.find(item => new URL(item.url).pathname.startsWith(base + 'assets/rizin.worker-')).url;
  const manifestUrl = urls.find(item => item.url.endsWith('/manifest.json'));
  const goodManifest = await cache.match(manifestUrl);
  // the profile is thrown away. the real manifest is restored before the app starts its worker.
  await cache.put(manifestUrl, new Response('{}', {headers: {'Content-Type':'application/json'}}));
  const probe = new Worker(workerUrl);
  try {
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('runtime integrity timeout')), 15000);
      probe.onerror = e => {clearTimeout(timer); reject(Error(e.message));};
      probe.onmessage = ({data}) => {
        if (data.event === 'ready' || data.phase === 'error') {
          clearTimeout(timer);
          resolve(data.message ?? 'unexpected success');
        }
      };
      probe.postMessage({control:'init'});
    });
    if (!result.includes('The list of engine files does not match')) throw Error('unexpected runtime response ' + result);
    await log('rejected altered cached manifest OK');
  } finally {
    probe.terminate();
    await cache.put(manifestUrl, goodManifest);
  }
  const sample = await (await fetch('/tiny')).blob();
  const savedName = 'größe 名前 🚲';
  const fixtureFiles = (name = 'tiny') => {
    // the picker clears its input, and some browsers clear the assigned list with it.
    const files = new DataTransfer();
    files.items.add(new File([sample], name));
    return files.files;
  };
  const withhold = async (name) => {
    const entry = urls.find(({ url }) => url.includes('/assets/' + name + '-') && url.endsWith('.js'));
    const stored = await cache.match(entry);
    await cache.delete(entry);
    return () => cache.put(entry, stored);
  };
  const returnPage = await withhold('AnalysisPage');
  const visitor = document.createElement('iframe');
  visitor.src = base;
  document.body.append(visitor);
  const visited = () => visitor.contentDocument?.body?.innerText ?? '';
  const inside = (s) => visitor.contentDocument?.querySelector(s);
  const press = (s) => [...(visitor.contentDocument?.querySelectorAll('button') ?? [])]
    .find((b) => b.textContent.trim() === s && !b.matches(':disabled, [aria-disabled=true]'));
  const visitorUpload = await until(() => inside('[aria-label="File upload"]'), 'cached home page');
  inside('input[type=checkbox]').click();
  visitorUpload.files = fixtureFiles();
  visitorUpload.dispatchEvent(new visitor.contentWindow.Event('change', { bubbles: true }));
  (await until(() => press('Analyze'), 'analyze in the frame')).click();
  await until(() => press('Reload'), 'failed page');
  if (!press('Reload') || !press('Go home') || !visited().includes('could not be opened'))
    throw Error('no way out of a page that did not load: ' + visited());
  await returnPage();
  press('Reload').click();
  await until(() => inside('[aria-label="File upload"]'), 'reloaded page ' + visited());
  await log('missing analysis page offers reload and home OK');
  visitor.contentWindow.history.pushState(null, '', base + 'missing');
  visitor.contentWindow.dispatchEvent(new Event('popstate'));
  await until(() => press('Go home') && inside(`a[href="${base}offline-recovery.html"]`), 'way out of an unknown address');
  visitor.remove();
  await log('unknown address offers home and recovery OK');
  sel('input[type=checkbox]').click();
  await until(() => document.body.innerText.includes('stay in memory'), 'private');
  const input = sel('[aria-label="File upload"]');
  const archiveFiles = new DataTransfer();
  archiveFiles.items.add(new File([await (await fetch('/objects.a')).blob()], 'objects.a'));
  input.files = archiveFiles.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  const members = await until(() => sel('[aria-label="Files inside"] [aria-setsize="1"]')?.parentNode, 'archive members');
  if (members.textContent.match(/tiny/g)?.length !== 1) throw Error('archive index');
  (await until(() => btn('Options'), 'options of the member')).click();
  await until(() => document.body.innerText.includes('ELF, x86-64, 64-bit'), 'header preview');
  await log('archive member preview OK');
  const analyze = await until(() => btn('Analyze'), 'analyze');
  let loading = false;
  const progress = new MutationObserver(() => { loading ||= /(Downloading|Initializing) Rizin/.test(document.body.innerText); });
  progress.observe(document.body, { subtree: true, childList: true, characterData: true });
  const pressed = performance.now();
  analyze.click();
  // a fast device opens the file before there is progress to report.
  await until(() => loading || sel('[aria-label="Go to virtual address"]:enabled'), 'loading progress');
  if (!loading && performance.now() - pressed > 3000) throw Error('no loading progress');
  progress.disconnect();
  // the first compile in a fresh profile may take the loader's whole time limit.
  const addr = await until(() => sel('[aria-label="Go to virtual address"]:enabled'), 'address', 90000);
  await command('Settings');
  (await until(() => btn('Report and plugins'), 'runtime settings')).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
  await until(() => btn('Save the list of engine files'), 'verified manifest details');
  if (urls.some(({ url }) => url.endsWith('/inventory.bin'))) {
    const query = await until(() => sel('[aria-label="Search the comparison"]'), 'native evidence');
    set(query, 'abi/rzweb_load_project');
    const record = await until(() => [...document.querySelectorAll('summary')].find((row) =>
      row.textContent.includes('abi/rzweb_load_project') && row.textContent.includes('verified')), 'verified load');
    record.click();
    await until(() => document.body.innerText.includes('tiny, smoke, equal'), 'fixture evidence');
    await log('runtime inventory and native evidence OK');
  } else await log('skipped native evidence, this build has no inventory');
  btn('Close').click();
  await until(() => !btn('Save the list of engine files'), 'close runtime settings');
  window.prompt = () => 'entry';
  sel('[title="Bookmark address"]').click();
  await until(() => sel('[title="Remove bookmark"]'), 'bookmark');
  await until(() => document.body.innerText.includes('entry0'), 'analysis');
  sel('[aria-label="Show terminal drawer"]').click();
  await until(() => sel('.xterm-helper-textarea'), 'terminal');
  paste('draft\ntext');
  (await until(() => btn('Insert as one line'), 'the pasted lines')).click();
  await until(() => !sel('[role=dialog]'), 'the inserted line');
  paste('discard\nthis');
  (await until(() => btn('Close'), 'the pasted lines again')).click();
  await until(() => !sel('[role=dialog]'), 'the closed question');
  await goTo('0x401000');
  await until(() => !sel('[aria-label="Previous address"]').disabled, 'navigation');
  (await until(() => btn('Linear from selection'), 'disassembly')).click();
  await until(() => /^Linear\s*64 instructions/.test(sel('[data-head]')?.innerText), 'linear page');
  btn('Next 64').click();
  await until(() => addr.placeholder !== '0x401000', 'next page');
  sel('[aria-label="Previous address"]').click();
  await until(() => !sel('[aria-label="Next address"]').disabled, 'back');
  await log('bookmark, linear pages and history OK');
  const switchPanel = openView;
  const changeChoice = (control, value) => {
    control.value = value;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  };
  await switchPanel('Graph');
  (await until(() => btn('Map'), 'graph map')).click();
  const overview = await until(() => sel('[aria-label="Graph overview"][viewBox]'), 'overview');
  const viewport = overview.querySelector(':scope > rect');
  const left = viewport.getAttribute('x');
  overview.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await until(() => viewport.getAttribute('x') !== left, 'overview pan');
  sel('[title="Fit graph"]').click();
  (await until(() => btn('List and paths'), 'graph list')).click();
  (await until(() => btn('From here'), 'path start')).click();
  (await until(() => btn('To here'), 'path end')).click();
  await until(() => document.body.innerText.includes('0 edges'), 'self path');
  await choice(() => btn('Export'), 'SVG');
  await choice(() => btn('Export'), 'JSON');
  const svg = await until(() => downloads.get('cfg.svg'), 'SVG');
  const xml = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const json = JSON.parse(await until(() => downloads.get('cfg.json'), 'graph JSON'));
  if (
    xml.querySelector('parsererror') ||
    xml.querySelectorAll('rect').length !== json.nodes.length + 1 ||
    xml.querySelectorAll('path').length !== json.edges.length + 1
  )
    throw Error('graph exports disagree');
  await log('graph list, SVG and JSON OK');
  const functionFilter = await until(() => sel('[aria-label="Search functions"]'), 'function filter');
  set(functionFilter, 'main');
  const mainRow = await until(() => [...document.querySelectorAll('[data-function-address]')]
    .find((row) => /^(?:dbg\.)?main$/.test(row.dataset.functionName)), 'main function');
  mainRow.querySelector('[aria-label^="Open function "]').click();
  set(functionFilter, '');
  const mainAt = mainRow.dataset.functionAddress;
  await until(() => addr.placeholder === mainAt, 'selected main address');
  await switchPanel('Xrefs');
  const scope = await until(() => sel('[aria-label="Reference scope"]'), 'scope');
  const referenceRows = () => sel('table[aria-label="Cross-references records"]');
  await until(() => referenceRows()?.textContent.includes('CALL'), 'function calls');
  changeChoice(scope, 'instruction');
  await until(() => document.body.innerText.includes('instruction ' + mainAt), 'first instruction references');
  if (referenceRows().textContent.includes('CALL')) throw Error('function call leaked into first instruction');
  changeChoice(sel('[aria-label="Reference scope"]'), 'function');
  await until(() => referenceRows()?.textContent.includes('CALL'), 'function reference scope');
  changeChoice(sel('[aria-label="Reference direction"]'), 'from');
  await until(() => referenceRows()?.textContent.includes('CALL') &&
    !referenceRows().textContent.includes('Incoming'), 'outgoing references only');
  await choice(() => sel('[aria-label="Export Cross-references"]:enabled'), 'Export Cross-references as JSON');
  const { rows: referenceData } = JSON.parse(await until(() => downloads.get('cross-references.json'), 'exported references'));
  const callSite = referenceData.find(entry => entry.type === 'CALL');
  if (!callSite || callSite.direction !== 'Outgoing' || !callSite.opcode?.includes('call') ||
    callSite.from === callSite.to) throw Error('missing call site');
  const site = '0x' + BigInt(callSite.from).toString(16);
  referenceRows().querySelector('[aria-label="Source ' + site + '"]').click();
  await until(() => addr.placeholder === site && sel('[data-offset="' + callSite.from + '"]'), 'follow call');
  sel('[aria-label="Previous address"]').click();
  await until(() => addr.placeholder === mainAt, 'back from call site');
  await switchPanel('Call graph');
  (await until(() => btn('List and paths'), 'call graph')).click();
  await until(() => btn('Site ' + site), 'linked call graph site');
  btn('Whole program').click();
  await until(() => btn('Whole program').getAttribute('aria-pressed') === 'true' && btn('Export') && btn('Diagram'), 'global graph');
  await log('function and instruction scopes, linked site, references export and call graph OK');
  const listingTab = await until(() => btn('Pseudo-disassembly') || btn('Decompiler'), 'listing tab');
  const expectedEngine = listingTab.textContent.trim() === 'Decompiler' ? 'pdg' : 'pseudo';
  listingTab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
  const listingSearch = await until(() => sel('[aria-label="Search listing"]'), 'function listing');
  set(listingSearch, 'inc');
  await until(() => sel('[aria-label="Next matching line"]:not(:disabled)'), 'listing search result');
  // a narrow head has its actions in a menu.
  const listingAction = name => btn(name) ? btn(name).click() : choice(() => sel('[aria-label="More for the listing"]'), name);
  await listingAction('Save JSON');
  const listingData = await until(() => [...downloads].find(([key]) =>
    key.startsWith('function-') && key.endsWith('.json')), 'listing export');
  const listing = JSON.parse(listingData[1]);
  const wrong = Object.entries({
    ['engine is ' + listing.engine + ', not ' + expectedEngine]: listing.engine !== expectedEngine,
    'the call of inc is missing': !listing.code.includes('inc'),
    'the start of the function has no line': !listing.addresses.includes(mainRow.dataset.functionAddress),
    'another number of addresses than lines': listing.code.split('\n').length !== listing.addresses.length,
    'colors in the text': listing.code.includes(String.fromCharCode(27)),
  }).filter(([, found]) => found).map(([what]) => what);
  if (wrong.length) throw Error('incorrect listing export: ' + wrong.join(', ') + '. ' + (listing.notice ?? '') + ' ' + listing.code.slice(0, 300));
  const engineSelect = sel('[aria-label="Listing engine"]');
  if (expectedEngine === 'pdg') {
    engineSelect.value = 'pseudo';
    engineSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => sel('[aria-label="Function listing"]')?.textContent.includes('push'), 'pseudo selection');
  }
  const refreshed = new Promise(done => new MutationObserver(done).observe(sel('[aria-label="Function listing"]'), { attributeFilter: ['aria-busy'] }));
  await listingAction('Retry');
  await refreshed;
  const instruction = await until(() => sel('[aria-label="Function listing"] [title^="Open instruction at "]'), 'mapped instruction');
  instruction.click();
  await until(() => btn('Disasm')?.getAttribute('aria-selected') === 'true', 'assembly link');
  await log(expectedEngine + ' listing, search, export, retry and assembly jump OK');
  await switchPanel('Terminal');
  await until(() => sel('.xterm-helper-textarea'), 'terminal restore');
  await new Promise((resolve) => setTimeout(resolve, 200));
  btn('Save transcript').click();
  const transcript = await until(() => downloads.get('terminal.txt'), 'transcript');
  if (
    !transcript.includes('draft; text') ||
    transcript.includes('discard') ||
    !transcript.includes('afl lists functions')
  ) {
    throw Error('terminal draft or scrollback missing ' + transcript.slice(-220));
  }
  await log('terminal draft, scrollback, paste cancellation and transcript OK');
  await switchPanel('Hex');
  const byteCommand = name => choice(() => sel('[aria-label="More for these bytes"]'), name);
  const select = await until(() => sel('[title="Search type"]'), 'hex loaded');
  select.value = 'hex';
  select.dispatchEvent(new Event('change', { bubbles: true }));
  set(await until(() => sel('[placeholder="41 ?? 4f"]'), 'pattern'), '7? 45 4c 46');
  sel('[title="Search (Enter)"]').click();
  await until(() => document.body.innerText.includes('1/1'), 'masked ELF search');
  await byteCommand('Export page');
  if (JSON.parse(await until(() => downloads.get('matches.json'), 'matches')).offsets.join() !== '0') throw Error('masked search ' + downloads.get('matches.json'));
  await log('masked search OK');
  const returnScripts = await withhold('ScriptsView');
  await switchPanel('Scripts');
  const viewFailed = () => document.body.innerText.includes('Could not open this view');
  await until(viewFailed, 'explained view failure');
  btn('Try again').click();
  await until(() => !viewFailed(), 'second attempt');
  await until(viewFailed, 'second failure');
  await switchPanel('Terminal');
  btn('Save transcript').click();
  if (!(await until(() => downloads.get('terminal.txt'), 'private transcript')).includes('draft; text') ||
      !(await bookmarks()).some((row) => row.startsWith('entry '))) throw Error('lost private work');
  await switchPanel('Xrefs');
  await until(() => sel('table[aria-label="Cross-references records"]'), 'engine after a failed view');
  await returnScripts();
  await switchPanel('Scripts');
  // firefox, webkit and chrome up to 152 keep a failed module until reload.
  if (navigator.userAgent.match(/Chrome\/(\d+)/)?.[1] > 152) await until(() => sel('.cm-editor'), 'view after the file is back');
  else await until(() => viewFailed() || sel('.cm-editor'), 'view or its explanation');
  const returnSearch = await withhold('WorkspaceSearch');
  await command('Search workspace');
  await until(() => sel('[role=dialog]')?.innerText.includes('Could not open this view'), 'explained dialog failure');
  [...document.querySelectorAll('[role=dialog] button')].find((b) => named(b, 'Close')).click();
  await until(() => !sel('[role=dialog]'), 'closed dialog failure');
  await returnSearch();
  await log('failed view keeps the private workspace OK');
  const openStorage = (name) => new Promise((r) => {
    let req = indexedDB.open(name);
    req.onsuccess = () => r(req.result);
  });
  const expectEmpty = async (db) => {
    for (const s of db.objectStoreNames) {
      const n = await new Promise((r) => {
        const q = db.transaction(s).objectStore(s).getAllKeys();
        q.onsuccess = () =>
          r(q.result.filter((k) => s !== 'analysisIndex' || k !== 'legacy-cache-migrated').length);
      });
      if (n) throw Error('unexpected ' + s + n);
    }
  };
  const db = await openStorage('rzweb-projects');
  await expectEmpty(db);
  // opening a missing database would create it without stores. firefox before 126 cannot list them.
  if (indexedDB.databases && (await indexedDB.databases()).some(({ name }) => name === 'rzweb-analysis-cache')) {
    const analyses = await openStorage('rzweb-analysis-cache');
    await expectEmpty(analyses);
    analyses.close();
  }
  if (JSON.stringify(localStorage).includes('tiny')) throw Error('private recent file');
  await until(() => navigator.serviceWorker.controller, 'worker');
  const shell = await fetch(base + 'index.html', { cache: 'no-store' });
  if (!shell.ok) throw Error('shell');
  const frame = document.createElement('iframe');
  frame.src = base + 'analyze';
  document.body.append(frame);
  await until(() => frame.contentDocument?.querySelector('[aria-label="File upload"]'), 'cached route');
  frame.remove();
  await log('private storage OK');
  window.confirm = () => true;
  sel('[title="Back to home"]').click();
  const upload = await until(() => sel('[aria-label="File upload"]'), 'return home');
  upload.files = fixtureFiles(savedName);
  upload.dispatchEvent(new Event('change', { bubbles: true }));
  (await until(() => btn('Analyze'), 'saved project')).click();
  await until(() => document.body.innerText.includes('entry0'), 'saved analysis');
  sel('[title="Bookmark address"]').click();
  await until(() => sel('[title="Remove bookmark"]'), 'saved bookmark');
  const chooseMain = async () => {
    const filter = await until(() => sel('[aria-label="Search functions"]'), 'search for main');
    set(filter, 'main');
    const row = await until(() => [...document.querySelectorAll('[data-function-address]')]
      .find(f => /^(?:dbg\.)?main$/.test(f.dataset.functionName)), 'saved main');
    row.querySelector('[aria-label^="Open function "]').click();
    set(filter, '');
    const selector = '[data-offset="' + Number(row.dataset.functionAddress) + '"]';
    await until(() => sel(selector), 'main instructions');
    return () => sel(selector);
  };
  const line = await chooseMain();
  const note = 'note π @ file; 🚲';
  const replaceComment = async (text, previous) => {
    await rowChoice(line, 'Comment');
    const editor = await until(() => sel('[aria-label="Instruction comment"]'), 'annotation editor');
    if (previous != null && editor.value !== previous) throw Error('unexpected previous comment');
    set(editor, text);
    (await until(() => btn(text ? 'Save comment' : 'Clear comment'), 'save comment')).click();
    await until(() => !sel('[aria-label="Instruction comment"]') &&
      line() &&
      (text ? line().querySelector('.text-code-comment')?.textContent.trim() === '; ' + text :
        !line().querySelector('.text-code-comment')), 'comment readback');
  };
  await replaceComment(note + '\nsecond line');
  await replaceComment(note, note + '\nsecond line');
  await replaceComment('', note);
  await replaceComment(note, '');
  await log('native comment replacement, Unicode and clear OK');
  await command('Project history');
  const projectNotes = 'about the whole file π\n' + note;
  set(await until(() => sel('[role="dialog"] textarea:not(:disabled)'), 'project notes'), projectNotes);
  (await until(() => btn('Export', sel('[role=dialog]')), 'the exports')).click();
  (await until(() => btn('Export history'), 'revision history')).click();
  const historyData = JSON.parse(await until(() => downloads.get('revision-history.json'), 'history export'));
  const identity = historyData.revisions[0]?.identity;
  if (identity?.format !== 2 || identity.workingHash !== identity.originalHash ||
      !identity.databaseHash || !identity.runtimeKey || 'rzdb' in historyData.revisions[0])
    throw Error('missing revision metadata');
  btn('Back to the history').click();
  (await until(() => btn('Pin'), 'snapshot to pin')).click();
  (await until(() => btn('Unpin'), 'protected snapshot')).click();
  await until(() => !btn('Unpin'), 'remove pin');
  sel('[role="dialog"] button[aria-label="Close"]')?.click();
  if (sel('[role="dialog"]')) document.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true }));
  await until(() => !sel('[role="dialog"]'), 'history closed');
  await log('revision hashes and protection OK');
  const give = (input, file) => {
    const chosen = new DataTransfer();
    chosen.items.add(file);
    input.files = chosen.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const beside = (page = document) => page.querySelector('[aria-label="Files of this project"]')?.innerText ?? '';
  const sourceRow = (page = document) => [...page.querySelectorAll('[aria-label$=" records"] tbody tr')].find(el => el.textContent.includes('fixture.c:1'));
  const sourceShown = (page = document) => page.querySelector('[aria-label^="Details of "]')?.textContent.includes('static int inc');
  const attachSource = () => give(sel('[aria-label^="Source text of "]'),
    new File(['static int inc(int x){return x+1;} int main(void){return inc(2);}'], 'fixture.c'));
  await switchPanel('Explorer');
  await recordType('ixj');
  give(await until(() => sel('[aria-label="Debug file"]'), 'debug file input'), new File([await (await fetch('/tiny.debug')).blob()], 'tiny.debug'));
  await until(() => beside().includes('Verified GNU build ID'), 'attached debug file');
  await details(sourceRow);
  await until(() => sel('[aria-label^="Source text of "]'), 'source input');
  attachSource();
  await until(() => sourceShown() && beside().includes('2 files beside the program'), 'attached source');
  await log('debug file and source text OK');
  await command('Save project');
  const exported = await until(() => projectFiles.get(savedName + '.rzwebprj'), 'saved project download');
  const header = new Uint8Array(await exported.slice(0, 9).arrayBuffer());
  if (new TextDecoder().decode(header.slice(0, 8)) !== 'RZWEBPRJ' || header[8] !== 3) throw Error('bundle version');
  sel('[title="Back to home"]').click();
  const listed = () => document.querySelectorAll('[aria-label^="Organize "]').length;
  await projectChoice(savedName, 'Fork');
  await until(() => projectRow(savedName + ' (fork)'), 'fork');
  window.prompt = () => 'offline, sample';
  await projectChoice(savedName + ' (fork)', 'Edit tags');
  await until(() => document.body.innerText.includes('#offline'), 'tag');
  set(sel('[aria-label="Search projects"]'), 'offline');
  await until(() => listed() === 1, 'filter');
  await libraryChoice('Export matches');
  const zip = await until(() => downloads.get('rzweb-projects.zip'), 'export');
  if (!zip.startsWith('PK') || !zip.includes('projects.json')) throw Error('library ZIP');
  set(sel('[aria-label="Search projects"]'), savedName);
  await until(() => listed() === 2, 'reset filter');
  await projectChoice(savedName, 'Delete project');
  await until(() => !projectRow(savedName), 'delete source');
  savedProject(savedName + ' (fork)').click();
  await until(() => document.body.innerText.includes('entry0'), 'resume fork');
  await until(() => sel('[aria-label="Go to virtual address"]:enabled'), 'open fork');
  await until(async () => (await bookmarks()).some((row) => row.startsWith('entry ')), 'the bookmark of the fork', 10000);
  await log('saved projects, tags, filter, ZIP, deletion and fork resume OK');

  const exportedTables = {};
  for (const [title, command] of [['Imports','iij'], ['Exports','iEj'], ['Sections','iSj'], ['Strings','izzj']]) {
    await switchPanel(title);
    const table = await until(() => sel('table[aria-label="' + title + ' records"]'), title + ' rows');
    const section = table.closest('section');
    await choice(() => section.querySelector('[aria-label="Export ' + title + '"]:enabled'), 'Export ' + title + ' as JSON');
    const name = title.toLowerCase();
    const { rows: records } = JSON.parse(await until(() => downloads.get(name + '.json'), 'native ' + title));
    if (!records.length || !section.textContent.includes(command)) throw Error(title + ' source');
    exportedTables[command] = records;
    if (title === 'Imports' && records.some((row, i) => row.plt == null &&
        table.querySelector('tr[aria-rowindex="' + (i + 2) + '"] [aria-label^="PLT "]'))) throw Error('Missing PLT linked to an address');
    if (title === 'Sections') {
      if (table.querySelector('[aria-label*="0xffffffffffffffff"]')) throw Error('invalid link to sentinel');
      const sort = [...table.querySelectorAll('th')].find(th => th.textContent === 'Size');
      sort.querySelector('button').click();
      await until(() => sort.getAttribute('aria-sort') === 'ascending', 'sort sections');
      const filter = sel('[aria-label="Filter Sections"]');
      set(filter, '.text');
      await until(() => table.tBodies[0].rows.length === 1 && table.textContent.includes('.text'), 'filter sections');
      await rowChoice(() => table.tBodies[0].rows[0], 'Details');
      await until(() => section.querySelector('pre')?.textContent.includes('vaddr'), 'full section data');
      await choice(() => sel('[aria-label="Export Sections"]:enabled'), 'Export Sections as CSV');
      const csv = await until(() => downloads.get('sections.csv'), 'filtered CSV');
      if (csv.trim().split(/\r?\n/).length !== 2 || !csv.includes('".text"')) throw Error('CSV ignores filter');
    }
  }
  await log('native tables, PLT availability, section sorting and filtered export OK');
  await switchPanel('Flags');
  await until(() => sel('[aria-label="Flag space"]:not(:disabled)'), 'flag spaces');
  changeChoice(sel('[aria-label="Flag operation"]'), 'new-space');
  set(sel('[aria-label="Flag or space name"]'), 'notes');
  btn('Create').click();
  await until(() => sel('[aria-label="Flag space"]')?.value === 'notes' && !sel('[aria-label="Flag space"]').disabled, 'create space');
  set(sel('[aria-label="Flag or space name"]'), 'label_zero');
  set(sel('[aria-label="Flag address"]'), '0');
  btn('Create').click();
  await until(() => sel('table [aria-label="Address 0x0"]'), 'zero flag');
  changeChoice(sel('[aria-label="Flag operation"]'), 'alias');
  set(sel('[aria-label="Flag or space name"]'), 'next_label');
  set(await until(() => sel('[aria-label="Alias expression"]'), 'alias form'), 'label_zero+1');
  btn('Create').click();
  const flag = name => [...document.querySelectorAll('table[aria-label="Flags records"] tbody tr')].find(row => row.cells[1]?.textContent === name);
  const alias = await until(() => flag('next_label'), 'alias row');
  if (alias.querySelector('[aria-label^="Address "]')) throw Error('alias acquired spurious address');
  await rowChoice(() => alias, 'Remove flag next_label');
  await until(() => !flag('next_label'), 'remove alias');
  await rowChoice(() => flag('label_zero'), 'Remove flag label_zero');
  (await until(() => btn('Remove empty space'), 'remove flag')).click();
  await until(() => sel('[aria-label="Flag space"]')?.value === '*' && !sel('[aria-label="Flag space"] option[value="notes"]'), 'remove space');
  await log('scoped flags, aliases, zero and deletion OK');
  await switchPanel('Explorer');
  await recordType('ixj');
  await details(sourceRow);
  await until(sourceShown, 'source text of the fork');
  sel('[aria-label^="Remove "][aria-label$="fixture.c"]').click();
  await until(() => !sourceShown() && sel('[aria-label^="Source text of "]:not(:disabled)'), 'detached source');
  attachSource();
  await until(sourceShown, 'source attached again');
  await log('source lines and files of a fork OK');

  sel('[title="Back to home"]').click();
  const rawInput = await until(() => sel('[aria-label="File upload"]'), 'home for raw');
  const data = new DataTransfer();
  data.items.add(new File([Uint8Array.from({length:256}, (_, i) => i)], 'raw.bin'));
  rawInput.files = data.files;
  rawInput.dispatchEvent(new Event('change', { bubbles: true }));
  const profile = await until(() => sel('[aria-label="Target profile"]'), 'target profile');
  profile.value = [...profile.options].find(option => option.textContent.includes('arm, 32-bit')).value;
  profile.dispatchEvent(new Event('change', { bubbles: true }));
  set(await until(() => sel('[aria-label="Raw base address"]'), 'base address'), '0x4000');
  btn('Split mapping').click();
  set(await until(() => sel('[aria-label="Region 2 address"]'), 'second raw region'), '0x8000');
  const depth = [...document.querySelectorAll('select')].find(select => select.textContent.includes('Skip automatic'));
  depth.value = '0';
  depth.dispatchEvent(new Event('change', { bubbles: true }));
  (await until(() => btn('Open'), 'raw open')).click();
  await until(() => sel('[aria-label="Go to virtual address"]')?.placeholder === '0x4000', 'raw mapped address');
  await switchPanel('Disasm');
  await until(() => document.body.innerText.includes('movweq'), 'ARM instructions');
  await choice(() => sel('[aria-label="Second pane"]:enabled'), 'Hex');
  await until(() => btn('Code at 0x4000'), 'linked file offset');
  const go = sel('[aria-label="Go to virtual address"]');
  await goTo('0x8004');
  await until(() => btn('Code at 0x8004'), 'second region seek');
  await goTo('0x4004');
  await until(() => btn('Code at 0x4004'), 'hex follow');
  for (const [address, next] of [['0x4004', '0x4008'], ['0x8004', '0x4004']]) {
    if (go.placeholder !== address) {
      await goTo(address);
      await until(() => btn('Code at ' + address), 'hex follow ' + address);
    }
    btn('Pin cursor').click();
    await until(() => btn('Follow address'), 'pin');
    await goTo(next);
    await until(() => go.placeholder === next, 'independent address');
    if (!btn('Code at ' + address)) throw Error('lost pinned offset ' + address);
    btn('Code at ' + address).click();
    await until(() => go.placeholder === address, 'hex to code');
    btn('Follow address').click();
    await until(() => btn('Pin cursor'), 'unpin');
  }
  await goTo('0x4004');
  await until(() => btn('Code at 0x4004'), 'follow after unpin');
  sel('[aria-label="Close pane"]').click();
  await until(() => !sel('section[aria-label="Second pane"]'), 'single pane');
  await switchPanel('Hex');
  await byteCommand('Changes');
  const other = await until(
    () => sel('[aria-label="File differences"] optgroup option'),
    'saved comparison project',
  );
  const comparison = other.closest('select');
  comparison.value = other.value;
  comparison.dispatchEvent(new Event('change', { bubbles: true }));
  const status = () => sel('[aria-label="File differences"] [role="status"]')?.textContent;
  await until(() => parseInt(status(), 10) > 256, 'saved image comparison');
  comparison.value = '';
  comparison.dispatchEvent(new Event('change', { bubbles: true }));
  await until(() => status()?.startsWith('0 changed bytes'), 'original image comparison');
  sel('[title="Unlock editing"]').click();
  const byte = await until(() => sel('[aria-label="File bytes"][aria-readonly=false] [role=gridcell][id]'), 'editable byte');
  byte.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  if (byte.title !== 'Double-click to edit') throw Error('the hint for the mouse is missing');
  byte.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  const editor = await until(() => sel('[aria-label="Edit byte"]'), 'byte editor');
  set(editor, 'f7');
  editor.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
  await until(() => status()?.startsWith('1 changed bytes'), 'record edit');
  await byteCommand('Resize');
  const field = label => [...document.querySelectorAll('label')].find(el => el.textContent.startsWith(label))?.querySelector('input');
  set(await until(() => field('New size in bytes'), 'resize'), '272');
  set(await until(() => field('Fill byte'), 'fill'), 'ab');
  btn('Apply size').click();
  await until(() => status()?.startsWith('17 changed bytes') && document.body.innerText.includes('272 bytes'), 'grow file');
  sel('[title="Back to home"]').click();
  const saved = await until(() => savedProject('raw.bin'), 'saved raw');
  const storage = [...document.querySelectorAll('summary')].find(s => s.textContent === 'Project storage');
  storage.click();
  await until(() => document.body.innerText.includes('Original files'), 'storage report');
  saved.click();
  await until(() => sel('[aria-label="Go to virtual address"]'), 'reopen raw');
  await switchPanel('Hex');
  await byteCommand('Changes');
  await until(() => status()?.startsWith('17 changed bytes') && document.body.innerText.includes('272 bytes'), 'saved size');
  sel('[title="Unlock editing"]').click();
  await command('Undo byte edit');
  await until(() => status()?.startsWith('1 changed bytes') && document.body.innerText.includes('256 bytes'), 'undo resize');
  await command('Undo byte edit');
  await until(() => status()?.startsWith('0 changed bytes'), 'revert after reopen');
  await command('Redo byte edit');
  await until(() => status()?.startsWith('1 changed bytes'), 'replay after reopen');
  await command('Redo byte edit');
  await until(() => status()?.startsWith('17 changed bytes') && document.body.innerText.includes('272 bytes'), 'redo resize');
  if (document.body.innerText.includes('Offset outside the file.')) throw Error('undo of a resize leads out of the file');
  await log('resize and saved undo/redo OK');
  sel('[title="Back to home"]').click();
  await until(() => projectRow(savedName + ' (fork)'), 'library before recovery');
  const read = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const rows = await read(db.transaction('contexts').objectStore('contexts').getAll());
  const context = rows.find(row => row.name === savedName + ' (fork)');
  const original = await read(db.transaction('artifacts').objectStore('artifacts').get(context.artifactHash));
  const head = await read(db.transaction('revisions').objectStore('revisions').get(context.currentRevisionId));
  const legacy = await read(indexedDB.open('rzweb-analysis-cache'));
  const tx = legacy.transaction(['analyses', 'binaries'], 'readwrite');
  const hash = context.artifactHash;
  tx.objectStore('binaries').put({hash, data: original.data});
  tx.objectStore('analyses').put({
    hash, fileSize: original.data.length, fileName: 'legacy', projectData: head.rzdb,
    schemaVersion: 1, timestamp: 100, dataSize: original.data.length + head.rzdb.length,
  });
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  const summary = [...document.querySelectorAll('summary')].find(s => s.textContent === 'Project storage');
  if (!summary.parentElement.open) summary.click();
  else (await until(() => btn('Refresh storage'), 'refresh')).click();
  const name = await until(() => sel('[aria-label="Recovery name for legacy"]'), 'legacy cache candidate');
  set(name, 'Recovered sample');
  btn('Recover').click();
  const recovered = await until(() => savedProject('Recovered sample'), 'recovered project');
  if (!await read(legacy.transaction('analyses').objectStore('analyses').get(hash))) throw Error('lost original cache');
  legacy.close();
  recovered.click();
  await until(() => document.body.innerText.includes('entry0'), 'recovered function list');
  await log('legacy checkpoint recovery OK');
  sel('[title="Back to home"]').click();
  const highInput = await until(() => sel('[aria-label="File upload"]'), 'home for high');
  const highTransfer = new DataTransfer();
  highTransfer.items.add(new File([await (await fetch('/high.elf')).blob()], 'high.elf'));
  highInput.files = highTransfer.files;
  highInput.dispatchEvent(new Event('change', { bubbles: true }));
  await until(() => document.body.innerText.includes('0xffff800000001000'), 'high preview');
  changeChoice([...document.querySelectorAll('select')].find(select => select.textContent.includes('Skip automatic')), '1');
  (await until(() => btn('Analyze'), 'high open with basic analysis')).click();
  const highLocation = await until(() => sel('[aria-label="Go to virtual address"]:enabled'), 'high seek');
  await until(() => sel('[data-offset="18446603336221200384"]'), 'high listing');
  if (sel('[role=dialog]')) throw Error('a dialog covers the listing');
  await command('Inspect mapped bytes');
  const startHigh = await until(() => sel('[aria-label="Mapped virtual address"]'), 'mapped bytes');
  set(startHigh, '18446603336221200385');
  startHigh.form.requestSubmit();
  await until(() => sel('[aria-label="Mapped byte values"]')?.textContent.includes('ffff800000001001'), 'exact mapped bytes');
  window.prompt = () => 'wide';
  (await until(() => btn('Bookmark mapped address'), 'wide bookmark')).click();
  await until(() => btn('Remove bookmark'), 'stored exact address');
  (await until(() => btn('File offset 0x1001'), 'mapped offset')).click();
  await until(() => sel('[data-bytes]')?.textContent === '0x1001', 'physical cursor');
  if ((await bookmarks()).join() !== 'wide 0xffff800000001001') throw Error('bookmarks ' + await bookmarks());
  highLocation.click();
  (await until(() => offers().find((row) => row.textContent.startsWith('wide')), 'wide bookmark in the field')).click();
  await until(() => highLocation.placeholder === '0xffff800000001001', 'wide bookmark recall');
  if (sel('[role=dialog]')) throw Error('a dialog covers the bookmark');
  await log('64-bit mapped navigation and bookmarks OK');
  const highEntry = await until(() => sel('[data-function-address="0xffff800000001000"]'), 'high function');
  highEntry.querySelector('[aria-label^="Open function "]').click();
  await switchPanel('Disasm');
  const firstHigh = '18446603336221200384';
  const nextHigh = '18446603336221200385';
  const nextLine = await until(() => sel('[data-offset="' + nextHigh + '"]'), 'second high instruction');
  if (!nextLine.textContent.includes('0xffff800000001001') ||
      !sel('[data-offset="' + firstHigh + '"]').textContent.includes('0xffff800000001000')) {
    throw Error('high instruction rounding');
  }
  nextLine.click();
  await until(() => highLocation.placeholder === '0xffff800000001001' &&
    sel('[title="Remove bookmark"]'), 'second instruction bookmark');
  sel('[aria-label="Previous address"]').click();
  await until(() => highLocation.placeholder === '0xffff800000001000', 'wide back');
  sel('[aria-label="Next address"]').click();
  await until(() => highLocation.placeholder === '0xffff800000001001', 'wide forward');
  await switchPanel('Xrefs');
  await until(() => document.body.innerText.includes('instruction 0xffff800000001001'), 'wide references');
  changeChoice(sel('[aria-label="Reference scope"]'), 'function');
  await until(() => document.body.innerText.includes('function 0xffff800000001000'), 'wide function scope');
  await switchPanel('Graph');
  (await until(() => btn('List and paths'), 'wide blocks')).click();
  (await until(() => btn('0xffff800000001000'), 'wide block navigation')).click();
  await until(() => highLocation.placeholder === '0xffff800000001000', 'wide graph seek');
  await log('wide function, adjacent instructions, references, history and graph OK');
  sel('[title="Back to home"]').click();
  const wideRawInput = await until(() => sel('[aria-label="File upload"]'), 'home for wide raw');
  const wideRawTransfer = new DataTransfer();
  wideRawTransfer.items.add(new File([Uint8Array.from({ length: 256 }, (_, i) => i)], 'wide.bin'));
  wideRawInput.files = wideRawTransfer.files;
  wideRawInput.dispatchEvent(new Event('change', { bubbles: true }));
  const wideProfile = await until(() => sel('[aria-label="Target profile"]'), 'wide raw target');
  wideProfile.value = [...wideProfile.options].find(option => option.textContent.includes('x86, 64-bit')).value;
  wideProfile.dispatchEvent(new Event('change', { bubbles: true }));
  set(await until(() => sel('[aria-label="Raw base address"]'), 'wide base'), '0xffff800000001001');
  btn('Split mapping').click();
  set(await until(() => sel('[aria-label="Region 2 address"]'), 'wide second region'), '0xffff800000002001');
  const wideDepth = [...document.querySelectorAll('select')].find(s => s.textContent.includes('Skip automatic'));
  wideDepth.value = '0';
  wideDepth.dispatchEvent(new Event('change', { bubbles: true }));
  (await until(() => btn('Open'), 'wide raw open')).click();
  (await until(() => btn('New project'), 'independent interpretation of the same bytes')).click();
  await until(() => sel('[aria-label="Go to virtual address"]:enabled')?.placeholder === '0xffff800000001001', 'wide raw start');
  await command('Inspect mapped bytes');
  const wideRawAddr = await until(() => sel('[aria-label="Mapped virtual address"]'), 'wide mapping');
  set(wideRawAddr, '0xffff800000002002');
  wideRawAddr.form.requestSubmit();
  (await until(() => btn('File offset 0x81'), 'wide raw offset')).click();
  (await until(() => btn('Code at 0xffff800000002002'), 'wide raw reverse mapping')).click();
  await until(() => sel('[data-offset="' + BigInt('0xffff800000002002') + '"]')?.textContent.includes('0xffff800000002002'),
    'raw mapping to wide instruction');
  await command('Inspect mapped bytes');
  await until(() => sel('[aria-label="Mapped byte values"]')?.textContent.includes('ffff800000002002'), 'wide raw recall');
  await log('64-bit raw region navigation OK');
  btn('Close').click();
  await until(() => !sel('[aria-label="Mapped virtual address"]'), 'dismiss raw view');
  sel('[title="Back to home"]').click();
  await until(() => sel('[aria-label="File upload"]'), 'home for projects');
  const projectInput = sel('input[accept*=".rzwebprj"]');
  const chooseProject = (file) => {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    projectInput.files = transfer.files;
    projectInput.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const libraryKeys = async () => JSON.stringify(await Promise.all(
    ['artifacts', 'contexts', 'revisions', 'analysisIndex'].map(store => read(db.transaction(store).objectStore(store).getAllKeys()))));
  const beforeImport = await libraryKeys();
  // a well-formed v1 bundle with a database rizin cannot restore.
  const u32 = n => {
    const result = new Uint8Array(4);
    new DataView(result.buffer).setUint32(0, n, true);
    return result;
  };
  chooseProject(new File(['RZWEBPRJ', Uint8Array.of(1), u32(4), 'tiny', u32(sample.size), sample,
    u32(3), Uint8Array.of(1, 2, 3)], 'bad.rzwebprj'));
  await until(() => document.body.innerText.includes('Project restore failed'), 'invalid database diagnostic');
  if (beforeImport !== await libraryKeys()) throw Error('failed import published a context');
  let returned = exported;
  if (globalThis.exchangeToken) {
    const evidence = new TextEncoder().encode(JSON.stringify(exportedTables));
    const transfer = await fetch('/exchange', { method: 'POST', body: new Blob([u32(evidence.length), evidence, exported]),
      headers: { 'X-RzWeb-Test': globalThis.exchangeToken, 'Content-Type': 'application/octet-stream' } });
    if (!transfer.ok) throw Error('MCP exchange failed');
    returned = await transfer.blob();
  }
  chooseProject(new File([returned], 'tiny.rzwebprj'));
  await until(() => document.body.innerText.includes('entry0') && sel('[aria-label="Go to virtual address"]:enabled'), 'reopen exported project');
  const after = await read(db.transaction('contexts').objectStore('contexts').getAll());
  const imported = after.find(row => row.name === savedName && !JSON.parse(beforeImport)[1].includes(row.id));
  if (!imported || imported.artifactHash !== identity.workingHash) throw Error('imported artifact mismatch');
  if (imported.notes !== (globalThis.exchangeToken ? 'MCP · ' : '') + projectNotes) throw Error('imported notes: ' + imported.notes);
  const importedHead = await read(db.transaction('revisions').objectStore('revisions').get(imported.currentRevisionId));
  if (!importedHead || importedHead.identity?.workingHash !== identity.workingHash) throw Error('imported image mismatch');
  const importedLine = await chooseMain();
  const expectedNote = globalThis.exchangeToken ? 'MCP · ' + note : note;
  await until(() => importedLine()?.textContent.includes(expectedNote), 'imported comment');
  if (document.body.innerText.includes('The saved analysis is not complete')) throw Error('imported analysis is called incomplete');
  if (globalThis.exchangeToken) await log('browser to SDK to browser with native project verification OK');
  await log('rejected project left library intact and exported project reopened OK');
  await command('Settings');
  (await until(() => btn('Storage'), 'storage settings')).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
  const version = (await (await fetch(base + 'VERSION')).text()).trim();
  const terms = await until(() => sel(`a[href="${base}licenses.txt"]`) && [...document.querySelectorAll('a[href$=".txt"]')], 'licenses');
  const texts = await Promise.all(terms.map(async (link) => (await fetch(link.href)).text()));
  if (!texts[0].includes('react-dom ') || !texts[1]?.includes('rizin: COPYING')) throw Error('missing license texts');
  await log('license texts offline OK');
  await log('server online');
  (await until(() => btn('Remove offline files'), 'listed installation')).click();
  await until(() => btn('Install for offline use'), 'removed installation');
  // safari starts no worker for a page whose own worker was unregistered, until a reload.
  const engine = new Worker(new URL(workerUrl).pathname, { type: 'module' });
  await new Promise((resolve, reject) => {
    engine.onmessage = resolve;
    engine.onerror = () => reject(Error('no engine starts after the removal'));
    engine.postMessage({ control: 'init' });
  });
  engine.terminate();
  const later = document.createElement('iframe');
  later.src = base + 'index.html';
  document.body.append(later);
  await until(() => later.contentDocument?.querySelector('#root')?.childElementCount, 'later visit');
  later.remove();
  const releases = async () => (await caches.keys()).filter((k) => /^rzweb-offline-[a-f0-9]{64}/.test(k));
  if ((await caches.keys()).some(name => name.startsWith('rzweb-offline-'))) throw Error('removed offline files came back');
  btn('Install for offline use').click();
  await until(() => btn('Remove offline files') && document.body.innerText.includes(version), 'installed again', 300000);
  const [again] = await releases();
  if (again !== key || (await (await caches.open(again)).keys()).length !== urls.length) throw Error('incomplete installation');
  await log('cached again after the removal');
  const restart = document.createElement('iframe');
  restart.src = base;
  restart.style.cssText = 'position: fixed; inset: 0; width: 100%; height: 100%';
  document.body.append(restart);
  const cold = (s) => restart.contentDocument?.querySelector(s);
  await until(() => cold('[aria-label="File upload"]'), 'offline start after installing again');
  await log('removal lasts until the user installs again OK');
  (await until(() => savedProject(savedName + ' (fork)', restart.contentDocument), 'fork after the restart')).click();
  await until(() => cold('[aria-label="Go to virtual address"]:enabled'), 'fork without a network', 90000);
  await openView('Explorer', restart.contentDocument);
  await recordType('ixj', restart.contentDocument);
  const files = cold('[aria-label="Files of this project"] [aria-expanded=false]');
  if (files) files.click();
  await until(() => beside(restart.contentDocument).includes('2 files beside the program'), 'files after the restart');
  await details(() => sourceRow(restart.contentDocument));
  await until(() => sourceShown(restart.contentDocument), 'source text after the restart');
  await log('files of a project after an offline restart OK');
  await log('PASS raw target, linked panes, project comparison, storage and durable edits');
} catch (e) {
  await log('FAIL ' + e);
}
