// editing and running an analysis in the production ui.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-analysis.mjs npm run test:offline
import {
  find, all, button, says, check, expect, until, type, choose, give, upload, fixture, entered, analyzed, resume, home, settled, workspace,
  address, view, select, go, dismiss, run, comment, history, rename, functions, named, listing, program, runCommand, choice, rowChoice, records, details, explorer, reads, recordType,
} from '/suite/page-kit.mjs';

const dialog = () => find('[role=dialog]');
const field = (label, kind = 'input') => [...dialog()?.querySelectorAll('label') ?? []]
  .find(node => node.textContent.trim().startsWith(label))?.querySelector(kind);
const press = async (name, root) => (await until(() => button(name, root ?? dialog() ?? document), name)).click();

async function inspect(tab) {
  await press('Inspect selection', document);
  await press(tab);
}
async function edit(kind) {
  choose(await until(() => field('Function edit', 'select'), 'function form'), kind);
}
const signature = () => dialog()?.querySelector('article .font-mono')?.textContent;
// the inspector stays open while it saves.
const leave = async () => {
  await until(() => button('Instruction', dialog()), 'the end of the edit');
  await dismiss();
};

check('the prototype form starts from the current signature and changes only what was edited', async () => {
  await workspace('debug-pie', await fixture('debug-pie'));
  await select('main');
  await inspect('Function');
  await until(() => signature(), 'the function');
  const form = () => [field('Name in prototype'), field('Return type'),
    ...all('[role=dialog] form label').filter(node => node.textContent.startsWith('Argument ')).map(node => node.querySelector('input'))]
    .map(input => input?.value).join('|');
  await edit('prototype');
  await until(() => form() === 'dbg.main|int|n|int|v|char **', 'the current signature in the form, not ' + form());
  await press('Apply edit');
  await until(() => says('No change'), 'an unchanged function');

  await edit('prototype');
  type(field('Argument 2 type'), 'const char **');
  field('Takes more arguments').click();
  await press('Apply edit');
  await until(() => signature() === 'int dbg.main(int n, const char **v, ...);', 'the new signature, not ' + signature());
  await edit('prototype');
  await until(() => field('Takes more arguments')?.checked, 'the open argument list');
  field('Takes more arguments').click();
  type(field('Argument 2 type'), 'char **');
  await press('Apply edit');
  await until(() => signature() === 'int dbg.main(int n, char **v);', 'the first signature again, not ' + signature());
  await leave();
});

async function importTypes(source) {
  let asked = '';
  await view('Explorer');
  await choice(() => button('More', find('main')), 'Import C header');
  type(await until(() => field('C declarations', 'textarea'), 'the header form'), source);
  const { confirm } = window;
  window.confirm = text => { asked = text; return false; };
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await until(() => asked === 'Discard these declarations? They are not in the project yet.' && !find('[data-question]'), 'the question, not ' + asked);
  expect(field('C declarations', 'textarea')?.value === source, 'the declarations are gone');
  window.confirm = confirm;
  await press('Import declarations');
  await until(() => !dialog(), 'the imported types');
}
const fields = () => find('[aria-label="Native type record"]')?.textContent;
async function openType(table, name) {
  await explorer(table, name);
  const row = () => all('main [aria-label$=" records"] tbody tr').find(row => reads(row).Name === name);
  const root = await details(row);
  (await until(() => button('Type details', root), 'the button for the type')).focus();
  document.activeElement.click();
  return until(fields, 'the fields of ' + name);
}
async function removeType(table, name) {
  await openType(table, name);
  let asked;
  window.confirm = text => { asked = text; return true; };
  await press('Remove type');
  await until(() => asked === `Remove type ${name} from this project? The other types stay.`, 'the question, not ' + asked);
  await until(() => !dialog(), 'the removed type');
}

