import { expect, it, vi } from 'vitest';
import { requireComplete } from '../../../../mcp/src/command';
import { ToolError } from '../../../../mcp/src/toolError';
import { functionListing, listingEngines, parseMarked, parseJsdec } from '../../../../mcp/src/decompiler';

it('names the file as it was opened in the comment of jsdec', () => {
  const read = (str: string, name?: string) => parseJsdec(JSON.stringify({ lines: [{ str }, { str: 'return "/work/a @ 0x10";' }] }), name).code.split('\n')[0];
  expect(read('/* /work/c503e0d0a9cab6f8-____.dex @ 0x100000122 */', 'שלום */ $&.dex')).toBe('/* שלום * / $&.dex @ 0x100000122 */');
  expect(read('/* /usr/bin/true @ 0x10 */', 'a')).toBe('/* /usr/bin/true @ 0x10 */');
});

it('keeps blank lines, zero, missing offsets and wide addresses distinct', () => {
  const listing = parseJsdec('{"lines":[{"str":"x","offset":0},{"str":"\\ny","offset":18446744073709551614},{"str":"z"}]}');
  expect(listing.code).toBe('x\n\ny\nz');
  expect(listing.addresses).toEqual(['0x0','0xfffffffffffffffe','0xfffffffffffffffe',null]);
  for (const invalid of ['{}', '{"lines":[]}', '{"lines":[{"str":"x","offset":-1}]}', '{"lines":[{}]}']) {
    expect(() => parseJsdec(invalid)).toThrow();
  }
});

it('refuses unavailable plugins and rounded addresses before dispatch', () => {
  const run = vi.fn();
  expect(listingEngines({ pdd: {}, pddj: {}, pdf: {} })).toEqual(['pdd']);
  expect(() => functionListing(run, {}, 1, 'pdd')).toThrow('unavailable');
  expect(() => functionListing(run, {}, 2 ** 53, 'pseudo')).toThrow('exact');
  expect(run).not.toHaveBeenCalled();
});

function profile(text?: string) {
  const state = new Map<string, string>();
  const run = (command: string) => {
    if (command === 'e asm.arch') return 'x86';
    if (command.startsWith('e ')) {
      const [name, value] = command.slice(2).split('=');
      if (!value) return state.get(name) ?? 'false';
      state.set(name, value);
      return '';
    }
    if (command.startsWith('pdf @') && text) return text;
    throw Error('No output');
  };
  return { state, run };
}

it('restores all changed options on failed output and explains automatic fallback', () => {
  const failed = profile();
  expect(() => functionListing(failed.run, {}, 0)).toThrow('No output');
  expect(new Set(failed.state.values())).toEqual(new Set(['false']));
  const { run, state } = profile('main\n  0x0000   a\n  0x0001   b\n');
  const result = functionListing(run, { pdd: {}, pddj: {} }, 0);
  expect(result).toMatchObject({ code: 'main\na\nb', addresses: [null,'0x0','0x1'], engine: 'pseudo' });
  expect(result.notice).toContain('No output');
  expect(new Set(state.values())).toEqual(new Set(['false']));
  expect(() => functionListing(run, { pdd: {} }, 0, 'pdd')).toThrow('No output');
});

it('uses jsdec JSON when advertised and never changes the seek', () => {
  const run = vi.fn(() => '{"lines":[{"str":"return 1","offset":4096}]}');
  const result = functionListing(run, { pdd: {}, pddj: {} }, '4096', 'pdd');
  expect(run.mock.calls).toEqual([['pddj @ 0x1000']]);
  expect(result).toEqual({ engine:'pdd', pseudo:false, addresses:['0x1000'], code:'return 1' });
});

