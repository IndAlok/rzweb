import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { readProject } from '../dist/projectBundle.js';
import { readSection } from '../dist/revision.js';
import { workspace } from './client.mjs';
import { needs } from './needs.mjs';

const { RZWEB_FIXTURES: fixtures, RZWEB_NATIVE } = process.env;
const skip = needs('RZWEB_WASM_DIR', 'RZWEB_FIXTURES');
const slow = { skip, timeout: 300000 };
const facts = ['oml', 's', 'b', 'e asm.arch', 'e asm.bits', 'e asm.os', 'e asm.syntax', 'e cfg.bigendian', 'e io.va', 'e bin.baddr', 'fl', 'iz', 'is', 'pxw 8'];
const factsOf = engine => facts.map(fact => engine.readReport(fact).output).join('');
const native = (file, words, commands) => execFileSync(RZWEB_NATIVE, ['-NN', '-e', 'scr.color=0', '-e', 'scr.utf8=false', ...words, '-qc', commands.join(';'), basename(file)],
  { encoding: 'utf8', cwd: dirname(file), stdio: ['ignore', 'pipe', 'ignore'] });

const folders = async root => (await readdir(root, { recursive: true })).filter(name => /^(contexts|artifacts)\/./.test(name));

test('options open a file like rizin does, now and after another project', { ...slow, skip: skip || needs('RZWEB_NATIVE') }, async t => {
  const { call, engine, root } = await workspace(t, true, true);
  const script = join(root, 'early.rz');
  await writeFile(script, 'e asm.syntax=att\nf mark @ 0x40\n');
  // descriptor and map names differ from the file's here.
  const plain = text => text.replace(/^.*(?:\/|vfile|null).*$/gm, '');
  for (const [name, line] of [
    ['tiny', '-n -a arm -b 32 -m 0x8000'], ['tiny', '-e bin.strings=false -M'], ['tiny', '-B 0x700000'], ['tiny', '-m 0x8000 -s 0x8004'], ['tiny', `-I ${script}`],
    ['debug-pie', '-B 0x10000 -z'], ['pe64.exe', '-n -n'], ['pe64.exe', '-x -k linux'], ['raw.bin', '-a mips -b 32 -E big'], ['raw.bin', '-n -a arm -b 16 -s 4'],
  ]) {
    const file = join(fixtures, name);
    const wanted = plain(native(file, line.split(' '), facts));
    const ctx = await call('context_create', { path: file, options: line });
    assert.equal(plain(factsOf(engine)), wanted, `${name} ${line}`);
    await call('context_create', { path: join(fixtures, 'tiny') });
    await call('command', { context_id: ctx.context_id, command: 's' });
    assert.equal(plain(factsOf(engine)), wanted, `${name} ${line} again`);
  }
});

test('-A, -i and -c run in the order of rizin', slow, async t => {
  const { call, root } = await workspace(t, true, true);
  const [good, bad] = [join(root, 'good.rz'), join(root, 'bad.rz')];
  await writeFile(good, 'echo script\ns 0x401000\n');
  await writeFile(bad, 'nosuchcommand\n');
  const path = join(fixtures, 'tiny');
  const { context_id, analysis, ran } = await call('context_create', { path, options: `-A -c 's; afl~?' -i ${good}` });
  assert.ok(analysis.achievedDepth >= 2 || analysis.depth >= 2 || analysis.functions, JSON.stringify(analysis));
  assert.deepEqual(ran.map(({ script, command }) => script ?? command), [good, 's; afl~?']);
  assert.match(ran[0].output, /^script$/m);
  assert.match(ran[1].output, /^0x401000\n[1-9]/);
  assert.ok((await call('context_get', { context_id })).achievedDepth >= 2);

  const loose = await call('context_create', { path, options: `-i ${bad} -i ${good} -c 'echo end'` });
  assert.deepEqual(loose.ran.map(({ code }) => Boolean(code)), [true, false, false]);
  assert.match(JSON.stringify(loose.ran[0]), /nosuchcommand/);
  assert.equal(loose.skipped, undefined);
  const strict = await call('context_create', { path, options: `-q -i ${bad} -i ${good} -c 'echo end'` });
  assert.equal(strict.ran.length, 1);
  assert.match(strict.skipped, /-q/);
  const silent = await call('context_create', { path, options: `-2 -i ${bad}` });
  assert.equal(silent.ran[0].log, undefined);
});