check('types, fields and signatures stay the same after opening a project again', async () => {
  await workspace('debug-pie', await fixture('debug-pie'));
  await importTypes('enum mode { FAST = 1, SLOW = 7 }; struct ops { int (*open)(int fd, char *path); int refs[3]; enum mode mode; };');
  const details = async (table, name) => {
    const shown = await openType(table, name);
    await dismiss();
    return shown;
  };
  const read = async () => {
    const types = [await details('tsj', 'ops'), await details('tej', 'mode')];
    await select('main');
    await inspect('Function');
    types.push(await until(signature, 'the signature of main'));
    await dismiss();
    return types;
  };
  const before = await read();
  expect(before[0].includes('08openint (*open)(int fd, char *path)812refsint [3]204modeenum mode'), 'the fields read ' + before[0]);
  expect(before[1].includes('"SLOW": 7') && /^int \S*main\(int n, char \*\*v\)/.test(before[2]), 'read ' + before.join(' | '));
  await home();
  await settled(await resume('debug-pie'));
  const after = await read();
  expect(after.join('\n') === before.join('\n'), 'after opening it again: ' + after.join(' | '));
  await removeType('tsj', 'ops');
  await removeType('tej', 'mode');
});

check('a new definition of a type reaches the types that use it', async () => {
  await workspace('debug-pie', await fixture('debug-pie'));
  await importTypes('struct inner { int a; }; struct outer { struct inner first; struct inner second; };');
  const define = async source => {
    await press('Edit definition');
    const text = await until(() => field('Definition of inner', 'textarea'), 'the definition');
    expect(document.activeElement === text, 'the focus is not in the definition');
    const before = text.value;
    type(text, source);
    await press('Save definition');
    return before;
  };
  let question;
  window.confirm = text => Boolean(question = text);
  const old = await openType('tsj', 'inner');
  const prefilled = await define('struct inner { nosuch a; };');
  expect(prefilled.replace(/\s+/g, ' ') === 'struct inner { int a; };', 'the form starts with ' + prefilled);
  await until(() => dialog()?.querySelector('[role=alert]')?.textContent.includes('nosuch') || says('inner.a'), 'the reason of the refusal');
  expect(question === 'inner is used by outer. Change them too?', 'the question reads ' + question);
  await press('Cancel');
  await until(() => question.startsWith('Discard these declarations?') && fields(), 'the type again');
  expect(fields() === old, 'a refused definition changed ' + fields());
  await define('struct inner { long a; short b; };');
  await until(() => button('Edit definition', dialog()) && fields()?.includes('82bshort'), 'the new definition, not ' + fields());
  await dismiss();
  await until(() => document.activeElement === button('Type details', find('main')), 'the focus on the button that opened it, it is on ' + document.activeElement?.outerHTML.slice(0, 200));
  const outer = await openType('tsj', 'outer');
  expect(outer.includes('016firststruct inner1616secondstruct inner'), 'outer reads ' + outer);
  await dismiss();
  await removeType('tsj', 'outer');
  await removeType('tsj', 'inner');
});

check('a type with a name of 300 characters fits its dialogs', async () => {
  await workspace('debug-pie', await fixture('debug-pie'));
  const name = 'long_' + 'x'.repeat(295);
  await importTypes(`struct ${name} { int a; };`);
  const wide = [];
  const look = where => {
    for (const box of [dialog(), ...dialog().querySelectorAll('div')]) if (box.scrollWidth > box.clientWidth + 1 && box.clientWidth) wide.push(`${where}: ${box.scrollWidth - box.clientWidth} px are cut off`);
  };
  await openType('tsj', name);
  look('details');
  await press('Edit definition');
  await until(() => field('Definition of ' + name, 'textarea'), 'the definition');
  look('definition');
  await press('Cancel');
  await until(() => button('Edit definition', dialog()), 'the details again');
  await dismiss();
  expect(!wide.length, wide.join());
  await removeType('tsj', name);
});

const hex = text => text.match(/../g).map(byte => parseInt(byte, 16));
// 0x401000 calls 0x401028 and 0x401043, which exits. the code behind that call is unreachable.
const calls = hex('554889e54883ec10897dfc8b7dfce81500000089c7e829000000554889e5eb02112274039090c3c3'
  + '554889e5897dfc837dfc057e07b8010000005dc3b8020000005dc3b83c0000000f05f4b807000000c3');
// lea rax, [0x401014]; add rax, 0; jmp rax; three bytes of data; mov eax, 60; syscall; ret
const indirect = hex('554889e5488d05090000004883c000ffe0112233b83c0000000f05c3');

