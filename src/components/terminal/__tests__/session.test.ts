import type { ScriptResult } from '@/lib/rizin/scriptApi';
import { afterEach, expect, it, vi } from 'vitest';
import { Terminal } from '@xterm/xterm';
import type { TimedCommand } from '../../../../mcp/src/command';
import type { RizinInstance } from '../../../lib/rizin/RizinInstance';
import type { RizinAutocompleteResult } from '../../../lib/rizin/rizinProtocol';
import { pastedCommands } from '../pastedCommands';
import { TerminalSession, type TerminalHost } from '../session';
import { commandMarks, type CommandMarks } from '../../../lib/rizin/commandMarks';

vi.mock('../../../lib/rizin/commandMarks', async load => ({ ...await load<object>(), commandMarks: vi.fn(async () => new Map()) }));

const report = (output = '', more: Partial<TimedCommand> = {}): TimedCommand => ({
  output, stderr: '', status: 'ok', outputBytes: output.length, truncated: false, invalidUtf8: false, durationMs: 1, ...more,
});
const lines = (count: number) => Array.from({ length: count }, (_, i) => 'line ' + (i + 1)).join('\n');

afterEach(() => { vi.useRealTimers(); });

// replies wait until the test lets them through, as they do behind a long command.
function fakeEngine() {
  const stopping = { step: 'ask' as ReturnType<RizinInstance['stopStep']>, ahead: null as ReturnType<RizinInstance['ahead']> };
  const sent: string[] = [];
  const answers: ((value: RizinAutocompleteResult | null) => void)[] = [];
  const waiting: { resolve: (value: TimedCommand) => void; reject: (error: Error) => void }[] = [];
  return {
    sent,
    stopping,
    stopStep: () => stopping.step,
    ahead: () => stopping.ahead,
    stop: vi.fn(() => {
      stopping.step = 'wait';
      return true;
    }),
    reply: (value: TimedCommand | string = '') => waiting.shift()!.resolve(typeof value === 'string' ? report(value) : value),
    fail: (error: Error) => waiting.shift()!.reject(error),
    getCurrentAddress: () => '0x1000',
    setWriteMode: vi.fn(async (enable: boolean) => enable),
    getCommandCatalog: () => ({ afl: { name: 'afl', summary: 'List all functions' }, s: { name: 's', summary: 'Print current address / Seek to address' } }),
    getAutocomplete: vi.fn(() => new Promise<RizinAutocompleteResult | null>((resolve) => { answers.push(resolve); })),
    suggest: async (options: string[], start: number, end: number, endString = '') => {
      answers.splice(0).pop()!({ options, start, end, endString });
      await new Promise((resolve) => setTimeout(resolve));
    },
    executeCommandDetailed: (command: string) => {
      const id = sent.push(command);
      return Object.assign(new Promise<TimedCommand>((resolve, reject) => waiting.push({ resolve, reject })), { id });
    },
    runScript: (source: string) => {
      const id = sent.push('script ' + source);
      return Object.assign(new Promise<ScriptResult>((resolve, reject) => waiting.push({ resolve: resolve as (value: TimedCommand) => void, reject })), { id });
    },
  };
}

interface Size { cols?: number; rows?: number; scrollback?: number }

function mount(session: TerminalSession, engine = fakeEngine(), options: Partial<TerminalHost> & Size = {}) {
  const { cols = 40, rows = 12, scrollback = 500, ...host } = options;
  const term = new Terminal({ cols, rows, scrollback, convertEol: true, allowProposedApi: true });
  const restart = vi.fn();
  session.attach({
    term, engine, restart, history: () => [], remember: () => {}, changed: () => {},
    completion: () => ({ minChars: 2, maxResults: 12 }), ...host,
  });
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    await new Promise<void>((resolve) => term.write('', resolve));
  };
  // what a person sees: rows joined where the terminal wrapped them.
  const screen = async () => {
    await settle();
    const text: string[] = [];
    for (let i = 0; i < term.buffer.active.length; i++) {
      const line = term.buffer.active.getLine(i)!;
      if (line.isWrapped) text[text.length - 1] += line.translateToString(true);
      else text.push(line.translateToString(true));
    }
    while (text.length && !text[text.length - 1]) text.pop();
    return text.map((line) => line.trimEnd());
  };
  const caret = async () => {
    await settle();
    return { x: term.buffer.active.cursorX, y: term.buffer.active.baseY + term.buffer.active.cursorY };
  };
  return { term, engine, restart, settle, screen, caret, type: (text: string) => { for (const key of text) session.key(key); } };
}

