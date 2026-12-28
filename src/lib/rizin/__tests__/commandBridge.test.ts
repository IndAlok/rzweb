import { expect, it } from 'vitest';
import { tables } from '../../../../mcp/src/records';
import { commandBridge, commandEffect, decodeOutput, guardCalls, requireComplete, statements, textWindow, writesBytes } from '../../../../mcp/src/command';
import { unavailableIn } from '../../../../mcp/src/unavailable';
import { depthAfter } from '../../../../mcp/src/stages';
import { projectKey, sameProject } from '../../../../mcp/src/revision';
import { rawBridge, validateTarget } from '../../../../mcp/src/target';
import { completionLine, moveCaret } from '../terminalText';
import { fileLinks } from '../../../../mcp/src/fileLinks';
import { emptyDraft, otherProcessor, rawMapping, readDraft } from '../rawMapping';

it('rejects malformed UTF-8 and discards only incomplete trailing sequences on capped reads', () => {
  expect(textWindow('é🐶a', 5)).toEqual({ output: 'é', outputBytes: 7, truncated: true, invalidUtf8: false });
  expect(textWindow('é🐶a', 6).output).toBe('é🐶');
  const malformed = decodeOutput(Uint8Array.of(0x5b, 0xff, 0x5d), 3);
  expect(malformed.invalidUtf8).toBe(true);
  expect(() => requireComplete({ ...malformed, status: 'ok' })).toThrow('invalid UTF-8');
  expect(decodeOutput(Uint8Array.of(0x61, 0xc3), 2).invalidUtf8).toBe(true);
  expect(decodeOutput(Uint8Array.of(0x61, 0xc3), 3).invalidUtf8).toBe(false);
  expect(() => textWindow('', -1)).toThrow('limit');
});

it('reads the current WASM buffer, not the pre-growth view', () => {
  const mod = {
    _rzweb_abi_version: () => 2,
    HEAPU8: new Uint8Array(1),
    cwrap(name: string) {
      switch (name) {
        case 'rzweb_abi_version': return () => 2;
        case 'rzweb_get_command_status': return () => 0;
        case 'rzweb_get_output_size': return () => 4;
        case 'rzweb_get_last_error': return () => '';
        case 'rzweb_cmd_checked': return () => {
          this.HEAPU8 = Uint8Array.of(0, 65, 0, 66, 67);
          return 1;
        };
        default: throw new Error(name);
      }
    },
  };
  const run = commandBridge(mod);
  expect(run(1, 'pr 4', 4)).toMatchObject({ status: 'ok', output: 'A\0BC', outputBytes: 4 });
  expect(() => run(1, 'echo a\0b', 1)).toThrow('NUL');
  expect(() => requireComplete(run(1, 'pr 4', 2))).toThrow('truncated');
});

it('reads an answer that lies above two gibibytes', () => {
  const at = 2 ** 31 + 16;
  const mod = {
    _rzweb_abi_version: () => 2,
    HEAPU8: { length: 2 ** 32, subarray: (from: number, to: number) => new TextEncoder().encode(from === at && to === at + 2 ? 'ok' : '??') } as Uint8Array,
    // the engine returns pointers as signed numbers.
    cwrap: (name: string) => () => ({ rzweb_abi_version: 2, rzweb_get_output_size: 2, rzweb_cmd_checked: at | 0 })[name] ?? 0,
  };
  expect(commandBridge(mod)(1, 'echo ok', 10)).toMatchObject({ status: 'ok', output: 'ok' });
});

it('refuses every call after the engine crashed inside one', () => {
  const calls: string[] = [];
  const mod = { cwrap: (name: string) => () => {
    calls.push(name);
    if (name === 'crash') throw new Error('unreachable');
    return 1;
  } };
  const faults: string[] = [];
  guardCalls(mod, error => faults.push(error.message));
  const [crash, save] = ['crash', 'save'].map(name => mod.cwrap(name));
  expect(save()).toBe(1);
  expect(crash).toThrow('Rizin stopped unexpectedly (unreachable)');
  expect(save).toThrow('Reopen the last saved version');
  expect(calls).toEqual(['save', 'crash']);
  expect(faults).toHaveLength(1);
});

