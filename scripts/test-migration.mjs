// the runner prepends build, step and saved.
import { answerQuestions, command, openView, projectChoice, projectRow } from '/suite/frame-kit.mjs';

const log = text => fetch('/log?' + encodeURIComponent(text));
const select = query => document.querySelector(query);
const shown = () => document.body.innerText;
const buttons = () => [...document.querySelectorAll('button')].filter(item => !item.matches(':disabled, [aria-disabled=true]') && item.getClientRects().length);
const button = name => buttons().find(item => (item.textContent.trim() || item.getAttribute('aria-label')) === name || item.title === name);
const check = (value, message) => { if (!value) throw new Error(message); };

async function until(probe, title, limit = 60000) {
  const deadline = performance.now() + limit;
  do {
    const value = await probe();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (performance.now() < deadline);
  throw new Error(title + ' timeout: ' + (shown().slice(-500) || document.documentElement.outerHTML.slice(0, 900)));
}

const post = (path, body) => fetch(path, { method: 'POST', body });
const press = async (name, step = name) => (await until(() => button(name), step)).click();
// the published build has a button per command.
const choose = name => select('[role=menubar]') ? command(name) : press(name);
answerQuestions();

async function give(query, name) {
  const files = new DataTransfer();
  files.items.add(new File([await (await fetch('/fixture/' + name)).blob()], name));
  const input = await until(() => select(query), 'input for ' + name);
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
async function attach(name) {
  await give('[aria-label="File upload"]', name);
  await press('Analyze', 'analyze ' + name);
}
const openFile = name => give('input[accept*=".rzwebprj"]', name);

const files = new Map();
HTMLAnchorElement.prototype.click = async function () {
  files.set(this.download, await (await fetch(this.href)).blob());
};
const download = name => until(() => files.get(name), 'the file ' + name);

// one member of a zip stored without compression.
async function member(zip, suffix) {
  const data = await zip.arrayBuffer();
  const view = new DataView(data);
  for (let at = 0; view.getUint32(at, true) === 0x04034b50;) {
    const [size, name, extra] = [view.getUint32(at + 18, true), view.getUint16(at + 26, true), view.getUint16(at + 28, true)];
    const start = at + 30 + name + extra;
    if (new TextDecoder().decode(data.slice(at + 30, at + 30 + name)).endsWith(suffix)) return data.slice(start, start + size);
    at = start + size;
  }
  throw new Error('no ' + suffix + ' in the zip');
}

async function openProject(name) {
  (await until(() => buttons().find(item => item.textContent.trim().startsWith(name)), 'project ' + name)).click();
}

async function terminal(...commands) {
  const opened = () => select('[aria-label="Go to virtual address"]:enabled') && select('[role=menubar]') || button('Snapshot this context');
  if ((await until(opened, 'open session')).role === 'menubar') button('Show terminal drawer')?.click();
  const input = await until(() => select('.xterm-helper-textarea'), 'terminal');
  for (const command of commands) {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', command);
    input.dispatchEvent(new ClipboardEvent('paste', {
      clipboardData, bubbles: true, cancelable: true, dataType: 'text/plain', data: command,
    }));
    await new Promise(resolve => setTimeout(resolve, 200));
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    Object.defineProperty(enter, 'keyCode', { value: 13 });
    input.dispatchEvent(enter);
    await new Promise(resolve => setTimeout(resolve, 600));
  }
}

// each build has its own database. opening without a version never upgrades it.
async function stored(name = build === 'current' ? 'rzweb-projects' : 'rzweb-contexts') {
  const request = indexedDB.open(name);
  const db = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const all = name => new Promise((resolve, reject) => {
    const rows = db.transaction(name).objectStore(name).getAll();
    rows.onsuccess = () => resolve(rows.result);
    rows.onerror = () => reject(rows.error);
  });
  const hash = async data => [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('');
  try {
    const [contexts, revisions, artifacts] = await Promise.all(['contexts', 'revisions', 'artifacts'].map(all));
    const index = db.objectStoreNames.contains('analysisIndex') ? await all('analysisIndex') : [];
    return {
      version: db.version,
      histories: index.filter(row => row.history).map(row => [row.contextId, row.history.map(({ id }) => id)]),
      contexts: contexts.map(({ id, name, artifactHash, currentRevisionId, createdAt }) =>
        ({ id, name, artifactHash, currentRevisionId, createdAt })).sort((a, b) => a.id < b.id ? -1 : 1),
      revisions: (await Promise.all(revisions.map(async ({ id, contextId, reason, createdAt, rzdb }) =>
        ({ id, contextId, reason, createdAt, hash: await hash(rzdb), text: new TextDecoder().decode(rzdb) }))))
        .sort((a, b) => a.id < b.id ? -1 : 1),
      artifacts: (await Promise.all(artifacts.map(async item => ({ hash: item.hash, real: await hash(item.data) }))))
        .sort((a, b) => a.hash < b.hash ? -1 : 1),
    };
  } finally {
    db.close();
  }
}

const head = (data, name) => {
  const context = data.contexts.find(item => item.name === name);
  return data.revisions.find(item => item.id === context?.currentRevisionId);
};
const current = (data, name) => head(data, name)?.text ?? '';
const brief = data => JSON.stringify({ ...data, revisions: data.revisions.map(({ text: _, ...rest }) => rest) });
const keep = data => post('/saved', brief(data));

async function next(query, data) {
  if (data) await keep(data);
  await log('step ' + step + ' done');
  await post('/next?build=' + query);
  location.replace('/');
}
// the runner kills the browser in this step and goes on with the next.
const killed = () => new Promise((_, reject) => setTimeout(() =>
  reject(new Error('the write to be cut never came. ' + document.body.innerText.slice(-500) +
    [...document.querySelectorAll('.xterm-rows > div')].map(row => row.textContent.trim()).filter(Boolean).join('\n').slice(-600))), 120000));

// the published page can show its terminal before it reads input.
async function edit(name, commands, ...words) {
  for (let tries = 1; ; tries++) {
    await terminal(...commands);
    await choose(select('[role=menubar]') ? 'Snapshot this project' : 'Snapshot this context');
    try {
      return await until(async () => {
        const data = await stored();
        return words.every(text => current(data, name).includes(text)) && data;
      }, 'saving ' + name, 15000);
    } catch (error) {
      if (tries < 4) continue;
      const data = await stored();
      throw new Error(error.message + ' without ' + words.filter(text => !current(data, name).includes(text)).join(', ') + ' in ' + data.contexts.map(item => item.name).join(', '));
    }
  }
}

const work = {
  commands: ['afs int kept_name(int one, char *two, long three) @ main', 'ecHi red @ main', 'td "struct later_t { int first; char second; };"', 'wx 5a @ section..rodata'],
  answers: [['afs @ main', /^int kept_name\(int one.*char \*two.*long three/m], ['p8 1 @ section..rodata', /^5a$/m], ['tsc later_t', /char second/], ['ecHj', /"color"/]],
};
// the terminal is read from the page, which needs the renderer without webgl.
if (build === 'current') {
  const { getContext } = HTMLCanvasElement.prototype;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    return kind === 'webgl2' ? null : getContext.call(this, kind, ...rest);
  };
}
const screen = () => [...document.querySelectorAll('.xterm-rows > div')].map(row => row.textContent.replaceAll('\u00a0', ' ').trim()).join('\n');
async function sees(...answers) {
  for (const [command, answer] of answers) {
    await terminal('clear', command);
    await until(() => answer.test(screen()), 'the answer to ' + command).catch(error => {
      throw new Error(error.message + '\nthe terminal shows:\n' + screen());
    });
  }
}

async function openFunction(name) {
  const row = await until(() => select('[data-function-name="' + name + '"]'), 'function ' + name);
  row.querySelector('button').click();
  await openView('Disasm');
}

function unchanged(data) {
  check(data.version === 1, 'database version ' + data.version);
  for (const item of saved.contexts) {
    const now = data.contexts.find(({ id }) => id === item.id);
    check(now?.name === item.name && now.artifactHash === item.artifactHash && now.createdAt === item.createdAt,
      'project changed: ' + item.name);
  }
  for (const item of saved.revisions) {
    check(data.revisions.some(({ id, hash }) => id === item.id && hash === item.hash), 'revision changed: ' + item.id);
  }
  check(saved.artifacts.every(({ hash }) => data.artifacts.some(item => item.hash === hash)) &&
    data.artifacts.every(item => item.real === item.hash), 'original file changed');
}

const kept = async name => {
  await until(() => select('[data-function-name="kept_name"]'), 'functions of ' + name);
  await openFunction('kept_name');
  await until(() => shown().includes('kept note'), 'comment in ' + name);
};
async function home(name) {
  if (!select('[aria-label="File upload"]')) await press('Back to home');
  return until(() => projectRow(name), name + ' in the library');
}
async function restore(text, row) {
  await choose('Project history');
  const article = await until(() => [...document.querySelectorAll('[role=dialog] article')].find(row), text);
  [...article.querySelectorAll('button')].find(item => item.textContent === 'Restore').click();
  await until(() => document.querySelector('[role=dialog] article')?.innerText.includes('Restored'), 'restored ' + text);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await until(() => !select('[role=dialog]'), 'closed history');
}

async function section(name) {
  const summary = title => [...document.querySelectorAll('summary')].find(({ textContent }) => textContent === title);
  (await until(() => summary('Project storage'), 'project storage')).click();
  if (name) (await until(() => summary(name), name)).click();
}
async function remove(name) {
  const count = (await stored()).contexts.length;
  await home(name);
  await projectChoice(name, 'Delete project');
  await until(async () => (await stored()).contexts.length < count, 'deleted ' + name);
}

const loseEdit = async () => {
  await openProject('tiny');
  await terminal('CC lost note @ sym.inc');
  await killed();
};
const compare = following => async () => {
  check(brief(await stored()) === JSON.stringify(saved), 'a save that was cut changed the library');
  await openProject('tiny');
  await kept('tiny');
  await next(following);
};

const steps = [
  async () => {
    await attach('tiny');
    await until(() => shown().includes('sym.inc') || shown().includes('main'), 'functions');
    const data = await edit('tiny', ['afn kept_name @ main', 'CC kept note @ main', 'f kept.flag 4 @ main+4'],
      'kept_name', 'kept note', 'kept.flag');
    await log('published build saved ' + data.revisions.length + ' revisions, database version ' + data.version);
    await next('released', data);
  },
  async () => {
    await attach('raw.bin');
    const data = await edit('raw.bin', ['CC raw note @ 0x20', 'f raw.flag 1 @ 0x21'], 'raw note', 'raw.flag');
    check(data.contexts.length === 2 && current(data, 'tiny').includes('kept_name'), 'first project missing');
    await next('current&cut=upgrade&window=1', data);
  },
  killed,
  async () => {
    const old = await until(() => globalThis.oldWindow, 'the older window');
    check(old.version === 1, 'the killed upgrade left version ' + old.version);
    await openProject('tiny');
    await kept('tiny');
    unchanged(await stored());
    unchanged(await stored('rzweb-contexts'));
    old.close();
    // firefox keeps a left page and its engine alive, which would hold the database being deleted.
    await home('tiny');
    await next('current&cut=earlier&erase=rzweb-projects');
  },
  killed,
  async () => {
    await openProject('raw.bin');
    await openView('Disasm');
    await until(() => shown().includes('raw note'), 'raw comment');
    const data = await stored();
    unchanged(data);
    check(current(data, 'raw.bin').includes('raw.flag'), 'raw flag missing');
    await home('raw.bin');
    await attach('newer');
    await until(async () => current(await stored(), 'newer').includes('main'), 'the saved analysis of newer');
    await next('released');
  },
  async () => {
    await until(() => button('Open Project') || buttons().some(item => item.textContent.trim().startsWith('tiny')), 'the library of the published build');
    unchanged(await stored());
    check(!shown().includes('newer'), 'the published build shows a project of the current one');
    await openProject('tiny');
    await until(() => shown().includes('kept_name'), 'functions in the published build');
    await edit('tiny', ['CC back note @ main+4'], 'kept_name', 'kept note', 'back note');
    await next('released', await stored());
  },
  async () => {
    await attach('older');
    await until(() => shown().includes('main'), 'functions of older');
    const data = await edit('older', ['CC older note @ main'], 'older note');
    unchanged(data);
    await next('current', data);
  },
  async () => {
    window.confirm = () => true;
    await openProject('older');
    await until(() => select('[data-function-name$=main]'), 'functions of older');
    const taken = await stored();
    unchanged(taken);
    check(taken.contexts.length === 4 && current(taken, 'older').includes('older note') && current(taken, 'newer').includes('main') &&
      current(taken, 'tiny').includes('back note'), 'not everything came over: ' + taken.contexts.map(({ name }) => name));
    await remove('older');
    await remove('newer');
    check((await stored('rzweb-contexts')).contexts.length === 2, 'the removed project stays in the database of the published build');
    await openProject('tiny');
    await until(() => select('[data-function-name="kept_name"]'), 'function list');
    await terminal('aaa');
    const data = await edit('tiny', ['f checked.flag 1 @ main+8'], 'checked.flag');
    check(current(data, 'tiny').includes('"name":"kept_name"'), 'another analysis renamed the function');
    await next('current', data);
  },
  async () => {
    window.confirm = () => true;
    await openProject('tiny');
    await kept('tiny');
    const last = new Date(head(await stored(), 'tiny').createdAt).toISOString();
    await restore('the initial project', item => item.innerText.startsWith('Initial project'));
    await until(() => !select('[data-function-name="kept_name"]'), 'functions before the edits');
    check(!current(await stored(), 'tiny').includes('kept note'), 'the restored project still has the comment');
    // the page also autosaves, so the last edit is not always in a snapshot.
    await restore('the last save', item => item.querySelector('time').dateTime === last);
    await kept('the restored project');
    check(current(await stored(), 'tiny').includes('checked.flag'), 'the last save came back without the last edit');

    await choose('Save project');
    await post('/keep?tiny.rzwebprj', await download('tiny.rzwebprj'));
    await home('tiny');
    await projectChoice('tiny', 'Fork');
    await until(() => projectRow('tiny (fork)'), 'fork');
    await openProject('tiny (fork)');
    await kept('the fork');
    await home('tiny');
    await openFile('tiny.rzwebprj');
    await press('Keep both');
    await kept('the imported file');
    check((await stored()).contexts.length === 4, 'a project is missing');
    // the import is the newest of the two with this name.
    await remove('tiny');
    await remove('tiny (fork)');
    const data = await stored();
    unchanged(data);
    check(data.contexts.length === 2 && data.artifacts.length === saved.artifacts.length &&
      data.revisions.every(({ contextId }) => data.contexts.some(({ id }) => id === contextId)), 'the deleted projects left something');
    await next('current&cut=revisions', data);
  },
  loseEdit,
  compare('current&cut=contexts'),
  loseEdit,
  compare('current&cut=analysisIndex'),
  loseEdit,
  compare('current&cut=confirmed'),
  async () => {
    await openProject('tiny');
    await keep(await edit('tiny', ['CC last note @ sym.inc'], 'last note'));
    await fetch('/writing?confirmed');
  },
  compare('current&cut=analysis'),
  async () => {
    await attach('other');
    await killed();
  },
  async () => {
    window.confirm = () => true;
    const { innerText } = await until(() => projectRow('other'), 'the interrupted project');
    check(innerText.includes('Analysis ended unexpectedly during aa.'), 'the interrupted project says ' + innerText);
    await openProject('other');
    await until(() => shown().includes('Analysis ended unexpectedly during aa.'), 'the interrupted analysis');
    check(!select('[data-function-name]'), 'the analysis began by itself');
    await press('Continue analysis');
    await until(() => select('[data-function-name]'), 'functions of other');
    await until(async () => current(await stored(), 'other').includes('main'), 'the saved analysis');
    await remove('other');
    const data = await stored();
    check(brief(data) === JSON.stringify(saved), 'the interrupted project left something');
    await openProject('tiny');
    await (await until(() => select('[title="Unlock editing"]:enabled'), 'edit lock')).click();
    await until(() => select('[title="Lock editing"]'), 'unlocked editing');
    await edit('tiny', work.commands, 'long,three', 'struct.later_t', '"type":"H"');
    await sees(...work.answers);
    await home('tiny');
    await section('Go back to an earlier RzWeb');
    check(!/clear the site data/i.test(shown()), 'the data may be cleared before anything was exported');
    await press('Export library as v1');
    await until(() => /was read back and holds 2 projects/.test(shown()), 'the export that was read back');
    check(/open each file\s+there and compare/.test(shown()), 'nothing asks to compare the files');
    await post('/keep?tiny.v1.rzwebprj', await member(await download('rzweb-projects-v1.zip'), '-tiny.rzwebprj'));
    await next('current&erase=rzweb-contexts&erase=rzweb-projects');
  },
  async () => {
    await section();
    const box = await until(() => select('[aria-label="Recovery name for tiny"]'), 'the older cache');
    check(!select('[aria-label="Search projects"]'), 'saved projects are left');
    [...box.form.querySelectorAll('button')].find(item => item.textContent === 'Recover').click();
    await openProject('tiny (recovered)');
    await kept('the recovered project');
    await next('released&erase=rzweb-contexts&erase=rzweb-analysis-cache&erase=rzweb-projects');
  },
  async () => {
    await openFile('tiny.v1.rzwebprj');
    await until(() => shown().includes('kept_name'), 'functions in the published build');
    // its terminal is a canvas, so a comment reports the byte.
    await edit('tiny', ['f later.flag 1 @ main+12', 'CC byte `p8 1 @ section..rodata` @ main+12'], 'kept_name', 'kept note', 'kept.flag', 'checked.flag',
      'last note', 'later.flag', 'byte 5a', 'struct.later_t.second=char', '"type":"H"');
    await next('current', await stored());
  },
  async () => {
    await openProject('tiny');
    await kept('tiny');
    const data = await stored();
    unchanged(data);
    for (const text of ['later.flag', 'last note', 'checked.flag', 'struct.later_t']) check(current(data, 'tiny').includes(text), text + ' did not come back');
    await sees(...work.answers);
  },
];

try {
  await steps[step]();
  if (step === steps.length - 1) await log('PASS upgrade, way back, return, interrupted writes and the export for the published build');
} catch (error) {
  await log('FAIL step ' + step + ' in the ' + build + ' build: ' + error.message);
}