test('a project file brings the options along', slow, async t => {
  const { call, engine, root } = await workspace(t, true, true);
  const script = join(root, 'early.rz');
  await writeFile(script, 'f mark @ 0x40\n');
  const { context_id } = await call('context_create', { path: join(fixtures, 'tiny'), options: `-e bin.strings=false -B 0x700000 -I ${script}` });
  const before = factsOf(engine);
  const place = join(root, 'kept.rzwebprj');
  await call('context_export_bundle', { context_id, path: place });
  await call('context_delete', { context_id, name: 'tiny' });
  const back = await call('context_import', { path: place });
  await call('command', { context_id: back.context_id, command: 's' });
  assert.equal(factsOf(engine), before);
  assert.match((await call('context_get', { context_id: back.context_id })).options?.line ?? '', /bin\.strings=false.*-I/);
});

test('a project for rizin says with which options it opens there', { ...slow, skip: skip || needs('RZWEB_NATIVE') }, async t => {
  const { call, engine, root } = await workspace(t, true, true);
  const path = join(root, 'tiny');
  await copyFile(join(fixtures, 'tiny'), path);
  const { context_id } = await call('context_create', { path, options: '-nn -e bin.strings=false -s 0x40' });
  await call('command', { context_id, command: 'f noted @ 0x80' });
  const { open_with } = await call('context_export_bundle', { context_id, path: join(root, 'tiny.rzdb'), format: 'raw' });
  const [, words, poo] = /"rizin (.*) tiny".* run "(Poo [^"]+)"/.exec(open_with) ?? assert.fail(open_with);
  assert.equal(words, '-n -n -e bin.strings=false -s 0x40');
  const asked = ['fl~noted', 'e bin.strings', 'pfn.elf_header @ 0', 'iz'];
  assert.equal(native(path, words.split(' '), [poo, ...asked]), asked.map(line => engine.readReport(line).output).join(''));
  const { message } = await call('context_export_bundle', { context_id, path: join(root, 'old.rzwebprj'), format: 'legacy' }, true);
  assert.match(message, /start options/);
});

test('an option that cannot be used is named before anything is saved', slow, async t => {
  const { call, root } = await workspace(t, true, true);
  const path = join(fixtures, 'tiny');
  for (const [options, words] of [
    ['-Y', /^-Y: Rizin has no such option/], ['-b', /^-b: A value is missing/], ['-b 77', /^-b/], ['-a nosuch', /^-a nosuch: .*La command/], ['-F nosuch', /^-F nosuch: .*iL command/], ['-k nosuch', /^-k nosuch: .*linux, .*windows/], ['-', /^-: /],
    ['-m 0xzz', /^-m 0xzz: /], ['-s nosuch', /^-s nosuch: /], ['-e nosuch.name=1', /^-e nosuch\.name=1: /], ['-e asm.arch=arm', /^-e: Use -a/], ['-I missing.rz', /missing\.rz/],
    ['-d', /^-d: .*nothing to debug/], ['-D gdb', /^-D: /], ['-R x.rr2', /^-R: /], ['-r x', /^-r: /], ['-C host:1', /^-C: .*other computers/], ['-= x', /^-=: /], ['-l x.so', /^-l: .*plugins/],
    ['-H', /^-H: /], ['-L', /^-L: /], ['-p x.rzdb', /^-p: Import/], ['--nothing', /^--nothing: /], ['other', /chosen already/], ['=', /^=: /],
  ]) {
    const { message, error, ...rest } = await call('context_create', { path, options }, true);
    assert.match(message ?? error?.message ?? JSON.stringify(rest), words, options);
  }
  for (const [more, options] of [[{ analysis_depth: 1 }, '-A'], [{ load_base: '0x1000' }, '-B 0x2000'], [{ target: { arch: 'x86', bits: 64, bigEndian: false, base: '0' } }, '-b 32']]) {
    await call('context_create', { path, options, ...more }, true);
  }
  assert.deepEqual(await folders(root), []);
  assert.equal((await call('context_list')).items?.length ?? 0, 0);
});

