// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-compat.mjs npm run test:offline, alone and with RZWEB_OLD=chrome87,
// firefox78 or safari14.
import {
  all, button, check, dismiss, expect, find, frame, give, home, listingName, log, longFunction, offer, openPalette, openSettings, page, pause, project, projectRow, question, request, run, says, shortcut, stroke, type, until, upload, view, workspace,
} from '/suite/page-kit.mjs';
import { closeMenus } from '/suite/frame-kit.mjs';

// older click events are mouse events and do not say what pressed.
function press(node, pointerType = 'mouse') {
  const at = { bubbles: true, cancelable: true, button: 0, detail: 1 };
  const pointer = { ...at, pointerId: 1, pointerType, isPrimary: true };
  node.dispatchEvent(new PointerEvent('pointerdown', pointer));
  node.dispatchEvent(new MouseEvent('mousedown', at));
  node.dispatchEvent(new PointerEvent('pointerup', pointer));
  node.dispatchEvent(new MouseEvent('mouseup', at));
  node.dispatchEvent(new PointerEvent('click', { ...pointer, pointerType: 'mouse' }));
}

check('a menu opens and closes with its button', async () => {
  await workspace('compat');
  const menu = () => find('[data-menu]');
  for (const node of [all('[role=menubar] > [role=menuitem]')[0], all('button[aria-haspopup=menu]')[0]].filter(Boolean)) {
    press(node);
    await until(menu, 'the menu of ' + node.textContent);
    press(node);
    await until(() => !menu(), 'the end of the menu');
    await pause(100);
    expect(!menu(), 'the button opened its menu again');
  }
});

// safari on ios sends a mouse click after the touch.
check('a finger opens a menu where its click calls itself a mouse', async () => {
  await workspace('compat');
  for (const node of [all('[role=menubar] > [role=menuitem]')[0], all('button[aria-haspopup=menu]')[0]].filter(Boolean)) {
    press(node, 'touch');
    await until(() => find('[data-menu]'), 'the menu of ' + node.textContent, 5000);
    closeMenus();
    await until(() => !find('[data-menu]'), 'the end of the menu');
  }
});

// safari 26 moves focus on this event, closing the search before the click.
check('a press on a result leaves the search open', async () => {
  const pressed = async (box, text) => {
    box.focus();
    type(box, text);
    const row = await until(() => offer(text), text + ' in the search');
    return !row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  };
  await home();
  shortcut('k', 'KeyK');
  const box = await until(() => find('[role=search] [role=combobox][aria-expanded=true]'), 'the search of the start page');
  expect(await pressed(box, 'Settings'), 'the start page loses the focus');
  stroke(box, 'Escape');
  await workspace('compat');
  expect(await pressed(await openPalette(), 'entry0'), 'the workspace loses the focus');
  await dismiss();
});

check('the control with the keyboard is marked', async () => {
  await workspace('compat');
  document.activeElement.blur();
  const node = find('[title="Back to home"]');
  node.focus();
  await frame();
  const { outlineStyle, outlineWidth } = getComputedStyle(node);
  // browsers snap line widths down to device pixels.
  expect(outlineStyle === 'solid' && parseFloat(outlineWidth) > 2 - 1 / devicePixelRatio, `the outline is ${outlineStyle} ${outlineWidth}`);
});

check('the page and its dialogs fill the window and no more', async () => {
  // the device runner widens the page on phones and tablets, which some measure wrongly.
  const wide = document.querySelector('meta[name=viewport]');
  const { content } = wide;
  for (const open of [home, () => workspace('compat')]) {
    await open();
    if (content === 'width=1280') {
      wide.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
      await until(() => innerWidth <= Math.max(screen.width, screen.height), 'the width of the device');
      await pause(500);
    }
    const app = find('.app-height').getBoundingClientRect();
    const [height, inner, whole] = [app.height, innerHeight, document.documentElement.scrollHeight];
    if (wide.content !== content) {
      wide.content = content;
      await pause(500);
    }
    expect(Math.abs(height - inner) < 2 && whole <= inner, `the page is ${height} high in ${inner}, its content ${whole}`);
  }
  await openSettings();
  await pause(300);
  const { top, bottom, height } = find('[role=dialog]').getBoundingClientRect();
  expect(top >= 0 && bottom <= innerHeight && height > 200, `the dialog goes from ${top} to ${bottom} in ${innerHeight}`);
  await dismiss();
});

