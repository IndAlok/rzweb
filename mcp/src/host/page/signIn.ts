import { ask, facts, keyForm, part, run, say } from './kit.js';

// connects an app to an account. the key goes to this server only, the app gets a token of its own.
interface Facts {
  // the address of the description of the app, when that is its name.
  document?: string;
}

const checked = (id: string) => part<HTMLInputElement>(id).checked;
const { document: address } = facts<Facts>();
let description: unknown;

async function answer(fields: object) {
  const { location: next } = await ask<{ location: string }>(location.href, { method: 'POST', body: JSON.stringify({ ...fields, document: description }) });
  location.assign(next);
}

async function describe(url: string) {
  // the server opens no foreign address, so the browser reads what the app says about itself.
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', headers: { accept: 'application/json' } });
  const text = await response.text();
  if (response.status !== 200 || text.length > 5120) throw new Error();
  description = JSON.parse(text);
  const { name, site, local } = await ask<{ name: string; site: string; local: boolean }>(location.href, { method: 'POST', body: JSON.stringify({ describe: true, document: description }) });
  part('name').textContent = name || 'no name';
  part('site').textContent = site;
  part('local').hidden = !local;
}

keyForm(key => answer({ key, write: checked('write'), commands: checked('commands') }));
part('refuse').onclick = event => run(event.currentTarget as HTMLButtonElement, () => answer({ refuse: true }));

if (address) {
  part('go').hidden = true;
  describe(address).then(() => { part('go').hidden = false; }, error => {
    say(`${error.message ? error.message + ' ' : ''}What this app says about itself could not be read. Connect it with the key in a header instead, the start page says how.`, true);
  });
}