it('shows plain disassembly when pseudo syntax has no text for any instruction', () => {
  const { state, run: set } = profile();
  const run = (command: string) => !command.startsWith('pdf @') ? set(command) : state.get('asm.pseudo') === 'true'
    ? 'main();\n0x0010                          ; first\n0x0012      ~   \n0x0014      \n0x0016     .string "hello" ; len=5\n'
    : 'main();\n0x0010      addiw a0, a0, 1     ; first\n0x0012      ~   nop\n0x0014      ret\n0x0016     .string "hello" ; len=5\n';
  expect(functionListing(run, {}, 16)).toEqual({
    code: 'main();\naddiw a0, a0, 1     ; first\n~   nop\nret\n.string "hello" ; len=5', addresses: [null, '0x10', '0x12', '0x14', '0x16'], engine: 'pseudo', pseudo: false,
    notice: 'This engine was built without decompilers. Rizin has no pseudo syntax for these instructions. Showing plain disassembly.',
  });
  expect(new Set(state.values())).toEqual(new Set(['false']));
  state.set('asm.pseudo', 'true');
  expect(functionListing(run, {}, 16, 'pseudo').notice).toBe('Rizin has no pseudo syntax for these instructions. Showing plain disassembly.');
  expect(state.get('asm.pseudo')).toBe('true');
});

it('says why jsdec has no listing', () => {
  const unsupported = { errors: ['msp430 is not currently supported.\nPlease open an enhancement issue at https://github.com/rizinorg/jsdec/issues\nSupported architectures:\n    6502, 8051, arm'] };
  const crashed = { errors: ['\n\njsdec has crashed (info: /work/a @ 0x10).\nPlease report the bug at https://github.com/rizinorg/jsdec/issues'] };
  const ask = (report: object, choice: 'auto' | 'pdd', functions = [{ offset: 16 }]) => {
    const { run } = profile(functions.length ? 'main\n  0x0010   a\n' : undefined);
    return functionListing(command => command === 'pddj @ 0x10' ? JSON.stringify(report)
      : command === 'afij @ 0x10' ? JSON.stringify(functions) : run(command), { pdd: {}, pddj: {} }, 16, choice);
  };
  expect(() => ask(unsupported, 'pdd')).toThrow(/^jsdec: msp430 is not currently supported\.$/);
  expect(ask(unsupported, 'auto')).toMatchObject({ code: 'main\na', notice: 'jsdec: msp430 is not currently supported. Showing Rizin pseudo-disassembly.' });
  expect(() => ask(crashed, 'pdd')).toThrow(/^jsdec could not decompile this function\.$/);
  expect(ask(crashed, 'auto')).toMatchObject({ code: 'main\na', notice: 'jsdec could not decompile this function. Showing Rizin pseudo-disassembly.' });
  for (const choice of ['auto', 'pdd'] as const) expect(() => ask(crashed, choice, [])).toThrow('No analyzed function at 0x10.');
});

it('ends with a stop, also when it chooses the decompiler itself', () => {
  const asked: string[] = [];
  const run = (command: string) => {
    asked.push(command);
    if (command.startsWith('pdg')) throw new ToolError('cancelled', 'Stopped before it finished.');
    return command.startsWith('e ') ? 'x86' : '[{"offset":16}]';
  };
  expect(() => functionListing(run, { pdg: {}, pdgj: {}, pdd: {}, pddj: {} }, 16)).toThrow('Stopped before it finished.');
  expect(asked.filter(command => command.startsWith('pd'))).toEqual(['pdgj @ 0x10']);
});

it('takes the next decompiler when the first cannot read a function, and says why', () => {
  const run = (command: string) => command === 'e asm.arch' ? 'x86' : command.startsWith('pdg') ? '' : '{"lines":[{"str":"return 1;","offset":16}]}';
  const commands = { pdg: {}, pdd: {}, pddj: {} };
  expect(functionListing(run, commands, 16)).toMatchObject({ engine: 'pdd', code: 'return 1;', notice: 'No output from Ghidra. Showing jsdec.' });
  expect(() => functionListing(run, commands, 16, 'pdg')).toThrow('No output from Ghidra.');
  expect(functionListing(command => command === 'e asm.arch' ? 'x86' : 'int main() {}', commands, 16)).toEqual({ engine: 'pdg', pseudo: false, addresses: [null], code: 'int main() {}' });
});

