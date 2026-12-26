import { afterEach, expect, it, onTestFinished } from 'vitest';
import { createContext, deleteContext, listContexts } from '../contextStore';
import { fixture, fixtures, startSession } from './engine';
import { CommandFiles } from '../../../../mcp/src/commandFiles';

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

it('files that are too large together stay out until a command names them', async () => {
  const held = new Map<string, number>();
  const files = new CommandFiles({
    mkdir() {}, chdir() {}, rmdir() {}, utime() {}, chmod() {}, readdir: () => [], stat: () => ({ mode: 0o040000, mtime: 0 }), readFile: () => '',
    writeFile: (path, data) => void held.set(path, data.length), unlink: path => void held.delete(path),
  });
  const block = new Uint8Array(100 * 2 ** 20);
  const list = (count: number, size: number) => Array.from({ length: count }, (_, at) => ({ path: `f${at}.bin`, role: 'other' as const, sha256: String(at), size, addedAt: 0 }));
  let reads = 0;
  const read = async () => { reads++; return block; };

  expect(await files.place('ls', list(2000, block.length), read)).toMatchObject({ missing: [], note: expect.stringContaining('more than 512 MiB') });
  expect(held.size).toBe(0);
  expect(await files.place('to f7.bin', list(2000, block.length), read)).toEqual({ missing: [], note: undefined });
  expect([...held.keys()]).toEqual(['/files/f7.bin']);
  // sizes that a project claims.
  reads = 0;
  expect((await files.place('cat f1999.bin', list(2000, 1), read)).missing).toEqual(['f1999.bin']);
  expect([held.size, reads]).toEqual([5, 5]);
});

withEngine('a file whose name a project cannot list is named, and the project opens again', async () => {
  const { id } = await createContext({ name: 'functions.elf', data: fixture('functions.elf') });
  let { session, run } = await open(id);
  expect(await run('echo x > "\u202e"')).toMatchObject({ error: '\ufffd was not kept. A file needs a name in the project.', written: [] });
  expect((await run('echo y > b.txt')).written).toEqual(['b.txt']);
  await session.close();
  ({ session, run } = await open(id));
  expect((await session.projectFiles()).map(({ path }) => path)).toEqual(['b.txt']);
});
