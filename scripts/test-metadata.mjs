// RZWEB_WORKBENCH=1 RZWEB_SUITE=scripts/test-metadata.mjs npm run test:offline
import {
  find, all, button, says, page, asked, pause, check, expect, until, type, choose, give, fixture, address, byteAtCursor, settled, workspace, view, pane,
  command, submit, select, dismiss, go, line, home, entered, store, request, run, runCommand, choice, rowChoice, details, explorer, reads, recordType,
} from '/suite/page-kit.mjs';

// samples from programs.py. without them their checks are left out.
const samples = new Set();
for (const name of ['classes', 'classes-stripped', 'layouts', 'versions.exe']) if ((await fetch('/workbench/' + name)).ok) samples.add(name);
const checkSample = (sample, name, run) => check(name, run, !samples.has(sample) && 'no sample ' + sample);
const opened = async name => workspace(name, await fixture(name));

const files = new Map();
let download;
HTMLAnchorElement.prototype.click = async function () {
  const { download: name, href } = this;
  download = await (await fetch(href)).blob();
  files.set(name, await download.text());
};

const rows = () => all('main [aria-label$=" records"] tbody tr');
const names = () => rows().map(row => reads(row).Name);
const origin = words => all('main section span').some(node => node.textContent === words);
const row = name => rows().find(row => reads(row).Name === name);
async function record(kind, name, query = name) {
  await explorer(kind, query);
  await until(() => row(name), name + ' in ' + kind);
  return details(() => row(name));
}
const dialog = () => find('[role=dialog]');
const press = async (root, name) => (await until(() => {
  const inside = root === dialog ? dialog() : root;
  return inside && button(name, inside);
}, name)).click();
const field = (label, kind = 'input') => [...dialog()?.querySelectorAll('label') ?? []]
  .find(node => node.textContent.trim().startsWith(label))?.querySelector(kind);
async function agree(action) {
  page.answer = true;
  asked.length = 0;
  await action();
  await until(() => asked.length, 'a question');
  page.answer = false;
}

check('an open table follows a change without a refresh, and an open row stays open', async () => {
  const engine = await opened('debug-pie');
  await pane('terminal');
  await record('tsj', 'tm', '');
  const order = () => [...find('[aria-label="Structures records"]').tHead.rows[0].cells].find(cell => cell.textContent.trim() === 'Name');
  order().querySelector('button').click();
  await until(() => order().getAttribute('aria-sort') === 'ascending', 'the names in order');
  const before = names();
  await command(engine, 'td "struct a_first { int kept; };"');
  await until(() => row('a_first'), 'the new type');
  expect(names().join() === [...before, 'a_first'].sort((a, b) => a.localeCompare(b)).join(), 'the table lists ' + names());
  expect(row('tm').getAttribute('aria-selected') === 'true' && find('[aria-label="Details of tm"]'), 'the open row did not stay open');
  // a reload is no change, so it must not start the next one.
  await settled(engine);
  const asked = engine.count('readRecords');
  await pause(1500);
  expect(engine.count('readRecords') === asked, 'the table reloads itself');
  await command(engine, 't- a_first');
  await until(() => !row('a_first') && names().join() === before.join(), 'the removed type to leave');
  for (const state of ['descending', 'none']) {
    order().querySelector('button').click();
    await until(() => (order().getAttribute('aria-sort') ?? 'none') === state, state + ' names');
  }
});

check('a change while a table loads shows up in it', async () => {
  const engine = await opened('debug-pie');
  await pane('terminal');
  await explorer('tuj');
  await settled(engine);
  engine.hold('readRecords');
  await recordType('tsj');
  submit('td "struct a_late { int kept; };"');
  await until(() => engine.held?.some(({ event }) => event === 'analysisChanged'), 'the change');
  engine.release();
  await until(() => row('a_late'), 'the new type', 20000);
  await command(engine, 't- a_late');
  await until(() => !row('a_late'), 'the removed type to leave');
});

