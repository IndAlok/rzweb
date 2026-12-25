// a conversation in the page, before and after a reload. the providers are played by the page itself.
// this file runs a second time after it. run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-assistant.mjs npm run test:offline
import { add, all, analyzed, announced, asked, button, check, choice, dialogTab, expect, find, launch, listing, log, named, openSettings, page, project, request, resume, run, show, store, type, choose, until, workers } from '/suite/page-kit.mjs';

const reloaded = sessionStorage.getItem('reloaded') === '1';
// providers that never leave the page: one speaks the chat dialect, the other that of anthropic.
const HOST = 'https://models.test/v1', OTHER = 'https://api.anthropic.com', KEY = 'sk-pretend-1234', heard = [], real = globalThis.fetch;
let answers = [];
const lines = (...events) => events.map(event => `${event.type ? `event: ${event.type}\n` : ''}data: ${JSON.stringify(event)}\n\n`).join('');
const said = (delta, finish_reason = null) => lines({ id: 'c', object: 'chat.completion.chunk', model: 'pretend', choices: [{ index: 0, delta, finish_reason }] });
const words = text => said({ role: 'assistant', content: text }) + said({}, 'stop') + 'data: [DONE]\n\n';
const calls = (name, args) => said({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_' + heard.length, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }) + said({}, 'tool_calls') + 'data: [DONE]\n\n';
const message = (stop_reason, content_block, delta) => lines(
  { type: 'message_start', message: { role: 'assistant', content: [], stop_reason: null, usage: { input_tokens: 1200, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block }, { type: 'content_block_delta', index: 0, delta }, { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 34 } }, { type: 'message_stop' });
// begins an answer and never ends it.
const begun = text => signal => new ReadableStream({ start(control) {
  control.enqueue(new TextEncoder().encode(said({ role: 'assistant', content: text })));
  signal.addEventListener('abort', () => control.error(signal.reason));
} });
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (![HOST, OTHER].some(host => url.startsWith(host))) return real(input, init);
  if (/\/models(\?|$)/.test(url)) return Response.json({ data: [{ id: 'pretend' }] });
  heard.push({ ...JSON.parse(init.body), headers: new Headers(init.headers) });
  const next = answers.shift();
  if (next instanceof Response) return next;
  return new Response(typeof next === 'function' ? next(init.signal) : next, { headers: { 'content-type': 'text/event-stream' } });
};

const view = () => find('[aria-label="Conversation"]');
const field = () => find('textarea[placeholder="Ask about this program"]');
const ends = () => all('article[data-end]').map(node => node.dataset.end);

const ended = (count, end) => until(() => ends().length === count && ends().at(-1) === end, `question ${count} that ends with ${end}`)
  .catch(error => { throw new Error(error.message + ': ' + (view()?.textContent ?? 'no view').slice(-300)); });
// enter sends, as it does for a person.
async function ask(text, ...next) {
  answers = next;
  type(await until(field, 'the field'), text);
  await until(() => button('Ask')?.disabled === false, 'a question that can be sent');
  field().focus();
  field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
}
const conversations = name => choice(() => button('Conversations'), name);
const stored = async () => (await store('talks', 'readonly', rows => request(rows.getAll()), 'rzweb-assistant')).length;

async function before() {
  await launch('tiny');
  await analyzed(workers.at(-1));
  await until(() => named('main'), 'functions');
  expect(!performance.getEntriesByType('resource').some(({ name }) => /Assistant/.test(name)), 'the assistant was loaded early');
  await openSettings();
  await dialogTab('Assistant');
  choose(await until(() => find('#assistant-provider'), 'the settings of the assistant'), 'other');
  type(await until(() => find('#assistant-address'), 'the address'), HOST);
  type(await until(() => find('#assistant-key'), 'the key'), KEY);
  await until(() => button('Read models')?.disabled === false, 'an address that can be asked');
  button('Read models').click();
  choose(await until(() => find('select#assistant-model'), 'the models'), 'pretend');
  answers = [words('Ready.')];
  (await until(() => button('Try the model'), 'the try button')).click();
  await until(() => find('[role=dialog]').textContent.includes('pretend answers after'), 'the answer of the model');
  expect(heard.length === 1 && !JSON.stringify(heard[0]).includes('tiny'), 'the trial says something about the file');
  find('[role=dialog] [aria-label="Close"]').click();
  await until(() => !find('[role=dialog]'), 'the closed settings');

  const more = named('main').querySelector('[aria-label^="More for"]');
  more.click();
  (await until(() => all('[role=menuitem]').find(node => node.textContent.startsWith('Ask about this')), 'the entry')).click();
  await until(() => find('[data-beside=assistant]') && /^What does .*main at 0x/.test(field()?.value ?? ''), 'the question beside the listing');
  expect(heard.length === 1, 'the question was sent by itself');
  page.answer = true;
  answers = [calls('list_functions', {}), words('It begins at `main`.')];
  (await until(() => button('Ask')?.disabled === false && button('Ask'), 'a question that can be sent')).click();
  await until(() => heard.length > 1, 'the question at the provider');
  expect(JSON.stringify(asked).includes('models.test'), 'the host is not named: ' + JSON.stringify(asked));
  await until(() => ends().at(-1) === 'done', 'the answer').catch(error => { throw new Error(error.message + ': ' + (view()?.textContent ?? 'no view').slice(-300)); });
  expect(find('[data-tool]')?.dataset.state === 'done', 'the tool ' + find('[data-tool]')?.textContent);
  expect(heard.at(-1).messages.some(({ role, content }) => role === 'tool' && content.includes('main')), 'the result did not go back');
  await log('tools offered ' + heard.at(-1).tools.length);
  [...view().querySelectorAll('button')].find(node => node.textContent === 'main').click();
  await until(() => listing().includes('main'), 'the function in the listing');

  await ask('and with a wrong key?', Response.json({ error: { message: 'Incorrect API key provided: ' + KEY } }, { status: 401 }));
  await ended(2, 'problem');
  expect(/does not accept this key/.test(view().textContent) && button('Assistant settings', view()), 'no word of the key: ' + view().textContent.slice(-300));
  expect(!view().textContent.includes(KEY), 'the key stands in the page');
  answers = [words('Now it works.')];
  (await until(() => button('Ask again', view()), 'the way to ask again')).click();
  await ended(2, 'done');
  await conversations('Add to project notes');
  await until(async () => /What does [^]*It begins at `main`[^]*Now it works/.test((await project('tiny')).notes ?? ''), 'the conversation in the notes');
  expect(await stored() === 1, 'the conversation is not stored');
  expect(!JSON.stringify({ ...localStorage }).includes(KEY), 'the key was stored');
  sessionStorage.setItem('reloaded', '1');
  // the page comes from the server again, with this file in it.
  await (await navigator.serviceWorker?.getRegistration())?.unregister();
  await log('server online');
  location.replace('/');
  await until(() => false, 'the reload');
}

async function after() {
  await resume('tiny');
  await until(() => named('main'), 'functions');
  if (!view()) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', bubbles: true, cancelable: true }));
  await ended(2, 'done');
  expect(view().textContent.includes('Now it works.'), 'the answer did not stay');
  page.answer = true;
  await conversations('Delete conversation');
  await until(async () => !ends().length && await stored() === 0, 'the deleted conversation');
}

check('a provider is set up, answers with the tools of the open file, and the conversation stays until it is deleted', reloaded ? after : before);

check('a stop keeps what has arrived, another file has a conversation of its own', async () => {
  page.answer = true;
  await ask('one that takes long', begun('Half of it'));
  await until(() => view().textContent.includes('Half of it'), 'the first words');
  expect(announced('works on it'), 'nobody is told that the model works');
  await add('second');
  await until(() => named('main'), 'functions of the second file');
  expect(!ends().length, 'the second file shows the conversation of the first');
  await show('tiny');
  await until(() => ends().at(-1) === 'running', 'the running question');
  button('Stop').click();
  await ended(1, 'stopped');
  expect(view().textContent.includes('Half of it') && view().contains(document.activeElement), 'the words or the cursor are lost');
  answers = [words('The rest.')];
  (await until(() => button('Go on', view()), 'the way to go on')).click();
  await ended(1, 'done');
  expect(announced('The answer is complete.'), 'nobody is told that the answer is complete');
  await ask('again', begun('More'));
  await until(() => view().textContent.includes('More'), 'the words before escape');
  field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await ended(2, 'stopped');
  expect(document.activeElement === field(), 'the cursor left the field');
});

check('anthropic gets the key of its own, and its tools run too', async () => {
  page.answer = true;
  await conversations('New conversation');
  await openSettings('Assistant');
  choose(await until(() => find('#assistant-provider'), 'the settings'), 'anthropic');
  await until(() => !button('Read models'), 'the wait for a key');
  type(await until(() => find('#assistant-key'), 'the key'), KEY);
  (await until(() => button('Read models')?.disabled === false && button('Read models'), 'a key')).click();
  choose(await until(() => find('select#assistant-model'), 'the models'), 'pretend');
  find('[role=dialog] [aria-label="Close"]').click();
  await until(() => !find('[role=dialog]'), 'the closed settings');
  await ask('what is in it?', message('tool_use', { type: 'tool_use', id: 'toolu_1', name: 'list_functions', input: {} }, { type: 'input_json_delta', partial_json: '{}' }),
    message('end_turn', { type: 'text', text: '' }, { type: 'text_delta', text: 'A small program.' }));
  await ended(1, 'done');
  expect(asked.some(text => JSON.stringify(text).includes('api.anthropic.com')), 'the new host is not named');
  expect(heard.at(-1).headers.get('authorization') === 'Bearer ' + KEY && JSON.stringify(heard.at(-1).messages).includes('tool_result'), 'the request lacks its key or the result');
  expect(/2,400 tokens read and 68 written/.test(view().textContent), 'the tokens: ' + view().textContent.slice(-200));
  await openSettings('Assistant');
  choose(await until(() => find('#assistant-provider'), 'the settings'), '');
  find('[role=dialog] [aria-label="Close"]').click();
  await until(() => button('Set up a provider'), 'the view without a provider');
});

await run('assistant');
