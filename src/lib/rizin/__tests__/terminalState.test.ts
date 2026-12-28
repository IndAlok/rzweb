import { expect } from 'vitest';
import { createContext, getContext, getRevision, listRevisionMeta } from '../contextStore';
import { stripAnsi } from '../../utils/format';
import { findCommands, readCatalog } from '../../../../mcp/src/commandHelp';
import type { RzFunction } from '@/types/rizin';
import { fileLinks } from '../../../../mcp/src/fileLinks';
import type { OpenFile } from '../../../../mcp/src/mappedPage';
import { addressValue } from '../analysisModel';
import { locate } from '../navigation';
import { downloaded, fixture, fixtures, parity, reference, startSession, withEngine } from './engine';

const main = '0x401115';
const mainOffset = 0x1115;
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

async function openTiny(contextId?: string) {
  const session = await startSession();
  await session.open({ name: 'tiny', data: fixture('tiny') }, { contextId, enableCache: false, deferAnalysis: true });
  const engine = async (command: string) => stripAnsi(await session.executeCommand(command)).trim();
  return { session, engine };
}

withEngine.for<[string, string[]]>([
  ['wx', [`wx 90 @ ${main}`]],
  ['assignment', [`*${main}=0x90`]],
  ['macro', [`(patch; wx 90 @ ${main})`, '.(patch)']],
  ['repeat count', [`1wx 90 @ ${main}`]],
  ['iterator', [`wx 90 @@= ${main}`]],
  ['one line unlock', [`oo+; wx 90 @ ${main}`]],
])('saves bytes written from the terminal by %s', async ([, commands], { onTestFinished }) => {
  const { session, engine } = await openTiny();
  onTestFinished(() => session.close());
  const before = hex(session.readFileSlice(mainOffset, 8));
  session.setWriteMode(true);
  for (const command of commands) await session.executeCommand(command);
  const after = await engine(`p8 8 @ ${main}`);
  expect(after).not.toBe(before);
  expect(hex(session.readFileSlice(mainOffset, 8))).toBe(after);
  expect(hex((await downloaded(session)).slice(mainOffset, mainOffset + 8))).toBe(after);
  expect(session.snapshot()).toMatchObject({ isDirty: true, edits: { undo: true, redo: false } });
  session.replayEdit('undo');
  expect(await engine(`p8 8 @ ${main}`)).toBe(before);
});

withEngine('a typing error that begins like another command is said to not exist, and only a real write asks for the lock', async ({ onTestFinished }) => {
  const { session } = await openTiny();
  onTestFinished(() => session.close());
  for (const name of ['what', 'wfoo', 'wo', 'ytx', 'dcz', 'drz', 'Rx']) {
    expect(await session.executeCommandDetailed(name + ' 1'), name).toMatchObject({ status: 'unknown', error: expect.stringContaining(`Command '${name}' does not exist.`) });
    const script = await session.runScript(name + ' 1', 'rz');
    expect([JSON.stringify(script), script.locked], name).toEqual([expect.stringContaining(`Command '${name}' does not exist.`), undefined]);
  }
  const names = Object.keys(session.getCommandCatalog()!).map(name => name.trim());
  const reading = /^(?:w(?:[cm].*|D\/|hich)|y(?![ty]$).*)$/;
  for (const name of names.filter(name => /^[wy]/.test(name)))
    expect(!!(await session.executeCommandDetailed(name + ' 1 2')).locked, name).toBe(!reading.test(name));
});

withEngine.for<[string, string[]]>([
  ['oo+', ['oo+']],
  ['io.cache', ['e io.cache=true']],
])('shows the file as unlocked after %s in the terminal', async ([, unlock], { onTestFinished }) => {
  const { session, engine } = await openTiny();
  onTestFinished(() => session.close());
  await session.executeCommand(`wx 90 @ ${main}`).catch(() => undefined);
  expect(session.snapshot()).toMatchObject({ writeMode: false, isDirty: false });
  for (const command of unlock) await session.executeCommand(command);
  expect(session.snapshot().writeMode).toBe(true);
  await session.executeCommand(`wx 90 @ ${main}`);
  expect(hex(session.readFileSlice(mainOffset, 8))).toBe(await engine(`p8 8 @ ${main}`));
  expect(session.snapshot().isDirty).toBe(true);
  session.setWriteMode(false);
  await session.executeCommand(`wx cc @ ${main}`).catch(() => undefined);
  expect(session.snapshot().writeMode).toBe(false);
  expect(await engine(`p8 1 @ ${main}`)).toBe('90');
});

