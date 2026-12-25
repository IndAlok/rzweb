// the parts of the page that talk to the online server, against a real one on loopback.
// build with VITE_ONLINE_SERVER_URL=http://127.0.0.1:8790, build mcp, and run
// RZWEB_ONLINE=1 RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-online.mjs npm run test:offline
import {
  page, log, find, all, button, says, check, expect, until, pause, type, choose, give, upload, project, ready, entered, home, analyzed, launch, line,
  functions, named, open, select, comment, runCommand, openSettings, dismiss, asked, store, request, run,
} from '/suite/page-kit.mjs';

const server = 'http://127.0.0.1:8790';
const dialog = () => find('[role=dialog]');
const field = (name, root = document) => root.querySelector(`[aria-label="${name}"]`);
const pressed = async (name, root) => (await until(() => button(name, root?.()) ?? field(name), 'button ' + name)).click();
// like a person with a keyboard: the button has the focus when it is used.
async function used(name, root) {
  const node = await until(() => button(name, root?.()) ?? field(name), 'button ' + name);
  node.focus();
  node.click();
}
const focused = (node, what) => until(() => node() && document.activeElement === node(), 'focus on ' + what, 5000);
const alerts = () => all('[role=alert]').map(node => node.textContent).join(' ');
const titled = title => until(() => dialog()?.querySelector('h2')?.textContent === title && dialog(), title);
const option = text => [...dialog().querySelectorAll('label')].find(label => label.textContent.startsWith(text)).querySelector('input');
const health = async () => (await fetch(server + '/health')).json();
// what a row of the shared project says.
const fact = name => [...dialog().querySelectorAll('dt')].find(node => node.textContent === name)?.nextElementSibling.textContent;
async function agreed(start) {
  page.answer = true;
  asked.length = 0;
  await start();
  await until(() => asked.length, 'a question');
  page.answer = false;
}
// a project that nobody has analyzed.
async function bare(name) {
  await home();
  give(await until(upload, 'home page'), new Blob([page.tiny, name]), name);
  await until(() => says('Header preview') && !says('Reading…'), 'header preview');
  choose(all('label').find(label => label.textContent.startsWith('Analysis depth')).querySelector('select'), '0');
  await pressed('Open');
  return entered(name);
}
async function shared(name) {
  await runCommand('Share a link');
  await titled('Share a link to ' + name);
  option('1 day').click();
  await pressed('Make link', dialog);
  await titled('The link is ready');
  const link = field('Link').value;
  await until(() => document.activeElement === button('Copy link'), 'focus on the copy button');
  await pressed('Close', dialog);
  return link;
}
// what a stored project shows without its key: its bytes, and what comes out when they are only packed.
async function readable(sealed) {
  const decoder = new TextDecoder('latin1');
  let text = decoder.decode(await sealed.arrayBuffer());
  const reader = sealed.slice(13).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  try {
    for (let part; !(part = await reader.read()).done;) text += decoder.decode(part.value);
  } catch {
    // encrypted bytes are no packed ones.
  }
  return text;
}
async function followed(link) {
  await home();
  location.hash = new URL(link).hash;
  await until(() => !location.hash, 'an address without the key');
}

check('the server analyzes a program, and the page has the result', async () => {
  const engine = await bare('weak.bin');
  expect(!functions().length, 'there is an analysis already');
  await runCommand('Analyze on the online server');
  await titled('Analyze on the online server?');
  expect(dialog().textContent.includes('go to 127.0.0.1:8790') && dialog().textContent.includes('Both are deleted there'), 'it does not say where the program goes');
  await pressed('Send and analyze', dialog);
  await titled('Analyzed on the online server');
  const count = Number(/Found ([\d,]+) functions/.exec(dialog().textContent)?.[1]);
  expect(count > 5 && dialog().textContent.includes('The server has deleted the program'), 'the result says ' + dialog().textContent);
  await pressed('Close', dialog);
  await until(() => named('main'), 'main in the function list');
  expect(!engine.count('startAnalysis'), 'the browser analyzed it as well');
  expect((await health()).jobs_waiting === 0, 'the job is still there');
  await until(async () => (await project('weak.bin'))?.analysisDepth, 'the depth in the saved project');
});

check('a stopped analysis leaves the project as it is', async () => {
  await bare('stopped.bin');
  await runCommand('Analyze on the online server');
  await titled('Analyze on the online server?');
  await pressed('Send and analyze', dialog);
  await titled('Analyzing on the online server');
  await pressed('Stop', dialog);
  await until(() => !dialog(), 'closed dialog');
  await until(async () => { const { ok, jobs_waiting: jobs } = await health(); return ok && !jobs; }, 'the end of the job');
  await pause(1500);
  expect(!functions().length && !alerts(), 'the result came all the same');
});