it('gives half of a pair to the engine as one letter of its own', () => {
  const given: unknown[] = [];
  const mod = { cwrap: () => (...values: unknown[]) => given.push(...values) };
  guardCalls(mod, () => {});
  mod.cwrap()(1, "tj '\ud800'", '\udc00\ud83d\ude00\ud83d');
  expect(given).toEqual([1, "tj '\ufffd'", '\ufffd\ud83d\ude00\ufffd']);
});

it('says how much memory the engine had when it ran out of it', () => {
  const mod = { HEAPU8: { length: 2 ** 31 } as Uint8Array, cwrap: () => () => { throw new Error('out of memory'); } };
  const told: string[] = [];
  guardCalls(mod, error => told.push(error.message));
  expect(mod.cwrap()).toThrow();
  expect(told).toEqual(['Rizin used all of its 2.0 GiB of memory and stopped. Reopen the last saved version and analyze or list less at once.']);
});

it('labels legacy output as unchecked and refuses to round raw bases', () => {
  const mod = {
    _rzweb_open_raw() {},
    cwrap(name: string) {
      return () => name === 'rzweb_cmd' ? '界' : '';
    },
  };
  expect(commandBridge(mod)(1, 'echo', 2)).toEqual({
    status: 'unchecked', output: '', truncated: true, outputBytes: 3, invalidUtf8: false,
  });
  expect(() => rawBridge(mod).openRaw!(1, '/input', 'x86', 64, 0, '0xffff800000001001', 0)).toThrow('ABI v2');
});

it('maps terminal offsets without splitting surrogate pairs or combining marks', () => {
  const input = 'e\u0301🐶界';
  expect(moveCaret(input, 0, 1)).toBe(2);
  expect(moveCaret(input, 4, -1)).toBe(2);
  expect(moveCaret(input, 2, 1)).toBe(4);
  const line = completionLine(input, 3)!;
  expect(line.cursorBytes).toBe(3);
  expect(line.toIndex(4)).toBeNull();
  expect(line.toIndex(7)).toBe(4);
  expect(line.toIndex(10)).toBe(input.length);
  expect(line.toIndex(11)).toBeNull();
  expect(completionLine('界'.repeat(1366), 1)).toBeNull();
});

it('validates high virtual ranges and maps physical bytes in both directions', () => {
  const profile = { arch: 'x86', bits: 64, bigEndian: false };
  const base = '0xffff800000001001';
  const target = rawMapping(profile, '18446603336221200385', [], 128);
  expect(target.base).toBe(base);
  const map = { from: '18446603336221200385', to: '18446603336221200585', delta: 0, fd: 3, name: '' };
  const { addressesOf, offsetOf } = fileLinks([map], [], 128, true);
  expect(addressesOf(1)).toEqual(['0xffff800000001002']);
  expect(offsetOf('0xffff800000001002')).toBe(1);
  expect(offsetOf('0xffff800000001081')).toBeNull();
  expect(fileLinks([map, { ...map, from: '1', to: '129' }], [], 128, true).addressesOf(1)).toEqual(['0x2', '0xffff800000001002']);
  expect(fileLinks([{ ...map, from: '18446744073709551600', to: '18446744073709551615' }], [], 128, true).addressesOf(15)).toEqual([]);
  expect(() => validateTarget({ ...target, base: '0xffffffffffffffff' }, 1)).toThrow('does not fit above 0xffffffffffffffff. Choose an address up to 0xfffffffffffffffe.');
  expect(() => validateTarget({
    ...target, regions: [
      { offset: 0, address: base, size: 64 }, { offset: 64, address: '18446603336221200386', size: 3 },
    ],
  }, 128)).toThrow('overlap');
});

