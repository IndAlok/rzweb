import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { editScript, readHeader, readResult, type Edit } from '../../extensions';
import { stripAnsi } from '../../utils/format';
import { createContext, listRevisionMeta, readLog } from '../contextStore';
import type { RizinInstanceConfig } from '../rizinProtocol';
import type { RizinSession } from '../rizinSession';
import { apiNames, apiVersion, scriptApi, type ApiName } from '../scriptApi';
import { fixture, fixtures, parity, reference, startSession, withEngine } from './engine';

const main = '0x401115';
const mainOffset = 0x1115;
const languages = ['rz', 'js'] as const;
type Language = (typeof languages)[number];

async function open(config: RizinInstanceConfig = {}, name = 'tiny') {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name, data: fixture(name) }, { enableCache: false, deferAnalysis: true, ...config });
  const engine = async (command: string) => stripAnsi(await session.executeCommand(command)).trim();
  return { session, engine };
}

const readme = () => readFileSync(resolve(__dirname, '../../../../README.md'), 'utf8');
const saved = (name = 'tiny') => createContext({ name, data: fixture(name) });
const names = (session: RizinSession) => session.listFunctions({ limit: 500 }).items.map(fn => fn.name);
// the same commands as a script of either kind.
const scriptOf = (commands: string[], language: Language) =>
  language === 'rz' ? commands.join('\n') : commands.map(command => `rz.cmd(${JSON.stringify(command)});`).join('\n');

const stopped = 'The script stopped before its end. Later lines did not run, changes made before were kept.';

function nativeScript(source: string, reports: string[]) {
  const folder = mkdtempSync(join(tmpdir(), 'rzweb-script-'));
  const path = join(folder, 'script.rz');
  writeFileSync(path, source);
  try {
    return reference(resolve(fixtures!, 'tiny'), ['aa', '. ' + path, '%v $?', ...reports]).slice(1);
  } finally {
    rmSync(folder, { recursive: true });
  }
}

parity('reports a rizin script that stopped before its end', async () => {
  const { session, engine } = await open();
  await engine('aa');
  const source = `echo one\nafn first @ ${main}\nzzbad\nafn second @ ${main}\necho two`;
  const result = await session.runScriptAndRefresh(source, 'rz');
  expect(result).toMatchObject({ output: "one\nERROR: Command 'zzbad' does not exist.", error: stopped, line: 3 });
  const name = `afl~${main.slice(2)}`;
  const [output, status, listed] = nativeScript(source, [name]);
  expect([output, status]).toEqual(['one', '0x1']);
  expect(listed).toContain('first');
  expect(await engine(name)).toBe(listed);
  expect(names(session)).toContain('first');
});

parity('tells a failed line from the end of a script', async () => {
  const { session } = await open();
  const run = (source: string) => session.runScriptAndRefresh(source, 'rz');
  // rizin prints nothing about this line and goes on.
  const failed = 'echo one\nafn x @ 0\necho two';
  expect(await run(failed)).toMatchObject({ output: 'one\ntwo', error: 'A line of the script failed. The other lines ran.' });
  expect(nativeScript(failed, []).slice(0, 2)).toEqual(['one\ntwo', '0x1']);
  const unread = 'echo one\necho "open\necho two';
  expect(await run(unread)).toMatchObject({ output: '', error: 'Rizin could not read this script, so none of its lines ran. Look for a quote or bracket that is not closed.' });
  expect(nativeScript(unread, []).slice(0, 2)).toEqual(['', '0x1']);
  for (const good of ['echo one\n\n# the end', 'echo one\r\necho two\r\n', '(both; echo one; echo two)\n.(both)']) {
    const { output, error } = await run(good);
    expect(error, good).toBeUndefined();
    expect([output, '0x0']).toEqual(nativeScript(good, []).slice(0, 2));
  }
});