check('a row leads to its bytes in memory and in the file, and only to places that exist', async () => {
  await opened('debug-pie');
  const bytes = new Uint8Array(await (await fixture('debug-pie')).arrayBuffer());
  const hex = (at, count) => [...bytes.slice(at, at + count)].map(byte => byte.toString(16).padStart(2, '0')).join(' ');
  const section = await record('iSj', '.rodata');
  const { 'Virtual address': at, 'File offset': offset } = reads(row('.rodata'));
  expect(at === '0x2000' && offset === '0x2000', `the section lies at ${at} and ${offset}`);
  await press(section, 'Mapped bytes');
  const mapped = await until(() => find('[aria-label="Mapped byte values"]')?.textContent, 'mapped bytes');
  expect(mapped.includes('00002000  ' + hex(0x2000, 16)), 'the memory reads ' + mapped.slice(0, 80));
  await dismiss();
  await press(await record('iSj', '.interp'), 'File bytes');
  await until(() => byteAtCursor() === hex(0x394, 1), 'the first byte of .interp');
  await opened('fixture.nes');
  const register = await record('isj', 'PPU_CTRL_REG1');
  expect((reads(row('PPU_CTRL_REG1'))['File offset'] ?? '—') === '—', 'a hardware register reads ' + row('PPU_CTRL_REG1').textContent);
  expect(!button('File bytes', register), 'a hardware register leads into the file');
});

check('a table and its export tell where the rows come from', async () => {
  await opened('debug-pie');
  await explorer('axlj');
  await until(() => origin('axljFound by analysis'), 'the origin of references');
  await explorer('iSj', '.text');
  await until(() => origin('iSjRead from the file') && row('.text'), 'the origin of sections');
  await choice(() => find('[aria-label="Export Sections"]:enabled'), 'Export Sections as JSON');
  const { manifest, rows: exported } = JSON.parse(await until(() => files.get('sections.json'), 'the export'));
  const { table, command, filter } = manifest;
  expect([table, command, manifest.origin, filter].join() === 'Sections,iSj,Read from the file,.text', 'the export says ' + [table, command, manifest.origin, filter]);
  expect(exported.length === 1 && exported[0].name === '.text', 'the export holds ' + exported.map(row => row.name));
});

check('the info view shows needed versions, notes and what rizin worked out', async () => {
  await opened('debug-pie');
  await view('Info');
  const file = new Uint8Array(await new Blob([await fixture('debug-pie')]).arrayBuffer());
  const written = Array.from(file, byte => byte.toString(16).padStart(2, '0')).join('');
  // 20 bytes after the note header and the name GNU.
  const id = written.split('040000001400000003000000474e5500')[1].slice(0, 40);
  const lines = [
    'libc.so.6 GLIBC_2.2.5, GLIBC_2.34', 'GNU ABI tag Linux 3.2.0', 'GNU Build ID ' + id, 'Language c worked out by Rizin',
  ];
  const words = text => text.replace(/\s/g, '');
  const sheet = () => words(find('[aria-label="Binary info"]')?.textContent ?? '');
  for (const line of lines) await until(() => sheet().includes(words(line)), line);
  expect(says('Worked out by Rizin from symbols or the code at the entry point'), 'the main address looks like part of the file');
});

checkSample('versions.exe', 'the info view shows the version resource of a windows program', async () => {
  await opened('versions.exe');
  await view('Info');
  await until(() => says('café 東京') && says('version sample') && says('1.2.3.4'), 'the version strings');
});

