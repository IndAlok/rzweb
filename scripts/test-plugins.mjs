// a plugin that a person compiled: added, refused, switched off and loaded for one session, in the production ui.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-plugins.mjs npm run test:offline
import {
  find, says, check, expect, until, give, add, entered, analyzed, workspace, view, pane, command, dismiss, openSettings, readTerminal, screen, run,
} from '/suite/page-kit.mjs';

readTerminal();
// the example of the kit. an engine without a kit has none.
const kit = await fetch('/workbench/hello.so').then(answer => answer.ok ? answer.blob() : undefined);
const without = kit ? undefined : 'this engine has no kit';
const section = () => find('[aria-label="Plugins of your own"]');
const told = () => section().querySelector('[role=alert]')?.textContent ?? '';

async function choosePlugin(data, name) {
  await openSettings('Runtime');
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
  await openSettings('Runtime');
  (await until(() => section().querySelector('input[type=checkbox]'), 'the switch')).click();
  await until(() => section().querySelector('input[type=checkbox]:not(:checked):not(:disabled)'), 'the switched off plugin');
  await dismiss();
  await answers(await fresh('without it'), 'hello again', /hello.*(not|unknown|no such|does not exist)/i);
  await openSettings('Runtime');
  (await until(() => section().querySelector('[aria-label="Remove hello.so"]'), 'remove')).click();
  await until(() => says('hello.so was removed.'), 'the removal');
  await dismiss();
}, without);

check('L loads an attached plugin for one session, and its command is offered', async () => {
  const engine = await fresh('for once');
  await view('Explorer');
  give(await until(() => find('[aria-label="Add files"]'), 'the files'), kit, 'hello.so');
  await until(() => find('[aria-label="Files of this project"]').innerText.includes('hello.so'), 'the attached plugin');
  await answers(engine, 'L hello.so', /L hello\.so/);
  await answers(engine, 'hello there', /hello there, 0x/);
}, without);

await run('plugins');
