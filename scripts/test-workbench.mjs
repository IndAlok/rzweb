// Exercise the production UI on Rizin's synthetic fixture set.
const log = text => fetch('/log?' + encodeURIComponent(text));
const select = value => document.querySelector(value);
const button = name => [...document.querySelectorAll('button')].find(item =>
  item.textContent.trim() === name && !item.disabled && item.getClientRects().length > 0);

async function until(probe, title) {
  const deadline = performance.now() + 60000;
  do {
    const value = probe();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 75));
  } while (performance.now() < deadline);
  throw new Error(title + ' timeout ' + document.body.innerText.slice(-640));
}

async function press(name) {
  (await until(() => button(name), name)).click();
}

function enter(control, value) {
  const prototype = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(control, value);
  control.dispatchEvent(new Event('input', { bubbles: true }));
}

function choose(control, value) {
  control.value = value;
  control.dispatchEvent(new Event('change', { bubbles: true }));
}

async function panel(name) {
  const tab = await until(() => button(name), name);
  tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
  tab.click();
}

async function attach(input, name, fileName = name) {
  const response = await fetch('/workbench/' + name);
  if (!response.ok) throw new Error('Missing fixture ' + name);
  const files = new DataTransfer();
  files.items.add(new File([await response.blob()], fileName));
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

async function open(name) {
  const input = await until(() => select('[aria-label="File upload"]'), 'file picker');
  await attach(input, name);
  (await until(() => button('Analyze'), 'open ' + name)).click();
  await until(() => select('[aria-label="Go to virtual address"]'), 'address in ' + name);
}

async function selectFunction(name) {
  const search = await until(() => select('[aria-label="Search functions"]'), 'find function');
  const short = name.split('.').pop();
  enter(search, short);
  const row = await until(() => [...document.querySelectorAll('[data-function-name]')]
    .find(el => el.dataset.functionName === name || el.dataset.functionName?.split('.').pop() === short), name);
  row.querySelector('[aria-label^="Open function "]').click();
  await panel('Disasm');
  await until(() => select('[data-offset="' + BigInt(row.dataset.functionAddress) + '"]'), 'disassembly for ' + name);
}

function labeled(text, query) {
  return [...document.querySelectorAll('label')].find(node => node.textContent.trim().startsWith(text))?.querySelector(query);
}

try {
  await navigator.serviceWorker.ready;
  await until(() => navigator.serviceWorker.controller, 'offline cache');
  await log('cached workbench fixtures');
  await open('dwarf4');
  await selectFunction('sym.area');
  (await until(() => button('Inspect selection'), 'instruction inspector')).click();
  await until(() => select('[role=dialog]')?.textContent.includes('push rbp') &&
    select('[role=dialog]')?.textContent.includes('"operands"'), 'native operand record');
  await press('Function');
  const variables = await until(() => select('[aria-label="Function variables"]'), 'variable table');
  if (!variables.textContent.includes('Point *')) throw new Error('missing named DWARF parameter');
  choose(labeled('Function edit', 'select'), 'rename-variable');
  choose(await until(() => labeled('Variable', 'select'), 'variable selector'), 'a');
  enter(labeled('New variable name', 'input'), 'point');
  await press('Apply edit');
  await until(() => select('[aria-label="Function variables"]')?.textContent.includes('point'), 'saved variable rename');
  await press('Decode overrides');
  const override = await until(() => labeled('Instruction bytes', 'input'), 'instruction size override');
  enter(override, '1');
  await press('Apply override');
  const decodeValue = () => [...document.querySelectorAll('[role=dialog] dt')]
    .find(node => node.textContent === 'Instruction size hint')?.nextElementSibling?.textContent;
  await until(() => decodeValue() === '1', 'verified instruction size hint');
  enter(await until(() => labeled('Instruction bytes', 'input'), 'clear instruction hint'), '');
  await press('Apply override');
  await until(() => decodeValue() === 'Automatic', 'cleared native instruction size hint');
  await press('Close');
  await panel('Explorer');
  await until(() => button('Import C header'), 'type import');
  await press('Import C header');
  const definition = await until(() => labeled('C declarations', 'textarea'), 'header editor');
  enter(definition, 'enum RzWebColor { RZ_DOT = 3, RZ_LINE = 5 };\nstruct RzWebPoint { int x; int y; enum RzWebColor c; };\n');
  (await until(() => button('Import declarations'), 'checked header import')).click();
  await until(() => !select('[role=dialog]'), 'header imported');
  enter(await until(() => select('[aria-label="Filter records"]'), 'type filter'), 'RzWebPoint');
  const point = await until(() => [...document.querySelectorAll('summary')].find(row =>
    row.textContent.includes('RzWebPoint')), 'saved structure');
  point.click();
  (await until(() => button('Type details'), 'type details')).click();
  await until(() => select('[aria-label="Native type record"]')?.textContent.includes('enum RzWebColor'), 'native type layout');
  await press('Close');
  enter(select('[aria-label="Filter records"]'), 'RzWebColor');
  (await until(() => [...document.querySelectorAll('summary')].find(row => row.textContent.includes('enum')), 'saved enum')).click();
  await press('Type details');
  let question;
  window.confirm = text => { question = text; return false; };
  enter(await until(() => labeled('New type name', 'input'), 'type rename'), 'RzWebDot');
  await press('Rename type');
  await until(() => question?.startsWith('RzWebColor is used by RzWebPoint.'), 'question about a type in use');
  await press('Close');
  await panel('Disasm');
  await until(() => select('[title="Snapshot this context"]:not(:disabled)'), 'snapshot');
  select('[title="Snapshot this context"]').click();
  await until(() => document.body.innerText.includes('Snapshot saved'), 'saved types and variables');
  await log('typed instruction, variable edit, C header import and layout OK');

  select('[title="Back to Home"]').click();
  await open('shapes-stripped');
  await panel('Explorer');
  const companion = await until(() => select('[aria-label="Debug file"]'), 'companion selector');
  await attach(companion, 'other.debug');
  await until(() => document.body.innerText.includes('build ID differs'), 'mismatched debug file');
  await attach(companion, 'shapes.debug');
  const source = await until(() => [...document.querySelectorAll('summary')].find(row =>
    row.textContent.includes('shapes.c:5')), 'source from the verified companion');
  if (!document.body.innerText.includes('Verified GNU debug link')) throw new Error('missing debug identity');
  source.click();
  await until(() => button('Disassembly'), 'source address link');
  await press('Disassembly');
  await until(() => select('[aria-label="Go to virtual address"]')?.placeholder !== '0x0', 'source jump');
  await panel('Explorer');
  await until(() => document.body.innerText.includes('Verified GNU debug link'), 'persisted companion');
  (await until(() => select('[aria-label="Remove shapes.debug"]:not(:disabled)'), 'remove button')).click();
  await until(() => !document.body.innerText.includes('Verified GNU debug link'), 'detached companion');
  await log('strict ELF debug identity, native source lines and detach OK');

  await selectFunction('entry.init0');
  // the first block is a jump target, before the function's entry.
  const block = select('[data-offset]').dataset.offset;
  await selectFunction('entry0');
  const bar = select('[aria-label="Go to virtual address"]');
  enter(bar, block);
  const listed = name => [...document.querySelectorAll('span')].some(node => node.textContent.startsWith(name + ' · '));
  const jump = '0x' + BigInt(block).toString(16);
  let mixed = false;
  const watch = new MutationObserver(() => { mixed ||= bar.placeholder === jump && listed('entry0'); });
  watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  bar.form.requestSubmit();
  await until(() => bar.placeholder === jump && listed('entry.init0'), 'owner of the block');
  watch.disconnect();
  if (mixed) throw new Error('old listing at a new address');

  select('[title="Back to Home"]').click();
  await open('tiny');
  await selectFunction('sym.inc');
  select('[title="Back to Home"]').click();
  await open('rebased');
  await selectFunction('sym.inc');
  select('[aria-label="Compare analysis"]').click();
  const baseline = await until(() => labeled('Baseline project', 'select'), 'comparison project');
  const tiny = await until(() => [...baseline.options].find(option => option.textContent.trim().startsWith('tiny ·')), 'saved tiny baseline');
  choose(baseline, tiny.value);
  const revision = await until(() => [...labeled('Baseline revision', 'select').options]
    .find(option => option.textContent.trim().startsWith('analysis ·')), 'baseline analysis revision');
  choose(labeled('Baseline revision', 'select'), revision.value);
  await press('Compare');
  await until(() => labeled('Scope', 'select'), 'analysis differences');
  choose(labeled('Scope', 'select'), 'functions');
  enter(select('[aria-label="Filter Analysis differences"]'), 'sym.inc');
  const diff = await until(() => select('[aria-label="Analysis differences records"] tbody tr'), 'function correspondence');
  if (!diff.textContent.includes('moved') || !diff.textContent.includes('name')) throw new Error('relocated function was not matched');
  (await until(() => button('Compare instructions'), 'instruction comparison')).click();
  await until(() => select('[role=dialog]')?.textContent.includes('Control flow blocks match'), 'normalized block addresses');
  choose(labeled('Show', 'select'), 'all');
  const instructions = await until(() => select('[aria-label="Instruction differences records"] tbody tr'), 'unchanged instructions');
  if (!instructions.textContent.includes('unchanged')) throw new Error('relocation changed the instruction semantics');
  await press('Close');
  select('[aria-label="Search workspace"]').click();
  choose(await until(() => labeled('Search in', 'select'), 'search domains'), 'instructions');
  enter(labeled('Search query', 'input'), 'push');
  await press('Find');
  await until(() => select('[aria-label="Workspace matches records"] tbody tr')?.textContent.includes('push'),
    'native instruction search');
  window.prompt = () => 'stack setup';
  await press('Save search');
  await until(() => labeled('Saved searches', 'select')?.value === 'stack setup', 'saved search');
  await press('Close');
  select('[aria-label="Search workspace"]').click();
  choose(await until(() => labeled('Saved searches', 'select'), 'stored queries'), 'stack setup');
  await until(() => labeled('Search query', 'input')?.value === 'push', 'recalled query');
  await log('PASS typed analysis, debug companion, revision comparison and saved search');
} catch (error) {
  await log('FAIL ' + error + '\n' + (error.stack || ''));
}