it('reads the choices of a form for opening a file', () => {
  const read = (change: Partial<typeof emptyDraft>, ownBase?: string | null) => readDraft({ ...emptyDraft, ...change }, 256, ownBase);
  expect(read({})).toEqual({});
  expect(read({ loadBase: ' 5242880 ' }, '0x0')).toEqual({ loadBase: '0x500000' });
  expect(read({ loadBase: '0x00400000' }, '0x400000')).toEqual({});
  expect(read({ loadBase: '0x500000' }, null)).toEqual({});
  expect(read({ loadBase: '0x500000' })).toEqual({ loadBase: '0x500000' });
  expect(() => read({ loadBase: 'main' }, '0x0')).toThrow('Use a decimal or hexadecimal unsigned 64-bit address.');

  expect(read({ loader: 2, base: '0x10000', loadBase: '0x500000' }, '0x0'))
    .toEqual({ target: { arch: 'x86', bits: 64, bigEndian: false, base: 0x10000 } });
  const mips = { loader: otherProcessor, arch: 'mips', bits: 32, bigEndian: true, base: '0' };
  expect(read(mips)).toEqual({ target: { arch: 'mips', bits: 32, bigEndian: true, base: 0 } });
  const regions = [{ offset: '0', address: '', size: '0x80' }, { offset: '0x80', address: '0x8000', size: '128' }];
  expect(read({ ...mips, cpu: 'mips32r2', regions })).toEqual({ target: {
    arch: 'mips', bits: 32, bigEndian: true, cpu: 'mips32r2', base: 0,
    regions: [{ offset: 0, address: 0, size: 128 }, { offset: 128, address: 0x8000, size: 128 }],
  } });
  expect(() => read({ loader: otherProcessor })).toThrow('Choose a processor.');
  expect(read({ ...mips, base: '0xffffff00' }).target!.base).toBe(0xffffff00);
  expect(() => read({ ...mips, base: '0xffffff01' })).toThrow('does not fit above 0xffffff01. Choose an address up to 0xffffff00.');
  expect(() => read({ ...mips, regions: [regions[0], { ...regions[1], address: '0xffffff81' }] })).toThrow('Region 2 has 128 bytes and does not fit above 0xffffff81. Choose an address up to 0xffffff80.');
});

it('tells commands that only read from those that change the analysis or the file', () => {
  const sorted = {
    none: ['pdf @ main', 'afl~main', 's 0x401000', 's+', 's++', 's-- 4', 'spad 8', 'sf.', 'e asm.bits', 'axt @ main; px 16', 'afl?', 'icq', '? 1+2', '?v 1',
      'ol', 'olj', 'olq', 'olt', 'oml', 'oml.', 'oml.j', '% 1+2', '%v 1', '%vi 5 @ main', '%b64- QQ==', '%$', '%= 3', 'afvlj @ main', 'afvll', 'afvl', 'afbj', 'afv=j', 'afvsj', 'afvRj var_1ch', 'afsj', 'afij', 'aflmj', 'tsl', 'tsj point', 'tklj', 'tpvj int 5', 'txlj', 'tccl ms',
      ...Object.keys(tables)],
    analysis: ['aaa', 'afn renamed @ main', 'CC text @ main', 'f mark @ 0x10', 'e asm.bits=32', 'to /a.h', 'afl; afn x', 'pd 1\rafn x', 'pd 1~x\rafn x', 'axm main', 'afvsj 8 x int', 'afsj int main()', 'afj 0x400300 4', 'afb-*', 'tn-*', 'tnj exit', 'ica Point', 'ics', 'idp /a.pdb', 'idpi /a.pdb', 'pdga'],
    file: ['wx 90', 'oo+', 'o /b', 'om 3 0', 'om- 1', 'omn. text', 'e bin.strings=false', 'e str.encoding=utf8', 'aae', 'aeip', 'pf.x', 'pde 4', 'pd 1; wx 90', 'pd 1\nwx 90', 'pd 1\rwx 90', 'idpx /a.pdb /b',
      'px 4 > out', 'px 4 | cat', 'p8 1 @@ main', '"wx 90"', 'p8 1 @ `wx 90`', 'p8 $(wx 90)', 'iz-', 'unknown',
      '%+ wx 90', '%- aa', '%! wx 90', '%% wx 90', '%v 1; wx 90', '%v `wx 90`'],
  };
  for (const [effect, commands] of Object.entries(sorted)) {
    for (const command of commands) expect([command, commandEffect(command)]).toEqual([command, effect]);
  }
});