it('shows output that arrived while no view was open, once and before the prompt', async () => {
  const session = new TerminalSession();
  const first = mount(session);
  first.type('nosuchcommand\r');
  expect(await first.screen()).toEqual(['[0x1000]> nosuchcommand']);
  session.detach();
  first.engine.reply(report('', { status: 'unknown', error: "Command 'x' does not exist.", stderr: "ERROR: Command 'x' does not exist." }));
  await first.settle();
  const second = mount(session, first.engine);
  const shown = ['[0x1000]> nosuchcommand', "ERROR: Command 'x' does not exist.", '[0x1000]>'];
  expect(await second.screen()).toEqual(shown);
  session.detach();
  expect(await mount(session, first.engine).screen()).toEqual(shown);
});

it('keeps the typed text, the caret and the scrollback for the next view', async () => {
  const session = new TerminalSession();
  const first = mount(session);
  first.type('p8 4\r');
  first.engine.reply('deadbeef');
  await first.settle();
  first.type('wx 90');
  session.key('\x1b[D');
  session.detach();
  const second = mount(session, first.engine, { cols: 60 });
  expect(await second.screen()).toEqual(['[0x1000]> p8 4', 'deadbeef', '[0x1000]> wx 90']);
  expect((await second.caret()).x).toBe('[0x1000]> wx 9'.length);
  second.type('0');
  expect((await second.screen()).at(-1)).toBe('[0x1000]> wx 900');
});

it('keeps as many lines for the next view as the scrollback setting allows, also after it changes', async () => {
  const session = new TerminalSession();
  const first = mount(session);
  first.term.options.scrollback = 2000;
  session.print(lines(1500).split('\n'));
  session.detach();
  expect(await mount(session, first.engine, { scrollback: 2000 }).screen()).toContain('line 1');
});

it('waits for a key between pages without showing a prompt', async () => {
  const session = new TerminalSession();
  const { engine, screen, type } = mount(session);
  type('pd 250\r');
  engine.reply(lines(250));
  let shown = await screen();
  expect(shown).toContain('line 100');
  expect(shown).not.toContain('line 101');
  expect(shown.join('\n')).not.toMatch(/\[0x1000\]>\s*$/);
  type('m');
  shown = await screen();
  expect(shown).toContain('line 200');
  expect(shown).not.toContain('line 201');
  type('q');
  shown = await screen();
  expect(shown).not.toContain('line 201');
  expect(shown.at(-1)).toBe('[0x1000]>');
});

it.each([['\x03', ''], ['i', 'i'], ['\r', '']])('returns to the prompt when %j ends the pager', async (key, typed) => {
  const session = new TerminalSession();
  const { engine, screen, type } = mount(session);
  type('pd 250\r');
  engine.reply(lines(250));
  await screen();
  session.key(key);
  expect((await screen()).at(-1)).toBe('[0x1000]>' + (typed && ' ' + typed));
  type('z\r');
  expect(engine.sent).toEqual(['pd 250', typed + 'z']);
});

it.each(['q', '\x03'])('stops a long listing with %j while it is being written', async (key) => {
  const session = new TerminalSession();
  const { engine, term, settle, screen, type } = mount(session);
  type('pd 90000\r');
  engine.reply(lines(90000));
  await settle();
  type('a');
  await vi.waitUntil(async () => (await screen()).some((line) => /^line \d{4,}$/.test(line)));
  session.key(key);
  const shown = await screen();
  expect(shown.at(-1)).toBe('[0x1000]>');
  expect(shown).not.toContain('line 90000');
  const cursor = term.buffer.active.baseY;
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(term.buffer.active.baseY).toBe(cursor);
});

it('prints everything after "a" and ends with a prompt', async () => {
  const session = new TerminalSession();
  const { engine, screen, type } = mount(session);
  type('pd 450\r');
  engine.reply(lines(450));
  await screen();
  type('a');
  await vi.waitUntil(async () => (await screen()).at(-1) === '[0x1000]>');
  const shown = await screen();
  const listed = shown.filter((line) => /^line \d+$/.test(line));
  expect(listed.slice(-350)).toEqual(lines(450).split('\n').slice(-350));
});