withEngine.for([['terminal'], ['rz'], ['js'], ['one line'], ['button']] as const)(
  'the same recipe ends in the same state from the %s', async ([way]) => {
    const { id } = await saved('debug-pie');
    const first = await open({ contextId: id }, 'debug-pie');
    const rest = ['afn renamed @ main', 's main'];
    const recipe = ['aa', 'aaa', ...rest];
    if (way === 'button') await first.session.startAnalysisJob();
    if (way === 'rz' || way === 'js') await first.session.runScriptAndRefresh(scriptOf(recipe, way), way);
    else for (const command of way === 'one line' ? [recipe.join('; ')] : way === 'button' ? rest : recipe) await first.engine(command);
    const state = { analysisState: 'complete', analyzed: { depth: 2 }, isAnalysisComplete: true };
    expect(first.session.snapshot()).toMatchObject(state);
    const found = names(first.session);
    expect(found).toHaveLength(12);
    expect(found).toContain('renamed');
    const references = await first.engine('axlj');
    const seek = first.session.getCurrentAddress();
    expect(await first.session.flush()).toBe(true);
    await first.session.close();
    const { session, engine } = await open({ contextId: id }, 'debug-pie');
    expect(session.snapshot()).toMatchObject({ ...state, currentAddress: seek });
    expect(names(session)).toEqual(found);
    expect(await engine('axlj')).toBe(references);
  });

withEngine.for([['terminal'], ['button'], ['rz'], ['js']] as const)('an analysis from the %s leaves the bytes of an unlocked file alone', async ([way]) => {
  const { session, engine } = await open();
  const data = Number(await engine('%v section..data'));
  const bytes = async () => (await engine('p8 4 @ section..data')) + session.snapshot().changedBytes;
  const before = (await bytes()).slice(0, 8);
  session.setWriteMode(true);
  // main writes into the data section and returns.
  const code = Buffer.from('c705000000006300cc00c3', 'hex');
  code.writeInt32LE(data - (Number(main) + 10), 2);
  expect(session.patchFile(mainOffset, code.toString('hex')).ok).toBe(true);
  if (way === 'button') await session.startAnalysisJob();
  else if (way === 'terminal') for (const command of ['aa', 'aaa']) await engine(command);
  else expect((await session.runScriptAndRefresh(scriptOf(['aa', 'aaa'], way), way)).error).toBeUndefined();
  expect(session.snapshot()).toMatchObject({ analysisState: 'complete', writeMode: true });
  expect(await bytes()).toBe(before + 'true');
  expect(await engine('e io.cache')).toBe('true');
  // a write after it still says when the file has no place for it.
  await expect(engine('wx 90 @ 0x99999999')).rejects.toThrow('Cannot write at 0x99999999');
  const lost = await session.runScriptAndRefresh('rz.cmd("wx 90 @ 0x99999999")', 'js');
  expect(lost.error).toContain('Cannot write at 0x99999999');
});

withEngine('counts only stages that ran', async () => {
  const { session } = await open();
  const run = async (source: string, language: Language = 'rz') => {
    await session.runScriptAndRefresh(source, language);
    const { analysisState, analyzed } = session.snapshot();
    return [analysisState, analyzed.depth];
  };
  expect(await run('afl')).toEqual(['new', 0]);
  expect(await run('(later; aa; aaa)\necho "aa; aaa" # aa')).toEqual(['new', 0]);
  expect(await run('aa\nzzbad\naaa')).toEqual(['new', 0]);
  expect(await run('aa # finds functions')).toEqual(['partial', 1]);
  expect(await run('try { rz.cmd("aaa; zzbad") } catch {}', 'js')).toEqual(['partial', 1]);
  expect(await run('rz.cmd("aaa")', 'js')).toEqual(['complete', 2]);
});

