import { expect } from 'vitest';
import { unavailableIn } from '../../../../mcp/src/unavailable';
import { stripAnsi } from '../../utils/format';
import { fixture, startSession, withEngine } from './engine';

withEngine('flags, types, files and searches that fail name the way that works', async () => {
  const session = await startSession(undefined, true);
  await session.open({ name: 'functions.elf', data: fixture('functions.elf') }, { enableCache: false, analysisDepth: 0 });
  const advice = async (command: string) => (await session.executeCommandDetailed(command)).advice;
  const shown = async (command: string) => stripAnsi((await session.executeCommandDetailed(command)).output);

  expect(await advice('td struct pair { int a; int b; };')).toContain('td "struct name { int a; };"');
  expect(await advice('td "struct pair { int a; int b; };"')).toBeUndefined();
  expect(await shown('tc pair')).toContain('int b;');

  expect(await advice('/ad push;mov')).toContain('/ad "push;mov"');
  expect(await shown('/ad "push;mov"')).toContain('push rbp; mov rbp, rsp');

  for (const command of ['to absent.h', 'tos absent.sdb', 'ko absent.sdb there', 'Fs absent.sig', '/F absent 0 4', 'idp absent.pdb'])
    expect(await advice(command), command).toContain('Commands read the files of the project');
  await session.projectFiles({ add: [{ path: 'made.h', data: new TextEncoder().encode('struct made { int one; };') }] });
  expect(await advice('to made.h')).toBeUndefined();
  expect(await shown('tc made')).toContain('int one;');

  expect(await advice('id')).toContain('no debug information');
  expect(await advice('icc')).toContain('ic lists the classes');
  expect(await advice('Ff @ main')).toBe('No function is at 0x400200. af creates one there, aa finds them all.');
  await session.executeCommandDetailed('aa');
  expect(await advice('Fa')).toBeUndefined();
  expect(await advice('Fl')).toBeUndefined();
  await session.executeCommandDetailed('e flirt.sigdb.load.system=false');
  for (const command of ['Fa', 'Flj']) expect(await advice(command), command).toContain('e flirt.sigdb.load.system=true');
  expect(await advice('fe main')).toBe('The flag main exists.');
  expect(await advice('/r nobody')).toContain('nobody is no known name');
  // an engine without the kit loads none at all.
  for (const command of ['Lo missing.so', 'L missing.so']) expect(await advice(command), command).toMatch(/Commands read the files of the project|cannot be loaded here/);
  expect(await advice('fss-')).toContain('fss+ <name>');
  for (const command of ['fr nobody other', 'te absent', 'fd', 'tcc absent'])
    expect(await advice(command), command).toBeUndefined();
  for (const command of ['f two 4 @ main+4', 'fl', 'iI', 'Lc', '/x 5548', 'k a=1', 'fs mine'])
    expect(await advice(command), command).toBeUndefined();

  for (const command of ['toe int', 'ks a', 'idpd', 'fortune']) {
    const report = await session.executeCommandDetailed(command);
    expect(report.error, command).toBe(unavailableIn(command));
  }
  expect(await shown('k space/one=1; k space/*')).toBe('one=1\n');

  await session.open({ name: 'msp430.o', data: fixture('msp430.o') }, { enableCache: false, analysisDepth: 1 });
  expect(await advice('Fa')).toContain('no signatures for this processor and file format');
}, 120_000);
