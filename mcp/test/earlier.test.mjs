// a bundle for older releases, opened by the engine that they have.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { WasmEngine } from '../dist/engine.js';
import { FileBytes } from '../dist/fileBytes.js';
import { emptyRecord, writeRecord } from '../dist/analysisRecord.js';
import { forEarlier, mendSignatures, packEarlier } from '../dist/earlierProject.js';
import { decodeProjectBundle } from '../dist/projectBundle.js';

const { RZWEB_WASM_DIR: current, RZWEB_OLDER_WASM_DIR: older, RZWEB_FIXTURES: fixtures } = process.env;
const options = { skip: !current || !older || !fixtures, timeout: 300000 };

async function open(t, folder, file, rzdb) {
  process.env.RZWEB_WASM_DIR = folder;
  t.after(() => { process.env.RZWEB_WASM_DIR = current; });
  const engine = new WasmEngine();
  await engine.openContext('one', FileBytes.of(new Uint8Array(readFileSync(join(fixtures, file)))), { rzdb });
  return engine;
}
const rows = (engine, command) => JSON.parse(engine.cmd(command));
const borders = engine => rows(engine, 'aflj').map(row => [row.name, row.offset, row.size, row.nbbs]);

for (const [file, kept, lost] of [
  ['templates', { tsj: 'couple_int_char_' }, ['2 type names that C cannot spell, now with underscores']],
  ['classes', { tsj: '"_vptr.Shape":"void *"' }, ['1 type of pointers to functions or arrays, now void *']],
]) {
  test('older releases open the work on ' + file, { ...options, skip: options.skip || !existsSync(join(fixtures, file)) }, async t => {
    const now = await open(t, current, file);
    for (const command of ['aaa', 'afs long kept_name(int a, char *b, long c) @ main', 'afn kept_name @ main', 'CC kept note @ main', 'f+ kept.flag 4 @ main+4', 'ecHi red @ main', 's main+8']) now.cmd(command);
    const project = now.saveRzdb();
    const [functions, references, comments, seek] = [borders(now), now.cmd('axlj'), rows(now, 'CClj'), now.cmd('s')];
    const [signature, library] = [now.cmd('afs @ main'), now.cmd('tf')];
    assert.match(signature, /^long .*int a.*char \*b.*long c/);
    now.close();
    const earlier = forEarlier(project);
    assert.deepEqual(earlier.lost, lost);
    // the note about what is missing stands in the text as well.
    const image = FileBytes.of(new Uint8Array(readFileSync(join(fixtures, file))));
    const packed = packEarlier({ name: file, rzdb: writeRecord(project, { ...emptyRecord(), removed: ['0x10'] }), original: image, image, extras: { tags: ['a'] } });
    assert.deepEqual(packed.lost, ['1 tag', 'that 1 function was removed by hand, a new analysis finds it again', ...lost]);
    const then = await open(t, older, file, decodeProjectBundle(packed.data).rzdb);
    assert.deepEqual(borders(then), functions);
    assert.equal(then.cmd('axlj'), references);
    assert.deepEqual(rows(then, 'CClj'), comments);
    assert.equal(then.cmd('s'), seek);
    assert.match(then.cmd('fl'), /kept\.flag/);
    for (const [command, text] of Object.entries(kept)) assert.ok(then.cmd(command).includes(text), text);
    then.cmd('CC later note @ main+8');
    const returned = then.saveRzdb();
    then.close();
    const again = await open(t, current, file, returned);
    assert.deepEqual(borders(again), functions);
    assert.match(again.cmd('CCl'), /kept note[^]*later note/);
    // 0.9.1 saves only the last parameter, and drops the const before some type names. a method has a guess that follows from its variables,
    // or one of debug information, where a parameter without a place in the function is lost.
    const plain = text => text.replaceAll('const ', '').split('\n').filter(line => line.includes(', ') && !/ method\.|::/.test(line)).sort();
    assert.equal(again.cmd('afs @ main'), signature);
    assert.deepEqual(plain(again.cmd('tf')), plain(library));
    again.close();
  });
}