withEngine.for(languages)('says when a %s script unlocked editing', async language => {
  const { session } = await open();
  const run = (...commands: string[]) => session.runScriptAndRefresh(scriptOf(commands, language), language);
  const byte = () => session.readFileSlice(mainOffset, 1)[0];
  const before = byte();
  const locked = await run(`wx 90 @ ${main}`);
  expect(locked.error).toContain('Unlock editing first.');
  expect(locked.unlocked).toBeFalsy();
  expect([byte(), session.snapshot().writeMode]).toEqual([before, false]);
  expect(await run('oo+')).toEqual({ output: '', unlocked: true });
  await session.undoScript();
  expect(session.snapshot().writeMode).toBe(false);
  const opened = await run('oo+', `wx 90 @ ${main}`);
  expect(opened).toEqual({ output: '', changed: true, unlocked: true });
  expect([byte(), session.snapshot().writeMode]).toEqual([0x90, true]);
  expect((await run(`wx cc @ ${main}`)).unlocked).toBeFalsy();
  expect(byte()).toBe(0xcc);
});

withEngine('a script leaves no globals for the next one', async () => {
  const { session } = await open();
  const run = (source: string) => session.runScript(source, 'js');
  expect(await run('globalThis.leftover = 1; Object.defineProperty(globalThis, "hidden", { value: 2, configurable: true })')).toEqual({ output: '' });
  expect(await run('return [typeof leftover, typeof hidden, typeof setTimeout].join()')).toEqual({ output: 'undefined,undefined,function' });
  expect(await run('globalThis.leftover = 1; throw new Error("no")')).toMatchObject({ error: 'no', line: 1 });
  expect((await run('rz.log(1);\n\nrz.cmdj("echo no")')).line).toBe(3);
  expect(await run('return typeof leftover')).toEqual({ output: 'undefined' });
});

withEngine.for<[string, boolean]>([['a saved project', true], ['a private tab', false]])(
  'takes back everything a script changed in %s', async ([, keep]) => {
    const id = keep ? (await saved()).id : undefined;
    const { session, engine } = await open({ contextId: id });
    await session.startAnalysisJob();
    await engine(`afn by_hand @ ${main}`);
    await engine('s entry0');
    const state = async () => ({
      names: names(session), comments: await engine('CClj'), bits: await engine('e asm.bytes'), seek: session.getCurrentAddress(),
      bytes: Buffer.from(session.readFileSlice(0, 1 << 20)).toString('hex'), snapshot: session.snapshot(),
    });
    const before = await state();
    expect(before.snapshot.canUndoScript).toBe(false);
    const result = await session.runScriptAndRefresh([
      'rz.cmd("oo+")', `rz.cmd("wx 90 @ ${main}")`, `rz.cmd("afn by_script @ ${main}")`, `rz.cmd("CCu note @ ${main}")`,
      'rz.cmd("e asm.bytes=false")', 'rz.cmd("s main")', 'throw new Error("half way")',
    ].join(';\n'), 'js');
    expect(result).toMatchObject({ error: 'half way\nChanges made before this error were kept.', unlocked: true });
    const after = await state();
    expect(after).toMatchObject({ bits: 'false', snapshot: { canUndoScript: true, writeMode: true, analysisState: 'partial', edits: { undo: true } } });
    expect(after.names).toContain('by_script');
    expect(after.bytes).not.toBe(before.bytes);
    await session.undoScript();
    const { snapshot, ...rest } = await state();
    const { snapshot: old, ...wanted } = before;
    expect(rest).toEqual(wanted);
    expect(rest.names).toContain('by_hand');
    for (const field of ['writeMode', 'edits', 'isDirty', 'changedBytes', 'analysisState', 'analyzed', 'canUndoScript'] as const) {
      expect(snapshot[field], field).toEqual(old[field]);
    }
    await expect(session.undoScript()).rejects.toThrow('No script changes to undo.');
    if (!id) return;
    expect(await session.flush()).toBe(true);
    const changed = '1 byte changed at file offset 0x1115';
    expect((await readLog(id))!.map(({ text }) => text).slice(-4)).toEqual(['Script: rz.cmd("oo+");', changed, 'Script changes undone', changed]);
    await session.close();
    const again = await open({ contextId: id });
    expect(names(again.session)).toEqual(before.names);
    expect(again.session.readFileSlice(mainOffset, 1)[0]).not.toBe(0x90);
  });