withEngine('keeps text from the binary intact', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const data = new Uint8Array(256);
  data.set(new TextEncoder().encode('\0────────\0'), 16);
  await session.open({ name: 'box.bin', data }, { enableCache: false, deferAnalysis: true });
  expect(session.listStrings().items.map(row => row.string)).toContain('────────');
});

withEngine('refreshes functions after any analysis command', async ({ onTestFinished }) => {
  const { session, engine } = await openTiny();
  onTestFinished(() => session.close());
  for (const command of ['aac', 'aap', `af @ ${main}`, 'aaa', `af- @ ${main}`, '(more; af @ main)', '.(more)']) {
    await session.executeCommand(command);
    const listed = session.listFunctions({ limit: 500 }).items.map(fn => fn.name);
    const names = JSON.parse(await engine('aflj') || '[]').map((fn: { name: string }) => fn.name);
    expect(listed, command).toEqual(names);
  }
});

withEngine('keeps queries out of project history', async ({ onTestFinished }) => {
  const context = await createContext({ name: 'tiny', data: fixture('tiny') });
  const { session } = await openTiny(context.id);
  onTestFinished(() => session.close());
  await session.startAnalysisJob();
  const history = () => listRevisionMeta(context.id).then(rows => rows.map(row => row.id));
  const saved = await history();
  for (const command of ['pdf @ main', 'px 16', 'afl', 'iz', 'pd 4', 'axt @ main', 's main', 'agf @ main', 'e asm.arch', 'e asm.bits=64']) {
    await session.executeCommand(command);
    expect(await session.flush()).toBe(true);
  }
  expect(await history()).toEqual(saved);
  await session.executeCommand('CCu reviewed @ main');
  expect(await session.flush()).toBe(true);
  expect(await history()).toHaveLength(saved.length + 1);
});

withEngine('reopens at the last terminal address', async ({ onTestFinished }) => {
  const context = await createContext({ name: 'tiny', data: fixture('tiny') });
  const first = await openTiny(context.id);
  await first.session.startAnalysisJob();
  const analyzed = (await getContext(context.id))!;
  await first.session.executeCommand('s main');
  await first.session.close();
  const left = (await getContext(context.id))!;
  expect(left).toMatchObject({ seek: main, currentRevisionId: analyzed.currentRevisionId, updatedAt: analyzed.updatedAt });
  const again = await openTiny(context.id);
  onTestFinished(() => again.session.close());
  expect(again.session.getCurrentAddress()).toBe(main);
  const count = async (command: string) => {
    await again.session.executeCommand(command);
    expect(await again.session.flush()).toBe(true);
    return (await listRevisionMeta(context.id)).length;
  };
  expect(await count('pdf')).toBe(2);
  // restoring adds derived return types, so settle first.
  const settled = await count('e asm.bits=64');
  expect(await count('e asm.bits=64')).toBe(settled);
});