check('a link carries the names and comments, and never the program', async () => {
  await home();
  await analyzed(await launch('shared.bin'));
  const row = await select('main');
  await comment(row, 'from a colleague');
  await pressed('Save comment');
  await until(() => line(row)?.textContent.includes('from a colleague'), 'comment');
  const link = await shared('shared.bin');
  expect(link.startsWith(location.origin + '/#share='), 'the link is ' + link);
  const sent = await fetch(server + '/links/' + /share=([\w-]+)/.exec(link)[1]);
  expect(sent.ok, 'the server says ' + sent.status);
  const seen = await readable(await sent.blob());
  const word = ['RZWEBPRJ', 'shared.bin', 'from a colleague', link.split('.').at(-1)].find(word => seen.includes(word));
  expect(!word, 'the server can read ' + word);

  await followed(link);
  await titled('Shared project shared.bin');
  expect(fact('Comments') === '1' && Number(fact('Functions')) > 5 && dialog().textContent.includes('is in your library'), 'it says ' + dialog().textContent);
  await pressed('Cancel', dialog);
  // somebody else, who has only the link.
  await store('artifacts', 'readwrite', rows => request(rows.clear()));
  await store('contexts', 'readwrite', rows => request(rows.clear()));
  await followed(link);
  await titled('Shared project shared.bin');
  expect(dialog().textContent.includes('Choose the same file') && !await project('shared.bin'), 'it was stored before anybody said so');
  give(field('File of the shared project'), new Blob([page.tiny, 'other']), 'other.bin');
  await until(() => alerts().includes('other.bin is another file'), 'a refused file');
  give(field('File of the shared project'), new Blob([page.tiny, 'shared.bin']), 'here.bin');
  await until(() => !dialog(), 'the opened project');
  await until(() => functions().length > 5, 'functions of the shared project');
  open('main');
  await until(() => line(row)?.textContent.includes('from a colleague'), 'the comment of the shared project');
});

check('a link that is damaged or deleted says what to do', async () => {
  await home();
  await analyzed(await launch('ended.bin'));
  const link = await shared('ended.bin');
  await followed(link.slice(0, -3));
  await titled('Could not open the link');
  expect(alerts().includes('Copy the whole link again'), 'it says ' + alerts());
  await pressed('Close', dialog);
  await openSettings('Online server');
  await agreed(() => used('Delete the link to ended.bin', dialog));
  expect(asked[0].includes('Nobody can open it any more'), 'the question is ' + asked[0]);
  await until(() => !field('Delete the link to ended.bin'), 'a shorter list of links');
  await focused(() => field('Delete the link to shared.bin') ?? find('[role=tabpanel][data-state=active]'), 'the next link');
  await dismiss();
  await followed(link);
  await titled('Could not open the link');
  expect(alerts().includes('has ended') && button('Try again', dialog()), 'it says ' + alerts());
  await pressed('Close', dialog);
});

check('a key is made, a project is sent, and everything is deleted again', async () => {
  await home();
  await analyzed(await launch('sent.bin'));
  await runCommand('Send to the online server');
  await titled('Send sent.bin to the online server?');
  expect(!button('Send', dialog()), 'it can be sent without a key');
  type(field('Key you already have'), 'rzw_damaged');
  await pressed('Use key', dialog);
  await until(() => alerts().includes('This is no key'), 'a refused key');
  await pressed('Make a new key', dialog);
  await until(() => /rzw_\w{56}/.test(dialog().textContent) && says('Keep a copy in a safe place'), 'the new key');
  const [key] = /rzw_\w{56}/.exec(dialog().textContent);
  await until(() => document.activeElement === button('Copy key'), 'focus on the copy button');
  await pressed('Send', dialog);
  await until(() => !dialog(), 'the sent project');
  await fetch(server + '/files/zz.bin', { method: 'PUT', headers: { authorization: 'Bearer ' + key }, body: 'zz' });
  await openSettings('Online server');
  await until(() => field('Delete sent.bin.rzwebprj') && says('It answers.') && / of 256(\.0+)? MiB used\. Everything is deleted on /.test(dialog().textContent), 'the file and the state');
  expect(!dialog().textContent.includes(key), 'the key is shown without being asked for');
  const panel = () => find('[role=tabpanel][data-state=active]');
  await agreed(() => used('Delete sent.bin.rzwebprj', dialog));
  await until(() => !field('Delete sent.bin.rzwebprj'), 'a shorter list of files');
  await focused(() => field('Delete zz.bin'), 'the next file');
  await agreed(() => used('Delete zz.bin', dialog));
  await until(() => !field('Delete zz.bin'), 'an empty list of files');
  await focused(panel, 'the page of the settings');
  await agreed(() => used('Delete everything', dialog));
  await until(() => says('Nothing is stored yet.'), 'an empty account');
  await focused(panel, 'the page of the settings');
  const left = await (await fetch(server + '/files', { headers: { authorization: 'Bearer ' + key } })).json();
  expect(!left.files.length && !left.used, 'the server still has ' + JSON.stringify(left));
  await agreed(() => used('Forget key', dialog));
  await until(() => button('Make a new key', dialog()) && !localStorage.getItem('rzweb-online').includes(key), 'a forgotten key');
  await focused(() => button('Make a new key', dialog()), 'the button for a new key');
  await dismiss();
});

check('without the server everything else works, and its parts say so', async () => {
  await home();
  await analyzed(await launch('alone.bin'));
  await log('online server gone');
  const gone = 'The online server does not answer. Everything else works without it.';
  await runCommand('Share a link');
  await titled('Share a link to alone.bin');
  await used('Make link', dialog);
  await until(() => alerts().includes(gone), 'the reason for the link');
  await focused(() => button('Make link', dialog()), 'the button to try again');
  await pressed('Cancel', dialog);
  await runCommand('Analyze on the online server');
  await titled('Analyze on the online server?');
  await pressed('Send and analyze', dialog);
  await until(() => alerts().includes(gone), 'the reason for the analysis');
  await pressed('Cancel', dialog);
  await openSettings('Online server');
  await until(() => dialog().querySelector('[role=status]').textContent === gone, 'the state');
  await dismiss();
  open('main');
  await until(() => all('[data-offset]').length && ready('alone.bin'), 'the listing');
  await log('online server back');
});

await run('online server');