check('every font of the page is asked for before a text needs it', async () => {
  // safari forgets a font face's status when another sheet arrives, not its file.
  const asked = performance.getEntriesByType('resource').map(entry => entry.name);
  const files = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]).filter(rule => rule.type === CSSRule.FONT_FACE_RULE)
    .map(rule => /([^/"]+\.woff2)/.exec(rule.style.getPropertyValue('src'))[1]);
  const missing = files.filter(file => !asked.some(name => name.endsWith('/' + file)));
  expect(files.length > 4 && !missing.length, `of ${files.length} fonts these are missing: ${missing.join(', ')}`);
});

check('a column is as wide as a letter, also after greek letters and lines were shown', async () => {
  for (const text of ['0a', 'π┌', '0a']) {
    const box = document.body.appendChild(document.createElement('div'));
    box.className = 'font-mono text-xs fixed left-0 top-0 whitespace-pre';
    box.innerHTML = '<div style="width: 100ch"></div><span></span>';
    box.lastChild.textContent = text.repeat(50);
    const { fontSize, fontFamily } = getComputedStyle(box);
    await document.fonts.load(fontSize + ' ' + fontFamily, text);
    await pause(300);
    const [column, letters] = [...box.children].map(node => node.getBoundingClientRect().width);
    box.remove();
    expect(Math.abs(column - letters) < 2, `100 columns have ${column} px, 100 letters ${letters} px at ${text}`);
  }
});

check('hidden parts are hidden and buttons have no border of the browser', async () => {
  await workspace('compat');
  const node = document.createElement('div');
  node.innerHTML = '<p hidden>away</p><button type="button">plain</button>';
  find('#root').append(node);
  const [away, plain] = node.children;
  const { borderTopWidth, backgroundColor } = getComputedStyle(plain);
  const seen = `${away.getClientRects().length} ${borderTopWidth} ${backgroundColor}`;
  node.remove();
  expect(seen === '0 0px rgba(0, 0, 0, 0)', 'they look like ' + seen);
});

check('single letters can be switched off', async () => {
  await workspace('compat');
  const questions = [];
  const { prompt } = window;
  window.prompt = title => { questions.push(title); return null; };
  const listing = await until(() => find('[aria-label="Instructions"]'), 'the listing');
  const letters = async on => {
    await openSettings();
    const box = await until(() => find('#letter-keys'), 'the setting');
    if (box.checked !== on) box.click();
    await dismiss();
    listing.focus();
    stroke(listing, 'n');
    await pause(300);
  };
  await letters(false);
  stroke(listing, ';');
  await pause(300);
  expect(!questions.length && !find('[aria-label="Instruction comment"]'), 'the letter still does something');
  stroke(listing, 'F10', { shiftKey: true });
  listing.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  const rename = await until(() => all('[data-menu] [role=menuitem]').find(row => row.textContent.startsWith('Rename')), 'the menu of the row');
  expect(rename.textContent === 'Rename', 'the menu shows ' + rename.textContent);
  closeMenus();
  await letters(true);
  await until(() => questions.includes('New function name'), 'the question for a name');
  window.prompt = prompt;
});

// a russian layout types its own letters on the latin keys.
check('keys of the views work on a keyboard with other letters', async () => {
  await workspace('compat');
  let copied;
  const own = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { copied = text; } } });
  const mod = /mac|iphone|ipad|ipod/i.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  const keys = { a: ['\u0444', 'KeyA'], c: ['\u0441', 'KeyC'], f: ['\u0430', 'KeyF'] };
  const press = (node, letter) => {
    node.focus();
    stroke(node, keys[letter][0], { code: keys[letter][1], ...mod });
    return pause();
  };
  const copies = async node => {
    copied = undefined;
    void press(node, 'c');
    return until(() => copied, 'a copy');
  };
  const rows = await until(() => find('[aria-label="Instructions"]'), 'the listing');
  await press(rows, 'a');
  expect((await copies(rows)).split('\n').filter(line => line.startsWith('0x')).length === Number(rows.getAttribute('aria-rowcount')), 'not every instruction was copied: ' + copied);
  stroke(rows, 'Escape');
  await view(listingName());
  const code = (await until(() => find('[aria-label="Function listing"] [aria-rowindex]'), 'the lines')).closest('[role=grid]');
  await press(code, 'a');
  expect((await copies(code)).split('\n').length === Number(code.getAttribute('aria-rowcount')), 'not every line was copied: ' + copied);
  await press(code, 'f');
  await until(() => document.activeElement === find('[aria-label="Search listing"]'), 'the search of the listing');
  await view('Strings');
  const table = (await until(() => find('[aria-label="Strings records"] td'), 'the strings')).closest('[role=grid]');
  table.focus();
  stroke(table, 'Home');
  await pause();
  await copies(table);
  await press(table, 'f');
  await until(() => document.activeElement === find('[aria-label="Filter Strings"]'), 'the filter of the table');
  if (own) Object.defineProperty(navigator, 'clipboard', own);
  else delete navigator.clipboard;
});

