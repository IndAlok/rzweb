// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-plugins.mjs npm run test:offline
import {
  find, all, button, says, check, expect, until, give, type, add, entered, analyzed, workspace, view, pane, command, runCommand, dismiss, openSettings,
  openPalette, offer, functions, fixture, readTerminal, screen, run,
} from '/suite/page-kit.mjs';
import { goProgram } from '/suite/go-program.mjs';

readTerminal();
// the kit's example. an engine without a kit has none.
const kit = await fetch('/workbench/hello.so').then(answer => answer.ok ? answer.blob() : undefined);
const plugins = await (await fetch('/suite/plugins.json')).json();
const lacks = name => plugins.includes(name) ? undefined : 'this engine has no ' + name;
const without = kit ? undefined : 'this engine has no kit';
const section = () => find('[aria-label="Plugins of your own"]');
const told = () => section().querySelector('[role=alert]')?.textContent ?? '';

async function choosePlugin(data, name) {
  await openSettings('Report and plugins');
  give(await until(() => section()?.querySelector('[aria-label="Plugin file"]'), 'the plugin control'), data, name);
}
async function fresh(name) {
  if (!find('[aria-label="Add binary"]')) return workspace(name);
  await add(name);
  return analyzed(await entered(name));
}
async function answers(engine, text, expected) {
  await pane('terminal');
  await command(engine, text);
  await until(() => expected.test(screen()), `${expected} after ${text}\n${screen()}`, 15000);
}

check('a file that is no plugin is refused with a reason and not kept', async () => {
  await workspace('refusals');
  for (const [data, name, reason] of [
    ['hello', 'notes.txt', /notes\.txt is no plugin/],
    [new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]), 'native.so', kit ? /native\.so was not added.*operating system/ : /native\.so was not added.*loads no plugins/],
  ]) {
    await choosePlugin(new Blob([data]), name);
    await until(() => reason.test(told()), `${reason}, told ${told()}`);
    expect(!section().querySelector(`[aria-label="Remove ${name}"]`), name + ' was kept');
    await dismiss();
  }
});

check('an added plugin is there in each new file until it is switched off or removed', async () => {
  await workspace('before');
  await choosePlugin(kit, 'hello.so');
  await until(() => says('hello.so was added') || told(), 'an answer');
  expect(!told(), told());
  await dismiss();
  await answers(await fresh('with it'), 'hello you', /hello you, 0x[0-9a-f]+, \d+ functions/);
  await openSettings('Report and plugins');
  (await until(() => section().querySelector('input[type=checkbox]'), 'the switch')).click();
  await until(() => section().querySelector('input[type=checkbox]:not(:checked):not(:disabled)'), 'the switched off plugin');
  await dismiss();
  await answers(await fresh('without it'), 'hello again', /hello.*(not|unknown|no such|does not exist)/i);
  await openSettings('Report and plugins');
  (await until(() => section().querySelector('[aria-label="Remove hello.so"]'), 'remove')).click();
  await until(() => says('hello.so was removed.'), 'the removal');
  await dismiss();
}, without);

check('L loads an attached plugin for one session, L- takes it out, and it can come back', async () => {
  const engine = await fresh('for once');
  await view('Explorer');
  give(await until(() => find('[aria-label="Add files"]'), 'the files'), kit, 'hello.so');
  await until(() => find('[aria-label="Files of this project"]').innerText.includes('hello.so'), 'the attached plugin');
  await answers(engine, 'L hello.so', /L hello\.so/);
  await answers(engine, 'hello there', /hello there, 0x/);
  await command(engine, 'L- hello.so');
  await answers(engine, 'hello gone', /'hello' does not exist/);
  await command(engine, 'L hello.so');
  await answers(engine, 'hello back', /hello back, 0x/);
}, without);

check('a pass names the functions of a stripped go program, and says when a file is none', async () => {
  const pass = async () => {
    await runCommand('Run analysis');
    for (const label of ['Single passes', 'Go functions and types']) {
      (await until(() => all('[role=dialog] label').find(node => node.textContent.trim().startsWith(label))?.querySelector('input'), label)).click();
    }
    (await until(() => button('Run analysis', find('[role=dialog]')), 'the button')).click();
  };
  await workspace('go', new Blob([goProgram(['main.main', 'main.(*point).area'], [['point', 8, [['x', 'int32', 0], ['y', 'int32', 4]]]])]));
  await pass();
  await until(() => !find('[role=dialog]') && says('Finished goresym. 2 functions'), 'the end of the pass');
  await until(() => functions().map(row => row.dataset.functionName).sort().join() === 'sym.go.main.__point_.area,sym.go.main.main', 'the names of go');
  await workspace('no go', await fixture('stripped'));
  await pass();
  await until(() => says('This file has no function table of Go. The pass works only on programs written in Go.'), 'the reason');
}, lacks('goresym'));

check('the search field assembles for a processor that only keystone writes', async () => {
  await workspace('ppc', await fixture('ppc.o'));
  type(await openPalette(), '= addi r3, r3, 1');
  await until(() => offer('line-Copy the bytes4 bytes')?.textContent.startsWith('38630001'), 'the bytes');
  await dismiss();
}, lacks('keystone'));

await run('plugins');