test('what an older release cannot read is written in another way and named', () => {
  const text = (...lines) => new TextEncoder().encode(lines.join('\n') + '\n');
  const { rzdb, lost } = forEarlier(text('/', 'type=rizin rz-db project', 'version=29', '',
    '/core/analysis/functions', '0x10={"name":"f","debuginfo":true,"vars":[{"name":"a","type":"struct couple<int, char> *","storage":{"type":"reg","reg":"rdi"}},'
      + '{"name":"b","type":"int","kind":"variable","storage":{"type":"stack","stack":-8},"origin":"DWARF","dw_var":7}]}', '',
    '/core/analysis/types', 'couple<int, char>=struct', 'couple_int_char_=struct', 'enum.sign.LESS=0xffffffffffffffff', 'enum.sign.WIDE=0x123456789a',
    'struct.couple<int, char>=next,table', 'struct.couple<int, char>.next=struct couple<int, char> *,0,0',
    'struct.couple<int, char>.table=int (*(call[4]))(int, char),8,0', 'typedef.call_t=int (*call)(int)', '',
    '/core/analysis/xrefs', '0x10=[{"to":32,"type":"w"},{"to":48,"type":"d"}]', '', '/core/config', 'cfg.json.status=false', 'esil.noNULL=true'));
  assert.equal(new TextDecoder().decode(rzdb), new TextDecoder().decode(text('/', 'type=rizin rz-db project', 'version=25', '',
    '/core/analysis/functions', '0x10={"name":"f","debuginfo":true,"vars":[{"name":"a","type":"struct couple_int_char__2 *","kind":"variable","storage":{"type":"reg","reg":"rdi"}},'
      + '{"name":"b","type":"int","kind":"variable","storage":{"type":"stack","stack":-8}}]}', '',
    '/core/analysis/types', 'couple_int_char__2=struct', 'couple_int_char_=struct', 'enum.sign.LESS=-0x1', 'enum.sign.WIDE=0x123456789a',
    'struct.couple_int_char__2=next,table', 'struct.couple_int_char__2.next=struct couple_int_char__2 *,0,0',
    'struct.couple_int_char__2.table=void *[4],8,0', 'typedef.call_t=void *', '',
    '/core/analysis/xrefs', '0x10=[{"to":32,"type":"d"},{"to":48,"type":"d"}]', '', '/core/config', 'esil.nonull=true')));
  assert.deepEqual(lost, ['1 type name that C cannot spell, now with underscores', '2 types of pointers to functions or arrays, now void *',
    '1 enum value above 0x7fffffff', 'that 1 reference writes']);
});

test('a signature that differs from the known one stays as it was saved', () => {
  const text = (...lines) => new TextEncoder().encode(['/', 'version=25', '', '/core/analysis/callables', ...lines, ''].join('\n'));
  const saved = text('func.f.arg.0=long,c', 'func.f.args=0x2', 'func.f.ret=int', 'func.g.arg.0=size_t,_n', 'func.g.args=0x2', 'func.g.ret=void');
  const fresh = text('func.f.arg.0=int,a', 'func.f.arg.1=char *,b', 'func.f.args=0x2', 'func.f.ret=int',
    'func.g.arg.0=const wchar_t *,s', 'func.g.arg.1=size_t, n', 'func.g.args=0x2', 'func.g.ret=void');
  assert.equal(new TextDecoder().decode(mendSignatures(saved, () => fresh)), new TextDecoder().decode(text('func.f.arg.0=long,c', 'func.f.args=0x2', 'func.f.ret=int',
    'func.g.arg.0=const wchar_t *,s', 'func.g.arg.1=size_t, n', 'func.g.args=0x2', 'func.g.ret=void')));
});

test('a project of a newer version says why it does not open', { skip: !current || !fixtures, timeout: 300000 }, async t => {
  const engine = await open(t, current, 'tiny');
  engine.cmd('CC kept @ main');
  const text = Buffer.from(engine.saveRzdb()).toString('latin1');
  const newer = new Uint8Array(Buffer.from(text.replace(/^version=\d+$/m, 'version=999'), 'latin1'));
  assert.notEqual(newer.length, 0);
  engine.close();
  await assert.rejects(open(t, current, 'tiny', newer), { code: 'unsupported', message: /saved by a newer version of RzWeb or Rizin/ });
});