test('-i, -c, -I and -w need their rights', slow, async t => {
  const { call, root } = await workspace(t);
  for (const [options, words] of [['-c s', /-c: /], ['-i x.rz', /-i: /], ['-I x.rz', /-I: /], ['-w', /-w: /],
    ["-e 'cmd.load=f+ own'", /-e cmd\.load: .*--allow-raw/], ['-A -e bin.strings=false -ecmd.fcn.new=s', /-e cmd\.fcn\.new: /], ["-e 'cmd.hit=s\u2028'", /-e cmd\.hit: /]]) {
    assert.match(JSON.stringify(await call('context_create', { path: join(fixtures, 'tiny'), options }, true)), words);
  }
  assert.deepEqual(await folders(root), []);
});

test('a project that runs commands by itself needs the right to run them', slow, async t => {
  const owner = await workspace(t, true, true);
  const guest = await workspace(t, true);
  const path = join(fixtures, 'functions.elf');
  const script = join(owner.root, 'early.rz');
  await writeFile(script, 'f+ own @ 0x40\n');
  const place = name => join(owner.root, name);
  const refused = async (args, words) => {
    const { code, message, detail } = await guest.call('context_import', args, true);
    assert.equal(code, 'not-permitted', message);
    assert.match(detail, words);
    assert.match(detail, /--allow-raw/);
  };
  for (const [i, [options, words]] of [[`-I ${script}`, /\(-I\)/], ["-e 'cmd.fcn.new=f+ own @ 0x40'", /\(-e cmd\.fcn\.new\)/]].entries()) {
    const { context_id } = await owner.call('context_create', { path, options });
    await owner.call('context_export_bundle', { context_id, path: place(`${i}.rzwebprj`) });
    await refused({ path: place(`${i}.rzwebprj`) }, words);
  }

  // rizin itself leaves the saved ones out.
  const { context_id } = await owner.call('context_create', { path });
  await owner.call('command', { context_id, command: "CC noted @ 0x40; e cmd.fcn.new='f+ own @ 0x40'; e cmd.load='f+ own @ 0x40'" });
  for (const [name, format] of [['set.rzwebprj'], ['set.rzdb', 'raw']]) await owner.call('context_export_bundle', { context_id, path: place(name), format });
  assert.match(readSection((await readProject(await readFile(place('set.rzwebprj')))).rzdb, '/core/config'), /^cmd\.fcn\.new=f\+ own/m);
  const mine = await guest.call('context_create', { path });
  for (const args of [{ path: place('set.rzwebprj') }, { path: place('set.rzdb'), context_id: mine.context_id }]) {
    const { context_id } = await guest.call('context_import', args);
    await guest.call('edit_function_analysis', { context_id, address: '0x400200', change: { kind: 'create', name: 'made' } });
    assert.doesNotMatch(JSON.stringify(await guest.call('list_flags', { context_id })), /own/);
  }
});

test('opening the file for writing says which right is missing', slow, async t => {
  const { call } = await workspace(t, false, true);
  const { context_id } = await call('context_create', { path: join(fixtures, 'tiny') });
  for (const command of ['oo+', 's 0; oo+ ']) {
    const answer = await call('command', { context_id, command }, true);
    assert.equal(answer.code, 'not-permitted', command);
    assert.match(answer.message, /--allow-write/, command);
  }
  await call('command', { context_id, command: 'oo' });
});
