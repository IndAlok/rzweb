// comparisons and reports in the production ui, with two builds whose differences are known.
// run it with RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-compare.mjs npm run test:offline
import {
  page, find, all, button, says, check, expect, until, type, choose, give, tab, saved, store, project, show, entered, launch, resume, add, analyzed, settled, home, history, showExports,
  rename, named, dismiss, select, comment, line, address, view, run, runCommand, choice, rowChoice, records, listing, frame, projectChoice,
} from '/suite/page-kit.mjs';
import { after, before, elf, expected } from '/suite/known-builds.mjs';

// a file with finished analysis in a tab of its own.
async function opened(name, data) {
  await dismiss();
  if (tab(name)) return show(name);
  const stored = await project(name);
  if (!stored && find('[aria-label="Add binary"]')) {
    add(name, data);
    return analyzed(await entered(name));
  }
  await home();
  if (!stored) return analyzed(await launch(name, data));
  const engine = await resume(name);
  await settled(engine);
  return engine;
}

// what the page saves.
const files = new Map();
HTMLAnchorElement.prototype.click = async function () {
  files.set(this.download, await (await fetch(this.href)).blob());
};
async function download(table, format, ...names) {
  names.forEach(name => files.delete(name));
  await choice(() => find('[aria-label="Export ' + table + '"]:not(:disabled)'), 'Export ' + table + ' as ' + format);
  return Promise.all(names.map(name => until(() => files.get(name)?.text(), name)));
}
const digest = async data => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), byte => byte.toString(16).padStart(2, '0')).join('');
// a new project ends in its name.
const imported = (name, data) => new Blob([data, name]).arrayBuffer();

const same = (found, wanted, step) => expect(JSON.stringify(found) === JSON.stringify(wanted), step + ': ' + JSON.stringify(found));
// keeps the projects locked, like another window that is saving. what comes back lets them go.
const lockProjects = () => new Promise((locked, failed) => store('contexts', 'readwrite', rows => new Promise(done => {
  let held = true;
  const next = () => { if (held) rows.count().onsuccess = next; else done(); };
  rows.count().onsuccess = () => { next(); locked(() => { held = false; }); };
})).catch(failed));
const labeled = (name, tag) => all('label').find(node => node.textContent.trim().startsWith(name))?.querySelector(tag);
const option = (list, name) => [...list?.options ?? []].find(node => node.textContent.trim().startsWith(name))?.value;
const plain = name => name.replace(/^(?:dbg|sym)\./, '');
// status and names of each function that differs, the name once when both sides have it.
const functions = () => records('Analysis differences').map(([, status, a, b]) =>
  [status, ...new Set([a, b].filter(name => name !== '\u2014').map(plain))].join(' ')).sort();
const row = name => all('[aria-label="Analysis differences records"] tbody tr').find(node => node.textContent.includes(name));
const warnings = () => all('[aria-label="Before you read this comparison"] li').map(node => node.textContent);

// compares the open project with another one. without a revision, with the original file of it.
async function compare(baseline, revision = 'analysis,') {
  if (!find('[role=dialog]')) await runCommand('Compare analysis');
  const projects = await until(() => labeled('Baseline project', 'select'), 'comparison');
  const id = await until(() => option(projects, baseline + ','), 'project ' + baseline);
  // the dialog keeps its baseline, and a list only reports a change when there is one.
  if (projects.value !== id) choose(projects, id);
  if (revision) choose(labeled('Baseline revision', 'select'), await until(() => option(labeled('Baseline revision', 'select'), revision), 'its analysis'));
  else choose(labeled('Baseline revision', 'select'), '');
  button('Compare').click();
  choose(await until(() => labeled('Scope', 'select'), 'differences'), 'functions');
}

function fits(place) {
  const { scrollWidth, clientWidth } = labeled('Baseline project', 'select').closest('form').parentElement;
  expect(scrollWidth <= clientWidth, 'the comparison is ' + (scrollWidth - clientWidth) + ' px too wide for the ' + place);
  const list = [...document.querySelectorAll('[role=grid]')].find(node => /differences records$/.test(node.getAttribute('aria-label')));
  expect(list.clientHeight > 80, 'the list of the ' + place + ' is ' + list.clientHeight + ' px high');
}

