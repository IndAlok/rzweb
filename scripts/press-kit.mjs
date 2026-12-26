// for suites that use every control once: what they need in place of a person, and what a control can do.
// served as /suite/press-kit.mjs.
import {
  address, all, closeNotices, dismiss, expect, find, notices, openSettings, pretendModel, problems, readDownloads, settled, until,
} from './page-kit.mjs';

const { error: report } = console;
console.error = (...words) => { problems.push('console: ' + words.join(' ')); report(...words); };

// a page without a person in front of it may not write there, and gets no window of its own.
export const given = { copied: '', visited: '', picker: null };
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { given.copied = text; } } });
window.open = where => { given.visited = where; return window; };
const { click } = HTMLInputElement.prototype;
HTMLInputElement.prototype.click = function () {
  if (this.type === 'file') given.picker = this;
  else click.call(this);
};
export const download = readDownloads();
export const labelled = name => find(`[aria-label="${name}"]`) ?? find(`[title="${name}"]`);
// the engine of the program on the screen.
export const now = { engine: null };

export const entries = menu => [...menu.querySelectorAll(':scope > [role^=menuitem]')];
export const words = item => item.querySelector('.flex-1').textContent;
export const closed = async () => {
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  await until(() => !find('[data-menu]'), 'closed menus');
};
export const reason = item => document.getElementById(item.getAttribute('aria-describedby'))?.textContent;

export const same = (a, b) => !!a && !!b && BigInt(a) === BigInt(b);
export const at = async wanted => until(() => same(address(), wanted), wanted + ' on the screen').catch(error => { throw Error(error.message + ', it is ' + address()); });
export const dialog = (title, inside) => async () => {
  const box = await until(() => all('[role=dialog]').find(node => node.querySelector('h1, h2')?.textContent.startsWith(title)), 'the dialog ' + title);
  if (inside) await until(() => box.querySelector(inside) || box.textContent.includes(inside), inside + ' in ' + title);
  await settled(now.engine);
  await dismiss();
};
export const file = (name, least = 100) => async () => {
  const data = await download(name);
  expect(data.length >= least, `${name ?? 'the file'} has ${data.length} bytes`);
};
export const chosen = name => async () => {
  await until(() => given.picker, 'the question for a file');
  expect(name instanceof RegExp ? name.test(given.picker.accept) : given.picker.getAttribute('aria-label') === name, 'it asks for ' + given.picker.outerHTML);
  given.picker = null;
};
export const shows = name => async () => { await until(() => find(`main[aria-label="${name}"]`), 'the view ' + name); await settled(now.engine); };
export const beside = kind => async () => { await until(() => find('[data-beside]')?.dataset.beside === kind || kind === 'none' && !find('[data-beside]'), 'the pane ' + kind); await settled(now.engine); };
export const answers = async (reply, act) => {
  const { prompt } = window;
  // the page asks a moment after the command.
  let asked = false;
  window.prompt = () => { asked = true; return reply; };
  try {
    await act();
    await until(() => asked, 'the question');
    await until(() => !find('[data-question]'), 'the end of the question');
  } finally { window.prompt = prompt; }
};
// the assistant asks a model that answers in the page. without one it only offers its settings.
export async function askable() {
  await openSettings('Assistant');
  await pretendModel();
  await dismiss();
}
// one failure does not hide the others.
export async function each(list, act, nameOf) {
  const failures = [];
  for (const one of list) {
    try {
      await act(one);
      well();
    } catch (error) {
      failures.push(nameOf(one) + ': ' + error.message);
      await closed();
      await dismiss();
      await closeNotices();
    }
  }
  expect(!failures.length, failures.join('\n  '));
}
export const well = () => {
  const failure = notices().find(node => /error|danger/.test(node.dataset.notice));
  expect(!failure, failure?.textContent);
};
