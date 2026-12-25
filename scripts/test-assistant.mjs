// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-assistant.mjs npm run test:offline
import { all, analyzed, asked, button, check, dialogTab, expect, find, launch, listing, log, named, openSettings, page, run, type, choose, until, workers } from '/suite/page-kit.mjs';

// a provider that never leaves the page. it speaks the chat dialect.
const HOST = 'https://models.test/v1', heard = [], real = globalThis.fetch;
let answers = [];
const said = (delta, finish_reason = null) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', model: 'pretend', choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
const words = text => said({ role: 'assistant', content: text }) + said({}, 'stop') + 'data: [DONE]\n\n';
const calls = (name, args) => said({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_' + heard.length, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }) + said({}, 'tool_calls') + 'data: [DONE]\n\n';
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (!url.startsWith(HOST)) return real(input, init);
  if (url.endsWith('/models')) return Response.json({ data: [{ id: 'pretend' }] });
  heard.push(JSON.parse(init.body));
  const next = answers.shift();
  if (typeof next !== 'string') return next;
  return new Response(next, { headers: { 'content-type': 'text/event-stream' } });
};

const view = () => find('[aria-label="Conversation"]');
const field = () => find('textarea[placeholder="Ask about this program"]');
const ends = () => all('article[data-end]').map(node => node.dataset.end);

check('a provider is set up, tried, and answers with the tools of the open file', async () => {
  await launch('tiny');
  await analyzed(workers.at(-1));
  await until(() => named('main'), 'functions');
  expect(!performance.getEntriesByType('resource').some(({ name }) => /Assistant/.test(name)), 'the assistant was loaded early');
  await openSettings();
  await dialogTab('Assistant');
  choose(await until(() => find('#assistant-provider'), 'the settings of the assistant'), 'other');
  type(await until(() => find('#assistant-address'), 'the address'), HOST);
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
});

await run('assistant');