// the two known builds, the newer one in front.
async function known() {
  if (!await project('known-before')) await opened('known-before', before());
  await opened('known-after', after());
}

check('two known builds differ where their source does', async () => {
  await known();
  await compare('known-before');
  await until(() => records('Analysis differences').length === expected.functions.length, 'the functions');
  same(functions(), [...expected.functions].sort(), 'functions');
  expect(says('Baseline: ELF64, x86, 64-bit, little endian, base 0x400000, ') && says('This project: ELF64, x86'), 'what the sides are');
  same(warnings(), [], 'warnings');
  fits('dialog');
  await rowChoice(() => row('sym.pick'), 'Compare instructions');
  await until(() => records('Instruction differences').length, 'the instructions of pick');
  const { top } = find('[aria-label="Instruction differences"]').getBoundingClientRect();
  expect(top < innerHeight, 'the instructions are at ' + top + ' px of ' + innerHeight + ', below what is on the screen');
  same(records('Instruction differences').map(cells => cells.slice(0, 3)), [['changed', 'jz 0x40103e  function+14', 'jz 0x401042  function+18']], 'instructions');
  same(records('Block differences').map(cells => [cells[0], cells.at(-1)]), [['changed', 'jump']], 'blocks');
  button('Open in second pane').click();
  await until(() => !find('[role=dialog]') && records('Instruction differences').length, 'the comparison beside the code');
  fits('second pane');
  const { y } = find('main').getBoundingClientRect();
  button('Close pane').click();
  await until(() => !button('Close pane'), 'one pane');
  same(y, find('main').getBoundingClientRect().y, 'the height of the page beside the comparison');
});

check('a revision that is saved beside an open comparison can be chosen at once', async () => {
  await opened('compared-beside', after());
  await compare('compared-beside');
  await until(() => says('No differences.'), 'the project against its own analysis');
  button('Open in second pane').click();
  const revisions = () => [...labeled('Baseline revision', 'select')?.options ?? []].map(node => node.textContent);
  await until(() => !find('[role=dialog]') && revisions().length > 1, 'the comparison beside the code');
  const before = revisions().length;
  await rename('pick', 'chosen_later');
  await until(() => says('This project changed after the comparison.'), 'the note that the comparison is old');
  await runCommand('Snapshot this project');
  await until(() => revisions().length > before, 'the new revisions');
  button('Close pane').click();
});