parity('finds commands by what they do, with the help of the native release', async ({ onTestFinished }) => {
  const { session } = await openTiny();
  onTestFinished(() => session.close());
  const catalog = session.getCommandCatalog();
  const [help, lines] = reference(`${fixtures}/tiny`, ['?*j', '?*~rename']);
  // native /al help names a missing aoml, and two steps borrow other help.
  const native = readCatalog(JSON.parse(help.replaceAll('Same as aoml, list', 'Same as aoma, list')));
  Object.assign(native.aessu, { args: ' <addr>', summary: 'step skip until given address' });
  Object.assign(native.aessue, { args: ' <esil>', summary: 'step skip until esil expression match' });
  expect(Object.fromEntries(Object.keys(native).map(name => [name, catalog[name]]))).toEqual(native);
  // rizin lists default mode commands only by their modes.
  const added = Object.keys(catalog).filter(name => !native[name]);
  expect(added).toEqual(expect.arrayContaining(['iS', 'ii', 'iz']));
  expect(added.filter(name => !Object.keys(native).some(other => other.length === name.length + 1 && other.startsWith(name)))).toEqual([]);
  const found = (query: string) => findCommands(catalog, query).map(({ name }) => name);
  expect(catalog.afn).toMatchObject({ args: ' <new name>', summary: 'Rename function at current seek' });
  expect(found('rename function')).toContain('afn');
  for (const [, name] of lines.matchAll(/^\|? ?(\S+)/gm)) expect(found('rename')).toContain(name.replace(/[<[].*/, ''));
  expect(found('pd').slice(0, 2)).toEqual(['pd', 'pdj']);
  expect(found('pD')[0]).toBe('pD');
  expect(found('  ')).toEqual([]);
  expect(catalog.e.details![0]).toMatchObject({
    title: 'Examples', lines: expect.arrayContaining([{ text: 'e asm.bytes=true', comment: 'Set config variable `asm.bytes` to `true`' }]),
  });
});

parity('lists the settings of the engine as the native release does', async ({ onTestFinished }) => {
  const { session } = await openTiny();
  onTestFinished(() => session.close());
  // the quiet mode of the reference switches the fortunes off.
  const [rows, values] = reference(`${fixtures}/tiny`, ['elJ', 'elq'], ['-e', 'cfg.fortunes=true']);
  const settings = session.settings();
  expect(settings.map(({ name, type, options = [], description = '' }) => ({ name, type, options, description })))
    .toEqual(JSON.parse(rows).map(({ name, flags, options, desc }: { name: string; flags: string; options: string[]; desc: string }) =>
      ({ name, type: flags.split(',')[0], options: options.filter(Boolean).sort(new Intl.Collator('en', { numeric: true }).compare), description: desc })));
  const known = new Map(values.split('\n').map(line => [line.split('=', 1)[0], line.slice(line.indexOf('=') + 1)]));
  const other = settings.filter(({ name, value, locked }) => !locked && value !== known.get(name)).map(({ name }) => name);
  // raised to search whole files. ghidra's folder depends on the install.
  expect(other.filter(name => name !== 'ghidra.sleighhome')).toEqual(['search.str.max_region_size']);
  expect(settings.filter(row => row.opened !== undefined)).toEqual([]);
});

parity('changes a setting for good and refuses what the engine does not take', async ({ onTestFinished }) => {
  const context = await createContext({ name: 'tiny', data: fixture('tiny'), analysisDepth: 1 });
  const { session, engine } = await openTiny(context.id);
  onTestFinished(() => session.close());
  const value = (name: string, from = session) => from.settings().find(row => row.name === name);
  expect(await session.editSetting('asm.syntax', 'att')).toEqual({ name: 'asm.syntax', previous: 'intel', value: 'att', changed: true });
  await session.editSetting('analysis.depth', '0x20');
  // empty at open, so empty restores it.
  await session.editSetting('analysis.syscc', 'cdecl');
  expect(await session.editSetting('analysis.syscc', '')).toMatchObject({ previous: 'cdecl', value: '' });
  await session.editSetting('cfg.prefixdump', `a 'b'; c | d # $(e) \\ f`);
  const att = ['-e', 'asm.syntax=att'];
  expect(await engine(`pd 3 @ ${main}`)).toBe(reference(`${fixtures}/tiny`, [`pd 3 @ ${main}`], att)[0]);

  for (const [name, wrong, reason] of [
    ['asm.syntax', 'zzz', 'asm.syntax takes one of these: att, intel, jz, masm, regnum.'],
    ['analysis.timeout', 'abc', 'analysis.timeout takes a whole number.'],
    ['asm.bytes', 'maybe', 'asm.bytes is either true or false.'],
    ['asm.pcalign', '7', 'Rizin does not take "7" for asm.pcalign.'],
    ['emu.skip', 'dx', /^emu.skip takes some of these: c, C, d/],
    ['emu.skip', '', 'emu.skip cannot be empty, because a project does not keep an empty text.'],
    ['analysis.fcnprefix', '', 'analysis.fcnprefix cannot be empty'],
    ['nosuch.key', '1', 'Rizin has no setting named nosuch.key.'],
    ['io.va', 'false', 'io.va cannot be changed here. The app sets it.'],
    ['cmd.fcn.new', 'wx 90', /can run commands/],
  ] as const) await expect(session.editSetting(name, wrong)).rejects.toThrow(reason);
  for (const [command, reason] of [
    ['e asm.syntax=zzz', 'asm.syntax takes one of these: att, intel, jz, masm, regnum.'],
    ['e asm.pcalign=7', "Alignment is only defined for '>0' and 'n^2'. Is = 7"],
    ['e asm.pcalign = 7', 'core: No string specified before `=`. Make sure to use the format <key>=<value> without spaces.'],
    ['e nosuch.key=1', "config: variable 'nosuch.key' does not exist."],
    ['e asm.syntax=zzz @ 0', 'asm.syntax takes one of these: att, intel, jz, masm, regnum.'],
    ['e cfg.bigendian=maybe', 'cfg.bigendian is either true or false.'],
    ['e asm.cpu=zzz', 'asm.cpu takes one of these: x86.'],
    ['s 0;e search.maxhits=abc', 'search.maxhits takes a whole number. No command was run.'],
  ]) expect(await session.executeCommandDetailed(command)).toMatchObject({ status: 'error', error: reason });

  for (const [script, language] of [['s 0\ne asm.os=zzz\n', 'rz'], ["rz.cmd('e asm.os=zzz')", 'js']] as const)
    expect((await session.runScriptAndRefresh(script, language)).error).toMatch(/^asm\.os takes one of these: darwin, .*windows\./);
  expect(await engine('e asm.os')).toBe('linux');

  const changed = [
    { name: 'analysis.depth', opened: '64', value: '32' }, { name: 'asm.syntax', opened: 'intel', value: 'att' },
    { name: 'cfg.prefixdump', opened: 'dump', value: `a 'b'; c | d # $(e) \\ f` },
  ];
  const pick = (from: typeof session) => from.settings().filter(row => row.opened !== undefined)
    .map(({ name, opened, value }) => ({ name, opened, value }));
  expect(pick(session)).toEqual(changed);
  expect((await listRevisionMeta(context.id))[0].change).toMatch(/^Setting cfg.prefixdump changed from dump to a 'b'/);
  await session.close();
  const again = await openTiny(context.id);
  onTestFinished(() => again.session.close());
  expect(pick(again.session)).toEqual(changed);
  expect(value('asm.pcalign', again.session)).toMatchObject({ value: '1' });
});

withEngine('a processor for one command has its own values, and they end with it', async ({ onTestFinished }) => {
  const context = await createContext({ name: 'tiny', data: fixture('tiny') });
  const { session } = await openTiny(context.id);
  onTestFinished(() => session.close());
  const ask = (command: string) => session.executeCommandDetailed(command);
  expect((await ask('pi 1 @a:arm:16 @e:asm.cpu=zzz')).error).toMatch(/^asm\.cpu takes one of these: .*cortexm/);
  const both = await ask('pad eff30880 @a:arm:16 @e:asm.cpu=cortexm; pad 90 @e:asm.cpu=x86');
  expect(both.error).toBeUndefined();
  expect(stripAnsi(both.output).trim()).toBe('mrs r0, msp\nnop');
});

withEngine('the terminal follows the page and the page follows the terminal', async ({ onTestFinished }) => {
  const context = await createContext({ name: 'tiny', data: fixture('tiny') });
  const first = await openTiny(context.id);
  const saved = async (seek: string) => {
    expect(await first.session.flush()).toBe(true);
    expect(await getContext(context.id)).toMatchObject({ seek });
  };
  for (const address of [main, '0x402004', 0x10, '18446744071562067968']) {
    first.session.seek(address);
    const at = '0x' + BigInt(address).toString(16);
    expect(await first.engine('s')).toBe(at);
    expect(first.session.snapshot().currentAddress).toBe(at);
    await saved(at);
  }
  await first.engine('s entry0');
  expect(first.session.snapshot().currentAddress).toBe(await first.engine('%v entry0'));
  await saved(first.session.getCurrentAddress());
  first.session.seek(main);
  expect(() => first.session.seek('main')).toThrow('address');
  expect(await first.engine('s')).toBe(main);
  const history = await listRevisionMeta(context.id);
  await first.session.close();
  const again = await openTiny(context.id);
  onTestFinished(() => again.session.close());
  expect(again.session.getCurrentAddress()).toBe(main);
  expect(await listRevisionMeta(context.id)).toEqual(history);
});

parity('runs a command where the page is', async ({ onTestFinished }) => {
  const { session, engine } = await openTiny();
  onTestFinished(() => session.close());
  const reports = ['p8 16', 'pi 4', 'px 32', 'oml.', 'fd'];
  for (const address of [main, '0x402004']) {
    session.seek(address);
    const answers = [];
    for (const report of reports) answers.push(await engine(report));
    expect(answers).toEqual(reference(process.env.RZWEB_FIXTURES + '/tiny', reports, ['-s', address]));
  }
});

withEngine('stays at its place through edits and restores, a loaded project brings its own', async ({ onTestFinished }) => {
  const context = await createContext({ name: 'tiny', data: fixture('tiny') });
  const { session, engine } = await openTiny(context.id);
  onTestFinished(() => session.close());
  const place = '0x402004';
  const [opened] = await listRevisionMeta(context.id);
  const project = await session.exportProject('raw');
  const theirs = session.getCurrentAddress();
  session.seek(place);
  const steps: Record<string, () => unknown> = {
    analysis: () => session.startAnalysisJob(),
    unlock: () => session.setWriteMode(true),
    patch: () => session.patchFile(mainOffset, '90'),
    undo: () => session.replayEdit('undo'),
    resize: () => session.resizeFile(fixture('tiny').length + 16, 0),
    rename: () => session.editAnnotation({ kind: 'function', address: main, value: 'renamed' }),
    lock: () => session.setWriteMode(false),
    restore: async () => session.importProject((await getRevision(opened.id))!.rzdb, opened.id),
  };
  for (const [name, step] of Object.entries(steps)) {
    await step();
    expect([name, await engine('s'), session.getCurrentAddress()]).toEqual([name, place, place]);
  }
  await session.importProject(project);
  expect([await engine('s'), session.getCurrentAddress()]).toEqual([theirs, theirs]);
  expect(await session.flush()).toBe(true);
  expect(await getContext(context.id)).toMatchObject({ seek: theirs });
});

parity('finds the place of a typed number, name, sum or byte of the file, and refuses the rest', async ({ onTestFinished }) => {
  const { session } = await openTiny();
  onTestFinished(() => session.close());
  await session.startAnalysisJob();
  const { functions, info } = session.snapshotAnalysis()!;
  const { maps, files } = info as { maps: unknown[]; files: OpenFile[] };
  const size = fixture('tiny').length;
  const sent: string[] = [];
  const names = {
    flags: (space: string) => session.flags(space),
    searchRecords: session.searchRecords.bind(session),
    executeCommand: (command: string) => { sent.push(command); return session.executeCommand(command); },
  };
  const find = (text: string) => locate(names, text, functions as RzFunction[], fileLinks(maps, files, size), size);

  const typed = ['main', 'main+4', 'main - 0x15', 'entry0', 'section..text', 'section..text+0x20', '4198400', '0x401000', '0x401000+16', ' main '];
  const [seeks] = reference(process.env.RZWEB_FIXTURES + '/tiny', ['aa;' + typed.map(text => `s ${text.replace(/ /g, '')};s`).join(';')]);
  const found = [];
  for (const text of typed) found.push(await find(text));
  expect(found).toEqual(seeks.trim().split('\n').map(at => ({ address: addressValue(at) })));

  // rizin 0.10 rejects an uppercase 0X.
  expect(await find('0X401000-1')).toEqual({ address: 0x400fff });
  // full width characters, as cjk input methods type them.
  expect(await find('\uff4d\uff41\uff49\uff4e\uff0b\uff14')).toEqual(await find('main+4'));
  expect(await find('0xffff800000001001')).toEqual({ address: '18446603336221200385' });
  expect(await find('file:0x1115')).toEqual({ address: Number(main), offset: mainOffset });
  expect(await find(`file:${mainOffset - 5}+5`)).toEqual({ address: Number(main), offset: mainOffset });
  // the section table is not mapped.
  expect(await find('file:' + (size - 1))).toEqual({ offset: size - 1 });

  for (const [text, reason] of [
    ['', 'Use a decimal or 0x'], ['0x', 'Use a decimal or 0x'], ['0x10000000000000000', 'Use a decimal or 0x'],
    ['0xffffffffffffffff', 'Use a decimal or 0x'], ['file:' + size, 'Offset outside the file.'], ['file:0x10-0x11', 'Offset outside the file.'],
    ['main-0x500000', 'Address outside supported range.'], ['0xfffffffffffffffe+1', 'Address outside supported range.'],
    ...['main;echo hi', 'rip', '-', '+4', '0xg', '10h', '4k', '$(s main)', '`s main`', 'main+rax', 'main*2', 'main+', 'Main', '"main"', 'main @ 0', '%v main', 'file:main']
      .map(text => [text, 'is named “']),
  ]) await expect(find(text), text).rejects.toThrow(reason);
  expect(sent).toEqual([]);
});

withEngine('another decoder of the same processor can be left again', async ({ onTestFinished }) => {
  const { session, engine } = await openTiny();
  onTestFinished(() => session.close());
  const listing = await engine('pi 4 @ main');
  for (const variant of ['x86.as', 'x86.nz']) {
    await session.editSetting('asm.arch', variant);
    expect(await session.editSetting('asm.arch', 'x86')).toEqual({ name: 'asm.arch', previous: variant, value: 'x86', changed: true });
    expect(session.settings().filter(row => row.opened !== undefined).map(row => row.name)).toEqual([]);
    expect(await engine('pi 4 @ main')).toBe(listing);
  }
});

withEngine('clears a setting that was empty, also one that rizin only replaces', async ({ onTestFinished }) => {
  const context = await createContext({ name: 'arm.o', data: fixture('arm.o') });
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'arm.o', data: fixture('arm.o') }, { contextId: context.id, analysisDepth: 1 });
  const functions = session.listFunctions({ limit: 100 });
  for (const [name, value] of [['asm.platform', 'bcm2835'], ['asm.features', 'v8']]) {
    await session.editSetting(name, value);
    expect(await session.editSetting(name, '')).toEqual({ name, previous: value, value: '', changed: true });
  }
  expect(session.settings().filter(row => row.opened !== undefined)).toEqual([]);
  expect(session.listFunctions({ limit: 100 })).toEqual(functions);
});

