// names of library functions from the signatures of the engine: missing, loaded, stopped and kept, in the production ui.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-signatures.mjs npm run test:offline
import {
  find, button, says, log, check, expect, until, program, launch, analyzed, settled, home, functions, named, runCommand, run,
} from '/suite/page-kit.mjs';

const hex = text => Uint8Array.from(text.match(/../g), byte => parseInt(byte, 16));
const code = new Uint8Array(0x50).fill(0xcc);
code.set(hex('e80b000000e826000000c3'));
// zi_read32 and labs as musl has them.
code.set(hex('0fb6070fb65703c1e01809d00fb65701c1e21009d00fb65702c1e20809d0c3'), 0x10);
code.set(hex('4889fa4889f848c1fa3f4831d04829d0c3'), 0x30);
const library = program(code);
const names = ['zi_read32', 'labs'];
const complete = () => functions().length === 3 && names.every(named);
const kept = async () => (await (await caches.open('rzweb-engine-data')).keys()).map(({ url }) => url);
const missing = () => says('because signatures could not be loaded');

check('without a connection the page says that names are missing, and the next analysis adds them', async () => {
  await log('signatures gone');
  await analyzed(await launch('library', library));
  await until(() => missing() && says('Connect to the internet and run the analysis again.'), 'the notice');
  expect(functions().length === 3 && !names.some(named), 'the functions are ' + functions().map(row => row.textContent));
  (await until(() => find('[aria-label="Close note"]'), 'the button of the notice')).click();
  await until(() => !missing(), 'the closed notice');
  await log('server online');
  await runCommand('Run analysis');
  const dialog = await until(() => find('[role=dialog]'), 'the analysis dialog');
  [...dialog.querySelectorAll('label')].find(label => label.textContent.includes('(aaa)')).click();
  (await until(() => button('Run analysis', dialog), 'the button to run it')).click();
  await until(complete, 'the names of the library');
  expect(!missing(), 'the notice came again');
});

check('the signatures stay for the next program, also without a connection', async () => {
  const files = await kept();
  expect(files.length > 5 && files.every(url => /\/runtime\/data\/[0-9a-f]{64}$/.test(url)), 'the store holds ' + files);
  await log('cached signatures');
  await log('signatures gone');
  await home();
  await analyzed(await launch('again', library));
  await until(complete, 'the names without a connection');
  expect(!missing(), 'it says that names are missing');
  expect((await kept()).length === files.length, 'the store changed');
});

check('an analysis can be cancelled while its signatures load, and goes on later', async () => {
  await caches.delete('rzweb-engine-data');
  await log('server online');
  await log('hold signatures');
  await home();
  const engine = await launch('slow', library);
  await until(() => says('Loading signatures for aaa.'), 'the stage with signatures');
  (await until(() => button('Cancel', find('[aria-label="Analysis"]')), 'the button to cancel')).click();
  const more = await until(() => button('Continue analysis'), 'the end of the analysis');
  expect(functions().length === 3 && !names.some(named) && !missing(), 'the functions are ' + functions().map(row => row.textContent));
  await log('let go');
  await settled(engine);
  more.click();
  await until(complete, 'the names after going on');
});

await run('signatures');