checkSample('classes', 'a class opens as a tree, and its members lead to their places', async () => {
  await opened('classes');
  const square = await record('icj', 'Square');
  const { 'Virtual address': at = '—', 'File offset': offset = '—' } = reads(row('Square'));
  expect(at === '—' && offset === '—', `a class without an address lies at ${at} and ${offset}`);
  expect(!button('Disassembly', square), 'a class without an address leads to code');
  const members = await until(() => find('[aria-label="Members of Square"]'), 'the members');
  const area = [...members.querySelectorAll('li')].find(item => item.textContent.includes('area(int) const'));
  expect(area.querySelector('button').textContent === '0x401252', 'the method reads ' + area.textContent);
  area.querySelector('button').click();
  await until(() => address() === '0x401252', 'the code of the method');
});

checkSample('classes-stripped', 'classes recovered by the analysis lead to their base class and their virtual table', async () => {
  await opened('debug-pie');
  await explorer('aclj');
  await until(() => says('No records. Only a full analysis (aaa) recovers classes.'), 'what recovers classes');
  await opened('classes-stripped');
  await record('aclj', 'Square', '');
  expect(reads(row('Square')).Detail === ': Shape', 'the class reads ' + row('Square').textContent);
  const members = await until(() => find('[aria-label="Members of Square"]'), 'the members');
  [...members.querySelectorAll('button')].find(node => node.textContent === 'Shape').click();
  await until(() => find('[aria-label="Filter records"]').value === 'Shape' && row('Shape'), 'the base class');
  await details(() => row('Shape'));
  const table = await until(() => find('[aria-label="Members of Shape"] button'), 'its virtual table');
  expect(table.textContent === '0x403da8', 'the virtual table lies at ' + table.textContent);
  table.click();
  await until(() => says('Virtual address 0x403da8.'), 'the bytes of the table');
  await dismiss();
});

