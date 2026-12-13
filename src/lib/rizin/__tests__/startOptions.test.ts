import { describe, expect, it } from 'vitest';
import { engineOptions, formOf, lineOfForm, readStartOptions, wordsOf } from '../../../../mcp/src/startOptions';

const engine = (line: string) => readStartOptions(line).engine;

describe('a line as typed after rizin', () => {
  it('separates words like a shell', () => {
    expect(wordsOf(`-c 'pd 2; s' -e "a=\\"b\\" \\n" x\\ y ''`)).toEqual(['-c', 'pd 2; s', '-e', 'a="b" \\n', 'x y', '']);
    expect(() => wordsOf(`-c 'pd`)).toThrow('not closed');
    expect(() => wordsOf('-c pd\\')).toThrow('backslash');
    const typed = String.raw`-i C:\Users\me\a.rz -I "\\nas\my files\b.rz" -e "a=\"b\"" -c 'it'\''s' C:\tools`;
    expect(wordsOf(typed, true)).toEqual(['-i', 'C:\\Users\\me\\a.rz', '-I', '\\\\nas\\my files\\b.rz', '-e', 'a="b"', '-c', "it's", 'C:\\tools']);
    const { options } = formOf(readStartOptions(String.raw`-I C:\it"'"s\a.rz`, true));
    expect(readStartOptions(options!).before).toEqual([String.raw`C:\it's\a.rz`]);
  });

  it('takes values behind the letter or as the next word, and letters together', () => {
    for (const line of ['-b32 -aarm', '-b 32 -a arm', 'rizin -wb32 -a arm', '-qqwNb 32 -aarm -- file', '-b32 -a arm file']) {
      expect(engine(line)).toEqual(['b32', 'aarm']);
    }
    expect(readStartOptions('-qwAAc "pd 1" -i a.rz -c s -2N0 -T')).toMatchObject({
      writable: true, depth: 3, commands: ['pd 1', 's'], scripts: ['a.rz'], silent: true, bare: true, engine: [],
    });
    expect(engine('-nn -zz -e bin.strings=false -s -4 -s entry0')).toEqual(['n', 'n', 'z', 'z', 'ebin.strings=false', 's-4', 'sentry0']);
  });

  it('stops at the first word that is no option', () => {
    expect(readStartOptions('-n a.out').file).toBe('a.out');
    expect(readStartOptions('-n -- -n').file).toBe('-n');
    expect(readStartOptions('-n --').file).toBeUndefined();
    expect(() => readStartOptions('a.out -n')).toThrow('before the file name');
    expect(() => readStartOptions('- -n')).toThrow('-: This reads the file from the input');
  });

  it('names the option that it refuses', () => {
    for (const [line, reason] of [
      ['-Q', '-Q: Rizin has no such option'], ['-n --foo', '--foo: Rizin has no'], ['-:', '-:: Rizin'], ['-a', '-a: A value is missing'], ['-n -s ""', '-s: A value'],
      ['-E middle', '-E: Write big or little'], ['-b x', '-b: x is no number'], ['-e asm.bits=32', '-e: Use -b'], ['-e io.va', '-e: Write io.va as name=value'],
      ['-e q', 'elq command'], ['-n -', '-: This reads the file from the input'], ['-d 12', '-d: RzWeb runs no programs'], ['-C host:1', '-C: RzWeb does not connect'], ['-=', '-=: RzWeb does not connect'],
      ['-l x.so', '-l: The settings under Report and plugins take plugins of your own'], ['-r p', '-r:'], ['-R p', '-R:'], ['-D gdb', '-D:'], ['-H', '-H:'], ['-L', 'oL command'], ['-qv', '-v:'], ['-V', '-V:'],
      ['-hh', '-h:'], ['--cmd-catalog json', '--cmd-catalog:'], ['-p a.rzdb', '-p: Import'], ['=', '=: This opens 512'],
    ]) expect(() => readStartOptions(line), line).toThrow(reason);
  });
});

describe('the fields of the form', () => {
  it('are filled from the line, and what they cannot say stays', () => {
    expect(formOf(readStartOptions('-n -a arm -b 32 -s 4 -m 0x8000 -w -A -e io.va=true'))).toEqual({
      target: { arch: 'arm', bits: 32, bigEndian: false, base: '0x8000' }, loadBase: undefined, depth: 2, writable: true, options: '-e io.va=true',
    });
    expect(formOf(readStartOptions('-B 4096 -c "pd 1"'))).toMatchObject({ target: undefined, loadBase: '0x1000', options: "-c 'pd 1'" });
    // native keeps the loader here, and gives a processor without bits its own.
    for (const line of ['-a arm -b 32', '-n -a arm', '-nn -a arm -b 32'.replace('-nn', '-n -n'), '-m 0x8000 -B 0x10', '-n -B 0x10']) {
      expect(formOf(readStartOptions(line))).toMatchObject({ target: undefined, loadBase: undefined, options: line });
    }
  });

  it('give the line again', () => {
    for (const line of ['-w -AA -n -a ppc -b 32 -E big -m 0x8000 -s 0x8010', '-B 0x1000 -M -u -I a.rz -i b.rz -c \'?e it\'\\\'\'s\' -2 -N', '']) {
      expect(lineOfForm(formOf(readStartOptions(line)))).toBe(line);
    }
    expect(engineOptions({ target: { arch: 'arm', bits: 16, bigEndian: false, base: 0 }, options: '-M -c s' })).toEqual(['n', 'aarm', 'b16', 'Elittle', 'm0x0', 'M']);
  });
});