parity('lists a function with the names of its registers as they are set, also in a project that is opened again', async ({ onTestFinished }) => {
  const context = await createContext({ name: 'tiny', data: fixture('tiny'), analysisDepth: 1 });
  const { session } = await openTiny(context.id);
  onTestFinished(() => session.close());
  await session.startAnalysisJob();
  const listed = async (from = session) => ((await from.getFunctionDetails(main)).disasm as { ops: { disasm: string }[] }).ops[0].disasm;
  const [named] = reference(`${fixtures}/tiny`, [`pi 1 @ ${main}`], ['-e', 'asm.sub.reg=true']);
  expect(named).toBe('push BP');
  await session.editSetting('asm.sub.reg', 'true');
  expect(await listed()).toBe(named);
  const head = session.snapshot().head!;
  await session.editSetting('asm.sub.reg', 'false');
  expect(await listed()).toBe('push rbp');

  await session.importProject((await getRevision(head))!.rzdb, head);
  expect(await listed()).toBe(named);
  await session.close();
  const again = await openTiny(context.id);
  onTestFinished(() => again.session.close());
  expect(await listed(again.session)).toBe(named);
});

withEngine('shows the bytes of an address while px compares two places', async ({ onTestFinished }) => {
  const { session, engine } = await openTiny();
  onTestFinished(() => session.close());
  const page = session.mappedPage(main);
  for (const name of ['diff.from', 'diff.to']) {
    await session.editSetting(name, '0x402004');
    expect(session.mappedPage(main)).toEqual(page);
  }
  expect(await engine('e diff.from; e diff.to')).toBe('0x00402004\n0x00402004');
});

