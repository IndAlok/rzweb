// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-removed.mjs npm run test:offline
import {
  all, analyzed, button, check, comment, entered, expect, find, give, home, launch, line, named, notices, page, pane, pause, project, projectState, readDownloads, rename,
  request, resume, run, runCommand, saved, select, settled, store, submit, tab, type, until, view,
} from '/suite/page-kit.mjs';
import { answerQuestions, projectChoice, savedProject } from '/suite/frame-kit.mjs';

const field = (name, root = document) => root.querySelector('[aria-label="' + name + '"]');
const bar = () => field('Save recovery');
const offered = () => [...bar()?.querySelectorAll('button') ?? []].map(node => node.textContent.trim()).join(', ');
const pressed = async (name, root) => (await until(() => button(name, root), 'button ' + name)).click();
const beside = () => field('Files of this project');
const note = at => line(at)?.querySelector('.text-code-comment')?.textContent ?? '';
const downloaded = readDownloads();
const removed = 'The saved project is no longer in this browser.';

async function remark(at, text) {
  await comment(at, text);
  await pressed('Save comment');
  await until(() => note(at).includes(text) && !field('Instruction comment'), 'the comment ' + text);
}
async function attach(name, text) {
  await view('Explorer');
  give(await until(() => field('Add files'), 'the files'), text, name);
  await until(() => beside()?.innerText.includes(name), name);
}
async function bookmark(name) {
  const { prompt } = window;
  window.prompt = () => name;
  try {
    await runCommand('Bookmark address');
    await until(() => find('[title="Remove bookmark"]'), 'the bookmark');
  } finally {
    window.prompt = prompt;
  }
}
async function write(text) {
  await runCommand('Project history');
  const area = await until(() => find('[role=dialog] textarea:enabled'), 'the notes');
  if (bar()) await until(() => find('[role=dialog]').innerText.includes('The saved versions went with the project.'), 'why there is no version');
  type(area, text);
  await pause(1200);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await until(() => !find('[role=dialog]'), 'the closed history');
}
async function removeThere(name) {
  const frame = Object.assign(document.createElement('iframe'), { width: 1280, height: 800, src: '/' });
  document.body.append(frame);
  try {
    await until(() => frame.contentDocument && savedProject(name, frame.contentDocument), 'the library of the other window');
    answerQuestions(frame.contentDocument);
    frame.contentWindow.confirm = () => true;
    await projectChoice(name, 'Delete project', frame.contentDocument);
    await until(async () => !await project(name), 'the removal');
  } finally {
    frame.remove();
  }
}
async function told() {
  await until(() => bar()?.innerText.includes(removed), 'the bar about the removal');
  await until(() => projectState()[2] === 'Project: no longer saved', () => 'the state, it reads ' + projectState());
  expect(offered() === 'Save as new project, Export this copy', 'the bar offers ' + offered());
}
async function saveAs(name) {
  const { prompt } = window;
  window.prompt = () => name;
  try {
    button('Save as new project', bar()).click();
    await until(() => !bar() && tab(name), () => 'the new project: ' + [bar()?.innerText, ...notices().map(node => node.innerText)]);
  } finally {
    window.prompt = prompt;
  }
  await until(() => projectState()[2] === 'Project: saved', () => 'the saved state, it reads ' + projectState());
}
const bookmarks = async name => (await project(name)).bookmarks?.map(row => row.name).join(', ');

check('a project that another window removed goes on, is exported and becomes a new one with everything', async () => {
  const engine = await analyzed(await launch('mole'));
  const main = await select('main');
  await remark(main, 'before');
  await attach('early.txt', 'attached before');
  await write('first line');
  await settled(engine);
  await removeThere('mole');
  window.dispatchEvent(new Event('focus'));
  await told();

  await select('main');
  await remark(main, 'after');
  await rename('main', 'start');
  await until(() => named('start'), 'the new name');
  await bookmark('here');
  await attach('late.txt', 'attached after');
  await write('first line and more');
  await told();
  button('Export this copy', bar()).click();
  const file = await downloaded('mole.rzwebprj');
  await told();
  await saveAs('mole again');
  const { artifactHash, notes } = await project('mole again');
  expect(notes === 'first line and more' && await bookmarks('mole again') === 'here', 'the new project has ' + notes + ', ' + await bookmarks('mole again'));
  expect(await store('artifacts', 'readonly', rows => request(rows.getKey(artifactHash))), 'the original is not stored');

  const whole = async name => {
    await select('start');
    await until(() => note(main).includes('after'), 'the comment in ' + name);
    await view('Explorer');
    await until(() => ['early.txt', 'late.txt'].every(path => beside()?.innerText.includes(path)), 'the files of ' + name);
    expect(!/no longer|not stored/i.test(beside().innerText), 'files ' + beside().innerText);
  };
  await whole('the new project');
  await home();
  await settled(await resume('mole again'));
  await whole('the project from the library');
  await home();
  give(find('input[accept*=".rzwebprj"]'), new Blob([file]), 'mole.rzwebprj');
  await settled(await entered('mole'));
  await whole('the exported copy');
  expect((await project('mole')).notes === 'first line and more', 'the notes of the copy');
});

check('a project whose storage was emptied is saved again', async () => {
  await home();
  await analyzed(await launch('emptied'));
  const main = await select('main');
  await remark(main, 'kept here');
  await request(indexedDB.deleteDatabase('rzweb-projects'));
  window.dispatchEvent(new Event('focus'));
  await told();
  await saveAs('filled');
  await home();
  expect(!saved('emptied'), 'the lost project is in the library');
  await settled(await resume('filled'));
  await select('main');
  await until(() => note(main).includes('kept here'), 'the comment');
});

check('a file above 100 MiB outlives its project while a window has it open', async () => {
  const data = new Blob([page.tiny, ...Array(101).fill(new Uint8Array(2 ** 20))]);
  await home();
  await launch('heavy', data);
  await until(() => named('main'), 'the functions', 120000);
  const main = await select('main');
  await remark(main, 'on the disk');
  await removeThere('heavy');
  await remark(main, 'still there');
  await told();
  await saveAs('heavy again');
  await home();
  await settled(await resume('heavy again'));
  await select('main');
  await until(() => note(main).includes('still there'), 'the comment');
  await home();
  page.answer = true;
  await projectChoice('heavy again', 'Delete project');
  await until(async () => !await project('heavy again'), 'the removal');
  page.answer = false;
  const parts = () => store('artifacts', 'readonly', rows => request(rows.getAllKeys())).then(keys => keys.filter(key => key.startsWith('part:')));
  await until(async () => !(await parts()).length, 'the removed parts', 20000);
});

check('an engine that used all of its memory says so, and the project goes on from its last save', async () => {
  await home();
  await settled(await analyzed(await launch('greedy')));
  const main = await select('main');
  await remark(main, 'before the end');
  await until(() => projectState()[2] === 'Project: saved', () => 'the save, it reads ' + projectState());
  await pane('terminal');
  submit(Array(5).fill('o malloc://0x38000000').join('; '));
  const failure = await until(() => all('[role=alert]').find(node => button('Retry opening', node)), 'what happened', 180000);
  expect(/Rizin used all of its \d\.\d GiB of memory and stopped\. .*analyze or list less at once\./.test(failure.textContent), 'it says ' + failure.textContent);
  await pressed('Retry opening', failure);
  await settled(await entered('greedy'));
  await select('main');
  await until(() => note(main).includes('before the end'), 'the comment after it');
});

await run('removed projects');