withEngine('offers the undo of a script until something else changes', async () => {
  const { id } = await saved();
  const { session, engine } = await open({ contextId: id });
  await engine('aa');
  const offered = () => session.snapshot().canUndoScript;
  await session.runScriptAndRefresh('afl\npd 2 @ main', 'rz');
  expect(offered()).toBe(false);
  await session.runScriptAndRefresh(`rz.cmd("afn renamed @ ${main}")`, 'js');
  expect(offered()).toBe(true);
  // reading keeps the offer.
  await engine('afl');
  await session.runScriptAndRefresh('rz.cmd("afl")', 'js');
  expect(offered()).toBe(true);
  await session.editAnnotation({ kind: 'comment', address: main, value: 'later' });
  expect(offered()).toBe(false);
  await session.runScriptAndRefresh(`afn again @ ${main}`, 'rz');
  expect(offered()).toBe(true);
  session.setWriteMode(true);
  expect(session.patchFile(mainOffset, '90').ok).toBe(true);
  expect(offered()).toBe(false);
});

withEngine('keeps edits made right before a script in their own revision', async () => {
  const { id } = await saved();
  const { session, engine } = await open({ contextId: id });
  await engine('aa');
  await engine(`afn by_hand @ ${main}`);
  await session.runScriptAndRefresh(`afn by_script @ ${main}`, 'rz');
  expect(await session.flush()).toBe(true);
  const [last, previous] = (await listRevisionMeta(id)).map(({ change }) => change);
  expect(last).toBe(`Script: afn by_script @ ${main}`);
  expect(previous).toContain(`Command: afn by_hand @ ${main}`);
});

withEngine('describes every call of rz, and each example runs', async () => {
  const { session, engine } = await open();
  await engine('aa');
  const run = (source: string) => session.runScriptAndRefresh(source, 'js');
  const { output } = await run('return JSON.stringify(Object.keys(rz))');
  expect(JSON.parse(output).sort()).toEqual([...apiNames].sort());
  expect(await run('return rz.apiVersion')).toEqual({ output: String(apiVersion) });
  for (const name of apiNames) {
    const { call, example } = scriptApi[name];
    expect(call.startsWith(name), name).toBe(true);
    expect(example, name).toContain('rz.' + name);
    const result = await run(example);
    expect(result.error, example).toBeUndefined();
    expect(result.output, example).not.toBe('');
  }
});

parity('the calls that read answer as the release does', async () => {
  const { session, engine } = await open();
  await engine('aa');
  const read = async (call: string) => JSON.parse((await session.runScriptAndRefresh(`return JSON.stringify(${call})`, 'js')).output);
  const [functions, symbols, references, strings, code, bytes] = reference(resolve(fixtures!, 'tiny'),
    ['aa;aflj', 'isj', 'axlj', 'izzj', `pdj 4 @ ${main}`, `pxj 16 @ ${main}`]).map(report => JSON.parse(report));
  const at = (address: number) => '0x' + address.toString(16);
  type Row = Record<string, never>;
  expect((await read('rz.listFunctions()')).items.map(({ name, address, size, nbb }: Row) => [name, address, size, nbb]))
    .toEqual(functions.map(({ name, offset, size, nbbs }: Row) => [name, at(offset), size, nbbs]));
  // rizin gives text outside memory the highest address.
  expect((await read('rz.listStrings()')).items.map(({ guess: _guess, ...row }: Row) => row))
    .toEqual(strings.map(({ vaddr, string, length }: Row) => ({ addr: vaddr === 2 ** 64 ? null : vaddr, string, length })));
  for (const [table, rows] of [['isj', symbols], ['axlj', references]]) {
    expect((await read(`rz.records('${table}', 0, 1000)`)).items.map(({ record }: Row) => record), table).toEqual(rows);
  }
  expect((await read("rz.disassemble('main', 4)")).map(({ address, bytes, text }: Row) => [address, bytes, text]))
    .toEqual(code.map(({ offset, bytes, disasm }: Row) => [at(offset), bytes, disasm]));
  expect(await read("[...rz.bytes('main', 16)]")).toEqual(bytes);
});