check('a small device is told when a file needs more memory than it has', async () => {
  await home();
  const { prototype } = Navigator;
  const own = Object.getOwnPropertyDescriptor(prototype, 'deviceMemory');
  const device = size => Object.defineProperty(prototype, 'deviceMemory', { configurable: true, get: () => size });
  const words = 'This needs about 0.5 GiB of memory, and this device has 0.5 GiB. The browser may close the page.';
  device(0.5);
  give(upload(), page.tiny, 'small');
  (await until(() => button('Analyze'), 'the button for the analysis')).click();
  await until(() => says(words), 'the word about the memory');
  await pause(500);
  expect(says(words) && !button('Analyze').disabled, 'the file opened over the word about the memory');
  find('[aria-label="Clear file"]').click();
  const facts = () => find('[aria-label="File facts"]');
  await until(() => !facts(), 'the empty form');
  device(8);
  give(upload(), page.tiny, 'small');
  await until(facts, 'the facts of the file');
  expect(!says(words), 'a large device is warned as well');
  if (own) Object.defineProperty(prototype, 'deviceMemory', own);
  else delete prototype.deviceMemory;
});

const notice = async (forget, sandbox, start) => {
  // before chrome 110 such a frame asks the server, not the offline worker.
  await log('server online');
  const frame = document.createElement('iframe');
  if (sandbox) frame.sandbox = sandbox;
  let page = await (await fetch('/index.html')).text();
  // the frame has this page's policy. firefox may not resolve 'self' there, and 115 loads no script.
  const [tag, address] = /<script src="([^"]*start\.js)"><\/script>/.exec(page);
  const first = await (await fetch(address)).text();
  page = page.replace(tag, () => `<script nonce="suite">${first}<\/script>`);
  frame.srcdoc = page.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '').replace(/<head>/i, found => found + (forget ? `<script nonce="suite">${forget}<\/script>` : ''))
    .replace(/<script type="module"[^>]*><\/script>/g, found => start ?? found).replace(/<script(?![^>]*nonce)/g, '<script nonce="suite"');
  document.body.append(frame);
  await new Promise(resolve => { frame.onload = resolve; });
  const { contentDocument: inside, contentWindow } = frame;
  await pause(500);
  const loaded = contentWindow.performance.getEntriesByType('resource');
  const seen = { text: inside.body.innerText.trim(), engine: loaded.some(({ name }) => name.includes('/runtime/')), told: contentWindow.told };
  frame.remove();
  return seen;
};

check('on android a file is chosen without a question for the camera', async () => {
  await home();
  find('[aria-label="Clear file"]')?.click();
  await until(() => !says('Header preview'), 'the empty form');
  const agent = navigator.userAgent, own = globalThis.showOpenFilePicker;
  const answers = [() => Promise.reject(new DOMException('', 'AbortError')), async () => [{ getFile: async () => new File([page.tiny], 'picked.bin') }]];
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Linux; Android 10; K)' });
  let asked = 0, usual = 0;
  globalThis.showOpenFilePicker = () => answers[asked++]();
  const count = event => { if (!event.defaultPrevented) { usual++; event.preventDefault(); } };
  addEventListener('click', count);
  try {
    upload().click();
    await pause(100);
    expect(asked === 1 && !usual && !says('Header preview'), `after going back: ${asked} ${usual}`);
    upload().click();
    await until(() => says('picked.bin') && says('ELF, x86-64'), 'the chosen file');
    expect(asked === 2 && !usual, `the usual picker opened ${usual} times`);
    answers.push(() => Promise.reject(new DOMException('', 'SecurityError')));
    upload().click();
    await until(() => usual === 1, 'the usual picker where the other one is refused');
  } finally {
    removeEventListener('click', count);
    delete navigator.userAgent;
    if (own) globalThis.showOpenFilePicker = own; else delete globalThis.showOpenFilePicker;
    expect(navigator.userAgent === agent, 'the name of the browser is back');
  }
});
check('a browser that cannot run the engine is told what to use', async () => {
  // a deleted WebAssembly can come back.
  const off = await notice('Object.defineProperty(window, "WebAssembly", { value: undefined });');
  expect(/^RzWeb needs WebAssembly, which is turned off in this browser: .+\.$/.test(off.text), 'without webassembly it says ' + off.text);
  const old = await notice('delete String.prototype.replaceAll;');
  const help = /Mac OS X/.test(navigator.userAgent) && 'ontouchend' in document ? 'update this device to iOS 14.5 or newer.' : 'open it in Chrome 87, ';
  expect(old.text.startsWith('This browser is too old for RzWeb: ' + help) && old.text.endsWith('.'), 'without replaceAll it says ' + old.text);
  const early = await notice('WebAssembly.validate = () => false;');
  expect(/^This browser is too old for RzWeb: /.test(early.text), 'without a part of webassembly it says ' + early.text);
  // the browser may prefetch the scripts, but nothing starts them.
  expect(!off.engine && !old.engine && !early.engine, 'the engine was loaded');
  const { text } = await notice('', 'allow-same-origin');
  expect(text.includes('RzWeb needs JavaScript: turn it on for this site.'), 'without scripts it says ' + text);
});