it('stops a running command once and holds the prompt until it has ended', async () => {
  const session = new TerminalSession();
  const { engine, restart, screen, type } = mount(session, undefined, { cols: 160 });
  type('aaaa\r');
  session.key('\x03');
  session.key('\x03');
  expect(engine.stop).toHaveBeenCalledExactlyOnceWith(1);
  expect(session.activity).toBe('Stopping…');
  expect((await screen()).slice(-2)).toEqual(['[0x1000]> aaaa', '^C']);
  engine.reply(report('done so far', { interrupted: true, error: 'Stopped before it finished.' }));
  expect((await screen()).slice(-3)).toEqual(['Stopped before it finished.', 'done so far', '[0x1000]>']);
  expect(restart).not.toHaveBeenCalled();
});

it('keeps the typed line and names the commands that did not run after ctrl-c', async () => {
  const session = new TerminalSession();
  const { engine, screen, caret, type } = mount(session, undefined, { cols: 160 });
  type('aaa\r');
  type('afl\r');
  type('iz\r');
  type('wx 90');
  session.key('\x1b[D');
  session.key('\x03');
  engine.reply(report('', { interrupted: true, error: 'Stopped before it finished.' }));
  expect(await screen()).toEqual([
    '[0x1000]> aaa', 'Not run: “afl”, “iz”', '^C', 'Stopped before it finished.', '[0x1000]> wx 90',
  ]);
  expect((await caret()).x).toBe('[0x1000]> wx 9'.length);
  expect(engine.sent).toEqual(['aaa']);
});

it('restarts the engine only for a command that goes on after a stop', async () => {
  vi.useFakeTimers();
  const session = new TerminalSession();
  const { engine, restart, screen, type } = mount(session, undefined, { cols: 160 });
  type('/x 41\r');
  session.key('\x03');
  engine.stopping.step = 'restart';
  vi.advanceTimersByTime(3000);
  expect(restart).not.toHaveBeenCalled();
  session.key('\x03');
  expect(restart).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(100);
  vi.useRealTimers();
  const shown = (await screen()).join('\n');
  expect(shown).toMatch(/“\/x 41” is still running\. Press Ctrl\+C again to restart the engine\.\n“\/x 41” is still running/);
  expect(shown).not.toMatch(/>$/);
  engine.reply('done');
  expect((await screen()).slice(-2)).toEqual(['done', '[0x1000]>']);
});

it('does not call a command running that ended and only reads the functions again', async () => {
  vi.useFakeTimers();
  const session = new TerminalSession();
  const { restart, screen, type } = mount(session, undefined, { cols: 160 });
  type('aaa\r');
  session.key('\x03');
  vi.advanceTimersByTime(3000);
  session.key('\x03');
  vi.advanceTimersByTime(100);
  vi.useRealTimers();
  expect((await screen()).slice(-2)).toEqual(['[0x1000]> aaa', '^C']);
  expect(session.activity).toBe('Stopping…');
  expect(restart).not.toHaveBeenCalled();
});

it('asks for a restart at once where a command cannot be stopped', async () => {
  const session = new TerminalSession();
  const { engine, restart, screen, type } = mount(session, undefined, { cols: 160 });
  engine.stopping.step = 'restart';
  type('aaaa\r');
  session.key('\x03');
  expect(restart).toHaveBeenCalledOnce();
  expect(engine.stop).not.toHaveBeenCalled();
  expect((await screen()).at(-1)).toMatch(/“aaaa” is still running.*only by restarting the engine/);
});

it('says what a command waits for and takes it back with ctrl-c', async () => {
  const session = new TerminalSession();
  const { engine, screen, type } = mount(session, undefined, { cols: 160 });
  engine.stopping.ahead = 'startAnalysis';
  type('wx 90 @ main\r');
  expect(session.activity).toBe('Waiting for the analysis…');
  session.key('\x03');
  engine.fail(new DOMException('Stopped before it started.', 'AbortError'));
  expect((await screen()).slice(-3)).toEqual(['^C', 'Stopped before it started.', '[0x1000]>']);
});

it('keeps what is typed during a command out of its output and runs entered lines in order', async () => {
  const session = new TerminalSession();
  const { engine, screen, type } = mount(session);
  type('aaa\r');
  type('afl\r');
  type('p8 1');
  expect((await screen()).at(-1)).toBe('p8 1');
  expect(engine.sent).toEqual(['aaa']);
  engine.reply('first');
  await screen();
  expect(engine.sent).toEqual(['aaa', 'afl']);
  engine.reply('second');
  expect(await screen()).toEqual(['[0x1000]> aaa', 'first', '[0x1000]> afl', 'second', '[0x1000]> p8 1']);
});

