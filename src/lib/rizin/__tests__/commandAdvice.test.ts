import { expect } from 'vitest';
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
  expect((await ask('axt @ sym.choose')).advice).toContain('aaa does that');
  await ask('aaa');
  for (const command of ['afl', 'afb @ main', 'axt @ sym.choose']) {
    const report = await ask(command);
    expect(report.output.trim(), command).not.toBe('');
    expect(report.advice, command).toBeUndefined();
  }

  await ask('s main');
  expect((await ask('aea 4')).advice).toContain('aei; aeim; aeip');
  await ask('aei; aeim; aeip');
  expect((await ask('aea 4')).output).toContain('rsp');

  expect((await ask('aesb')).advice).toContain('aets+');
  await ask('aets+');
  await ask('aeip');
  await ask('aes');
  await ask('aesb');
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
  expect(await advice('afs! @ main')).toContain('afs <signature> changes it');
  expect(await advice('axt @ 0x400201')).toBe('Nothing is known to refer to 0x400201.');
  expect(await advice('afbc 0x400248 1 @ main')).toContain('is at 0x00400248');
  expect(await advice('aeli')).toContain('cannot be loaded here');
}, 120_000);

withEngine('an answer, a filter and a silent change get no advice', async () => {
  const session = await open('functions.elf', 2);
  for (const command of ['afl', 'aflj', 'afl~nothing_like_this', 'af @ main', 'aei', 'aa', 'pd 1', 'ahb 32 @ main', 'aesue rip,0x40020b,= @ main'])
    expect((await session.executeCommandDetailed(command)).advice, command).toBeUndefined();
}, 120_000);