withEngine('one call reads a whole list, whatever its length', async () => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const count = 1200;
  const rows = Array.from({ length: count }, (_, i) => `\xc3name${String(i).padStart(6, '0')}\0${'\0'.repeat(4)}`);
  const data = Uint8Array.from(rows.join(''), letter => letter.charCodeAt(0));
  await session.open({ name: 'long', data, target: { arch: 'x86', bits: 64, bigEndian: false, base: '0x0' } }, { deferAnalysis: true, noAnalysis: true });
  const { output, error } = await session.runScriptAndRefresh(`
    rz.cmd('af @@s:0 ${count * 16} 16');
    const calls = [limit => rz.listFunctions(0, limit), limit => rz.listStrings(0, limit, 'name'), limit => rz.records('flj', 0, limit, 'fcn.')];
    return calls.map(call => [call().items.length, call(5000).items.length, call(Infinity).items.length].join()).join(';')`, 'js');
  expect(error).toBeUndefined();
  expect(output).toBe(Array(3).fill(`100,${count},${count}`).join(';'));
});

withEngine('a cut output says how to get all of it', async () => {
  const { session } = await open({ maxOutputBytes: 1024 });
  const advice = 'Raise the limit for command output in Settings and reopen the binary.';
  const run = (source: string, language: Language = 'js') => session.runScriptAndRefresh(source, language);
  expect((await run('return rz.cmd("pd 100")')).error).toContain(advice);
  expect((await run('return rz.records("isj")')).error).toContain(advice);
  const { output, error } = await run('pd 100', 'rz');
  expect(output).toContain('0x');
  expect(error).toBe('Script output truncated. ' + advice);
  expect(() => session.scriptCall('records', ['isj'])).toThrow(advice);
  expect(await run('const { truncated, output } = rz.result("pd 100"); return [truncated, output.length > 0].join()')).toEqual({ output: 'true,true' });
  // a loop that never ends would fill the memory of the page.
  const printed = await run('for (let i = 0; i < 5000; i++) console.log("x");');
  expect(printed).toEqual({ output: Array(512).fill('x').join('\n'), error: 'The script was stopped. It printed more than 1 KiB. ' + advice, line: 1 });
});

withEngine('a timer that fires after the end of its script changes nothing', async () => {
  const { session, engine } = await open();
  const late = (call: string) => `setTimeout(() => { try { ${call} } catch {} }, 20);`;
  const { error } = await session.runScript(late(`rz.comment('${main}', 'late')`) + late(`rz.cmd('CC later @ ${main}')`), 'js');
  expect(error).toBeUndefined();
  await new Promise(done => setTimeout(done, 100));
  expect(await engine('CCl')).not.toContain('late');
});

it('lists the same calls in the readme', () => {
  const rows = [...readme().matchAll(/^\| `(.+?)` \| (.+?) \| (\w+) \| `(.+)` \|$/gm)].map(([, call, gives, access, example]) => ({ call, gives, access, example }));
  expect(rows).toEqual(apiNames.map(name => ({ ...scriptApi[name] })));
});

