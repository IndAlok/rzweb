// ai clients that work on the tabs of the page, over the real server and the client of the sdk.
// build mcp first, then run it with RZWEB_LINK=1 RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-link.mjs npm run test:offline
import { active, add, address, all, analyzed, button, check, engines, entered, expect, find, functions, launch, named, page, question, run, runCommand, says, tab, type, until, workers } from '/suite/page-kit.mjs';

async function order(name, rest) {
  const { value, problem } = await (await fetch('http://127.0.0.1:8791/', { method: 'POST', body: JSON.stringify({ order: name, ...rest }) })).json();
  if (problem) throw new Error(name + ': ' + problem);
  return value;
}
const call = (client, name, args) => order('call', { client, name, args });
const read = answer => JSON.parse(answer.content[0].text);
const linkOf = answer => /http\S+#link=near\.\S+/.exec(read(answer).message)?.[0];
const invite = async client => linkOf(await call(client, 'binary_info')) ?? expect(false, 'no link for ' + client);
const dialog = () => find('[role=dialog]');
const pressed = async (name, root = () => document) => (await until(() => { const found = root() && button(name, root()); return found && !found.disabled && found; }, 'button ' + name)).click();
const status = () => find('[aria-label=Status]').textContent;
const asks = name => until(() => find(`[data-asks=${name}]`), 'the question about ' + name);
const answered = (name, words) => asks(name).then(node => pressed(words, () => node));

async function paste(client, name) {
  const link = await invite(client);
  await runCommand('Link an AI client');
  type(await until(() => [...dialog()?.querySelectorAll('input:not([readonly])') ?? []][0], 'the field for the link'), link);
  await pressed('Continue', dialog);
  await until(() => dialog()?.querySelector('h2')?.textContent === `Let an AI client work on ${name}?`, 'the question about the link');
  await pressed('Link', dialog);
  await until(() => status().includes(client), 'the client in the status line').catch(error => { throw new Error(error.message + ': ' + dialog()?.textContent); });
  return link;
}

check('a link that is opened on the start page waits for a file, and its secret leaves the address', async () => {
  await order('start', { client: 'First client' });
  location.hash = new URL(await invite('First client')).hash;
  await until(() => says('An AI client wants to work on a file.'), 'the note on the start page');
  expect(!location.href.includes('link='), 'the secret stands in the address');
  await launch('linked');
  await until(() => dialog()?.querySelector('h2')?.textContent === 'Let an AI client work on linked?', 'the question about the link');
  expect(!status().includes('First client'), 'the client is linked before the person has agreed');
  await pressed('Link', dialog);
  await until(() => status().includes('First client') && !dialog(), 'the linked client');
  await analyzed(engines.get('linked'));
  await until(() => named('main'), 'functions');
  // webkit hands over what fills its buffer and keeps the rest.
  expect(read(await call('First client', 'list_functions', { query: 'x'.repeat(20000) })).items.length === 0, 'a long call');
});

check('a change waits for the person, who never agrees by accident', async () => {
  const { address: at, name } = read(await call('First client', 'list_functions', { query: 'main' })).items[0] ?? expect(false, 'no function main');
  document.querySelector('main').focus();
  const before = document.activeElement;
  let answer = call('First client', 'rename_function', { address: at, name: 'from_client' });
  const question = await asks('rename_function');
  expect(question.textContent.includes('from_client') && document.activeElement === before, 'the question hides the name or takes the focus');
  expect([...question.querySelectorAll('button')].every(node => node.disabled), 'a click at this moment would agree');
  await pressed('Refuse', () => question);
  expect(read(await answer).code === 'not-permitted' && named('main'), 'a refused change');
  answer = call('First client', 'rename_function', { address: at, name: 'from_client' });
  await answered('rename_function', 'Allow');
  expect(!(await answer).isError, 'the change failed: ' + JSON.stringify(await answer));
  await until(() => named('from_client'), 'the new name in the page');
  answer = call('First client', 'rename_function', { address: at, name });
  await answered('rename_function', 'Allow all changes');
  expect(!(await answer).isError, 'the change failed');
  await until(() => named('main'), 'the earlier name');
  expect(!(await call('First client', 'set_comment', { address: at, text: 'without a question' })).isError && !find('[data-asks]'), 'a change that is allowed asks');
});