it('asks no decompiler for a processor that it does not read, and passes on why ghidra failed', () => {
  const asked: string[] = [];
  const at = (arch: string, choice?: 'pdg') => functionListing(command => {
    if (command === 'e asm.arch') return arch;
    asked.push(command);
    if (command.startsWith('pddj')) return '{"lines":[{"str":"return 1;","offset":16}]}';
    if (command.startsWith('pdgj')) return requireComplete({ output: `{"errors":["Ghidra Decompiler Error: ${arch === 'avr' ? 'Symbol a extends' : `Could not match asm.arch ${arch} to sleigh arch.`}"]}\n`, error: 'Command failed', outputBytes: 9, truncated: false, invalidUtf8: false, status: 'error' });
    return command === 'afij @ 0x10' ? '[{}]' : command.startsWith('pdf') ? '0x0010   a' : 'false';
  }, { pdg: {}, pdgj: {}, pdd: {}, pddj: {} }, 16, choice);
  expect(at('wasm')).toMatchObject({ engine: 'pdd', notice: 'Ghidra does not read wasm. Showing jsdec.' });
  expect(asked).toEqual(['pddj @ 0x10']);
  expect(at('avr')).toMatchObject({ engine: 'pdd', notice: 'Ghidra: Symbol a extends. Showing jsdec.' });
  asked.length = 0;
  expect(at('sysz').notice).toMatch(/^Ghidra and jsdec do not read sysz\. /);
  expect(asked.some(command => /^pd[dg]/.test(command))).toBe(false);
  expect(() => at('wasm', 'pdg')).toThrow(/^Ghidra does not read wasm\.$/);
});

it('asks retdec only when it is chosen, and passes on what it says', () => {
  const marks = '{"code":"int f(void) {\\n}\\n","annotations":[{"start":0,"end":3,"type":"offset","offset":16}]}';
  let answer = marks;
  const asked: string[] = [];
  const at = (choice?: 'pdz') => functionListing(command => {
    asked.push(command);
    if (command === 'e asm.arch') return 'x86';
    if (!command.startsWith('pdz')) return command === 'afij @ 0x10' ? '[{}]' : command.startsWith('pdf') ? '0x0010   a' : command.startsWith('pd') ? '' : 'false';
    if (answer !== marks) throw new Error(answer);
    return answer;
  }, { pdg: {}, pdd: {}, pdz: {}, pdzj: {} }, 16, choice);
  expect(at('pdz')).toEqual({ engine: 'pdz', pseudo: false, code: 'int f(void) {\n}', addresses: ['0x10', null] });
  expect(asked).toEqual(['pdzj @ 0x10']);
  asked.length = 0;
  expect(at()).toMatchObject({ engine: 'pseudo', notice: expect.stringMatching(/^No output from Ghidra\. No output from jsdec\. /) });
  expect(asked.some(command => command.startsWith('pdz'))).toBe(false);
  answer = 'retdec: the server cannot be reached';
  expect(() => at('pdz')).toThrow(/^RetDec: the server cannot be reached\.$/);
  answer = 'retdec: an exception of c++ was not caught';
  expect(() => at('pdz')).toThrow(/^RetDec broke off\. Most likely no memory was left for it\. Close other files, then try again\.$/);
});

it('gives the lines of ghidra the address of the first mark that touches them, counted in bytes', () => {
  const mark = (start: number, end: number, offset: number) => ({ start, end, type: 'offset', offset });
  const code = '\nint f(void)\n{\n    // \u00fc\n    g();\n    return;\n}\n';
  const annotations = [{ start: 1, end: 4, type: 'syntax_highlight' }, mark(5, 6, 4096), mark(28, 29, 4100), mark(28, 31, 4104), mark(37, 43, 4110)];
  expect(parseMarked(JSON.stringify({ code, annotations }))).toEqual({
    engine: 'pdg', pseudo: false, code: code.trimEnd(), addresses: [null, '0x1000', null, null, '0x1004', '0x100e', null],
  });
  expect(() => parseMarked('{"errors":["Ghidra Decompiler Error: No Architecture matched"]}')).toThrow('Ghidra: No Architecture matched');
  expect(() => parseMarked('{"code":"\\n","annotations":[]}')).toThrow('Ghidra returned an empty listing.');
});