const blocks = () => all('[aria-label="Function blocks"] li').map(row => row.textContent.replace(/0x0*/g, '').replace('Remove', ''));
const sees = (expected, what) => until(() => blocks().join('|') === expected.join('|'), what + ', not ' + blocks().join('|'));
const whole = ['40100032 bytesjumps to 401022', '4010222 bytesjumps to 401027or continues at 401024', '4010243 bytes', '4010271 byte'];

check('a function is cut, marked and built again from the inspector', async () => {
  await workspace('calls', program(calls));
  await select('entry0');
  await inspect('Function');
  await sees(whole, 'the blocks of entry0');
  await edit('resize');
  type(field('Exclusive end address'), 'main');
  await press('Apply edit');
  await until(() => says('"main" is not an address such as 0x1000.'), 'the refusal');
  type(await until(() => !field('Exclusive end address').disabled && field('Exclusive end address'), 'the form again'), '0x40101a');
  button('Apply edit', dialog()).focus();
  await press('Apply edit');
  await until(() => says('Function updated: size from 40 to 26 bytes, blocks from 4 to 1, references from 4 to 3'), 'the smaller function');
  await sees(['40100026 bytes'], 'one block');
  expect(document.activeElement === field('Function edit', 'select'), 'the focus is on ' + document.activeElement?.outerHTML.slice(0, 200));
  await edit('reanalyze');
  await press('Apply edit');
  await sees(whole, 'all blocks after a new analysis');
  const list = find('[aria-label="Function blocks"]');
  list.closest('details').open = true;
  find('[aria-label="Function blocks"] [aria-label$="401022"]').click();
  await sees(whole.filter((_, i) => i !== 1), 'three blocks');
  await edit('add-block');
  type(field('Block address'), '0x401022');
  type(field('Block bytes'), '2');
  await press('Apply edit');
  await sees(whole, 'the block again');
  expect(list.isConnected && list.closest('details').open, 'the list of blocks closed');
  await leave();

  const mark = async (name, expected) => {
    await select('00401043');
    await inspect('Function');
    await until(() => signature(), 'the callee');
    const option = await until(() => [...field('Function edit', 'select').options].find(item => item.textContent.trim() === name), name);
    await edit(option.value);
    await press('Apply edit');
    await until(() => !field('Function edit', 'select')?.value, name);
    await leave();
    await select('entry0');
    await inspect('Function');
    await sees(expected, name);
    await dismiss();
  };
  await mark('Mark as never returning', ['40100026 bytes']);
  await mark('Mark as returning', whole);
});

check('an indirect jump follows the target from a hint', async () => {
  await workspace('indirect', program(indirect));
  await select('entry0');
  await inspect('Function');
  await until(() => blocks().length, 'the blocks');
  const before = blocks();
  await dismiss();
  await go('0x40100f');
  const target = async (address, shown) => {
    await inspect('Decode overrides');
    choose(await until(() => field('Operation', 'select'), 'the overrides'), 'target');
    type(await until(() => field('Target address'), 'the target'), address);
    await press('Apply override');
    await until(() => [...dialog()?.querySelectorAll('dt') ?? []]
      .find(node => node.textContent === 'Branch target')?.nextElementSibling.textContent.replace(/0x0*/, '') === shown, shown);
    await press('Function');
  };
  await target('0x401014', 'Jumps to 401014');
  await sees(['40100017 bytesjumps to 401014', '4010148 bytes'], 'two blocks');
  await leave();
  await target('', 'Automatic');
  await sees(before, 'the blocks as before');
  await leave();
});

check('a number is shown in another form, and the Explorer lists the hint', async () => {
  await workspace('calls', program(calls));
  await importTypes('enum mode { SLOW = 1, FAST = 2 };');
  const show = async (kind, name) => {
    await go('0x401035');
    await view('Disasm');
    await inspect('Decode overrides');
    choose(await until(() => field('Operation', 'select'), 'the overrides'), kind);
    if (kind === 'enum') type(await until(() => field('Enum'), 'the enum'), name);
    else choose(await until(() => field('Base', 'select'), 'the bases'), name);
    await press('Apply override');
  };
  await show('enum', 'speed');
  await until(() => says('Rizin has no enum named speed.'), 'the refusal');
  await leave();
  await show('enum', 'mode');
  await until(() => dialog()?.querySelector('dd')?.textContent === 'mov eax, mode.SLOW', 'the enum value in the dialog');
  await leave();
  await until(() => listing().includes('mode.SLOW'), 'the enum value in the listing');
  await show('number-base', 'binary');
  await until(() => dialog()?.querySelector('dd')?.textContent === 'mov eax, 1b', 'the binary number');
  await leave();
  const row = await explorer('ahlj', 'Number as binary');
  expect(reads(row())['Virtual address'] === '0x401035', 'the row reads ' + row().textContent);
  await press('Disassembly', await details(row));
  await until(() => listing().includes('1b'), 'the instruction');
  await show('number-base', '');
  await until(() => dialog()?.querySelector('dd')?.textContent === 'mov eax, 0x01', 'the usual number');
  await leave();
  await view('Explorer');
  await recordType('ahlj');
  await until(() => says('No hints.'), 'an empty list');
  await removeType('tej', 'mode');
});