withEngine('leaves the decoder of a raw file as it was chosen', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'raw.bin', data: new Uint8Array(64), target: { arch: 'mips', bits: 32, bigEndian: true, base: '0x1000' } },
    { enableCache: false, deferAnalysis: true, noAnalysis: true });
  for (const [name, value] of [['asm.arch', 'x86'], ['asm.bits', '64'], ['cfg.bigendian', 'false']]) {
    await expect(session.editSetting(name, value)).rejects.toThrow(`${name} cannot be changed here. It was chosen when this raw file was opened.`);
  }
  expect(await session.editSetting('asm.syntax', 'att')).toMatchObject({ value: 'att', changed: true });
});

withEngine('every command that leaves rizin is told apart from a failure, and the file stays open until the page closes it', async ({ onTestFinished }) => {
  const { session, engine } = await openTiny();
  onTestFinished(() => session.close());
  for (const command of ['q', 'q!', 'q!!', 'qyy', 'qyn', 'qny', 'qnn', 'exit']) {
    expect([command, (await session.executeCommandDetailed(command)).status]).toEqual([command, 'exit']);
    expect(await engine('%v 0x1110+1')).toBe('0x1111');
  }
});

withEngine('keeps the last output of a person when a view reads', async () => {
  const { session, engine } = await openTiny();
  await engine('echo kept');
  await session.readRecords('omlj');
  await session.executeCommandDetailed('no-such-command', undefined, false);
  expect(await engine('_')).toBe('kept');
  await engine('echo kept');
  await session.executeCommandDetailed('no-such-command', undefined, false);
  expect(await engine('_s')).toBe('OK');
});
