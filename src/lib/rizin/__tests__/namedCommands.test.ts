import { expect } from 'vitest';
import { fixture, startSession, withEngine } from './engine';
import { namedCommands } from './namedCommands';

const values: Record<string, string> = {
  address: 'main', function: 'main', instruction: 'nop', hex: '90', text: 'some', size: '4', format: 'x', name: 'main', type: 'int', number: '3', fd: '3', end: 'main+4',
  file: 'file', offset: '0', cmd: 'pi 1', class: 'A', register: 'rax', command: 'pi 1', signature: 'int main(void)', word: 'main', expression: '0x400201,rip,-,!',
  id: '0', algorithm: 'aes-cbc', key: '00112233445566778899aabbccddeeff', iv: '00112233445566778899aabbccddeeff', theme: 'ayu',
};
const fresh = 'wx 554889e54883ec20 @ main; aei; aeim; aeip';
const first: Record<string, string> = {
  aec: 'wx c3 @ main; e esil.exectrap=true; aei; aeim; aeip', 'aesu <address>': `e esil.exectrap=false; ${fresh}`, 'aecu <address>': `e esil.exectrap=false; ${fresh}`, shu: 's main+4', '&- <number>': '& pi 1',
  aecb: 'db @ main; aets+; aes; aes', 'o- <fd>': 'on file', 'ox <fd> <fd>': 'on file; on file', 'Fs <file>': 'Fc made.sig', 'Fd <file>': 'Fc made.sig', 'waf <file>': 'echo nop > code.asm', 'aci <class>': 'ac A', 'wa <instruction>': 'oo+', 'wao jnz': 'oo+; wx 7400 @ main+16',
  'avga <name> "struct <type>" @ <address>': 'td "struct pair { int a; int b; };"',
};
const exact: Record<string, string> = {
  Cs: 'Cs @ 0x400330', '&- <number>': '&- 1', 'aecu <address>': 'aecu main+8', 'aesu <address>': 'aesu main+8',
  ...Object.fromEntries(['woD', 'woE'].map(name => [`${name} <algorithm> <key> <iv>`, `${name} aes-cbc ${values.key} ${values.iv} @ 0x401350 @! 16`])),
  'o- <fd>': 'o- 4', 'ox <fd> <fd>': 'ox 4 5', 'Fs <file>': 'Fs made.sig', 'Fd <file>': 'Fd made.sig', 'Fc <file>': 'Fc made.sig', 'waf <file>': 'waf code.asm', 'ahts <offset>': 'ahts 4', 'e key=value': 'e asm.bits=64', 'e name=value': 'e asm.bits=64', 'db @ address': 'db @ main+8',
  '@@@c:cmd': '@@@c:afb', 'avga <name> <type>': 'avga first int @ 0x401370', 'avga <name> <type> @ <address>': 'avga second int @ 0x401378', 'avga <name> "struct <type>" @ <address>': 'avga third "struct pair" @ 0x401380',
  'abt <address>': 'abt main', 'afbe <block> <address>': 'afbe 0x40022a 0x400232', 'afj <table> <number>': 'afj 0x400300 4 @ 0x400250', 'wao jnz': 'wao jnz @ main+16',
  'afvcs <variable> ">0"': 'afvcs var_ch ">0"', 'avgcs <variable> ">0"': 'avgcs numbers ">0"', 'Cv <name> <text>': 'Cv var_ch some', 'm <name> <end>': 'm one main+4', 'm+ <name> <end>': 'm+ two main+4',
};
const subjects = ['idp', 'idpi', 'idp <file>', 'idpi <file>', 'id', 'icc', 'icc <class>', '~..', '~...', '.cmd', 'rz-run', '?rename', 'file_list', 'H', 'm', 'e', 'pf', 'L', 'avD @ <function>'];

withEngine('every command that a sentence of the app names works when it is typed', async () => {
  const session = await startSession(undefined, true);
  await session.open({ name: 'functions.elf', data: fixture('functions.elf') }, { enableCache: false, analysisDepth: 2, writeMode: true });
  const failed: string[] = [];
  const named = [...namedCommands()].filter(([command]) => !subjects.includes(command));
  for (const [command, where] of named) {
    const typed = exact[command] ?? command.replace(/<([^>]+)>|\$\{\}/g, (_, name) => values[name] ?? 'main');
    for (const line of ['af @ main', 's main; echo s > file; aei; aeim; aeip', 'db @ main+4', first[command]]) if (line) await session.executeCommandDetailed(line);
    const { error } = await session.executeCommandDetailed(/^[~@>]/.test(typed) && !typed.endsWith('?') ? 'pi 1 ' + typed : typed).catch(refused => ({ error: String(refused) }));
    if (error) failed.push(`${command} | ${error.split('\n')[0].slice(0, 110)} | ${where.slice(0, 170)}`);
  }
  expect(named.length).toBeGreaterThan(150);
  expect(failed).toEqual([]);
}, 240_000);
