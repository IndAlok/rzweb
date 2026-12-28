// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-commands.mjs npm run test:offline
import { rowsOf, tryRows } from '/suite/command-kit.mjs';
import { all, analyzed, button, check, choose, entered, expect, fixture, give, home, log, page, pane, readTerminal, ready, run, screen, settled, submit, until, upload, view } from '/suite/page-kit.mjs';

readTerminal();
const { rows, files } = await (await fetch('/suite/commands.json')).json();
const field = (name, root = document) => root.querySelector('[aria-label="' + name + '"]');
const plain = text => text.replace(/\x1b(?:\[[\d;?]*[ -/]*[@-~]|\][^\x07]*\x07)/g, '');
const tight = text => plain(text).replace(/\s/g, '');
const atPrompt = () => /> ?$/.test(screen().trimEnd().split('\n').at(-1));

let reply;
page.alter = (data, worker) => {
  if (worker.sent.get(data.id) === 'executeCommand') reply = data;
};

// sentences wrap, and a long answer scrolls up.
const shown = text => {
  const lines = plain(text).split('\n').filter(line => line.trim());
  return !lines.length || tight(screen()).includes(tight(lines.at(-1)).slice(-60));
};
async function typed(command) {
  await until(atPrompt, 'the prompt before ' + command);
  reply = null;
  submit(command);
  const { result, error } = await until(() => reply, 'the answer to ' + command, 120_000);
  if (error) return { output: '', error: String(error.message ?? error) };
  const { output, stderr: log = '', error: failure, advice } = result, long = output.split('\n').length > 100;
  await until(() => long ? /Lines 1 to 100 of/.test(screen()) : atPrompt(), 'the end of ' + command);
  if (long) submit('');
  const text = failure && !log.includes(failure) ? failure : output;
  await until(() => long || shown(text), 'the answer of ' + command + ' on the screen', 5000);
  return { output: plain(output), error: failure, log: plain(log), advice };
}

async function open(file, depth) {
  await home();
  // signatures are not in the kept page, the server left once that was complete.
  await log('server online');
  const name = file.replace(/.*\//, '');
  give(await until(upload, 'home page'), await fixture('commands/' + name), name);
  if (name === 'universal') (await until(() => button('Open the whole file'), 'the programs inside')).click();
  const options = await until(() => [...all('label')].find(label => label.textContent.startsWith('Open for writing'))?.querySelector('input:enabled'), 'the open form');
  if (!options.checked) options.click();
  choose(await until(() => [...all('label')].find(label => label.textContent.startsWith('Analysis depth'))?.parentElement.querySelector('select'), 'the depth'), String(depth));
  (await until(() => button('Analyze') ?? button('Open'), 'the button that opens ' + name)).click();
  // a file from an earlier session is offered again first.
  const again = await until(() => ready(name) || button('New project'), 'a tab for ' + name);
  if (again.click) again.click();
  const engine = await entered(name);
  if (depth) await analyzed(engine);
  await view('Explorer');
  const added = new DataTransfer();
  for (const own of files) if (own !== file) added.items.add(new File([await fixture('commands/' + own)], own));
  const input = await until(() => field('Add files'), 'the files beside the program');
  // the page empties the field, and this list with it.
  const count = added.files.length;
  input.files = added.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await until(() => field('Files of this project').innerText.includes(count + ' files beside the program'), 'the attached files').catch(error => { throw Error(error.message + ': ' + field('Files of this project').innerText); });
  await settled(engine);
  await pane('terminal');
  return typed;
}

// the other browsers run the same engine, so they type one command per family.
const families = new Set();
const mine = /Chrome\//.test(navigator.userAgent) ? rows : rows.filter(({ command, verdict }) => {
  const family = verdict + command.slice(0, 2);
  return !families.has(family) && families.add(family);
});
const eighth = async part => {
  let said;
  const watched = async (...place) => {
    const type = await open(...place);
    return async command => {
      const answer = await type(command);
      said = answer.error;
      return answer;
    };
  };
  const wrong = await tryRows(rowsOf(mine, part, 8), watched, () => /^[A-Z`].*\.$/.test(said ?? '') && !/ERROR/.test(said) ? said : 'a sentence', log);
  expect(!wrong.length, wrong.length + ' of them fail: ' + wrong.join('; '));
};

check('the first eighth of the commands does in the terminal what its rows say', () => eighth(1));
check('the second eighth of the commands does in the terminal what its rows say', () => eighth(2));
check('the third eighth of the commands does in the terminal what its rows say', () => eighth(3));
check('the fourth eighth of the commands does in the terminal what its rows say', () => eighth(4));
check('the fifth eighth of the commands does in the terminal what its rows say', () => eighth(5));
check('the sixth eighth of the commands does in the terminal what its rows say', () => eighth(6));
check('the seventh eighth of the commands does in the terminal what its rows say', () => eighth(7));
check('the last eighth of the commands does in the terminal what its rows say', () => eighth(8));

run('commands in the terminal');
