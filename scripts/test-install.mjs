// the app as an installed one: its manifest, files from the file manager and from the share sheet, a title for each window. run it with
// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-install.mjs npm run test:offline
import { button, check, expect, home, page, readDownloads, ready, run, runCommand, says, settled, until, workspace } from '/suite/page-kit.mjs';

const manifest = await (await fetch('/manifest.webmanifest')).json();
const saved = readDownloads();
let consumer;
Object.defineProperty(window, 'launchQueue', { configurable: true, value: { setConsumer(take) { consumer = take; } } });
const open = (name, bytes) => consumer({ files: [{ name, getFile: async () => new File([bytes], name) }] });

// the start page takes files from the moment it is shown.
async function start() {
  await workspace('install');
  consumer = undefined;
  await home();
  await until(() => consumer, 'the start page');
}

check('the manifest names icons and pages that exist', async () => {
  const at = new URL('/manifest.webmanifest', location);
  for (const { src, sizes } of manifest.icons) {
    const picture = await createImageBitmap(await (await fetch(new URL(src, at))).blob());
    expect(`${picture.width}x${picture.height}` === sizes, `${src} has ${picture.width}x${picture.height}`);
  }
  for (const address of [manifest.start_url, manifest.file_handlers[0].action]) {
    const frame = Object.assign(document.createElement('iframe'), { src: new URL(address, at) });
    document.body.append(frame);
    await until(() => frame.contentDocument?.querySelector('[aria-label="File upload"]'), 'the page at ' + address);
    frame.remove();
  }
  const endings = Object.values(manifest.file_handlers[0].accept).flat();
  expect(endings.length > 20 && endings.every(name => /^\.\w+$/.test(name)), 'the endings are ' + endings);
});

check('a file from the file manager is ready to analyze', async () => {
  await start();
  open('from-files', page.tiny);
  await until(() => says('Header preview') && says('from-files') && button('Analyze'), 'the opened file');
});

check('a project file from the file manager opens its project', async () => {
  await settled(await workspace('install'));
  await runCommand('Save project');
  const file = await saved('install.rzwebprj');
  await start();
  open('install.rzwebprj', file);
  (await until(() => button('Open the saved one'), 'the question about the saved project')).click();
  await until(() => ready('install'), 'the project');
});

check('a file that another app shares is ready to analyze', async () => {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position: fixed; inset: 0; width: 100%; height: 100%';
  document.body.append(frame);
  try {
    const text = () => frame.contentDocument?.body?.innerText ?? '';
    // webkit gives no files to a worker, and its browsers have no way to share with a page.
    if (/AppleWebKit/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent)) {
      frame.src = '/?shared';
      await until(() => text().includes('The shared file could not be read. Choose it here instead.'), 'the word about the shared file');
      return;
    }
    const { contentDocument: sender } = frame;
    sender.body.innerHTML = `<form method="post" enctype="multipart/form-data" action="${new URL(manifest.share_target.action, location.origin)}"><input type="file" name="${manifest.share_target.params.files[0].name}"></form>`;
    const data = new DataTransfer();
    data.items.add(new File([page.tiny], 'geteiltes programm'));
    sender.querySelector('input').files = data.files;
    sender.querySelector('form').submit();
    await until(() => text().includes('Header preview') && text().includes('geteiltes programm'), 'the shared file');
    expect(frame.contentWindow.location.search === '', 'the address is ' + frame.contentWindow.location.href);
    expect(!await (await caches.open('rzweb-shared')).match('file'), 'the shared file stays in the cache');
  } finally {
    frame.remove();
  }
});

check('the window has the name of its project', async () => {
  await workspace('install');
  expect(document.title === 'install - RzWeb', 'the title is ' + document.title);
  await home();
  await until(() => !document.title.includes('install'), 'the title of the start page');
});

run('install');
