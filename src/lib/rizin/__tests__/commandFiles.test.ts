import { afterEach, expect, it, onTestFinished } from 'vitest';
import { createContext, deleteContext, listContexts } from '../contextStore';
import { fixture, fixtures, startSession } from './engine';

const text = (value: string) => new TextEncoder().encode(value);
const withEngine = it.skipIf(!fixtures);

async function open(contextId?: string) {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'functions.elf', data: fixture('functions.elf') }, { contextId, enableCache: false, deferAnalysis: true });
  const run = async (command: string) => {
    const { output, error, written } = await session.executeCommandDetailed(command);
    return { output: output.trim(), error, written };
  };
  return { session, run };
}
afterEach(async () => {
  for (const { id } of await listContexts()) await deleteContext(id);
});

withEngine('commands read the files of the project by their names', async () => {
  const { session, run } = await open();
  await session.projectFiles({ add: [
    { path: 'include/types.h', data: text('struct made { int first; };\n') }, { path: 'start.rz', data: text('to include/types.h\nf from_script @ main+1\n') },
  ] });
  expect(await run('to include/types.h')).toMatchObject({ error: undefined, written: undefined });
  expect((await run('ts made')).output).toBe('pf "d4 first"');
  expect((await run('ls')).output).toMatch(/include[^]*start\.rz/);
  await run('. start.rz');
  expect((await run('fl~from_script')).output).toContain('from_script');
  await session.projectFiles({ remove: 'start.rz' });
  expect((await run('ls')).output).not.toContain('start.rz');
});

withEngine('a file that a command writes belongs to the project', async () => {
  const { id } = await createContext({ name: 'functions.elf', data: fixture('functions.elf') });
  let { session, run } = await open(id);
  expect(await run('echo hello > note.txt')).toEqual({ output: '', error: undefined, written: ['note.txt'] });
  expect(await run('echo more >> note.txt')).toMatchObject({ written: ['note.txt'] });
  expect((await run('cat note.txt')).written).toBeUndefined();
  const [file] = await session.projectFiles();
  expect(file).toMatchObject({ path: 'note.txt', role: 'other', size: 11, stored: true });
  expect(new TextDecoder().decode(await session.projectFile(file.sha256) as Uint8Array)).toBe('hello\nmore\n');
  await session.close();

  ({ session, run } = await open(id));
  expect((await run('cat note.txt')).output).toBe('hello\nmore');
  expect((await session.runScriptAndRefresh('echo two > second.txt', 'rz')).written).toEqual(['second.txt']);
  await run('rm note.txt');
  expect((await session.projectFiles()).map(({ path }) => path)).toEqual(['second.txt']);
});

withEngine('a script that asks to unlock leaves no file behind', async () => {
  const { session, run } = await open();
  const script = "rz.cmd('echo half > half.txt'); rz.cmd('w' + 'x 90 @ main');";
  expect(await session.runScriptAndRefresh(script, 'js')).toMatchObject({ locked: true });
  expect((await run('ls')).output).not.toContain('half.txt');
  expect(await session.projectFiles()).toEqual([]);
  session.setWriteMode(true);
  expect((await session.runScriptAndRefresh(script, 'js')).written).toEqual(['half.txt']);
});