check('an export holds the rows on the screen and says where they come from', async () => {
  const table = 'Analysis differences';
  await known();
  await compare('known-before');
  await until(() => records(table).length, 'the functions');
  type(find('[aria-label="Filter ' + table + '"]'), 'sym.pick');
  await until(() => records(table).length === 1, 'the filtered row');
  const [json] = await download(table, 'JSON', 'analysis-differences.json');
  const { manifest: { project: current, baseline, ...facts }, rows } = JSON.parse(json);
  same(rows.map(row => [row.status, plain(row.current.name)]), [['changed', 'pick']], 'exported rows');
  same([facts.filter, facts.options.Scope, facts.rows, facts.summary], ['sym.pick', 'functions', 1, find('[role=dialog] p[role=status]').textContent], 'the choice');
  same([current.sha256, baseline.sha256], [await digest(await imported('known-after', after())), await digest(await imported('known-before', before()))], 'files');
  expect(current.revision && baseline.revision && current.engine.build && baseline.depth === current.depth, 'revision, engine or depth is missing');
  const [again] = await download(table, 'JSON', 'analysis-differences.json');
  expect(again === json, 'the second export differs');
  const [markdown] = await download(table, 'Markdown', 'analysis-differences.md');
  expect(markdown.includes(baseline.sha256) && markdown.includes(facts.summary) && markdown.includes('- Filter: `sym.pick`'), 'the text lacks its source');
  same(markdown.split('\n').filter(line => /^\| `/.test(line)).length, 1, 'rows of the text');
  const [csv, beside] = await download(table, 'CSV', 'analysis-differences.csv', 'analysis-differences.csv.manifest.json');
  same([csv.trim().split('\r\n').length, JSON.parse(beside).files['analysis-differences.csv'].sha256], [2, await digest(new TextEncoder().encode(csv))], 'csv');

  // the bytes of both builds only when somebody asks for them.
  const instructions = 'Instruction differences';
  await rowChoice(() => row('sym.pick'), 'Compare instructions');
  await until(() => records(instructions).length, 'the instructions of pick');
  const [plainRows] = await download(instructions, 'JSON', 'instruction-differences.json');
  expect(!/"bytes"/.test(plainRows), 'bytes nobody asked for');
  same(JSON.parse(plainRows).manifest.leftOut, ['instruction bytes'], 'left out');
  labeled('Include bytes', 'input').click();
  await until(() => records(instructions)[0]?.includes('740a'), 'the bytes on the screen');
  const [withBytes] = await download(instructions, 'JSON', 'instruction-differences.json');
  const [{ baseline: a, current: b }] = JSON.parse(withBytes).rows;
  same([a.bytes, b.bytes, JSON.parse(withBytes).manifest.leftOut], ['740a', '740e', undefined], 'bytes');
});

check('any two functions can be compared by hand', async () => {
  const build = (...values) => elf([['_start', 'b83c000000 0f05'], ...values.map(value => ['helper', 'b80' + value + '000000 c3'])]);
  await opened('helpers-before', build(1, 2, 3));
  await opened('helpers-after', build(4, 5, 6));
  await compare('helpers-before');
  await until(() => records('Analysis differences').length === 5, 'the helpers');
  expect(all('[aria-label="Analysis differences records"] tbody tr').filter(node => node.textContent.includes('3 functions share this name')).length === 4, 'marked functions');
  const removed = all('[aria-label="Analysis differences records"] tbody tr').find(node => node.textContent.includes('removed') && node.textContent.includes('0x401020'));
  await rowChoice(() => removed, 'Compare with…');
  const other = await until(() => labeled('Compare sym.helper_0x401020 at 0x401020 with a function of this project', 'input'), 'the choice');
  expect(other.value === '0x401020', 'first candidate, not ' + other.value);
  type(other, 'sym.nothing');
  button('Compare the two').click();
  await until(() => says('No function is called sym.nothing there.'), 'unknown name');
  type(other, 'sym.helper_0x401030');
  button('Compare the two').click();
  await until(() => records('Instruction differences').length === 1, 'the instructions of both');
  same(records('Instruction differences')[0].slice(0, 5), ['changed', 'mov eax, 0x02', 'mov eax, 0x06', '0x401020', '0x401030'], 'chosen functions');
});

check('a comparison says how the two sides were read', async () => {
  await known();
  await compare('known-before', '');
  const found = await until(() => warnings().length && warnings(), 'warnings');
  fits('dialog with warnings');
  expect(/^The analysis depths differ\. The baseline has no analysis and this project has /.test(found[0]), found[0]);
  same(found.slice(1), ['The baseline has no analyzed functions. Select an analyzed revision to compare functions, variables and references.'], 'warnings');
  expect(says('Not compared: functions, variables, references.'), 'what was left out');
  const table = () => find('section[aria-label="Analysis differences"]').textContent;
  expect(table().includes('Functions were not compared. Baseline: No analyzed functions.') && !table().includes('No records'), 'a table without rows says ' + table());
  choose(labeled('Scope', 'select'), 'comments');
  await until(() => table().includes('No differences of this kind.'), 'an empty scope');
  await dismiss();
});

check('the findings report leads to every place, and its files hold the notes and a comparison', async () => {
  const table = 'Findings', notes = 'Was noch fehlt: \u{1d6fc}\n```';
  if (!await project('known-before')) await opened('known-before', before());
  const engine = await opened('reported', after());
  const shownReport = () => find('[role=dialog] section[aria-label="' + table + '"]');
  const report = async () => {
    await view('Explorer');
    await choice(() => button('More', find('main')), 'Findings report');
    return until(shownReport, 'the report');
  };
  expect((await report()).textContent.includes('Nothing here yet.'), 'a new project has findings already');
  await dismiss();

  await rename('pick', 'choose_one');
  const start = await select('choose_one');
  const inside = '0x' + (Number(start) + 4).toString(16);
  await comment(inside, 'gr\u00f6\u00dfer | \u{1d6fc}');
  find('[aria-label="Instruction comment"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await until(() => line(inside)?.textContent.includes('gr\u00f6\u00dfer'), 'the comment');
  await select('total');
  window.prompt = () => 'Summe';
  (await until(() => find('[title="Bookmark address"]'), 'the bookmark button')).click();
  await until(() => find('[title="Remove bookmark"]'), 'the bookmark');
  window.prompt = () => null;
  const marked = address();
  await history();
  type(labeled('Notes', 'textarea'), notes);
  await until(async () => (await project('reported')).notes === notes, 'saved notes');
  await dismiss();

  await report();
  const rows = () => records(table);
  await until(() => rows().length === 3, 'three findings');
  same(rows().map(([kind, at, text, owner]) => [kind, at, text, owner]), [['Function name', start, 'choose_one', 'choose_one'],
    ['Comment', inside, 'gr\u00f6\u00dfer | \u{1d6fc}', 'choose_one+0x4'], ['Bookmark', marked, 'Summe', 'sym.total']], 'findings');
  for (const [, at, , , shown] of rows()) {
    if (!find('[role=dialog]')) await report();
    (await until(() => button(at, find('[role=dialog]')), 'the address ' + at)).click();
    await until(() => !find('[role=dialog]') && address() === at && line(at), 'the code at ' + at);
    const plainText = text => text.replace(/\s+/g, '');
    expect(plainText(line(at).textContent).includes(plainText(shown)), at + ' shows ' + line(at).textContent + ' and not ' + shown);
  }

  // a report that still waits for the bookmarks shows no rows yet.
  await view('Explorer');
  await until(() => button('More', find('main')), 'the tools of the explorer');
  const unlock = await lockProjects();
  let early;
  try {
    await choice(() => button('More', find('main')), 'Findings report');
    await until(() => find('[role=dialog]'), 'the dialog of the report');
    await settled(engine);
    await frame();
    early = shownReport();
  } finally {
    unlock();
  }
  expect(!early, 'a report without its bookmarks');
  await until(() => rows().length === 3, 'the findings of a busy library');
  await dismiss();

  await compare('known-before');
  await dismiss();
  await report();
  const [alone] = await download(table, 'JSON', 'findings.json');
  const { manifest, rows: found, comparison } = JSON.parse(alone);
  same([manifest.notes, manifest.leftOut, found.length, comparison], [notes, ['comments that Rizin wrote itself'], 3, undefined], 'the exported report');
  labeled('Add the comparison with known-before', 'input').click();
  const [both] = await download(table, 'JSON', 'findings.json');
  same([JSON.parse(both).rows, JSON.parse(both).comparison.manifest.baseline.name], [found, 'known-before'], 'the comparison in the report');
  const [text] = await download(table, 'Markdown', 'findings.md');
  expect(text.includes('\n````\n' + notes + '\n````\n') && text.includes('`gr\u00f6\u00dfer \\| \u{1d6fc}`') && text.includes('\n# Analysis differences\n'), text);
  await download(table, 'CSV', 'findings.csv', 'findings.csv.manifest.json', 'findings-comparison.csv', 'findings-comparison.csv.manifest.json');
  await dismiss();
});

check('a project exported without its file opens where that file is known', async () => {
  const removed = async name => {
    await home();
    page.answer = true;
    await projectChoice(name, 'Delete project');
    await until(() => !saved(name), 'removed project');
    page.answer = false;
  };
  await opened('shared', before());
  await rename('pick', 'chosen');
  await until(() => named('chosen'), 'new name');
  await history();
  await showExports();
  button('Export without file').click();
  const bare = await until(() => files.get('shared.without-file.rzwebprj'), 'the project');
  const code = [...before().subarray(0x1000, 0x1010)].join();
  expect(!Array.from(new Uint8Array(await bare.arrayBuffer())).join().includes(code), 'the project holds the code');
  await dismiss();
  await removed('shared');
  const bring = async () => give(await until(() => find('input[accept*=".rzwebprj"]'), 'the input for projects'), bare, 'from-a-friend.rzwebprj');
  await bring();
  await until(() => says('This project was exported without its file. Open shared first and import the project again.'), 'what to do');
  await analyzed(await launch('shared', before()));
  expect(!named('chosen'), 'the new project has the name already');
  await home();
  await bring();
  await until(() => named('chosen'), 'the name from the project');
});

// the inspector of the selected instruction, on one of its tabs.
async function inspect(title) {
  if (!find('[role=dialog]')) button('Inspect selection').click();
  (await until(() => button(title), title + ' in the inspector')).click();
}
const table = name => all('[role=dialog] table[aria-label="' + name + '"] tr').map(row => [...row.cells].map(cell => cell.textContent.trim()));

check('the inspector says what an instruction does to registers and memory', async () => {
  await opened('known-after', after());
  await select('main');
  await inspect('Instruction');
  await until(() => table('Effects').length, 'effects of push rbp');
  same(table('Effects'), [['Registers read', 'rsp, rbp'], ['Registers changed', 'rsp'], ['Memory', 'written'], ['Stack pointer', '-8 bytes']], 'push rbp');
  await dismiss();
});

check('code runs on test values, and the project stays as it is', async () => {
  const engine = await opened('known-after', after());
  await select('main');
  await settled(engine);
  const state = async () => JSON.stringify([listing(), address(), await project('known-after')]);
  const start = await state();
  const evaluate = async (registers, memory = '') => {
    type(labeled('Registers', 'textarea'), registers);
    type(labeled('Memory', 'textarea'), memory);
    const form = labeled('Steps', 'input').closest('form');
    (await until(() => button('Evaluate', form), 'evaluate button')).click();
    await frame();
    await until(() => button('Evaluate', form) && find('[role=dialog] [role=status], [role=dialog] [role=alert]'), 'result');
    return find('[role=dialog] [role=status], [role=dialog] [role=alert]').textContent;
  };
  await inspect('Evaluate');
  type(await until(() => labeled('Steps', 'input'), 'the form'), '256');
  // main is total(align_up(pick(5))), and pick gives 3.
  const said = await evaluate('');
  expect(said.startsWith('35 steps, ended at 0x0. The code went to address 0.') && said.includes('zero at the start: rbp'), said);
  const [registers, steps] = [table('Registers'), table('Steps')];
  same(registers.find(([name]) => name === 'rax'), ['rax', '0x0', '0x13'], 'the result');
  same([steps.length, steps[2]], [36, ['0x401011', 'mov rbp, rsp', 'rbp = 0x7ffeeff8']], 'the steps');
  await evaluate('');
  same([table('Registers'), table('Steps')], [registers, steps], 'the same run again');
  same([await evaluate('rdi 5'), await evaluate('r99 = 1'), await evaluate('', '0x70000 = 6')], [
    'Write "rdi 5" as a name, an equals sign and a value.', 'The machine has no register named r99.',
    'The bytes for 0x70000 are no pairs of hex digits.'], 'refused values');
  expect(!table('Registers').length, 'an old result beside the message');
  const form = labeled('Steps', 'input').closest('form');
  type(labeled('Memory', 'textarea'), '');
  (await until(() => button('Evaluate', form), 'evaluate button')).click();
  (await until(() => button('Stop', form), 'stop button')).click();
  await until(() => button('Evaluate', form), 'a stopped run');
  expect(!find('[role=dialog] [role=status], [role=dialog] [role=alert]'), 'a stopped run has a result');
  await dismiss();
  expect(await state() === start, 'the project changed');
});

await run('compare');