it.each([
  ['ascii', 'abcdefghij'.repeat(9)],
  ['wide', '漢字かな'.repeat(12)],
  ['marks', 'e\u0301'.repeat(50)],
  ['mixed', '🚲漢a\u0308b'.repeat(16)],
])('redraws %s input wider than the terminal without leaving copies', async (_, text) => {
  const session = new TerminalSession();
  const { screen, type, term } = mount(session);
  type('echo\r');
  const rows = (await screen()).length;
  type(text);
  for (let i = 0; i < 5; i++) session.key('\x1b[D');
  session.key('X');
  for (let i = 0; i < 3; i++) session.key('\x7f');
  const shown = await screen();
  expect(shown).toHaveLength(rows + 1);
  expect(shown.at(-1)).toBe(session.input);
  term.resize(25, 8);
  session.draw();
  expect((await screen()).at(-1)).toBe(session.input);
});

it('redraws wrapped input at the bottom of a full scrollback', async () => {
  const session = new TerminalSession();
  const engine = fakeEngine();
  const { screen, type, caret } = mount(session, engine);
  session.print(lines(900).split('\n'));
  type('abcdefghij'.repeat(12));
  session.key('\x01');
  session.key('X');
  const shown = await screen();
  expect(shown.at(-1)).toBe('[0x1000]> X' + 'abcdefghij'.repeat(12));
  expect(shown.at(-2)).toBe('line 900');
  expect((await caret()).x).toBe('[0x1000]> X'.length);
});

it('shows input taller than the screen without filling the scrollback with copies', async () => {
  const session = new TerminalSession();
  const { engine, screen, type } = mount(session, undefined, { cols: 20, rows: 5 });
  type('x'.repeat(400));
  expect((await screen()).join('').match(/0x1000/g)).toHaveLength(1);
  type('\r');
  expect(engine.sent).toEqual(['x'.repeat(400)]);
});

it('recalls commands and runs them even when the history cannot be stored', async () => {
  const session = new TerminalSession();
  const failed = vi.fn(() => { throw new DOMException('full', 'QuotaExceededError'); });
  const { engine, type, screen } = mount(session, undefined, { history: () => ['newest', 'oldest'], remember: failed });
  session.key('\x1b[A');
  session.key('\x1b[A');
  session.key('\x1b[A');
  expect((await screen()).at(-1)).toBe('[0x1000]> oldest');
  session.key('\x1b[B');
  type('\r');
  expect(failed).toHaveBeenCalledWith('newest');
  expect(engine.sent).toEqual(['newest']);
  engine.reply('ok');
  expect((await screen()).at(-1)).toBe('[0x1000]>');
});

it('never lets text from outside reach the clipboard, the title or the cursor', async () => {
  const session = new TerminalSession();
  const { engine, term, screen, type } = mount(session, undefined, { cols: 200 });
  const acted: string[] = [];
  for (const code of [0, 1, 2, 52]) term.parser.registerOscHandler(code, (data) => { acted.push(code + ';' + data); return true; });
  for (const final of ['A', 'H', 'J']) term.parser.registerCsiHandler({ final }, () => false);
  const evil = 'x\x1b]52;c;QQ==\x07\x1b]0;title\x1b\\\x9d52;c;QQ==\x9c\x1b[2J';
  session.key(evil);
  session.replace(0, 0, evil);
  type('\r');
  expect(engine.sent[0]).not.toMatch(/\p{Cc}/u);
  engine.reply(report('', { status: 'error', error: evil }));
  await screen();
  session.submit(evil);
  expect(engine.sent[1]).not.toMatch(/\p{Cc}/u);
  engine.fail(new Error(evil));
  const shown = (await screen()).join('\n');
  expect(acted).toEqual([]);
  expect(shown).toContain('x]52;c;QQ==');
});

it('reports a command that ended with the engine and goes on with the next one', async () => {
  const session = new TerminalSession();
  const first = mount(session, undefined, { cols: 120 });
  first.type('pdfs\r');
  first.type('afl\r');
  session.detach();
  const second = mount(session, undefined, { cols: 120 });
  let shown = await second.screen();
  expect(shown.join('\n')).toMatch(/pdfs.*did not finish/);
  expect(shown.at(-1)).toBe('[0x1000]>');
  first.engine.fail(new Error('Rizin session was discarded.'));
  shown = await second.screen();
  expect(shown.at(-1)).toBe('[0x1000]>');
  second.type('i\r');
  expect(second.engine.sent).toEqual(['i']);
  expect(first.engine.sent).toEqual(['pdfs']);
});

