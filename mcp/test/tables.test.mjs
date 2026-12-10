import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseNativeJson } from '../dist/nativeJson.js';
import { parseRecords, tables } from '../dist/records.js';
import { workspace } from './client.mjs';
import { needs } from './needs.mjs';

const { RZWEB_FIXTURES: fixtures, RZWEB_NATIVE } = process.env;
const skip = needs('RZWEB_WASM_DIR', 'RZWEB_FIXTURES', 'RZWEB_NATIVE');

function native(file, commands, settings = []) {
  const lines = ['aa', ...settings.map(setting => 'e ' + setting), ...commands.flatMap((command, i) => ['echo NEXT' + i, command])];
  // native finds libexample.so's text in several scripts only without this check.
  const wholeTexts = file === 'libexample.so' ? ['-e', 'search.str.check_ascii_freq=false'] : [];
  const text = execFileSync(RZWEB_NATIVE, ['-N', '-qq', '-e', 'scr.color=0', '-e', 'scr.utf8=false', '-e', 'flirt.sigdb.load.system=false',
    ...wholeTexts, ...lines.flatMap(line => ['-c', line]), join(fixtures, file)], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  return Object.fromEntries(text.split(/^NEXT\d+\n/m).slice(1).map((part, i) => [commands[i], part]));
}

test('an address is named by its section, its function or the closest flag, and the distance from there', { skip, timeout: 300000 }, async t => {
  const { call } = await workspace(t);
  const { context_id } = await call('context_create', { path: join(fixtures, 'tables') });
  await call('analysis_start', { context_id, depth: 1 });
  const places = [
    ['0x40110a', '.text main +0x4'], ['0x402013', '.rodata str.north +0x1'], ['0x402000', '.rodata'], ['0x404045', '.bss +0x5'], ['0x500000', '0x500000'], ['0x0', '0x0'],
  ];
  const reports = ['iS.j', 'afij', 'fdj'];
  const answers = native('tables', places.flatMap(([address]) => reports.map(report => report + ' @ ' + address)));
  for (const [address, names] of places) {
    const on = { context_id, address };
    const { path, file_offset } = await call('describe_location', { ...on, kind: 'place' });
    assert.equal(path.map(part => part.name).join(' '), names);
    const starts = reports.flatMap(report => parseNativeJson(answers[report + ' @ ' + address].trim() || '[]'))
      .map(row => row.name + ' ' + Number(row.vaddr ?? row.offset));
    for (const part of path.slice(0, -1)) assert.ok(starts.includes(part.name + ' ' + Number(part.address)), part.name + ' at ' + part.address);
    assert.equal(path.at(-1).address, address);
    if (names === address) assert.equal(file_offset, null);
    else assert.equal(file_offset, (await call('read_bytes', { ...on, space: 'mapped', length: 1 })).file_offset);
  }
});

// their rules are in records.test.ts.
const hostOnly = ['debug', 'procpid', 'ptrace', 'self', 'shm'];
const reworked = ['Lcj', 'LDj', 'Lpj', 'Loj', 'CClj', 'ahlj', 'ecHj', 'Cslj', 'omlj', 'ihj'];

for (const file of ['tiny', 'pe64.exe', 'arm.o', 'libexample.so']) {
  test('every report of ' + file + ' equals the native one', { skip, timeout: 300000 }, async t => {
    const { call } = await workspace(t);
    const { context_id } = await call('context_create', { path: join(fixtures, file) });
    const on = { context_id };
    await call('analysis_start', { ...on, depth: 1 });
    const all = async (name, input) => {
      const items = [];
      for (let page = { next_offset: 0 }; items.length < (page.total ?? 1);) {
        page = await call(name, { ...on, ...input, limit: 250, offset: items.length });
        if (!page.items.length) break;
        items.push(...page.items);
      }
      return items;
    };
    const functions = await all('list_functions');
    const at = (functions.find(row => row.name === 'main') ?? functions.find(row => row.nbb > 1) ?? functions[0]).address;
    const names = Object.keys(tables);
    const answers = native(file, [...names, 'olj', 'aflj', 'aoj 1 @ ' + at, 'afij @ ' + at, 'axtj @ ' + at, 'pdj 12 @! 4096 @ ' + at]);
    const [pseudo] = Object.values(native(file, ['pdf @ ' + at], ['asm.pseudo=true', 'asm.bytes=false', 'asm.lines=false', 'asm.xrefs=false']));
    const listing = (await call('decompile', { ...on, address: at, selected: 'pseudo' })).code;
    const words = text => text.split('\n').map(line => line.replace(/^\s*0x[0-9a-f]+\s*/, '').trim()).filter(Boolean);
    assert.deepEqual(words(listing), words(pseudo));
    const data = await readFile(join(fixtures, file));
    const { matches } = await call('search_file', { ...on, kind: 'hex', query: 'ff' });
    assert.deepEqual(matches, [...data.keys()].filter(i => data[i] === 0xff));

    const report = command => parseNativeJson(answers[command].trim() || '[]');
    let rows = 0;
    for (const table of names) {
      let want = answers[table].trim() || table !== 'iMj' ? parseRecords(table, answers[table], undefined, report('olj')) : [];
      let have = (await all('list_records', { table })).map(row => row.record);
      // the native build also reaches live processes and shared memory, and lacks our extra plugins.
      if (table === 'Loj') [want, have] = [want, have].map(list => list.filter(({ name }) => !hostOnly.includes(name)));
      if (table === 'Lcj') have = have.filter(({ name }) => want.some(row => row.name === name));
      // arm passes four arguments in registers, swift has self in r10 and its error in r8.
      const conventions = file === 'arm.o' && table === 'tccj';
      if (conventions) want = want.map(row => row.name === 'arm32' ? { ...row, args: ['r0', 'r1', 'r2', 'r3'] }
        : row.name === 'swift' ? { ...row, self: 'r10', error: 'r8' } : row);
      if (table === 'iij') for (const record of have) delete record.relocations;
      assert.deepEqual(have, JSON.parse(JSON.stringify(want)), table);
      const plain = answers[table].trim().startsWith('[') && !reworked.includes(table) && !conventions;
      if (plain) assert.deepEqual(have, JSON.parse(JSON.stringify(report(table))), table);
      rows += have.length;
    }
    assert.ok(rows > 40, rows + ' rows');
    assert.deepEqual(functions.map(row => [row.name, row.size, row.nbb]), report('aflj').map(row => [row.name, row.size, row.nbbs]));
    const read = kind => call('describe_location', { ...on, address: at, kind }).then(answer => answer.record ?? answer);
    assert.deepEqual(await read('instruction'), report('aoj 1 @ ' + at)[0]);
    assert.deepEqual(await read('function'), report('afij @ ' + at)[0]);
    assert.deepEqual((await all('list_flags')).map(row => [row.name, row.offset, row.size]), report('flj').map(row => [row.name, row.offset, row.size]));
    // a page ends with the mapped range.
    const code = (await call('disasm', { ...on, address: at, count: 12 })).rows.map(row => row.bytes);
    assert.ok(code.length > 4);
    assert.deepEqual(code, report('pdj 12 @! 4096 @ ' + at).map(row => row.bytes).slice(0, code.length));
  });
}