check('an open project goes deeper, searches a range and keeps names and removed functions', async () => {
  await home();
  give(await until(upload, 'home page'), new Blob([await fixture('stripped'), 'deeper']), 'deeper');
  const depth = await until(() => all('label').find(label => label.textContent.startsWith('Analysis depth'))?.querySelector('select'), 'the depth');
  const usual = depth.value;
  choose(depth, '1');
  (await until(() => button('Analyze'), 'analyze button')).click();
  await analyzed(await entered('deeper'));
  await until(() => functions().length === 6, 'the functions of the first stage');
  const plan = () => dialog()?.querySelector('form [role=status]')?.textContent;
  const open = async name => {
    await runCommand('Run analysis');
    (await until(() => field(name), name)).click();
  };
  const finish = async (phrase, count) => {
    await press('Run analysis');
    await until(() => !dialog() && says(phrase), phrase);
    await until(() => functions().length === count, count + ' functions, not ' + functions().length);
  };
  await rename('00001080', 'start_here');
  await until(() => named('start_here'), 'the new name');

  await open('Single passes');
  await until(() => plan() === 'Choose at least one pass.' && !button('Run analysis', dialog()), 'a reason to wait');
  field('Functions by first instructions').click();
  type(field('From address'), '0x1139');
  type(field('To address'), '0x9000');
  await press('Run analysis');
  await until(() => dialog()?.querySelector('[role=alert]')?.textContent === 'The range must fit inside executable mappings.', 'the refusal');
  type(field('To address'), '0x1165');
  await finish('Finished aap. 7 functions (1 more)', 7);

  await open('Deep (aaaa)');
  await until(() => plan() === 'Runs aaa, aaaa.', 'the missing stages, not ' + plan());
  await finish('Analysis complete. 9 functions (2 more)', 9);
  await select('00001165');
  await inspect('Function');
  await edit('remove');
  window.confirm = () => true;
  await press('Apply edit');
  await until(() => functions().length === 8, 'the removed function');
  await leave();

  await open('Deep (aaaa)');
  await until(() => /^Runs aa, aaa, aaaa again\. That took .* last time\.$/.test(plan()), 'all stages, not ' + plan());
  button('Run analysis', dialog()).click();
  await finish('A function that you removed was found again and removed.', 8);
  expect(named('start_here') && !named('00001165'), 'the edits did not survive');
  // what the engine answers now comes after all that was asked before.
  await inspect('Instruction');
  await until(() => find('[role=dialog] article'), 'the instruction');
  await dismiss();
  await history();
  expect(all('[aria-label="All edits"] li').filter(row => row.textContent.includes('8 functions, ')).length === 1, 'one click more ran it twice');
  expect(/Analysis: aa, aaa, aaaa\. 8 functions, \d+ references, \d+% of the code in functions\. Took /.test(find('[role=dialog] article').innerText),
    'the revision says ' + find('[role=dialog] article').innerText);
  await dismiss();
  await home();
  await settled(await resume('deeper'));
  expect(functions().length === 8 && !find('[aria-label="Analysis"]'), 'the opened project is not complete');
  await home();
  give(await until(upload, 'home page'), new Blob([await fixture('stripped')]), 'other');
  choose(await until(() => all('label').find(label => label.textContent.startsWith('Analysis depth'))?.querySelector('select'), 'the depth'), usual);
});

