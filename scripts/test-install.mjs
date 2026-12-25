// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-install.mjs npm run test:offline
import { analyzed, check, expect, find, fixture, give, log, menuItem, pause, runCommand, stroke, until, view, workspace } from '/suite/page-kit.mjs';
import { closeMenus } from '/suite/frame-kit.mjs';

check('an empty archive on the workbench', async () => {
  await workspace('tiny');
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(new File([Uint8Array.of(80, 75, 5, 6, ...new Array(18).fill(0))], 'empty.zip'));
  find('main').dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer }));
  await until(() => find('[role=dialog]'), 'a dialog');
  const seen = [];
  for (let i = 0; i < 4; i++) {
    await pause(4000);
    const box = find('[role=dialog]');
    seen.push(box?.innerText.replace(/\s+/g, ' ').slice(0, 500) + ' BUTTONS ' + [...box?.querySelectorAll('button') ?? []].map(b => (b.getAttribute('aria-label') ?? b.textContent) + (b.disabled ? ' (off)' : '')).join('|'));
  }
  throw Error('SEEN ' + [...new Set(seen)].join(' ### '));
});

const kinds = { dark: 'rizin-dark', contrast: 'contrast-dark', light: 'rizin-light', bright: 'contrast-light' };
let shown = [];
if (navigator.userAgent.includes("Chrome")) for (const [width, height, ...themes] of [[844, 390, 'dark', 'bright'], [640, 400, 'dark', 'contrast', 'light', 'bright'], [390, 800, 'dark', 'contrast', 'light'], [1280, 800, 'dark'], [1280, 800, 'contrast']]) {
  const size = `${width}x${height} ${themes}`;
  check(size + ' start', async () => {
    for (const frame of shown) frame.remove();
    shown = [];
    for (const [at, theme] of themes.entries()) {
      localStorage.setItem('rzweb-settings', JSON.stringify({ state: { theme: kinds[theme] }, version: 1 }));
      const frame = document.createElement('iframe');
      const across = Math.max(1, Math.floor(innerWidth / width));
      Object.assign(frame.style, { position: 'fixed', left: at % across * width + 'px', top: Math.floor(at / across) * height + 'px', width: width + 'px', height: height + 'px', border: 0, zIndex: 999, background: '#fff' });
      frame.src = '/?' + theme + width;
      document.body.append(frame);
      shown.push(frame);
      const doc = () => frame.contentDocument;
      await until(() => doc()?.querySelector('[aria-label="File upload"]') && !doc().querySelector('[aria-label="File upload"]').disabled, 'the start page');
      await pause(600);
      give(doc().querySelector('[aria-label="File upload"]'), await fixture('tables'), `tables ${theme} ${width}`);
      const main = () => [...doc().querySelectorAll('button')].find(b => b.textContent.trim() === 'Analyze' && !b.disabled);
      await until(() => main() && !doc().body.innerText.includes('Reading…'), 'the options');
    }
    await pause(600);
    throw Error('PICTURE ' + size + ' of a window of ' + innerWidth + ' by ' + innerHeight);
  });
  const scene = (name, act) => check(size + ' ' + name, async () => {
    for (const frame of shown) await act(frame.contentDocument);
    await pause(900);
    throw Error('PICTURE');
  });
  scene('Disasm', async doc => {
    [...doc.querySelectorAll('button')].find(b => b.textContent.trim() === 'Analyze')?.click();
    await until(() => doc.querySelector('main [data-offset]'), 'the listing', 120000);
    await until(() => !/Running aa|analysis is running/i.test(doc.body.innerText), 'the end of the analysis', 120000);
  });
  const out = async doc => {
    closeMenus(doc);
    for (let i = 0; i < 4 && doc.querySelector('[role=dialog]'); i++) { stroke(doc.activeElement ?? doc.body, 'Escape'); await pause(300); }
  };
  scene('Graph', async doc => { await out(doc); await view('Graph', doc); });
  scene('menu', async doc => { await out(doc); (doc.querySelector('[aria-label="Main menu"]') ?? doc.querySelector('[role=menubar] > [role=menuitem]')).click(); });
  scene('Settings', async doc => { await out(doc); await runCommand('Settings', doc); });
  if (width > 600) scene('Strings', async doc => { await out(doc); await view('Strings', doc); });
}

await run('install');