check('headers that include each other are joined for a review and imported', async () => {
  await opened('debug-pie');
  await explorer('tsj');
  await choice(() => button('More', find('main')), 'Import C header');
  const pick = (name, text) => give(find('[role=dialog] input[type=file]'), text, name);
  const joined = () => field('C declarations', 'textarea').value;
  await until(dialog, 'the header form');
  pick('shape.h', '#include <stddef.h>\n#include "inner/point.h"\nstruct a_shape { struct a_point at[COUNT]; };\n');
  await until(() => says('Choose these files too, or leave out their #include: inner/point.h (shape.h:2).'), 'the name of the missing file');
  pick('point.h', '#pragma once\n#define COUNT 4\nstruct a_point { char tag; int x; };\n');
  await until(() => joined().includes('struct a_shape { struct a_point at[4]; };'), 'the joined declarations, not ' + joined());
  expect(says('Opened shape.h, point.h') && says('Without <stddef.h> (shape.h:1).') && !find('[role=dialog] [role=alert]'), 'the form reads ' + dialog().innerText);
  type(field('C declarations', 'textarea'), joined() + '#if WORD_SIZE == 8\n#endif\n');
  field('C declarations', 'textarea').focus();
  field('C declarations', 'textarea').form.requestSubmit();
  await until(() => says('RzWeb cannot work out #if WORD_SIZE == 8.') && !field('C declarations', 'textarea').disabled, 'what stands in the way');
  await until(() => document.activeElement === field('C declarations', 'textarea'), 'the focus in the text again');
  type(field('C declarations', 'textarea'), joined().replace(/#.*\n/g, ''));
  await press(dialog, 'Import declarations');
  await until(() => !dialog(), 'the import');
  await press(await record('tsj', 'a_shape'), 'Type details');
  await until(() => says('32 bytes, aligned to 4'), 'the size of the structure');
  await dismiss();
  await choice(() => button('More', find('main')), 'Import C header');
  type(await until(() => field('C declarations', 'textarea'), 'the header form'),
    'struct a_point { char tag; long x; };\nstruct a_shape { struct a_point at[4]; };');
  await agree(() => press(dialog, 'Import declarations'));
  expect(JSON.stringify(asked).includes('Rizin already has types named a_point, a_shape.'), 'the question reads ' + JSON.stringify(asked));
  await until(() => !dialog(), 'the second import');
  await press(await record('tsj', 'a_shape'), 'Type details');
  await until(() => says('64 bytes, aligned to 8'), 'the new size of the structure');
  await agree(async () => {
    await press(dialog, 'Remove type');
    await until(() => !dialog(), 'the first removal');
    await press(await record('tsj', 'a_point'), 'Type details');
    await press(dialog, 'Remove type');
    await until(() => !dialog(), 'the second removal');
  });
});

check('a definition from debug information is saved as it is, and says when members move', async () => {
  await opened('callbacks.o');
  const open = async (kind, name) => press(await record(kind, name), 'Type details');
  const definition = () => find('[role=dialog] [aria-label="Definition"]')?.textContent;
  await open('tsj', 'operations');
  await until(() => definition()?.includes('int (*open)(const char *') && definition().includes('void (*close)('), 'the names of the callbacks');
  await press(dialog, 'Edit definition');
  await press(dialog, 'Save definition');
  await until(() => says('The type database is unchanged.'), 'that nothing changed');
  await dismiss();
  await open('tsj', 'packed');
  await until(() => says('9 bytes, aligned to'), 'the packed size');
  await press(dialog, 'Edit definition');
  type(await until(() => field('Definition of packed', 'textarea'), 'the definition'), 'struct packed { short tag; int (*call)(short); };');
  page.answer = true;
  await press(dialog, 'Save definition');
  await until(() => says('In packed the members behind the first changed one follow the usual alignment now, not the debug information.'), 'what moved');
  page.answer = false;
  await until(() => says('16 bytes, aligned to 8'), 'the new size');
  await dismiss();
});

check('an imported enum has the size and the values that a compiler gives it', async () => {
  await opened('debug-pie');
  await explorer('tsj');
  await choice(() => button('More', find('main')), 'Import C header');
  type(await until(() => field('C declarations', 'textarea'), 'the header form'),
    'enum a_huge { A_TOP = 0xfffffffffffffffe };\nenum a_level { A_LOW = -2, A_HIGH = 7 };\nstruct a_sized { enum a_level level; enum a_huge huge; char end; };');
  await press(dialog, 'Import declarations');
  await until(() => !dialog(), 'the import');
  await press(await record('tsj', 'a_sized'), 'Type details');
  await until(() => says('24 bytes, aligned to 8'), 'the size of the structure');
  const offsets = [...find('[aria-label="Fields"] tbody').rows].map(({ cells }) => cells[0].textContent + ' ' + cells[1].textContent);
  expect(offsets.join() === '0 4,8 8,16 1', 'the fields lie at ' + offsets);
  await dismiss();
  for (const [name, text] of [['a_huge', '18446744073709551614'], ['a_level', '-2']]) {
    await press(await record('tej', name), 'Type details');
    await until(() => find('[role=dialog] pre[aria-label="Type from Rizin"]')?.textContent.includes(text), text + ' in ' + name);
    await dismiss();
  }
});

async function inspectFunction(name) {
  await select(name);
  await press(document, 'Inspect selection');
  await press(dialog, 'Function');
}
const edit = async kind => choose(await until(() => field('Function edit', 'select'), 'the function form'), kind);
const apply = () => press(dialog, 'Apply edit');
const variable = name => all('[aria-label="Function variables"] tbody tr').find(row => row.firstChild.textContent === name)?.children[1].textContent;
const signature = () => dialog()?.querySelector('article .font-mono')?.textContent;

check('a variable takes an array or a callback, and no type that rizin does not know', async () => {
  await workspace('tiny', page.tiny);
  await inspectFunction('inc');
  const before = await until(() => variable('x'), 'the variable');
  const retype = async to => {
    await edit('variable-type');
    choose(await until(() => field('Variable', 'select'), 'the variables'), 'x');
    type(field('New variable type'), to);
    await apply();
  };
  await retype('char [16]');
  await until(() => variable('x') === 'char [16]', 'the array');
  await retype('int (*)(char *, int)');
  await until(() => variable('x') === 'int (*x)(char *arg0, int arg1)', 'the callback, not ' + variable('x'));
  await retype('struct a_missing');
  await until(() => says('Rizin does not know the type struct a_missing. Import its declaration first.'), 'the reason');
  expect(variable('x') === 'int (*x)(char *arg0, int arg1)', 'the variable became ' + variable('x'));
  await retype(before);
  await until(() => variable('x') === before, 'the first type again');
  await dismiss();
});

check('a removed function is analyzed again under a name with a dot', async () => {
  await workspace('tiny', page.tiny);
  await inspectFunction('inc');
  await edit('remove');
  await agree(apply);
  await until(() => says('No function record at this address.'), 'the removal');
  await edit('create');
  type(field('Function name'), 'fcn.inc');
  await apply();
  await until(() => signature()?.includes('fcn.inc('), 'the new function, not ' + signature());
  await edit('remove');
  await agree(apply);
  await until(() => says('No function record at this address.'), 'the second removal');
  await edit('create');
  type(field('Function name'), 'sym.inc');
  await apply();
  await until(() => signature()?.includes('sym.inc('), 'the first name');
  await dismiss();
});

checkSample('classes', 'a c++ function keeps its name when its prototype changes', async () => {
  await opened('classes');
  const name = 'geo::total(Shape const&, unsigned long)';
  await inspectFunction(name);
  const before = 'int dbg.' + name + '(const struct Shape *shape, long unsigned int count);';
  const change = async (to, expected) => {
    await until(() => signature(), 'the signature');
    await edit('prototype');
    type(field('Argument 2 type'), to);
    await apply();
    await until(() => signature() === expected, 'the new signature, not ' + signature());
  };
  await change('unsigned int', before.replace('long unsigned', 'unsigned'));
  await dismiss();
  await press(await record('tfj', name), 'Type details');
  await until(() => find('[aria-label="Type from Rizin"]')?.textContent.includes('"name": "' + name + '"'), 'the callable of the method');
  await dismiss();
  await inspectFunction(name);
  await change('long unsigned int', before);
  await dismiss();
});

checkSample('layouts', 'a structure stays at its data, and the listing shows its values', async () => {
  await opened('layouts');
  await explorer('tsj');
  await choice(() => button('More', find('main')), 'Import C header');
  type(await until(() => field('C declarations', 'textarea'), 'the header form'),
    'struct a_spot { short x; int y; };\nstruct a_entry { char tag; struct a_spot at; };');
  await press(dialog, 'Import declarations');
  await until(() => !dialog(), 'the import');
  const preview = async at => {
    await press(await record('tsj', 'a_entry'), 'Type details');
    type(await until(() => field('Preview at virtual address'), 'the preview form'), at);
    await press(dialog, 'Preview type');
    await until(() => field('Type at this address')?.value === 'struct a_entry', 'the form for this address');
  };
  await go('0x404080');
  await view('Disasm');
  const former = (await until(() => line(0x404080), 'the listing before')).textContent;
  await preview('0x404080');
  expect(dialog().innerText.includes('first is uint8_t [56] here.'), 'the form reads ' + dialog().innerText);
  const save = async root => {
    (await until(() => button('Save changes', root()), 'the form')).focus();
    document.activeElement.click();
  };
  const kept = root => until(() => document.activeElement === button('Save changes', root()), 'the focus on the button again, it is on ' + document.activeElement?.outerHTML.slice(0, 200));
  await save(dialog);
  await until(() => !dialog().innerText.includes('uint8_t [56]') && button('Remove from this address', dialog()), 'the new type');
  await kept(dialog);
  await dismiss();
  await record('avglj', 'first');
  expect(reads(row('first')).Detail.includes('struct a_entry'), 'the table reads ' + row('first').textContent);
  await go('0x404080');
  await view('Disasm');
  let silent = false;
  await until(() => {
    silent ||= line(0x404080)?.textContent === former && line(0x404080).closest('[role=grid]').ariaBusy !== 'true';
    return line(0x404080)?.textContent.includes('0x00404084 : at.x = 3\n0x00404088 : at.y = -4');
  }, 'the values in the listing');
  expect(!silent, 'the listing shows the type before without saying that it is read again');
  expect(line(0x40408c) && !line(0x404081), 'the listing does not go on behind the structure');
  await override('0x404080', 'mark-format', () => type(field('Format'), 'x4 one'));
  await until(() => says('struct a_entry as first') && says('The listing shows this type instead of the marks that start in it.'), 'why the mark is not in the listing');
  await until(() => button('Apply override', dialog())?.disabled === false, 'the end of the edit');
  await dismiss();
  await override('0x404080', 'clear-data');
  await until(() => !says('The listing shows this type instead of the marks'), 'nothing to say without a mark');
  await until(() => button('Apply override', dialog())?.disabled === false, 'the end of the edit');
  await dismiss();

  await preview('0x404048');
  await press(dialog, 'Keep at this address');
  await until(() => says('12 bytes at 0x404048 overlap scratch (uint8_t [64]) at 0x404040. Change or remove that one first.'), 'the reason');
  await dismiss();
  await press(await record('avglj', 'scratch'), 'Remove from this address');
  expect(row('scratch'), 'a question without an answer removed the type');
  await agree(async () => {
    await press(await record('avglj', 'scratch'), 'Remove from this address');
    await until(() => !row('scratch'), 'the removal');
  });
  await preview('0x404048');
  await press(dialog, 'Keep at this address');
  await until(() => button('Save changes', dialog()), 'the second structure');
  await dismiss();
  await record('avglj', 'data_404048', '');
  const main = () => find('main');
  type([...main().querySelectorAll('label')].find(node => node.textContent.startsWith('Name at this address')).querySelector('input'), 'second');
  await save(main);
  await until(() => row('second') && !row('data_404048'), 'the new name');
  await kept(main);
});

async function override(at, kind, fill = () => {}) {
  await go(at);
  await view('Disasm');
  await until(() => address() === at && line(at), 'the row at ' + at);
  await press(document, 'Inspect selection');
  await press(dialog, 'Decode overrides');
  choose(await until(() => field('Operation', 'select'), 'the form'), kind);
  fill();
  await press(dialog, 'Apply override');
}
const shows = (at, text) => until(() => line(at)?.textContent.includes(text), text + ' at ' + at + ', not ' + line(at)?.textContent);

check('text, tables of numbers and records can be marked, and a mark in the way is named', async () => {
  await opened('tables');
  const mark = async (at, kind, fill) => {
    await override(at, kind, fill);
    await until(() => button('Apply override', dialog()), 'the end of the edit');
    expect(!dialog().querySelector('[role=alert]'), dialog().innerText);
    await dismiss();
  };
  await override('0x40201f', 'mark-data', () => type(field('Data bytes'), '8'));
  await until(() => says('This range of 8 bytes overlaps the text "east" at 0x40201e. Clear that mark first.'), 'the reason');
  await dismiss();
  await mark('0x402012', 'clear-data');
  await mark('0x402012', 'mark-string', () => type(field('Text bytes'), '4'));
  await shows('0x402012', '.string "nort" ; len=4');
  await mark('0x402040', 'mark-items', () => type(field('How many numbers'), '3'));
  await shows('0x402048', '.dword');
  await mark('0x402050', 'mark-format', () => type(field('Format'), 'x4d2 id count'));
  await shows('0x402050', 'count');
  expect(line('0x402056') && !line('0x402054'), 'the record is not one row');
  await until(() => !says('Project changes pending'), 'the saved marks');
  await record('Cslj', 'nort');
  expect(!says('Project changes pending'), 'looking at a table counts as a change');
  await press(await record('Cflj', 'x4d2 id count'), 'Disassembly');
  await until(() => address() === '0x402050' && line('0x402050'), 'the marked record');
  await mark('0x402040', 'clear-data', () => type(field('Bytes'), '32'));
  await until(() => !/\.dword/.test(line('0x402040')?.textContent) && !/count/.test(line('0x402050')?.textContent), 'the bytes without marks');
  await mark('0x402012', 'clear-data');
  await mark('0x402012', 'mark-string');
  await shows('0x402012', '.string "north" ; len=6');
});

check('a highlight colours an instruction in the listing and its block in the graph', async () => {
  await workspace('tiny', page.tiny);
  const at = await select('main');
  const tinted = () => getComputedStyle(line(at).querySelector('.tinted') ?? line(at)).backgroundImage.includes('rgba(239, 68, 68, 0.3)');
  await rowChoice(() => line(at), 'Red');
  await until(tinted, 'the colour of the row');
  await view('Graph');
  await choice(() => button('Export'), 'JSON');
  const { nodes } = JSON.parse(await until(() => files.get('cfg.json'), 'the graph'));
  expect(nodes.filter(node => node.highlight === 'red' && node.body.includes('▸ ')).length === 1, 'the graph has no highlighted block');
  await choice(() => button('Export'), 'SVG');
  await until(() => files.get('cfg.svg')?.includes('fill="#f5c3c5"'), 'the colour of the block, not ' + files.get('cfg.svg')?.match(/fill="#[0-9a-f]+"/g));
  const mark = await record('ecHj', 'red');
  expect(origin('ecHjSet by you for single instructions'), 'the table does not tell where highlights come from');
  await press(mark, 'Disassembly');
  await until(() => address() === at && line(at), 'the highlighted instruction');
  await rowChoice(() => line(at), 'No highlight');
  await until(() => !tinted(), 'the row without a colour');
  await explorer('ecHj');
  await until(() => !rows().length, 'an empty table');
});

check('notes are saved as they are typed, and go with the project', async () => {
  await workspace('noted', page.tiny);
  const notes = async () => {
    await runCommand('Project history');
    // the history loads later, and enter would press a button below it.
    await until(() => document.activeElement.matches('[role=dialog]'), 'the focus on the history', 5000);
    return until(() => {
      const area = field('Notes', 'textarea');
      return area && !area.disabled && area;
    }, 'the notes');
  };
  const latest = rows => request(rows.getAll()).then(found => found.sort((a, b) => b.createdAt - a.createdAt)[0]);
  const stored = () => store('contexts', 'readonly', latest);
  const text = 'the key is at 0x40\nключ 😀';
  type(await notes(), 'the key');
  type(field('Notes', 'textarea'), text);
  await dismiss();
  await until(async () => (await stored()).notes === text, 'the saved notes');
  const { id } = await stored();
  expect((await notes()).value === text, 'the notes read ' + field('Notes', 'textarea').value);
  await press(dialog, 'Export');
  await press(dialog, 'Export project');
  await until(() => files.has('noted.rzwebprj'), 'the project file');
  await dismiss();
  await home();
  give(await until(() => find('input[accept*=".rzwebprj"]'), 'the input for projects'), download, 'other.rzwebprj');
  await press(dialog, 'Keep both');
  await until(async () => (await stored()).id !== id, 'the imported project');
  await entered('noted');
  expect((await notes()).value === text, 'the imported notes read ' + field('Notes', 'textarea').value);

  await store('contexts', 'readwrite', async rows => request(rows.put({ ...await latest(rows), notes: 'other' })));
  type(field('Notes', 'textarea'), 'mine');
  await until(() => says('The last change is not saved. These notes were changed in another tab. Copy your text, then open them again.'), 'the reason');
  await dismiss();
  expect((await notes()).value === 'other', 'the notes of the other window are gone');
  await dismiss();
});

await run('metadata');