check('a corrected function stays corrected in a deep analysis, and the comparison names what changed', async () => {
  await workspace('corrected', program(calls));
  const start = await select('entry0');
  await comment('0x401015', 'never comes back');
  find('[aria-label="Instruction comment"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await until(() => listing().includes('never comes back'), 'the comment');
  await inspect('Function');
  await edit('resize');
  type(field('Exclusive end address'), '0x40101a');
  await press('Apply edit');
  await sees(['40100026 bytes'], 'one block');
  await leave();
  go('0x40101a');
  await until(() => BigInt(address()) === 0x40101an, 'the bytes behind the call');
  await inspect('Decode overrides');
  choose(await until(() => field('Operation', 'select'), 'the overrides'), 'mark-data');
  type(await until(() => field('Data bytes'), 'the size'), '14');
  await press('Apply override');
  await until(() => says('Analysis override saved'), 'the data mark');
  await leave();
  await runCommand('Run analysis');
  (await until(() => field('Deep (aaaa)'), 'the depths')).click();
  await press('Run analysis');
  await until(() => !dialog() && says('Analysis complete. 3 functions, 3 references'), 'the deep analysis');

  await runCommand('Compare analysis');
  const revision = await until(() => [...field('Baseline revision', 'select')?.options ?? []]
    .find(option => option.textContent.includes('Comment at 0x401015')), 'the revision before the edit');
  choose(field('Baseline revision', 'select'), revision.value);
  await press('Compare');
  await until(() => says('Differences and moves: functions 1, references 1, marks 1.'), 'the differences');
  const rows = title => records(title).map(cells => cells.map(text => text.replace(/0x0+/g, '0x')).join('|'));
  const found = rows('Analysis differences').join('\n');
  expect(/^references\|removed\|CODE entry0\+0x1e \u2192 entry0\+0x22/m.test(found) && /^marks\|added\|—\|Data/m.test(found), 'the rows read ' + found);
  await rowChoice(() => all('[aria-label="Analysis differences records"] tbody tr').find(row => row.cells[0].textContent === 'functions'), 'Compare instructions');
  const blocks = await until(() => rows('Block differences').length === 4 && rows('Block differences'), 'four blocks');
  expect(/^changed\|0x401000\|32 bytes, jumps to function\+34\|0x401000\|26 bytes\|jump, size$/.test(blocks[0])
    && blocks.slice(1).every(row => row.startsWith('removed|')), 'the blocks read ' + blocks.join('\n'));
  await dismiss();
  await select('entry0');
  expect(address() === start && listing().includes('never comes back') && functions().length === 3, 'the edits did not survive');
});

check('the history names each edit, also when its revision is gone', async () => {
  await workspace('edits', program(calls));
  const at = await select('entry0');
  for (let i = 1; i <= 11; i++) {
    await comment(at, 'note ' + i);
    find('[aria-label="Instruction comment"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await until(() => !find('[aria-label="Instruction comment"]') && listing().includes('note ' + i), 'comment ' + i);
  }
  await rename('entry0', 'start_here');
  await until(() => named('start_here'), 'the new name');
  await history();
  const rows = await until(() => {
    const texts = all('[role=dialog] article').map(row => row.innerText);
    return texts.length > 9 && texts;
  }, 'ten revisions');
  const start = '0x' + BigInt(at).toString(16);
  expect(rows[0].includes('Function entry0 renamed to start_here'), 'the first row says ' + rows[0]);
  expect(rows[1].includes(`Comment at ${start}: note 11`), 'the second row says ' + rows[1]);
  expect(!rows.some(row => row.includes('note 2\n')), 'an old revision is still there');
  expect(says('RzWeb keeps the last 10 autosaves'), 'the limit');
  const lines = all('[aria-label="All edits"] li').map(row => row.lastElementChild.textContent);
  expect(lines[0] === 'Function entry0 renamed to start_here' && lines.filter(text => text.startsWith('Comment at')).length === 11
    && lines.at(-1).startsWith('Analysis: aa'), 'the list says ' + lines.join(' | '));
  [...all('[role=dialog] article')[3].querySelectorAll('button')].find(node => node.textContent === 'Restore').click();
  await until(() => all('[role=dialog] article')[0].innerText.includes(`Restored: Comment at ${start}: note 9`), 'the restored revision');
  await dismiss();
});

await run('analysis');