it('tells a command that does not exist from one that ran something', () => {
  const report = { status: 'unknown', error: "Command 'nosuch' does not exist." } as const;
  for (const command of ['nosuch', ' nosuch 3 @ 0x10', 'nosuch~x']) expect([command, commandEffect(command, report)]).toEqual([command, 'none']);
  for (const command of ['wx 90; nosuch', 'nosuch; wx 90', '. script', 'other', 'nosuch `wx 90`', 'nosuch @@ main']) {
    expect([command, commandEffect(command, report)]).toEqual([command, 'file']);
  }
  expect(commandEffect('nosuch', { status: 'error', error: report.error })).toBe('file');
});

it('knows which commands write to the open file', () => {
  const writing = ['wx 90', 'w text', 'wao nop', 'wB 3', 'w0 4', 'w1+', 'wen 4', 'r 100', 'r+ 4', 'r- 4', 'yt 4 0x10', 'yy', 'pfw d 7', 'pd 1; wx 90 @ main'];
  const other = ['what', 'write 4', 'wfoo', 'wx90', 'wo', 'w6 4', 'ytx 4', 'yt?', 'w?', 'wx?', 'wc', 'wci', 'wm ff', 'wD/ 0x41', 'which ls', 'r', 'r~x', 'r @ 0x10', 'rb 0x10', 'rh', 'rj', 'rm /a', 'y 4', 'px 4', 'pfw', 'pfw?', 'pf d'];
  expect(writing.filter(command => !writesBytes(command))).toEqual([]);
  expect(other.filter(writesBytes)).toEqual([]);
  expect(writesBytes('pd 1 # wx 90; wx 90\n(patch; wx 90)\necho "a; wx 90"')).toBe(false);
});

it('finds the commands that a script runs itself', () => {
  expect(statements('aa; aaa\r\n\n  afl~main # aa; aa\n;pd 1')).toEqual(['aa', 'aaa', 'afl~main', 'pd 1']);
  expect(statements('echo "a; b # c"; echo \'d;e\'; echo f\\;g')).toEqual(['echo ""', 'echo ""', 'echo f""g']);
  expect(statements("echo 'a\r'; wx 90; echo \"b\r;\"")).toEqual(['echo ""', 'wx 90', 'echo ""']);
  expect(statements("(m x; aa; (n; aa))\n?e `aa; aa` $(aa; aa)\necho it's\naa")).toEqual(['""', '?e "" $""', "echo it's", 'aa']);
});

it('counts stages in their order, and none after an error', () => {
  const depths = (source: string, log = '') => [0, 1, 2, 3].map(depth => depthAfter(depth, source, log));
  expect(depths('aa')).toEqual([1, 1, 2, 3]);
  expect(depths('aa; aaa')).toEqual([2, 2, 2, 3]);
  expect(depths('aaa\naa')).toEqual([1, 2, 2, 3]);
  expect(depths('aa\naaa\naaaa')).toEqual([3, 3, 3, 3]);
  expect(depths('aa @ main; (m; aa); echo aa; aa~x')).toEqual([0, 1, 2, 3]);
  expect(depths('aa; aaa; wx 90 @ main')).toEqual([0, 0, 0, 0]);
  expect(depths('wx 90 @ main; aa; aaa')).toEqual([2, 2, 2, 2]);
  expect(depths('aa', 'WARNING: slow')).toEqual([1, 1, 2, 3]);
  expect(depths('aa', 'one\nERROR: core: no')).toEqual([0, 1, 2, 3]);
  const unread = 'ERROR: sigdb/elf/x86/64/musl.sig could not be read: offline\nERROR: FLIRT: failed to read signature body';
  // a stage that ran without its signatures runs again.
  expect(depths('aa\naaa', unread)).toEqual([1, 1, 2, 3]);
  expect(depths('aaa\naaaa', unread)).toEqual([0, 1, 2, 3]);
  expect(depths('aa\naaa', 'ERROR: FLIRT: failed to read signature body')).toEqual([2, 2, 2, 3]);
  expect(depths('aa', unread + '\nERROR: core: no')).toEqual([0, 1, 2, 3]);
});

