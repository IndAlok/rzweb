import { expect } from 'vitest';
import { preparation } from '../../../../mcp/src/commandAdvice';
import { fixture, startSession, withEngine } from './engine';

const open = async (file: string, analysisDepth: number) => {
  const session = await startSession(undefined, true);
  await session.open({ name: file, data: fixture(file) }, { enableCache: false, analysisDepth });
  return session;
};

withEngine('the advice of a command that could not work leads to one that does', async () => {
  const session = await open('functions.elf', 0);
  const ask = (command: string) => session.executeCommandDetailed(command);

  expect((await ask('afl')).advice).toBe('No functions are known. The file is not analyzed yet, aaa does that.');
  expect((await ask('afb @ main')).advice).toContain('af creates one there');
  await ask(preparation((await ask('axt @ sym.choose')).advice)!.command);
  for (const command of ['afl', 'afb @ main', 'axt @ sym.choose']) {
    const report = await ask(command);
    expect(report.output.trim(), command).not.toBe('');
    expect(report.advice, command).toBeUndefined();
  }

  await ask('s main');
  expect((await ask('ps @x:00')).advice).toContain('No text was found at 0x400200.');
  await ask(preparation((await ask('aea 4')).advice)!.command);
  expect((await ask('aea 4')).output).toContain('rsp');

  expect((await ask('aecb')).advice).toContain('aets+');
  await ask('aets+');
  await ask('aeip');
  await ask('aes');
  expect((await ask('aesb')).advice).toBeUndefined();
  expect((await ask('ar rip')).output).toContain('400200');

  expect((await ask('aek *')).advice).toContain('e esil.stats=true; aei');
  await ask('e esil.stats=true; aei');
  await ask('aes');
  expect((await ask('aek *')).output).toContain('reg.');
}, 120_000);

withEngine('a command without a reason of its own gets one', async () => {
  const session = await open('functions.elf', 2);
  const advice = async (command: string) => (await session.executeCommandDetailed(command)).advice;

  expect(await advice('an @ main')).toBe('The instruction at 0x400200 uses no name. an <name> gives one to the function or flag there.');
  expect(await advice('abt main+0x1c @ main')).toContain('first address of a block');
  expect(await advice('agw dataref made.png @ main')).toContain('No picture was written');
  expect(await advice('agf mermaid @ main')).toContain('The formats are ascii');
  expect(await advice('axt @ 0x400201')).toBe('Nothing is known to refer to 0x400201.');
  expect(await advice('afbc 0x400248 1 @ main')).toContain('is at 0x00400248');
  expect(await advice('aat main')).toContain('avga <name>');
  expect(await advice('aau')).toContain('aau 1');
  expect(await advice('pfs pair')).toContain('pfn pair');
  expect(await advice('pfa pair')).toContain('pfn pair');
}, 120_000);

withEngine('a name that is not known leads to the list of the known ones', async () => {
  const session = await open('functions.elf', 2);
  const ask = (command: string) => session.executeCommandDetailed(command);

  expect((await ask('acil Missing')).advice).toContain('ac <name> adds one');
  await ask('ac Missing');
  expect((await ask('acl')).output).toContain('Missing');
  expect((await ask('acmn Missing one two')).advice).toContain('aci <class>');

  expect((await ask('avgp counter')).advice).toContain('avga <name>');
  await ask('avga counter int @ 0x401370');
  expect((await ask('avgl')).output).toContain('counter');

  expect((await ask('afv- counter')).advice).toContain('afvl lists');
  expect((await ask('af+ again @ main')).advice).toContain('afn <name>');
  expect((await ask('afbet main int')).advice).toContain('afbe <block> <address> adds a case');
  expect((await ask('aLc nothing')).advice).toBe('aL lists the plugins.');
  expect((await ask('aalg')).advice).toContain('written in Go');
  expect((await ask('aalos')).advice).toContain('Objective-C');
}, 120_000);

withEngine('an emulator that is not ready says how to start it, in an unlocked file too', async () => {
  const session = await open('functions.elf', 1);
  const ask = (command: string) => session.executeCommandDetailed(command);
  await ask('s main');

  expect((await ask('aezs')).advice).toContain('aei; aeim gives the emulator a stack');
  await ask('aei; aeim; aezi');
  expect((await ask('aezs')).error).toBeUndefined();
  await ask('aeim-; aei-');

  session.setWriteMode(true);
  const lost = await ask('aes');
  expect(lost.error).toMatch(/^Cannot write at 0x/);
  expect(lost.advice).toContain('aei; aeim; aeip');
  await ask('aei; aeim; aeip');
  expect((await ask('aes')).error).toBeUndefined();
  expect(session.snapshot().changedBytes).toBe(false);
}, 120_000);