check('a page that does not start says why', async () => {
  const { text, told } = await notice('addEventListener("error", event => { window.told = window.told || event.message; }, true);', '', '<script type="module" nonce="suite">a ||<\/script>');
  // safari 15 and older report a broken module without saying why.
  const words = told ? /RzWeb could not start\. .*Firefox 78.* The browser says: .*syntax/i : /RzWeb could not start, because a part of it did not load\. Reload the page/;
  expect(words.test(text), 'it says ' + text);
  const lost = await notice('', '', '<script type="module" src="/assets/lost.js"><\/script>');
  expect(lost.text.includes('RzWeb could not start, because a part of it did not load. Reload the page.'), 'without a file it says ' + lost.text);
});

check('an analysis in another window counts as running until that window is gone', async () => {
  // webkit asks the server, not the offline worker, for a frame's engine.
  await log('server online');
  await home();
  const other = Object.assign(document.createElement('iframe'), { src: '/', width: 1280, height: 800 });
  document.body.append(other);
  const inside = selector => other.contentDocument?.querySelector(selector);
  give(await until(() => inside('[aria-label="File upload"]'), 'the second window'), longFunction(6000), 'elsewhere');
  (await until(() => button('Analyze', other.contentDocument), 'analyze in the second window')).click();
  await until(async () => (await project('elsewhere'))?.jobDetail, 'the running analysis');
  const read = async () => {
    await workspace('compat');
    await home();
    return (await until(() => projectRow('elsewhere'), 'the project')).innerText;
  };
  const before = await read();
  expect((await project('elsewhere')).job === 'analyzing', 'the analysis was too short for this check');
  expect(before.includes('The analysis runs in another window.'), 'the list says ' + before);
  other.remove();
  await until(async () => (await read()).includes('Analysis ended unexpectedly'), 'the end of the analysis');
});

// a safari private window keeps no blobs.
async function keepsBlobs() {
  const open = indexedDB.open('blobs');
  open.onupgradeneeded = () => open.result.createObjectStore('all');
  const db = await request(open);
  try {
    await request(db.transaction('all', 'readwrite').objectStore('all').put(new Blob(['a']), 'one'));
    return true;
  } catch {
    return false;
  } finally {
    db.close();
    indexedDB.deleteDatabase('blobs');
  }
}

check('an extension runs, and safari 14 is told that it starts none', async () => {
  await workspace('alpha');
  await view('Scripts');
  (await until(() => button('largest-functions.js'), 'the sample')).click();
  await until(() => says('This extension runs apart from the page.'), 'the text of the extension');
  button('Run').click();
  button('Allow and run', await until(question, 'the question about it')).click();
  const refused = () => says('The browser did not start the extension.');
  await until(() => find('section[aria-label="Largest functions"]') || refused(), 'its table');
  expect(Boolean(refused()) === /Version\/14\./.test(navigator.userAgent), refused() ? 'it did not start' : 'it started');
});

check('a file above 100 MiB is stored in parts, and opens', async () => {
  const keeps = await keepsBlobs();
  await home();
  const piece = new Blob([new Uint8Array(2 ** 20)]);
  give(upload(), new Blob([page.tiny, ...Array(101).fill(piece)]), 'large');
  const start = () => button('Open without analysis');
  (await until(start, 'the way without analysis')).click();
  const words = () => document.querySelector('[role=alert]')?.innerText;
  const opened = () => until(() => find('main [data-offset]') || words(), 'the listing', 120000);
  if (!keeps) {
    await until(words, 'the reason');
    expect(words().includes('This private window cannot store files above 100 MiB. Open it as a private workspace'), words());
    expect(!await project('large'), 'a file that is not there is in the library');
    button('Open without saving').click();
    await until(() => !words(), 'the end of the reason');
    await opened();
    expect(!words(), words());
    return;
  }
  await opened();
  expect(!words(), words());
  expect((await project('large')).fileSize > 101 * 2 ** 20, 'the library has another size');
});

await run('compat');
