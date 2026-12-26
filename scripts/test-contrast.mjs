// selections have to show when the browser replaces every colour, as contrast themes of windows do.
// run it with RZWEB_WORKBENCH=1 RZWEB_CONTRAST=1 RZWEB_SUITE=scripts/test-contrast.mjs npm run test:offline
import {
  find, all, check, expect, until, type, fixture, workspace, view, select, named, line, go, pane, add, entered, tab, show, openPalette, dismiss, listingName, run, offers,
} from '/suite/page-kit.mjs';

const colours = node => [getComputedStyle(node).backgroundColor, getComputedStyle(node).color].join(' under ');
// the browser paints a faint background like the page itself, so only its own colours for a selection count.
function selection() {
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style = 'forced-color-adjust: none; background: Highlight; color: HighlightText';
  const found = colours(probe);
  probe.remove();
  return found;
}
// a colour can still be on its way.
const differs = (chosen, other, what) => until(() => chosen && other && colours(chosen) === selection() && colours(other) !== selection(), 'a mark on ' + what)
  .catch(error => { throw Error(error.message + ': ' + [chosen, other].map(node => node && colours(node))); });

check('what is selected differs from its neighbours', async () => {
  expect(matchMedia('(forced-colors: active)').matches, 'the browser keeps the colours of the page');
  await workspace('tables', await fixture('tables'));
  await pane('none');
  await select('main');
  line('0x40110d').click();
  await until(() => line('0x40110d').getAttribute('aria-selected') === 'true', 'the instruction');
  await differs(line('0x40110d'), line('0x401111'), 'the instruction');
  const row = named('main');
  const name = [...row.querySelectorAll('span')].find(node => node.textContent === 'main');
  await differs(row, named('_init'), 'the function');
  await until(() => getComputedStyle(name).color === getComputedStyle(row).color, 'the same colour for the name of the function');
  // the button in the row must not hide it.
  const ground = node => getComputedStyle(node).backgroundColor;
  await until(() => ['rgba(0, 0, 0, 0)', ground(row)].includes(ground(row.querySelector('[aria-pressed=true]'))), 'a button without a colour of its own in the row');
  const views = all('[role=tablist][aria-label=Views] [role=tab]');
  await differs(views.find(node => node.getAttribute('aria-selected') === 'true'), views.find(node => node.getAttribute('aria-selected') === 'false'), 'the view');

  await view('Hex');
  go('file:0x2012');
  const cell = await until(() => all('[role=gridcell][aria-selected=true]')[0], 'the byte');
  await differs(cell, cell.nextElementSibling, 'the byte');
  await go('0x40110d');
  await view(listingName());
  const marked = await until(() => find('[aria-label="Function listing"] [aria-current]'), 'the line of the listing');
  await differs(marked, marked.nextElementSibling, 'the line of the listing');

  type(await openPalette(), 'main');
  await until(() => offers().length > 1, 'offers');
  await differs(offers().find(row => row.getAttribute('aria-selected') === 'true'), offers().find(row => row.getAttribute('aria-selected') === 'false'), 'the offer');
  await dismiss();

  add('tables too', await fixture('tables'));
  await entered('tables too');
  await differs(tab('tables too'), tab('tables'), 'the file');
  await show('tables');
});

check('a mark without words keeps a colour', async () => {
  await show('tables');
  await view('Disasm');
  // lea rdi, 0xe9f
  const ground = node => getComputedStyle(node).backgroundColor;
  const paper = ground(find('main'));
  // chromium keeps the system colour of a ground that is clear.
  const seen = node => ground(node) !== paper && !/^rgba.*, 0\)$/.test(ground(node));
  await go('0x40110d');
  const bits = await until(() => find('[aria-label=Inspector] [role=img][aria-label*=" bits, "]'), 'the bits of the instruction');
  const bytes = [...bits.children].map(byte => byte.textContent);
  const squares = [...bits.querySelectorAll('i')].map(square => seen(square) ? 1 : 0).join('');
  const set = bytes.map(byte => parseInt(byte, 16).toString(2).padStart(8, '0')).join('');
  expect(bytes.length > 1 && squares === set, `the squares of ${bytes.join(' ')} say ${squares}`);
  const lost = all('.bg-ink, .bg-ink-2, .bg-danger').filter(node => !node.childNodes.length && !seen(node));
  expect(all('.bg-ink:empty, .bg-ink-2:empty').length && !lost.length, 'not to be seen: ' + lost.map(node => node.outerHTML.slice(0, 120)));
  const chosen = find('[role=tablist][aria-label=Views] [role=tab][aria-selected=true]');
  expect(getComputedStyle(chosen, '::after').backgroundColor !== getComputedStyle(chosen).backgroundColor, 'the line below the chosen view is not to be seen');
});

await run('contrast');
