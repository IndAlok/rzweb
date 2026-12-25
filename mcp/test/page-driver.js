// runs inside the pages of the hosted server in host-pages.test.mjs and uses them like a visitor.
const id = name => document.getElementById(name);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(probe, what) {
  for (const end = Date.now() + 60_000; Date.now() < end; await pause(20)) {
    const value = probe();
    if (value) return value;
  }
  throw new Error(`no ${what}. the page says: ${document.body.innerText}`);
}

const shown = node => node && node.getClientRects().length > 0;
const button = (name, root = document) => [...root.querySelectorAll('button')].find(node => shown(node) && (node.textContent.trim() === name || node.getAttribute('aria-label') === name));
async function press(name, root) {
  const node = await until(() => button(name, root), 'button ' + name);
  node.focus();
  node.click();
}
const said = () => id('said').textContent;
const tell = (words, limit) => until(() => said().includes(words) && said(), words, limit);
const labelled = text => [...document.querySelectorAll('label')].find(node => shown(node) && node.textContent.trim().startsWith(text));
const tick = async text => (await until(() => labelled(text), 'box ' + text)).querySelector('input').click();

function type(name, value) {
  id(name).value = value;
  id(name).dispatchEvent(new Event('input', { bubbles: true }));
}

function choose(name, files) {
  const data = new DataTransfer();
  for (const [file, size] of files) data.items.add(new File([new Uint8Array(size).fill(65)], file));
  id(name).files = data.files;
  id(name).dispatchEvent(new Event('change', { bubbles: true }));
}

const steps = {
  async newKey() {
    const facts = { app: id('name').textContent, site: id('site').textContent, local: shown(id('local')), ticked: [id('write').checked, id('commands').checked] };
    await press('Connect');
    await tell('Enter the key of your account');
    if (document.activeElement !== id('key')) throw new Error('the field has no focus');
    type('key', 'rzw_nonsense');
    await press('Connect');
    await tell('This is not a key');
    if (id('key').type !== 'password') throw new Error('the key is shown');
    await press('Make a new key');
    const key = id('key').value;
    if (id('key').type !== 'text' || !shown(id('made'))) throw new Error('the new key is not shown');
    await press('Connect');
    await tell('Save the key first');
    await tick('I have saved the key');
    await press('Connect');
    return { ...facts, key };
  },
  async signIn({ key, boxes = [], cancel }) {
    if (cancel) return press('Cancel');
    type('key', key);
    await press('Show');
    if (id('key').type !== 'text') throw new Error('the key is hidden');
    await press('Hide');
    for (const box of boxes) await tick(box);
    await press('Connect');
  },
  async unreadable() {
    const text = await tell('could not be read');
    return { text, connect: Boolean(button('Connect')) };
  },
  async upload({ wrong, key, files, large, stop, slow }) {
    const asked = shown(id('who'));
    if (wrong) {
      type('key', wrong);
      await press('Go on');
      await tell('another account');
    }
    if (key) {
      type('key', key);
      await press('Go on');
    }
    await until(() => shown(id('choose')), 'field for the file');
    if (large) {
      choose('file', [large]);
      await tell('This server takes up to');
    }
    if (stop) {
      choose('file', [stop]);
      await press('Stop');
      await tell('Stopped.');
    }
    // a slow connection: the browser tells many times a second how far it is.
    const heard = [];
    if (slow) {
      const { send } = XMLHttpRequest.prototype;
      XMLHttpRequest.prototype.send = function (body) {
        for (let at = 1; at <= 200; at++) this.upload.dispatchEvent(new ProgressEvent('progress', { lengthComputable: true, loaded: body.size * at / 200, total: body.size }));
        heard.push(id('sent').textContent);
        send.call(this, body);
      };
      new MutationObserver(rows => { for (const row of rows) for (const node of row.addedNodes) heard.push(node.textContent); }).observe(id('said'), { childList: true });
    }
    choose('file', files);
    return { asked, text: await tell('is there'), heard };
  },
  async account({ key, files }) {
    type('key', key);
    await press('Open');
    await until(() => shown(id('all')), 'account');
    if (document.activeElement !== id('room')) throw new Error('the keyboard is not in the account');
    const facts = () => ({
      files: [...document.querySelectorAll('#files th')].map(node => node.textContent),
      apps: [...document.querySelectorAll('#apps strong')].map(node => node.textContent), room: id('room').textContent,
    });
    const before = facts();
    choose('file', files);
    await tell('Sent.');
    await until(() => facts().files.length === before.files.length + 2, 'two more files');
    await press('Delete one');
    await tell('one is deleted.');
    if (!document.activeElement.matches('#files tr')) throw new Error('the keyboard has left the files');
    const broken = [...document.querySelectorAll('#files td:nth-child(3)')].filter(cell => {
      const text = document.createRange();
      text.selectNodeContents(cell);
      return text.getClientRects().length > 1;
    }).length;
    const own = id('own').querySelectorAll('input');
    own[0].click();
    await tell('Saved.');
    const [first] = before.apps;
    if (first) {
      await press('Disconnect ' + first);
      await tell(first + ' is disconnected.');
      if (!document.activeElement.matches('#apps li')) throw new Error('the keyboard has left the apps');
    }
    return { before, after: facts(), broken, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  },
  async everything({ key }) {
    type('key', key);
    await press('Open');
    await press('Delete everything');
    await until(() => shown(id('sure')), 'question');
    await press('Keep it');
    if (shown(id('sure'))) throw new Error('the question stays');
    await press('Delete everything');
    await press('Yes, delete it');
    await tell('Everything is deleted.');
    return { account: shown(id('all')), form: shown(id('who')), question: !id('sure').hidden };
  },
};

const problems = [];
addEventListener('error', event => problems.push(String(event.message)));
addEventListener('unhandledrejection', event => problems.push(String(event.reason)));
addEventListener('securitypolicyviolation', event => problems.push(`${event.violatedDirective} blocked ${event.blockedURI}`));

const kept = sessionStorage.getItem('step');
if (kept) {
  sessionStorage.removeItem('step');
  const { number, step, args } = JSON.parse(kept);
  const answer = await steps[step](args).then(value => ({ value }), error => ({ error: String(error.stack || error) }));
  await fetch('/suite/result', { method: 'POST', keepalive: true, body: JSON.stringify({ number, problems, ...answer }) }).catch(() => {});
}
const { url, ...next } = await (await fetch('/suite/next' + new URL(import.meta.url).search)).json();
sessionStorage.setItem('step', JSON.stringify(next));
location.assign(url);