it('ignores completions that arrive after enter', async () => {
  const session = new TerminalSession();
  const { engine, type } = mount(session);
  type('afl');
  type('\r');
  await engine.suggest(['afl', 'afll'], 0, 3);
  engine.reply('main');
  await vi.waitUntil(() => !session.busy);
  expect(session.completion).toBeNull();
  type('pd');
  session.key('\r');
  expect(engine.sent).toEqual(['afl', 'pd']);
});

it('completes with tab and picks with the arrow keys', async () => {
  const session = new TerminalSession();
  const { engine, type } = mount(session);
  type('af\t');
  await engine.suggest(['afl', 'aflj'], 0, 2);
  expect(session.input).toBe('afl');
  await engine.suggest(['afl', 'aflj'], 0, 3, ' ');
  session.key('\x1b[B');
  session.key('\r');
  expect(session.input).toBe('aflj ');
  expect(engine.sent).toEqual([]);
  type('sym');
  await engine.suggest(['sym.main'], 5, 8);
  session.key('\x1b');
  expect(session.completion).toBeNull();
  type('\r');
  expect(engine.sent).toEqual(['aflj sym']);
});

it('runs a command from elsewhere without losing the typed line', async () => {
  const session = new TerminalSession();
  const { engine, screen, type } = mount(session);
  type('wx 90');
  session.submit('afl');
  engine.reply('main');
  expect(await screen()).toEqual(['[0x1000]> afl', 'main', '[0x1000]> wx 90']);
});

it('drops a finished listing when a command arrives from elsewhere', async () => {
  const session = new TerminalSession();
  const { engine, screen, type } = mount(session);
  type('pd 250\r');
  engine.reply(lines(250));
  await screen();
  session.submit('afl');
  engine.reply('main');
  const shown = await screen();
  expect(shown.slice(-3)).toEqual(['[0x1000]> afl', 'main', '[0x1000]>']);
  expect(shown).not.toContain('line 101');
});

it('finishes a listing that was being printed when the view closed', async () => {
  const session = new TerminalSession();
  const first = mount(session);
  first.type('pd 5000\r');
  first.engine.reply(lines(5000));
  await first.screen();
  first.type('a');
  session.detach();
  const shown = await mount(session, first.engine).screen();
  expect(shown).toContain('line 5000');
  expect(shown.at(-1)).toBe('[0x1000]>');
});

it('keeps the pager open for the next view', async () => {
  const session = new TerminalSession();
  const first = mount(session);
  first.type('pd 250\r');
  first.engine.reply(lines(250));
  await first.screen();
  session.detach();
  const second = mount(session, first.engine);
  expect((await second.screen()).at(-1)).not.toContain('[0x1000]>');
  second.type('m');
  expect(await second.screen()).toContain('line 200');
});

it('takes a pasted text that begins with a tab', async () => {
  const session = new TerminalSession();
  const { screen, type } = mount(session);
  type('pd 1;');
  session.key('\tpdf @ main');
  expect(await screen()).toEqual(['[0x1000]> pd 1; pdf @ main']);
});

it('runs pasted commands in order and ends them with the first that fails', async () => {
  const session = new TerminalSession();
  const remember = vi.fn();
  const { engine, screen, type } = mount(session, undefined, { remember });
  type('dr');
  session.submit('afl', 'nosuch', 'iz', 'ii');
  type('aft\r');
  engine.reply('one function');
  await screen();
  expect(engine.sent).toEqual(['afl', 'nosuch']);
  engine.reply(report('', { status: 'error', error: 'nosuch does not exist' }));
  const after = await screen();
  expect(after).toContain('nosuch does not exist');
  expect(after).toContain('Not run: “iz”, “ii”');
  // typed while they ran.
  expect(engine.sent).toEqual(['afl', 'nosuch', 'draft']);
  expect(remember.mock.calls.flat()).toEqual(['afl', 'nosuch', 'iz', 'ii', 'draft']);
  engine.reply();
  session.submit('s 1', 's 2');
  await screen();
  engine.reply();
  await screen();
  expect(engine.sent.slice(3)).toEqual(['s 1', 's 2']);
});