check('the answers are those of the server on this computer', async () => {
  const at = read(await call('First client', 'list_functions', { query: 'main' })).items[0].address;
  const calls = [['list_functions', { limit: 50 }], ['list_strings', { limit: 20 }], ['read_bytes', { space: 'file', address: '0x0', length: 64 }], ['disasm', { address: at, count: 20 }], ['decompile', { address: at }]];
  const bytes = new Uint8Array(await new Blob([page.tiny, 'linked']).arrayBuffer());
  const data = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
  const local = await order('local', { file: 'linked', data, calls: [['set_comment', { address: at, text: 'without a question' }], ...calls] });
  // jsdec writes the path of the file into its listing: behind the hash the page has the name there and the server the id of the project.
  const plain = answer => JSON.stringify(answer).replace(/"milliseconds\\*":\s*[\d.]+/g, '').replace(/(\/work\/[0-9a-f]{16})-[^"\\\s]+/g, '$1');
  for (const [index, [name, args]] of calls.entries()) {
    const mine = plain(await call('First client', name, args)), other = plain(local[index + 1]);
    const from = Math.max(0, [...mine].findIndex((letter, at) => letter !== other[at]) - 120);
    expect(mine === other, `${name} differs: ${mine.slice(from, from + 300)} and ${other.slice(from, from + 300)}`);
  }
});

check('the name, the notes and the bookmarks that a client writes stand in the page', async () => {
  const { address: at } = read(await call('First client', 'list_functions', { query: 'main' })).items[0];
  const update = async change => { const answer = await call('First client', 'context_update', change); expect(!answer.isError, 'the change failed: ' + JSON.stringify(answer)); };
  const marks = () => find('section[aria-label="Bookmarks and notes"]');
  const names = () => [...marks().querySelectorAll('[data-open]')].map(row => row.title).join();
  const text = () => marks().querySelector('textarea');
  if (!text()) marks().querySelector('[aria-expanded]').click();
  await until(() => text() && !text().disabled && says('No address has a bookmark yet.'), 'an empty list');
  await update({ name: 'harbour', notes: 'seen by the client', bookmarks: [{ address: at, name: 'quay' }] });
  await until(() => tab('harbour') && !tab('linked'), 'the new name of the tab');
  await until(() => names() === 'quay' && text().value === 'seen by the client', 'the marks of the client, but ' + names() + ' and ' + text().value);
  await update({ name: 'linked', notes: '', bookmarks: [{ address: at }] });
  await until(() => tab('linked') && !names() && !text().value, 'the marks taken back');
  marks().querySelector('[aria-expanded]').click();
});

check('a client takes back its own change with a revision, and commands need a permission of their own', async () => {
  const { address: at, name } = read(await call('First client', 'list_functions', { query: 'main' })).items[0];
  const { id } = read(await call('First client', 'context_checkpoint'));
  expect(!(await call('First client', 'rename_function', { address: at, name: 'taken_back' })).isError, 'the change failed');
  await until(() => named('taken_back'), 'the new name in the page');
  const restored = await call('First client', 'context_restore_revision', { revision_id: id });
  expect(!restored.isError, 'the revision: ' + JSON.stringify(restored));
  await until(() => named(name.replace(/^dbg\./, '')) && !named('taken_back'), 'the earlier name');
  const answer = call('First client', 'command', { command: 'afl~main' });
  const question = await asks('command');
  expect(question.textContent.includes('afl~main') && button('Allow all changes', question) === undefined, 'the question about a command');
  await pressed('Allow all commands', () => question);
  expect(read(await answer).output?.includes('main'), 'the command: ' + JSON.stringify(await answer));
  expect(!(await call('First client', 'command', { command: 's' })).isError && !find('[data-asks]'), 'a command that is allowed asks');
});

check('a restarted engine keeps the link', async () => {
  const engine = engines.get('linked');
  const lost = call('First client', 'command', { command: '2000000000s 0' });
  await until(() => status().includes('command runs'), 'the call that never ends');
  await runCommand('Restart engine');
  await pressed('Stop and reopen', question);
  const answer = await lost;
  expect(answer.isError, 'the stopped call: ' + JSON.stringify(answer));
  engines.set('linked', await until(() => workers.at(-1) !== engine && active('linked') && workers.at(-1), 'the new engine'));
  await until(() => named('main'), 'functions of the new engine');
  const { items } = read(await call('First client', 'list_functions', { query: 'main' }));
  expect(items.length === 1 && status().includes('First client'), 'the link after the restart: ' + JSON.stringify(items));
});

check('the dialog lists the calls, and the person ends the link', async () => {
  await runCommand('Link an AI client');
  await until(() => dialog()?.querySelector('[data-tool=decompile][data-state=done]'), 'the calls');
  expect(dialog().querySelector('[data-tool=rename_function][data-state=refused]'), 'the refused call is missing');
  await pressed('End link', dialog);
  await until(() => dialog()?.querySelector('h2')?.textContent === 'The link has ended', 'the end');
  await pressed('Close', dialog);
  const answer = await call('First client', 'binary_info');
  expect(answer.isError && linkOf(answer) && read(answer).message.includes('The person has ended the link.'), 'the client does not know: ' + JSON.stringify(answer));
});

check('two tabs have a client each, a question names the file of the other tab, and a closed file ends its call', async () => {
  const used = await paste('First client', 'linked');
  await order('start', { client: 'Second client' });
  await add('beside');
  await entered('beside');
  await until(() => named('main'), 'functions of the second file');
  location.hash = new URL(used).hash;
  await pressed('Link', dialog);
  await until(() => find('[role=dialog] [role=alert]'), 'a word about the used link');
  await pressed('Refuse', dialog);
  await paste('Second client', 'beside');
  const answer = call('First client', 'set_comment', { address: address(), text: 'waits' });
  const question = await asks('set_comment');
  expect(question.textContent.includes('First client') && question.textContent.includes('linked'), 'whose question is it: ' + question.textContent);
  find('[aria-label="Close linked"]').click();
  const ended = await answer;
  expect(ended.isError && read(ended).message.includes('The file was closed in the tab.'), 'the call goes on: ' + JSON.stringify(ended));
  await until(() => !find('[data-asks]') && !tab('linked'), 'the closed file');
  expect(!(await call('Second client', 'binary_info')).isError && active('beside'), 'the other link has ended too');
});

check('a client that goes away leaves a word', async () => {
  await order('end', { client: 'Second client' });
  await until(() => status().includes('link ended'), 'the ended link in the status line');
  await runCommand('Link an AI client');
  await until(() => dialog()?.textContent.includes('The link has ended'), 'the reason');
  await pressed('Close', dialog);
  await until(() => !status().includes('link ended'), 'the closed note');
});

await run('link');
