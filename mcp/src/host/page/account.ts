import { ask, dayText, keyForm, make, part, run, say, sizeText } from './kit.js';

// everything that the server has of one account. the key stays in the memory of this page.
interface App {
  id: string;
  name: string;
  site: string;
  used: number;
  write: boolean;
  commands: boolean;
}
interface Account {
  write: boolean;
  commands: boolean;
  apps: App[];
  used: number;
  limit: number;
  kept_until?: string;
}
interface Files {
  files: { name: string; size: number; changed: number }[];
  damaged: number;
}

let key = '';

const button = (text: string, label: string, task: () => Promise<unknown>) => {
  const element = make('button', { type: 'button' }, text);
  element.setAttribute('aria-label', label);
  element.onclick = () => run(element, task);
  return element;
};

// the rows are made anew. a keyboard that was in one goes on in the row that took its place.
function fill(list: HTMLElement, rows: HTMLElement[]) {
  const at = Array.from(list.children).findIndex(row => row.contains(document.activeElement));
  for (const row of rows) row.tabIndex = -1;
  list.replaceChildren(...rows);
  if (at >= 0) (rows[Math.min(at, rows.length - 1)] ?? part('room')).focus();
}

async function load(): Promise<void> {
  const [account, { files, damaged }] = await Promise.all([ask<Account>('/account', { key }), ask<Files>('/files', { key })]);
  part('who').hidden = true;
  part('all').hidden = false;
  part('room').textContent = `${sizeText(account.used)} of ${sizeText(account.limit)} used.`
    + (account.kept_until ? ` Everything is deleted on ${dayText(account.kept_until)} unless you or an app use the account before.` : ' Nothing is stored yet.');
  part('damaged').hidden = !damaged;
  fill(part('files'), files.map(({ name, size, changed }) => make('tr', {},
    make('th', { scope: 'row' }, name), make('td', { className: 'number' }, sizeText(size)), make('td', {}, dayText(changed)),
    make('td', { className: 'actions' }, button('Download', 'Download ' + name, () => download(name)),
      button('Delete', 'Delete ' + name, async () => {
        await ask('/files/' + encodeURIComponent(name), { key, method: 'DELETE' });
        await load();
        say(name + ' is deleted.');
      })))));
  part('no-files').hidden = files.length > 0;
  part('file-table').hidden = !files.length;
  rights(part('own'), account, '/account', 'the key');
  fill(part('apps'), account.apps.map(app => {
    const title = app.name || 'An app without a name';
    const row = make('li', {}, make('p', {}, make('strong', {}, title), ` ${app.site}, last signed in ${dayText(app.used)}`));
    const boxes = make('div', { className: 'boxes' });
    rights(boxes, app, '/account/apps/' + app.id, title);
    row.append(boxes, button('Disconnect', 'Disconnect ' + title, async () => {
      await ask('/account/apps/' + app.id, { key, method: 'DELETE' });
      await load();
      say(title + ' is disconnected.');
    }));
    return row;
  }));
  part('no-apps').hidden = account.apps.length > 0;
}

// two boxes that are stored as soon as they change.
function rights(place: HTMLElement, now: { write: boolean; commands: boolean }, path: string, who: string) {
  const box = (name: 'write' | 'commands', text: string) => {
    const field = make('input', { type: 'checkbox', checked: now[name] });
    field.setAttribute('aria-label', `${text} with ${who}`);
    field.onchange = async () => {
      const value = { write: now.write, commands: now.commands, [name]: field.checked };
      try {
        await ask(path, { key, method: 'PATCH', body: JSON.stringify(value) });
        now[name] = field.checked;
        say('Saved.');
      } catch (error) {
        field.checked = now[name];
        say((error as Error).message, true);
      }
    };
    return make('label', { className: 'box' }, field, text);
  };
  place.replaceChildren(box('write', 'Change projects'), box('commands', 'Run Rizin commands'));
}

async function download(name: string) {
  const { link } = await ask<{ link: string }>('/files/' + encodeURIComponent(name), { key, method: 'POST' });
  make('a', { href: link, download: name }).click();
}

keyForm(async given => {
  key = given;
  await load();
  say('');
  part('room').focus();
});

part<HTMLInputElement>('file').onchange = async event => {
  const field = event.currentTarget as HTMLInputElement;
  try {
    for (const file of Array.from(field.files || [])) {
      say(`Sending ${file.name}, ${sizeText(file.size)}.`);
      await ask('/files/' + encodeURIComponent(file.name), { key, method: 'PUT', body: file });
    }
    say('Sent.');
  } catch (error) {
    say((error as Error).message, true);
  }
  field.value = '';
  await load().catch(() => {});
};

const sure = part('sure');
part('delete').onclick = () => {
  sure.hidden = false;
  part('keep-all').focus();
};
part('keep-all').onclick = () => {
  sure.hidden = true;
  part('delete').focus();
};
part('delete-all').onclick = event => run(event.currentTarget as HTMLButtonElement, async () => {
  await ask('/account', { key, method: 'DELETE' });
  key = '';
  part('all').hidden = sure.hidden = true;
  part('who').hidden = false;
  part('key').focus();
  say('Everything is deleted. The key opens an empty account if you use it again.');
});