it('runs none of the pasted commands that wait after ctrl-c', async () => {
  const session = new TerminalSession();
  const { engine, screen, type } = mount(session);
  session.submit('aaa', 'afl');
  type('\x03');
  engine.reply(report('', { status: 'error', interrupted: true, error: 'Stopped before it finished.' }));
  expect(await screen()).toContain('Not run: “afl”');
  expect(engine.sent).toEqual(['aaa']);
});

it.each([['q', ['pd 250', 'afl']], ['\x03', ['pd 250']]])('sends the pasted command behind a listing after q, not after ctrl-c (%j)', async (key, sent) => {
  const session = new TerminalSession();
  const { engine, screen } = mount(session);
  session.submit('pd 250', 'afl');
  engine.reply(lines(250));
  await screen();
  session.key(key);
  expect((await screen()).includes('Not run: “afl”')).toBe(key === '\x03');
  expect(engine.sent).toEqual(sent);
});

it('lists, repeats and forgets the commands of the terminal with H', async () => {
  const session = new TerminalSession();
  let kept: string[] = [];
  const { engine, type, settle, screen } = mount(session, undefined, {
    history: () => kept, remember: command => { kept = [command, ...kept.filter(item => item !== command)]; }, forget: () => { kept = []; }, stored: () => true,
  });
  type('s main\r');
  engine.reply();
  await settle();
  type('H~main\r');
  expect(atob(/^%b64- (\S+)~main$/.exec(engine.sent[1])![1])).toBe('    1  s main\n    2  H~main');
  engine.reply('    1  s main\n');
  await settle();
  type('H 1\r');
  expect(engine.sent[2]).toBe('s main');
  engine.reply();
  await settle();
  type('H 9\r');
  type('H+\r');
  await settle();
  expect(kept).toContain('s main');
  type('H-\r');
  await settle();
  expect((await screen()).join('\n')).toContain('There is no command “9” in the history.');
  expect((await screen()).join('\n')).toContain('The command history is saved after each command.');
  expect((await screen()).join('\n')).toContain('The command history is empty now.');
  expect(kept).toEqual([]);
  expect(engine.sent).toHaveLength(3);
});

it('leaves the file with q and drops what was entered behind it', async () => {
  const session = new TerminalSession();
  const close = vi.fn();
  const { engine, type, settle, screen } = mount(session, undefined, { close });
  type('q\r');
  type('afl\r');
  engine.reply(report('', { status: 'exit', error: 'Command requested exit' }));
  await settle();
  expect(close).toHaveBeenCalledOnce();
  expect(engine.sent).toEqual(['q']);
  expect((await screen()).join('\n')).not.toContain('requested exit');
});

it('says when a question found nothing, and stays silent after a change', async () => {
  const session = new TerminalSession();
  const { engine, type, settle, screen } = mount(session);
  type('s 4\r');
  engine.reply();
  await settle();
  expect((await screen()).join('\n')).not.toContain('nothing');
  type('afl\r');
  engine.reply();
  await settle();
  expect((await screen()).join('\n')).toContain('There is nothing to show.');
  type('afl~x\r');
  engine.reply();
  await settle();
  expect((await screen()).join('\n')).toContain('No line is left after the filter.');
});

it('finds the commands in a pasted text', () => {
  expect(pastedCommands('# list\r\n afl \r\n\r\npdf @ main # the start\recho "a # b"\necho a\\#b\n#!js\n')).toEqual([
    'afl', 'pdf @ main', 'echo "a # b"', 'echo a\\#b', '#!js',
  ]);
  expect(pastedCommands("it's # open\n# nothing\n")).toEqual(["it's # open"]);
});

const lockedReport = () => report('', { status: 'error', error: 'Unlock editing first.', locked: true });

it('asks before a write command unlocks editing, and runs it again after enter', async () => {
  const session = new TerminalSession();
  const { type, engine, screen } = mount(session, fakeEngine(), { cols: 80 });
  type('wx 90\r');
  engine.reply(lockedReport());
  expect(await screen()).toEqual(['[0x1000]> wx 90', 'wx 90 changes the file, which is open read-only.',
    'Enter unlocks editing and runs it. Esc leaves the file as it is.', '[0x1000]>']);
  expect(session.question?.command).toBe('wx 90');
  type('\r');
  await screen();
  expect([engine.setWriteMode.mock.calls, engine.sent, session.question]).toEqual([[[true]], ['wx 90', 'wx 90'], null]);
  engine.reply();
  expect((await screen()).slice(3)).toEqual(['Editing unlocked.', '[0x1000]> wx 90', '[0x1000]>']);
});