withEngine('an answer, a filter and a silent change get no advice', async () => {
  const session = await open('functions.elf', 2);
  for (const command of ['afl', 'aflj', 'afl~nothing_like_this', 'af @ main', 'aei', 'aa', 'pd 1', 'ahb 32 @ main', 'aesue rip,0x40020b,= @ main', 'agn one'])
    expect((await session.executeCommandDetailed(command)).advice, command).toBeUndefined();
}, 120_000);

withEngine('writing, the clipboard, marks, open files and seeks say what is missing', async () => {
  const session = await open('functions.elf', 0);
  session.setWriteMode(true);
  const ask = async (command: string) => session.executeCommandDetailed(command);
  for (const [command, words] of [
    ['wx 90 @ 0x99999999', 'oml lists the mapped ranges'],
    ['wo2 @ 0x99999999', 'oml lists the mapped ranges'],
    ['yy', 'ywx <hex> takes the bytes you type'],
    ['wc', 'so none wait here'],
    ['cwu', 'cw <size> <command> watches'],
    ['m two main+4', undefined],
    ['m three main+8', 'm+ <name> <end> sets a mark over another one'],
    ['mr nosuch other', 'ml lists the marks'],
    ['ob 9', 'obl lists'],
    ['o- 99', 'ol lists'],
    ['omp 99', 'oml lists'],
    ['sf main', 'No function is called main'],
    ['wff nosuch.bin', 'Attach the file to the project first'],
    ['mv nosuch.bin other.bin', 'Attach the file to the project first'],
    ['cat nosuch.bin', 'Attach the file to the project first'],
    ['obs', 'This file holds one program'],
    ['c hi @ 0x99999999', 'Not all of these bytes are mapped'],
    ['b 0x100000', undefined],
    ['cu main @ main+4', '@!16 makes it 16 bytes'],
    ['woe 1 5 @ main', 'the bytes before it were written'],
    ['b 256', undefined],
    ['sr nosuch', 'No register is called nosuch'],
    ['sh-', undefined],
    ['shu', 'no place to go back to'],
    ['sn hit', '/x <hex> and /z <text> search'],
  ] as const) {
    const report = await ask(command);
    if (words) expect(report.advice, command).toContain(words);
    else expect([report.error, report.advice], command).toEqual([undefined, undefined]);
  }
  // an unmapped write fails alone, the session goes on.
  expect((await ask('wx 90 @ main; p8 1 @ main')).output.trim()).toBe('90');
}, 120_000);

withEngine('printing and marks say what is missing', async () => {
  const session = await open('functions.elf', 2);
  const ask = (command: string) => session.executeCommandDetailed(command);
  const advice = async (command: string) => (await ask(command)).advice;

  for (const command of ['pdf @ 0', 'pdsf @ 0', 'pif @ 0', 'pir @ 0', 'plf @ 0', 'Cvl @ 0']) {
    expect(await advice(command), command).toBe('There is no function at 0x0. af creates one there, afl lists the known ones.');
  }
  await ask('CC-*');
  for (const [query, act] of [['CCl', 'CC hello'], ['CC. @ main', 'CC hello @ main'], ['Cfl', 'Cf 4 d'], ['Chl', 'Ch 4'], ['Cml', 'Cm 4 elf'], ['Cd.', 'Cd 4']]) {
    expect(await advice(query), query).toContain(act.split(' ')[0] + ' <');
    expect(await ask(act), act).toMatchObject({ output: '' });
    expect(await advice(act), act).toBeUndefined();
    const { output, advice: more } = await ask(query);
    expect(output.trim(), query).not.toBe('');
    expect(more, query).toBeUndefined();
    await ask('CC-*');
  }
  await ask('pfn pair xx a b');
  expect(await advice('pf.pair')).toContain('pf. pair');
  expect((await ask('pf. pair')).output).toContain('e5894855');
  expect(await advice('pf- pair')).toBeUndefined();
  session.setWriteMode(true);
  await ask('pfn pair d4d4 x y');
  for (const command of ['pfw d4 7', 'pfw pair.z 7']) expect([command, await advice(command)]).toEqual([command, expect.stringContaining('pfw pair.x 7')]);
  expect(await advice('pfw pair.x 7 @ 0xdead0000')).toContain('oml');
}, 120_000);

withEngine('a command with a setting of its own that prints nothing still gets its answer', async () => {
  const session = await startSession(undefined, true);
  await session.open({ name: 'functions.elf', data: fixture('functions.elf') }, { enableCache: false, analysisDepth: 0, writeMode: true });
  await session.executeCommandDetailed('s main; wa nop');
  const { error, advice } = await session.executeCommandDetailed('pi 1 @e:asm.pseudo=true');
  expect(error).toBeUndefined();
  expect(advice).toContain('Nothing was found to print at 0x400200.');
});
