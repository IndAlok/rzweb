// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-decompiler.mjs npm run test:offline
import {
  find, all, button, says, log, check, expect, until, launch, analyzed, home, functions, workspace, select, view, pane, choose, choice, line, address, listingName, fixture, run, longFunction, workers, comment, pause, settled, saveComment,
} from '/suite/page-kit.mjs';

const listing = () => find('[aria-label="Function listing"]');
const rows = () => [...listing()?.querySelectorAll('[role=row]') ?? []];
const mapped = () => [...listing()?.querySelectorAll('[title^="Open instruction at "]') ?? []];
const code = () => rows().map(row => row.textContent).join('\n');
const ready = () => rows().length && listing().getAttribute('aria-busy') === 'false';
const kept = async () => (await (await caches.open('rzweb-engine-data')).keys()).length;
const engines = () => [...find('[aria-label="Listing engine"]')?.options ?? []].map(option => option.value);

async function engine(name) {
  await until(ready, 'a listing');
  await until(() => engines().includes(name), 'the decompiler ' + name);
  choose(find('[aria-label="Listing engine"]'), name);
}

check('without a connection the listing says which decompiler could not be loaded, and retry reads it', async () => {
  await caches.delete('rzweb-engine-data');
  await workspace('tables', await fixture('tables'));
  await select('main');
  await settled(workers.at(-1));
  const signatures = await kept();
  await log('signatures gone');
  await view(listingName());
  await until(() => ready() && says('Ghidra could not be loaded. jsdec could not be loaded.'), 'the reason');
  expect(mapped().length > 0, 'the instructions of rizin are missing');
  await until(() => says('Ghidra cannot be used, because its files could not be read.') && says('Connect to the internet, then try again.'), 'the notice');
  await log('server online');
  if (button('Retry')) button('Retry').click();
  else await choice(() => find('[aria-label="More for the listing"]'), 'Retry');
  await until(() => ready() && /\bmain\(/.test(code()) && !says('could not be loaded. jsdec'), 'the lines of ghidra', 240000);
  expect(/\breturn\b/.test(code()) && !/\bpush\b/.test(code()), code());
  expect(await kept() === signatures + 4, 'the store got ' + (await kept() - signatures) + ' files');
});

check('the files of a decompiler stay for the next program, also without a connection', async () => {
  const files = await kept();
  await log('signatures gone');
  await home();
  await analyzed(await launch('again', await fixture('tables')));
  await select('main');
  await view(listingName());
  await until(() => ready() && /\bmain\(/.test(code()), 'the lines without a connection');
  expect(!says('could not be loaded'), 'it says that a file is missing');
  expect(await kept() === files, 'the store changed');
  await log('server online');
});

check('each decompiler writes the function, and its lines lead to the instructions', async () => {
  await workspace('tables', await fixture('tables'));
  await select('main');
  await view(listingName());
  await pane('none');
  for (const name of ['pdg', 'pdd', 'pdz']) {
    if (name === 'pdz' && !engines().includes(name)) continue;
    await engine(name);
    // retdec is 22 mib, minutes on a slow line.
    await until(() => ready() && mapped().length > 1 && !/\bpush\b/.test(code()), name, 240000);
    const failure = find('[role=alert]')?.textContent;
    // safari 14 and firefox 78 cannot start retdec, firefox 115 lacks memory for it on small computers.
    if (name === 'pdz' && failure && (failure.includes('this browser is too old for it') || navigator.userAgent.includes('Firefox/115.') && failure.includes('no memory was left'))) continue;
    expect(!failure, `${name} failed: ${failure}`);
  }
  await engine('pdg');
  await pane('disasm');
  const other = () => mapped().find(node => Number(node.dataset.to) !== Number(address()));
  const target = await until(() => ready() && other(), 'a line of another instruction');
  const at = target.dataset.to;
  target.click();
  await until(() => Number(address()) === Number(at) && line(address())?.getAttribute('aria-selected') === 'true', 'the instruction of the line');
});

check('a processor that no decompiler reads gets its instructions and the reason', async () => {
  await workspace('s390x', await fixture('s390x.o'));
  functions()[0].querySelector('[aria-label^="Open function "]').click();
  await view(listingName());
  await until(() => ready() && says('Ghidra and jsdec do not read sysz.'), 'the reason');
  await engine('pdg');
  await until(() => all('[role=alert]').some(node => node.textContent.includes('Ghidra does not read sysz.')), 'the refusal');
  expect(button('Retry') && says('Showing plain disassembly.') && rows().length, 'the instructions are gone or have another name');
});

const asks = engine => [...engine.sent.values()].includes('getDecompilation');
const long = async (name, times) => {
  await workspace(name, longFunction(times));
  await select('entry0');
};

check('a decompiler that ends the engine costs no change, and its function waits for a person', async () => {
  await long('deep', 5000);
  const engine = workers.at(-1);
  let pending = false, changed = false;
  engine.addEventListener('message', ({ data }) => { if (data.event !== 'persistence') return;
    ({ pending } = data);
    changed ||= pending;
  });
  await comment(address(), 'kept through the end');
  saveComment();
  await until(() => changed, 'the change');
  await view(listingName());
  await until(() => asks(engine) || engine.ended, 'the question for the listing');
  await until(() => !pending || engine.ended, 'the save before the decompiler');
  if (!engine.ended) engine.dispatchEvent(new MessageEvent('message', { data: {
    event: 'progress', phase: 'error', message: 'Rizin stopped unexpectedly (Maximum call stack size exceeded). Reopen the last saved version.', command: 'pdgj @ ' + address(),
  } }));
  await until(() => workers.at(-1) !== engine && says(`This function with ${(10001).toLocaleString('en')} blocks is too deeply nested for Ghidra in this browser.`), 'the reason');
  expect(!says('may have been lost'), 'it says that something is lost');
  const next = workers.at(-1);
  await pause(1500);
  expect(!asks(next) && !next.count('getDecompilation'), 'the listing started again by itself');
  for (const name of ['Start again', 'Open disassembly', 'Open graph', 'jsdec', 'Pseudo-disassembly']) expect(button(name), 'no way to ' + name);
  button('Pseudo-disassembly').click();
  await until(() => ready() && /\badd\b|\+=/.test(code()), 'the other listing');
  await view('Disasm');
  await until(() => says('kept through the end'), 'the comment');
});

check('a stop of a long listing reaches the view at once and the engine in ten seconds', async () => {
  let engine, stop;
  // not so many that it crashes the engine before a stop. safari 27 finishes the shortest too soon.
  for (const times of [1200, 2400, 3600]) {
    await long('stopped after ' + times, times);
    engine = workers.at(-1);
    await view(listingName());
    if (!find('[aria-label="Running work"]')) find('[title="Show running work"]').click();
    stop = await until(() => [...engine.sent.values()][0] === 'getDecompilation' && button('Stop') || ready() && mapped().length > 1 && 'done',
      () => `the stop, but ${engine.ended ? 'the engine ended and ' : ''}the view says ` + find('main[data-pane]').innerText.slice(0, 300));
    if (stop !== 'done') break;
  }
  expect(stop !== 'done', 'each listing was done before somebody could stop it');
  stop.click();
  await until(() => says('Stopped before the listing was done.') && button('Start again') && !says('Rendering function'), 'the word about the stop', 2000);
  await until(() => !asks(engine) || engine.ended, 'an engine that is free', 15000);
  await until(() => says('Stopped before the listing was done.') && button('Start again'), 'the choice after the stop');
  await view('Disasm');
  await until(() => line(address()), 'the instructions');
}, !(globalThis.crossOriginIsolated && globalThis.SharedArrayBuffer) && 'nothing can ask for a stop here');

run('decompiler');