it('leaves the file read-only when anything else is typed, and pasted commands wait for the answer', async () => {
  const session = new TerminalSession();
  const { type, engine, screen } = mount(session, fakeEngine(), { cols: 80 });
  session.submit('wx 90', 'pd 1');
  engine.reply(lockedReport());
  await screen();
  expect(engine.sent).toEqual(['wx 90']);
  type('s');
  expect((await screen()).slice(-3)).toEqual(['Not run. The file stays read-only.', 'Not run: “pd 1”', '[0x1000]> s']);
  expect([engine.setWriteMode.mock.calls, engine.sent, session.question]).toEqual([[], ['wx 90'], null]);
});

const unanalyzed = () => report('', { advice: 'No functions are known. The file is not analyzed yet, aaa does that.' });

it('offers what a command needs first, and runs it again after that', async () => {
  const session = new TerminalSession();
  const { type, engine, screen } = mount(session, fakeEngine(), { cols: 80 });
  type('afl\r');
  engine.reply(unanalyzed());
  expect((await screen()).slice(-2)).toEqual(['Enter runs aaa and then this again. Esc leaves it.', '[0x1000]>']);
  expect(session.question?.first?.command).toBe('aaa');
  type('\r');
  engine.reply();
  await screen();
  // nothing was found, so the same is not asked for again.
  engine.reply(unanalyzed());
  await screen();
  expect([engine.sent, session.question]).toEqual([['afl', 'aaa', 'afl'], null]);
});

it('runs nothing first when another command is typed, waits or is stopped', async () => {
  const session = new TerminalSession();
  const { type, engine, screen } = mount(session, fakeEngine(), { cols: 80 });
  session.submit('afl', 'pd 1');
  engine.reply(unanalyzed());
  await screen();
  engine.reply();
  await screen();
  expect([engine.sent, session.question]).toEqual([['afl', 'pd 1'], null]);
  type('afl\r');
  engine.reply(unanalyzed());
  await screen();
  type('s');
  expect([(await screen()).at(-1), session.question]).toEqual(['[0x1000]> s', null]);
  type('\x7fafl\r');
  engine.reply(unanalyzed());
  await screen();
  type('\r');
  engine.reply(report('', { status: 'error', error: 'Stopped.', interrupted: true }));
  expect((await screen()).slice(-2)).toEqual(['Not run: “afl”', '[0x1000]>']);
});

it('says why editing could not be unlocked', async () => {
  const session = new TerminalSession();
  const { type, engine, screen } = mount(session, fakeEngine(), { cols: 80 });
  engine.setWriteMode.mockRejectedValue(new Error('No memory.'));
  type('wx 90\r');
  engine.reply(lockedReport());
  await screen();
  type('\r');
  expect((await screen()).slice(-2)).toEqual(['Editing is still locked. No memory.', '[0x1000]>']);
  expect(engine.sent).toEqual(['wx 90']);
});

it('empties the terminal where clear was run', async () => {
  const session = new TerminalSession();
  const { engine, type, settle, screen } = mount(session);
  for (const [command, answer] of [['px 4', 'first'], ['ps', 'second'], ['p8 1; clear; p8 1', report('gone\n\x1b[0m\rthird', { clearedAt: 9 })]] as const) {
    if (command.includes('clear')) expect((await screen()).join('\n')).toMatch(/first[^]*second/);
    type(command + '\r');
    engine.reply(answer);
    await settle();
  }
  const shown = (await screen()).join('\n');
  expect(shown).toContain('third');
  expect(shown).not.toMatch(/first|second|gone/);
});

