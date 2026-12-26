import { expect } from 'vitest';
import { fixture, startSession, withEngine } from './engine';

const lockedText = 'The file is open for reading only.\nUnlock editing first.';

async function open(writeMode = false) {
  const session = await startSession(undefined, true);
  await session.open({ name: 'tiny', data: fixture('tiny') }, { enableCache: false, analysisDepth: 0, writeMode });
  const run = (command: string) => session.executeCommandDetailed(command);
  const byte = async () => (await run('p8 1 @ entry0')).output.trim();
  return { session, run, byte };
}

withEngine('a write command on a locked file asks before anything runs', async () => {
  const { session, run, byte } = await open();
  const before = await byte();
  session['module'].FS.writeFile('patch.rz', 'wx 90 @ entry0\n');
  for (const command of ['(p; wx 90 @ entry0)', '$patch="wv1 144 @ entry0"', '(outer; .(p))']) expect((await run(command)).error).toBeUndefined();
  const seek = (await run('s')).output;
  for (const command of [
    's+ 4; wx 90 @ entry0', 'wv1 144 @ entry0', 'wo2 4 @ entry0', 'wa nop @ entry0', 'wz a @ entry0 > out.txt', 'r 100', 'r+ 16', 'yt 4 entry0', 'pfw pair.x 7 @ entry0',
    'wx 90 @@ entry0', '.(p)', '.(outer)', '(q; wx 90 @ entry0)()', '$patch', '. patch.rz',
  ]) expect([command, await run(command)]).toMatchObject([command, { error: lockedText, locked: true, output: '' }]);
  expect([await byte(), (await run('s')).output, session.snapshot().writeMode]).toEqual([before, seek, false]);
  // these change no byte of the file.
  for (const command of ['w?', 'wx?', 'wc', 'pfw?', 'pf d @ entry0', 'pd 1 > listing.txt', 'wtf dump.bin 4', 'aei;aeim;aes']) expect([command, (await run(command)).locked]).toEqual([command, undefined]);
  session.setWriteMode(true);
  expect(await run('.(outer)')).toMatchObject({ output: '' });
  expect(await byte()).toBe('90');
});

withEngine('oo+ unlocks and oo locks', async () => {
  const { session, run, byte } = await open();
  expect((await run('oo+; wx 90 @ entry0')).error).toBeUndefined();
  expect([await byte(), session.snapshot().writeMode]).toEqual(['90', true]);
  expect((await run('oo')).error).toBeUndefined();
  expect(session.snapshot().writeMode).toBe(false);
  expect((await run('wx 91 @ entry0')).locked).toBe(true);
  // as with -w, what was written before `oo` stays.
  session.setWriteMode(true);
  expect((await run('wx 92 @ entry0; oo')).error).toBeUndefined();
  expect([await byte(), session.snapshot().writeMode]).toEqual(['92', false]);
});

withEngine('a file opened for writing takes write commands and scripts at once', async () => {
  const { session, run, byte } = await open(true);
  expect(session.snapshot().writeMode).toBe(true);
  expect((await run('wx 90 @ entry0')).error).toBeUndefined();
  expect(await byte()).toBe('90');
  expect(await session.runScriptAndRefresh('wx 91 @ entry0', 'rz')).toEqual({ output: '', changed: true });
  expect(session.patchFile(0, '7f')).toMatchObject({ ok: true });
  await run('pfn pair b1b1 x y');
  expect((await run('pfw pair.x 0x92 @ entry0')).error).toBeUndefined();
  expect(await byte()).toBe('92');
});

withEngine('a script on a locked file asks before it has changed anything', async () => {
  const { session, run, byte } = await open();
  const before = await byte();
  const flags = async () => (await run('flj')).output;
  for (const [language, source] of [
    ['rz', 'f mine @ 0x10\nwx 90 @ entry0'],
    ['js', 'rz.cmd("f mine @ 0x10"); try { rz.cmd("wx 90 @ entry0") } catch {} rz.cmd("f mine2 @ 0x20")'],
    ['js', 'rz.cmd("f mine @ 0x10"); await null; rz.cmd("wx 90 @ entry0")'],
  ] as const) {
    expect(await session.runScriptAndRefresh(source, language)).toEqual({ output: '', error: lockedText, locked: true });
    expect([await byte(), (await flags()).includes('mine'), session.snapshot().writeMode, session.snapshot().canUndoScript]).toEqual([before, false, false, false]);
    session.setWriteMode(true);
    expect((await session.runScriptAndRefresh(source, language)).error).toBeUndefined();
    expect([await byte(), (await flags()).includes('mine')]).toEqual(['90', true]);
    await session.undoScript();
    session.setWriteMode(false);
    expect(await byte()).toBe(before);
  }
});

withEngine('the program stays open in its place, files beside it can be exchanged and closed', async () => {
  const { run, byte } = await open(true);
  const files = async () => JSON.parse((await run('olj')).output) as { fd: number; uri: string }[];
  expect((await run('o malloc://64 0xb00000')).error).toBeUndefined();
  const [program, beside] = await files().then(all => [all[0], all.find(({ uri }) => uri === 'malloc://64')!]);
  for (const command of [`o- ${program.fd}`, `s 0; o- 0x${program.fd.toString(16)}`]) expect((await run(command)).error).toContain(`${program.fd} is the open program`);
  expect((await run('o malloc://32 0xc00000')).error).toBeUndefined();
  const other = (await files()).find(({ uri }) => uri === 'malloc://32')!;
  for (const command of [`ox ${program.fd} ${beside.fd}`, `ox ${other.fd} 0x${program.fd.toString(16)}`]) expect((await run(command)).error).toContain(`${program.fd} is the open program`);
  expect((await run(`ox ${beside.fd} ${other.fd}`)).error).toBeUndefined();
  expect((await files()).find(({ fd }) => fd === beside.fd)?.uri).toBe('malloc://32');
  expect((await run(`ox ${beside.fd} ${other.fd}`)).error).toBeUndefined();
  expect((await run(`o- ${beside.fd}`)).error).toBeUndefined();
  expect((await files()).map(({ uri }) => uri)).not.toContain('malloc://64');
  expect((await run('wx 90 @ entry0')).error).toBeUndefined();
  expect(await byte()).toBe('90');
});

withEngine('a file beside a locked program can be written', async () => {
  const { session, run } = await open();
  expect((await run('on+ malloc://64 0xb00000')).error).toBeUndefined();
  const report = await run('wx 90 @ 0xb00000');
  expect([report.error, report.locked, session.snapshot().writeMode]).toEqual([undefined, undefined, false]);
  expect((await run('p8 1 @ 0xb00000')).output.trim()).toBe('90');
  expect((await run('wx 90 @ entry0')).locked).toBe(true);
});

withEngine('every way to open the file again keeps the session alive', async () => {
  for (const command of ['oo', 'oo+', 'oob', 'ooc', 'oon', 'oon+', 'oonn', 'oonn+']) {
    const { session, run, byte } = await open(true);
    await run('wx 91 @ entry0');
    await run(command);
    // without the binary information nothing is mapped, `oob` loads it.
    if (command.startsWith('oon')) await run('oob');
    expect([command, await byte()]).toEqual([command, '91']);
    if (!session.snapshot().writeMode) session.setWriteMode(true);
    expect([command, (await run('wx 90 @ entry0')).error, await byte()]).toEqual([command, undefined, '90']);
  }
});