it('compares saved projects by their analysis, not by position, path or edit lock', async () => {
  const project = (offset: string, path: string, name: string, unlocked = false) => new TextEncoder().encode(
    `/core\noffset=${offset}\nblocksize=0x100\n/core/config\nio.cache=${unlocked}\nprj.file=${path}\nasm.bits=64\n/core/seek\n0=${offset}\n/core/analysis\nname=${name}\n`);
  const key = await projectKey(project('0x10', '/a.rzdb', 'main'));
  expect(await projectKey(project('0x20', '/b.rzdb', 'main', true))).toBe(key);
  expect(await projectKey(project('0x10', '/a.rzdb', 'renamed'))).not.toBe(key);
});

it('tells without a hash whether two projects have the same key', async () => {
  const project = (at: string, bits = 64, level = 1, name = 'größe', more = '') => new TextEncoder().encode(
    `/core\noffset=${at}\n/core/config\nasm.bits=${bits}\nlog.level=${level}\n/core/seek\n0=${at}\n/core/analysis\nname=${name}\n${more}`);
  const all = [
    project('0x10'), project('0x2000'), project('0x10', 32), project('0x10', 64, 2), project('0x10', 64, 1, 'große'),
    project('0x10', 64, 1, 'größe', '/core/flags\n'), project('0x10').slice(0, -1), new Uint8Array(),
  ];
  for (const betweenClients of [false, true]) {
    const keys = await Promise.all(all.map(rzdb => projectKey(rzdb, betweenClients)));
    expect(new Set(keys).size).toBe(betweenClients ? 6 : 7);
    all.forEach((one, i) => all.forEach((other, j) => expect(sameProject(one, other, betweenClients), `${i} ${j}`).toBe(keys[i] === keys[j])));
  }
});

it('says what does the same instead of running a command that needs a terminal or another program', () => {
  for (const line of ['V', 'Vpp @ main', 'pd 3; VV @ main', 'p==ev', 'p==v', 'v', 'vs mine', 'CCe', 'Cve t @ main', 'pkill probe', 'pCD 4', 'afs! @ main', 'aeli', 'aelir 3', 'ood', 'wx 90; oom', 'o--', 'oc other', 'ye', 'wfs localhost:9 4'])
    expect(unavailableIn(line), line).toMatch(/ here[ .,]/);
  for (const line of ['V?', 'VH', 'VHH', 'ver', 'verj', 'p==', 'p==e 8', 'p=e', 'CC V', '"V"', 'CC a; pd 1 # ; V', 'pCd 4', 'vl?', 'o- 4', 'oo+', 'ooc', 'oC 4', 'wff a', 'yx'])
    expect(unavailableIn(line), line).toBeUndefined();
  let ran = 0;
  const run = commandBridge({
    _rzweb_abi_version: () => 2, HEAPU8: new Uint8Array(1),
    cwrap: (name: string) => name === 'rzweb_abi_version' ? () => 2 : () => ran++,
  } as never);
  expect(run(1, 'pd 3; V', 100)).toMatchObject({ status: 'error', output: '', error: expect.stringContaining('Disasm') });
  expect(ran).toBe(0);
});

it('ends a command that only reads once its answer is full, and no other', () => {
  const asked: boolean[] = [];
  const own = () => false;
  const mod = {
    HEAPU8: new Uint8Array(64).fill(65), _rzweb_abi_version: () => 2, breakRequested: own as (written?: number) => boolean,
    cwrap: (name: string) => () => {
      if (name === 'rzweb_cmd_checked') {
        asked.push(mod.breakRequested(8), mod.breakRequested(9));
        return 8;
      }
      return { rzweb_abi_version: 2, rzweb_get_output_size: 9, rzweb_get_command_status: 2, rzweb_get_last_error: 'Command failed' }[name];
    },
  };
  const run = commandBridge(mod);
  expect(run(1, 'pd 100', 8)).toMatchObject({ status: 'ok', output: 'AAAAAAAA', truncated: true, error: undefined });
  expect(asked.splice(0)).toEqual([false, true]);
  expect(run(1, 'aaa', 8)).toMatchObject({ status: 'error', error: 'Command failed' });
  expect(asked).toEqual([false, false]);
  expect(mod.breakRequested).toBe(own);
});