it('says in a help text what the comparison with native rizin left open', async () => {
  const session = new TerminalSession();
  const { engine, type, screen } = mount(session, fakeEngine(), { cols: 90 });
  const marks: CommandMarks = new Map([
    ['afl', { status: 'partial', reason: 'Differs on purpose' }], ['aflj', { status: 'unverified', reason: 'No example' }],
    ['af-', { status: 'unverified', reason: 'Not compared: undoes.' }],
  ]);
  vi.mocked(commandMarks).mockResolvedValueOnce(marks);
  type('afl?\r');
  engine.reply('Usage: afl[jq]   # List functions\n| \x1b[32mafl\x1b[0m[jq] # List all functions\n| af-     # Delete\n| af+ <name> # Create');
  expect(await screen()).toEqual(['[0x1000]> afl?', 'afl is partial. Differs on purpose.', 'Usage: afl[jq]   # List functions',
    '| afl[jq] # List all functions  partial; unverified: aflj', '| af-     # Delete  unverified', '| af+ <name> # Create', '[0x1000]>']);
  // one that cannot run says so instead.
  type('CCe?\r');
  engine.reply('Usage: CCe <addr>   # Edit\n| CCe <addr> # Edit');
  expect((await screen()).join(' ')).toMatch(/> CCe\? An editor program cannot be started here\..* \| CCe <addr> # Edit {2}not possible here \[0x1000\]>$/);
  // what a command prints is no help text.
  vi.mocked(commandMarks).mockClear();
  type('afl\r');
  engine.reply('| af- <x>');
  expect((await screen()).at(-2)).toBe('| af- <x>');
  expect(commandMarks).not.toHaveBeenCalled();
  vi.mocked(commandMarks).mockRejectedValueOnce(new Error('Could not read which commands are verified. HTTP 503'));
  type('s?\r');
  engine.reply('| s [<addr>] # Seek');
  expect((await screen()).slice(-3)).toEqual(['Could not read which commands are verified. HTTP 503', '| s [<addr>] # Seek', '[0x1000]>']);
});

it('ends a color of the file with its output, also when it makes text invisible', async () => {
  const { engine, term, screen, type } = mount(new TerminalSession(), undefined, { cols: 80 });
  type('cat notes\r');
  engine.reply(report('shown \x1b[8mgone\n'));
  const at = (await screen()).findIndex(line => line === '[0x1000]>');
  const cells = [0, 1, 2].map(x => term.buffer.active.getLine(at)!.getCell(x)!);
  expect(cells.map(cell => [cell.getChars(), !!cell.isInvisible()])).toEqual([['[', false], ['0', false], ['x', false]]);
});

it('lets the bytes of a file color the terminal and nothing else', async () => {
  const session = new TerminalSession();
  const { engine, term, screen, type } = mount(session, undefined, { cols: 200 });
  const acted: string[] = [];
  for (const code of [0, 4, 8, 10, 11, 52]) term.parser.registerOscHandler(code, data => { acted.push(code + ';' + data); return true; });
  const typed = vi.fn();
  term.onData(typed);
  type('cat notes\r');
  engine.reply(report([
    'first', 'shown\rfalse', '\x1b[1A\x1b[2Kover\x1b[31mred\x1b[0m\ttab\r', '\x1b[c\x1b[6n\x1bP$qm\x1b\\asked',
    '\x1b]8;;https://example.org\x07link\x1b]8;;\x07', '\x1b]10;?\x07\x1b]4;1;#000000\x07\x9b2Jend',
    '\x1b]0;open', 'after it',
  ].join('\n')));
  const shown = (await screen()).join('\n');
  expect(typed).not.toHaveBeenCalled();
  expect(acted).toEqual([]);
  for (const text of ['first', 'shownfalse', 'asked', 'link', 'end', 'open', 'after it']) expect(shown).toContain(text);
  expect(shown).toMatch(/overred +tab/);
  expect(shown.split('\n').at(-1)).toBe('[0x1000]>');
});

const failed = () => report('', { status: 'error', error: 'It failed.', stderr: '' });

it.each([
  [false, ['script a', 'script b', 'nosuch', 's'], '[0x1000]> s'],
  [true, ['script a'], 'Not run: “. b.rz”, “nosuch”, “s”'],
])('runs what a file was opened with, and -q %s decides about a failed script', async (quiet, sent, last) => {
  const session = new TerminalSession();
  const { engine, screen, settle } = mount(session);
  session.start({ scripts: [{ name: 'a.rz', text: 'a' }, { name: 'b.rz', text: 'b' }], commands: ['nosuch', 's'], silent: false, quiet });
  for (let i = 0; i < sent.length; i++) {
    engine.reply(i === 0 || i === 2 ? failed() : 'fine');
    await settle();
  }
  expect(engine.sent).toEqual(sent);
  const shown = await screen();
  expect(shown).toContain('[0x1000]> . a.rz');
  expect(shown).toContain('It failed.');
  expect(shown).toContain(last);
});