withEngine('the extension in the readme gives a table', async () => {
  const { session, engine } = await open();
  await engine('aa');
  const [, source] = /```js\n(\/\/ @extension [^`]+)```/.exec(readme())!;
  const { kind, access } = readHeader(source);
  expect([kind, access]).toEqual(['panel', ['records']]);
  const run = new Function('rz', `return (async () => { ${source}\n})()`);
  const result = readResult(kind, await run({ listFunctions: async (...args: unknown[]) => session.scriptCall('listFunctions', args) }));
  if (!('rows' in result)) throw Error('no table');
  expect(result.rows).toHaveLength(names(session).length);
  expect(result.rows).toContainEqual({ name: 'main', address: main, size: 16 });
  expect(Number(result.rows[0].size)).toBeGreaterThan(Number(result.rows.at(-1)!.size));
});

withEngine('an extension reads at once, and its edits are one step after its end', async () => {
  const { id } = await saved();
  const { session, engine } = await open({ contextId: id });
  await engine('aa');
  const call = async (name: ApiName, ...args: unknown[]) => session.scriptCall(name, args);
  expect(await call('listFunctions', 0, 5, 'main')).toMatchObject({ total: 1, items: [{ name: 'main', address: main }] });
  expect(await call('functionBriefing', 'main')).toMatchObject({ summary: expect.any(Object) });
  const edits = [await call('rename', 'main', 'renamed'), await call('comment', 'main', 'été; wx 90')] as Edit[];
  expect(edits).toEqual([
    { kind: 'function', address: main, previous: 'main', value: 'renamed', changed: true },
    { kind: 'comment', address: main, previous: '', value: 'été; wx 90', changed: true },
  ]);
  await expect(call('rename', 'main', 'a\nb')).rejects.toThrow('no control characters');
  expect(names(session)).toContain('main');
  expect(session.snapshot().canUndoScript).toBe(false);

  const extension = readHeader('// @extension Names\n// @version 1.2\n// @api 1\n// @kind panel\n// @access edits');
  expect(await session.runScriptAndRefresh(editScript(extension, edits), 'js')).toEqual({ output: '', changed: true });
  expect(names(session)).toContain('renamed');
  expect(await call('comment', 'renamed', 'x')).toMatchObject({ previous: 'été; wx 90' });
  await session.undoScript();
  expect(names(session)).toContain('main');
  expect(await call('comment', 'main', 'x')).toMatchObject({ previous: '' });
  expect(await session.flush()).toBe(true);
  expect((await readLog(id))!.map(({ text }) => text)).toEqual(['Command: aa', 'Script: // Names 1.2', 'Script changes undone']);
});

withEngine('a script sees what its own commands changed', async () => {
  const { session } = await open();
  const run = async (source: string) => {
    const { output, error } = await session.runScriptAndRefresh(source, 'js');
    expect(error).toBeUndefined();
    return JSON.parse(output);
  };
  const counts = await run('const before = rz.listFunctions().total; rz.cmd("aa"); return [before, rz.listFunctions().total]');
  expect(counts[0]).toBe(0);
  expect(counts[1]).toBeGreaterThan(3);
  const renamed = await run(`
    const made = [rz.rename('${main}', 'renamed'), rz.comment('${main}', 'été; wx 90')];
    return [made, rz.listFunctions(0, 5, 'renamed').items, rz.records('CClj', 0, 5, 'été').items]`);
  expect(renamed[0]).toEqual([
    { kind: 'function', address: main, previous: 'main', value: 'renamed', changed: true },
    { kind: 'comment', address: main, previous: '', value: 'été; wx 90', changed: true },
  ]);
  expect(renamed[1]).toMatchObject([{ name: 'renamed' }]);
  expect(renamed[2]).toMatchObject([{ address: main, record: { name: 'été; wx 90' } }]);
  expect(session.snapshot().canUndoScript).toBe(true);
});

withEngine('shows integers of any size and refuses what it cannot read', async () => {
  const { session } = await open();
  const run = (source: string) => session.runScript(source, 'js');
  expect((await run('return 1n << 64n')).output).toBe('0x10000000000000000');
  expect((await run('console.log(-255n, { at: 16n }, [new Error("no")], undefined); return new Uint8Array([1, 171])')).output)
    .toBe('-0xff {"at":"0x10"} ["Error: no"] undefined\n01ab');
  const bytes = Buffer.from(session.readFileSlice(mainOffset, 2)).toString('hex');
  expect((await run(`return rz.bytes('${main}', 2)`)).output).toBe(bytes);
  expect((await run(`rz.cmd('af @ ${main}; afn a::b @ ${main}'); return rz.bytes('a::b', 2)`)).output).toBe(bytes);
  for (const [call, message] of [
    ['records("nosuch")', 'Unknown table nosuch. Use one of '], ['bytes("0x99999999", 4)', 'No mapping contains 0x99999999.'],
    ['disassemble("nosuch")', 'nosuch'], ['decompile("main; wx 90")', 'address'],
    ['bytes(1, 2 ** 21)', 'Read between 1 byte and 1 MiB at once.'], ['disassemble("0x99999999")', 'No mapping contains 0x99999999.'],
    ['disassemble(1, 0)', 'Read between 1 and 256 instructions at once.'], ['rename("0x99999999", "x")', 'Select the start of an analyzed function.'],
    ['rename("0x401115", " main")', 'no blank at its start'], ['cmd("nosuch")', "'nosuch' does not exist"],
  ]) expect((await run('rz.' + call)).error, call).toContain(message);
  // a name is one argument, whatever stands in it.
  expect((await run(`rz.rename('${main}', 'x; wx 90'); return rz.listFunctions(0, 5, 'x; wx 90').items[0].name`)).output).toBe('x; wx 90');
  expect((await run(`return rz.bytes('${main}', 2)`)).output).toBe(bytes);
});

parity('a script reaches a 64-bit address as a BigInt, and a rounded number is refused', async () => {
  const { session } = await open({}, 'high.elf');
  const run = (source: string) => session.runScript(source, 'js');
  const [bytes] = reference(resolve(fixtures!, 'high.elf'), ['p8 4 @ 0xffff800000001000']);
  for (const call of ["rz.bytes(at, 4)", "rz.cmdAt('p8 4', at).trim()", 'rz.disassemble(at, 2).map(row => row.bytes).join("")']) {
    expect((await run(`const at = 0xffff800000000fffn + 1n; return ${call}`)).output, call).toBe(bytes);
    expect((await run(`const at = Number('0xffff800000001000'); return ${call}`)).error, call).toContain('18446603336221200000 is not an exact address.');
  }
  expect((await run('return rz.bytes(-1n, 4)')).error).toContain('"-1" is not an address');
});

withEngine('keeps bytes that a command wrote before it locked the file again', async () => {
  const { session, engine } = await open();
  for (const [byte, run] of [
    ['90', () => engine(`oo+; wx 90 @ ${main}; oo`)],
    ['cc', () => session.runScriptAndRefresh(`oo+\nwx cc @ ${main}\noo`, 'rz')],
  ] as const) {
    await run();
    expect(Buffer.from(session.readFileSlice(mainOffset, 1)).toString('hex')).toBe(byte);
    expect(await engine(`p8 1 @ ${main}`)).toBe(byte);
    expect(session.snapshot()).toMatchObject({ writeMode: false, changedBytes: true });
  }
});

withEngine('a rizin script may end with q or remove its own copy, and must be text', async () => {
  const { session } = await open();
  expect(await session.runScriptAndRefresh('echo one\nq', 'rz')).toMatchObject({ output: 'one', error: undefined });
  expect((await session.runScriptAndRefresh('zzbad; q', 'rz')).error).toBe(stopped);
  expect(await session.runScriptAndRefresh('rm /work/.rzweb-script.rz\necho one', 'rz')).toEqual({ output: 'one' });
  expect(await session.runScriptAndRefresh('echo one\0echo two', 'rz')).toEqual({ output: '', error: 'The script contains NUL characters. Save it as UTF-8 text and load it again.' });
});
