import type { StartRun } from '../../../mcp/src/startOptions';
import type { Terminal } from '@xterm/xterm';
import { answerNote } from '../../../mcp/src/commandHelp';
import { describeRequest } from '@/lib/rizin/closing';
import { whyUnavailable } from '../../../mcp/src/unavailable';
import { commandMarks, helpOf, markHelp, markText } from '@/lib/rizin/commandMarks';
import { PATIENCE, type RizinInstance } from '@/lib/rizin/RizinInstance';
import { moveCaret } from '@/lib/rizin/terminalText';
import { preparation, type Preparation } from '../../../mcp/src/commandAdvice';
import { onlyColored, plainText } from '@/lib/utils/format';
import { charWidth, endCell, moveCursor, type Cell } from './cells';
import { color, commandNotes, lockedNotes } from './commandNotes';

const PAGE_LINES = 100;
const CHUNK_LINES = 500;
const FIRST: Cell = { row: 0, column: 0 };

export interface TerminalHost {
  term: Terminal;
  engine: Pick<RizinInstance, 'getCurrentAddress' | 'executeCommandDetailed' | 'runScript' | 'getAutocomplete' | 'getCommandCatalog' | 'ahead' | 'stop' | 'stopStep' | 'setWriteMode'>;
  // newest first.
  history: () => string[];
  remember: (command: string) => void;
  forget?: () => void;
  // whether the history outlives the page.
  stored?: () => boolean;
  // leaves the file, after asking about unsaved work.
  close?: () => void;
  completion: () => { minChars: number; maxResults: number };
  // asks whether to restart the engine.
  restart?: () => void;
  changed: () => void;
}

export interface Completion {
  options: string[];
  selected: number;
  // enter accepts an option only after an arrow key picked it.
  picked: boolean;
  start: number;
  end: number;
  suffix: string;
}

// a command that waits its turn. the group ends with the first of its commands that fails.
interface Queued {
  command: string;
  group?: object;
  // the text of a script that the command names.
  script?: string;
  // without messages.
  silent?: boolean;
  // when it fails its group goes on.
  loose?: boolean;
  // what it needs ran right before.
  again?: boolean;
}

interface Question extends Queued {
  first?: Preparation;
}

const dim = (text: string) => color('90', text);
const yellow = (text: string) => color('33', text);
const base64 = (text: string) => btoa(Array.from(new TextEncoder().encode(text), byte => String.fromCharCode(byte)).join(''));
const quote = (command: string) => '“' + (command.length > 60 ? command.slice(0, 60) + '…' : command) + '”';

function sharedPrefix(values: string[]) {
  let prefix = values[0];
  for (const value of values) while (!value.startsWith(prefix)) prefix = prefix.slice(0, -1);
  return prefix;
}

// the terminal of one project tab. views come and go, commands and their output stay here.
export class TerminalSession {
  input = '';
  cursor = 0;
  elapsed: number | null = null;
  completion: Completion | null = null;

  private host?: TerminalHost;
  private engine?: TerminalHost['engine'];
  private printed: string[] = [];
  private kept = 1000;
  private running: { command: string; id: number } | null = null;
  private queue: Queued[] = [];
  // a command that needs editing unlocked or another command first, until it is answered.
  question: Question | null = null;
  private pager: { lines: string[]; next: number; all: boolean } | null = null;
  private recalled = -1;
  private request = 0;
  private historyFailed = false;
  // the prompt and the typed text, below everything printed.
  private drawn = { text: '', columns: 0, caret: FIRST };

  // a key belongs to what is open here.
  get waits() {
    return !!(this.completion || this.question || this.pager);
  }

  get busy() {
    return this.running !== null;
  }

  get activity() {
    if (!this.running) return '';
    const { id } = this.running;
    const first = this.engine!.ahead(id);
    if (first) return 'Waiting for ' + describeRequest(first) + '…';
    return this.engine!.stopStep(id) === 'wait' ? 'Stopping…' : 'Running…';
  }

  // returns true for the first view.
  attach(host: TerminalHost) {
    const first = !this.engine;
    const { term, engine } = host;
    if (!first && this.engine !== engine) this.restarted();
    this.host = host;
    this.engine = engine;
    this.drawn = { text: '', columns: term.cols, caret: FIRST };
    term.write(this.printed.map(line => line + '\r\n').join(''));
    this.draw();
    return first;
  }

  detach() {
    this.hideCompletion();
    this.host = undefined;
    if (this.pager?.all) this.printRest();
  }

  print(lines: string[]) {
    this.append(lines);
    this.draw();
  }

  clear() {
    this.printed = [];
    this.host?.term.clear();
    this.drawn = { ...this.drawn, text: '', caret: FIRST };
    this.draw();
  }

  // runs commands as if they had been typed. unfinished input stays on the line.
  submit(...texts: string[]) {
    const group = {};
    for (const command of texts.map(plainText)) {
      this.remember(command);
      this.queue.push({ command, group });
    }
    this.pager = null;
    if (this.question) this.decline();
    else if (this.busy) this.draw();
    else this.next();
  }

  key(data: string) {
    if (this.pager && this.pagerKey(data)) return;
    if (this.question) {
      if (!this.input && (data === '\r' || data === '\n')) return void this.agree();
      this.decline();
      if (data === '\x03' || data === '\x1b') return;
    }
    const popup = this.completion;
    if (popup) {
      if (data === '\x1b') return this.hideCompletion();
      if (data === '\r' && popup.picked) return this.accept();
      if (data === '\x1b[A') return this.pick(popup.selected - 1);
      if (data === '\x1b[B') return this.pick(popup.selected + 1);
    }
    if (data === '\t') return popup ? this.accept() : void this.completeWord();
    if (data === '\r' || data === '\n') return this.enter();
    if (data === '\x03') return this.interrupt();
    if (data === '\x1b[A') return this.recall(this.recalled + 1);
    if (data === '\x1b[B') return this.recall(this.recalled - 1);
    if (!this.edit(data)) return;
    this.draw();
    void this.complete(false);
  }

  replace(start: number, end: number, text: string) {
    const added = plainText(text);
    this.input = this.input.slice(0, start) + added + this.input.slice(end);
    this.cursor = start + added.length;
    this.draw();
  }

  pick(index: number) {
    if (!this.completion) return;
    const selected = Math.max(0, Math.min(index, this.completion.options.length - 1));
    this.completion = { ...this.completion, selected, picked: true };
    this.host?.changed();
  }

  accept(index = this.completion?.selected ?? 0) {
    const popup = this.completion;
    if (!popup) return;
    this.hideCompletion();
    this.replace(popup.start, popup.end, popup.options[index] + (popup.end === this.input.length ? popup.suffix : ''));
  }

  // writes only what changed, so input taller than the screen is not repeated above it.
  draw() {
    const term = this.host?.term;
    if (!term) return;
    const prompt = this.busy || this.pager ? '' : this.prompt();
    const text = this.pager ? '' : prompt + (this.busy ? [...this.queue.map(({ command }) => command), this.input].join('\n') : this.input);
    const old = this.drawn;
    const width = charWidth(term);
    const cell = (offset: number) => endCell(text.slice(0, offset), term.cols, width);
    let same = 0;
    if (old.columns === term.cols) while (same < old.text.length && old.text[same] === text[same]) same++;
    let out = '';
    let at = old.caret;
    if (same < Math.max(text.length, old.text.length)) {
      // go back only for a mark that joins its letter and for a full row, which wraps by itself. a letter written twice is read twice.
      const joins = (line: string) => same < line.length && moveCaret(line, moveCaret(line, same, -1), 1) !== same;
      if (joins(text) || joins(old.text) || !cell(same).column) do same = moveCaret(text, same, -1);
      while (same > prompt.length && !cell(same).column);
      if (same < prompt.length) same = 0;
      out = moveCursor(at, cell(same)) + '\x1b[J';
      out += same ? text.slice(same) : this.painted(prompt) + text.slice(prompt.length);
      at = cell(text.length);
      if (at.row && !at.column) out += ' \r';
    }
    const caret = this.pager ? FIRST : cell(text.length - this.input.length + this.cursor);
    term.write(out + moveCursor(at, caret));
    this.drawn = { text, columns: term.cols, caret };
  }

  // the scripts and commands that a file was opened with. one that fails keeps the others, but with quiet a script ends them all.
  start({ scripts, commands, silent, quiet }: StartRun) {
    const group = {};
    this.queue.push(...scripts.map(({ name, text }) => ({ command: '. ' + plainText(name), script: text, silent, ...quiet && { group } })),
      ...commands.map(command => ({ command: plainText(command), silent, loose: true, ...quiet && { group } })));
    if (!this.busy && !this.question) this.next();
  }

  // unlocks editing, or runs what was missing, and then the command again.
  async agree() {
    const asked = this.question;
    if (!asked) return;
    if (asked.first) {
      const group = {};
      this.question = null;
      this.queue.unshift({ command: asked.first.command, group }, { command: asked.command, group, again: true });
      this.next();
      return this.host?.changed();
    }
    const engine = this.engine!;
    this.question = null;
    this.host?.changed();
    try {
      await engine.setWriteMode(true);
    } catch (error) {
      if (this.engine !== engine) return;
      this.append([color('31', plainText('Editing is still locked. ' + (error instanceof Error ? error.message : String(error))))]);
      this.dropQueue(asked.group);
      return this.next();
    }
    if (this.engine !== engine) return;
    this.append([dim('Editing unlocked.'), this.painted(this.prompt()) + asked.command]);
    void this.run(asked);
  }

  decline() {
    const asked = this.question;
    if (!asked) return;
    this.question = null;
    if (!asked.first) this.append([dim('Not run. The file stays read-only.')]);
    if (asked.group) this.dropQueue(asked.group);
    this.next();
    this.host?.changed();
  }

  private prompt() {
    return `[${this.engine?.getCurrentAddress() || '0x00000000'}]> `;
  }

  private painted(prompt: string) {
    return prompt && color('1;33', prompt.trimEnd()) + ' ';
  }

  private append(lines: string[], done?: () => void) {
    const term = this.host?.term;
    if (term) this.kept = (term.options.scrollback ?? 1000) + term.rows;
    this.printed = this.printed.concat(lines).slice(-this.kept);
    term?.write(moveCursor(this.drawn.caret, FIRST) + '\x1b[J' + lines.map(line => line + '\r\n').join(''), done);
    this.drawn = { ...this.drawn, text: '', caret: FIRST };
  }

  // the typed line stays where it is and becomes part of the output.
  private commit(mark = '') {
    const term = this.host!.term;
    const { text, caret } = this.drawn;
    const end = endCell(text, term.cols, charWidth(term));
    this.printed.push(this.painted(this.prompt()) + this.input + mark);
    term.write(moveCursor(caret, end) + (end.row && !end.column && !mark ? '\x1b[J' : mark + '\r\n'));
    this.drawn = { ...this.drawn, text: '', caret: FIRST };
    this.erase();
  }

  private erase() {
    this.input = '';
    this.cursor = 0;
    this.recalled = -1;
  }

  private edit(data: string) {
    const { input, cursor } = this;
    if (data === '\x1b[D') this.cursor = moveCaret(input, cursor, -1);
    else if (data === '\x1b[C') this.cursor = moveCaret(input, cursor, 1);
    else if (data === '\x1b[H' || data === '\x01') this.cursor = 0;
    else if (data === '\x1b[F' || data === '\x05') this.cursor = input.length;
    else if (data === '\x7f' || data === '\b') {
      this.cursor = moveCaret(input, cursor, -1);
      this.input = input.slice(0, this.cursor) + input.slice(cursor);
    } else if (data === '\x1b[3~') this.input = input.slice(0, cursor) + input.slice(moveCaret(input, cursor, 1));
    // a pasted text can begin with a tab.
    else if (data >= ' ' || data.trimStart() >= ' ') this.replace(cursor, cursor, data);
    else return false;
    return true;
  }

  private enter() {
    const command = this.input.trim();
    this.hideCompletion();
    if (this.busy || this.pager) {
      if (command) {
        this.remember(command);
        this.queue.push({ command });
      }
      this.erase();
      return this.draw();
    }
    this.commit();
    if (!command) return this.draw();
    this.remember(command);
    void this.run({ command });
  }

  private interrupt() {
    this.hideCompletion();
    if (!this.running) {
      this.commit('^C');
      return this.draw();
    }
    const { id, command } = this.running;
    const engine = this.engine!;
    const first = engine.ahead(id);
    const step = engine.stopStep(id);
    this.dropQueue();
    if (step === 'restart') {
      this.print([yellow(quote(command) + (first ? ' waits for ' + describeRequest(first) : ' is still running')
        + '. It can be ended only by restarting the engine.')]);
      return this.host?.restart?.();
    }
    if (step === 'wait') return this.draw();
    this.print(['^C']);
    engine.stop(id);
    this.host?.changed();
    setTimeout(() => {
      if (this.engine !== engine || this.running?.id !== id || engine.stopStep(id) === 'wait') return;
      this.print([yellow(quote(command) + ' is still running. Press Ctrl+C again to restart the engine.')]);
      this.host?.changed();
    }, PATIENCE);
  }

  private recall(index: number) {
    const history = this.host?.history() ?? [];
    if (index < -1 || index >= history.length) return;
    this.hideCompletion();
    this.recalled = index;
    this.input = plainText(history[index] ?? '');
    this.cursor = this.input.length;
    this.draw();
  }

  private remember(command: string) {
    try {
      this.host?.remember(command);
    } catch {
      if (this.historyFailed) return;
      this.historyFailed = true;
      this.append([yellow('The browser refused to save the command history. New commands stay in it only until this page closes.')]);
    }
  }

  // the history of rizin (`H`) is the one of this terminal. says what it did, or gives the command that lists it.
  private ownHistory(command: string): { list: string } | { say: string } | { again: string } | undefined {
    const [, change, index, rest = ''] = /^H(?:([-+])|\s+([^\s~|>@;]+))?\s*([~|>].*)?$/.exec(command) ?? [undefined];
    if (rest === undefined || !this.host || !/^H/.test(command)) return;
    const said = [...this.host.history()].reverse();
    if (change === '-') {
      this.host.forget?.();
      return { say: 'The command history is empty now.' };
    }
    if (change) return { say: this.host.stored?.() ? 'The command history is saved after each command.' : 'The command history of this file is kept only until it closes.' };
    if (index) {
      const again = /^\d+$/.test(index) ? said[Number(index) - 1] : undefined;
      if (!again) return { say: `There is no command ${quote(index)} in the history. H lists them with their numbers.` };
      return /^H\s*\d/.test(again) ? { say: `Command ${index} calls the history itself. H lists the others.` } : { again };
    }
    // the engine prints the list, so that ~, | and > work on it.
    return { list: '%b64- ' + base64(said.map((text, i) => String(i + 1).padStart(5) + '  ' + text).join('\n')) + rest };
  }

  private async run(queued: Queued) {
    const { command, group, script, silent, loose, again } = queued;
    const engine = this.engine!;
    const own = script === undefined ? this.ownHistory(command) : undefined;
    if (own && !('list' in own)) {
      if ('say' in own) this.append([dim(own.say)]);
      else this.queue.unshift({ ...queued, command: own.again });
      return this.next();
    }
    const started = performance.now();
    const answer = script === undefined ? engine.executeCommandDetailed(own?.list ?? command, undefined, true) : engine.runScript(script, 'rz');
    this.running = { command, id: answer.id };
    this.draw();
    this.host?.changed();
    let notes: string[];
    let output: string[] = [];
    let refused = false;
    let failed = false;
    let locked = false;
    let leaves = false;
    let advice: string | undefined;
    try {
      const report = await answer;
      locked = !!report.locked;
      leaves = 'status' in report && report.status === 'exit' && !!this.host?.close;
      notes = leaves ? [] : 'stderr' in report ? locked ? lockedNotes(command, report) : commandNotes(report)
        : report.error ? plainText(report.error).split('\n').map(line => color('31', line)) : [];
      if (silent && !locked) notes = [];
      refused = !!report.error && !locked;
      advice = 'advice' in report ? report.advice : undefined;
      const clearedAt = 'clearedAt' in report ? report.clearedAt : undefined;
      if (clearedAt !== undefined) this.clear();
      const shown = onlyColored(report.output.slice(clearedAt)).replace(/^\r/, '');
      const note = script === undefined && !silent && !notes.length && !refused && clearedAt === undefined && answerNote(() => engine.getCommandCatalog(), command, report.output);
      if (note) notes.push(dim(note));
      // a color of the file ends with its output.
      if (shown.trim()) output = (shown.includes('\x1b') ? shown.replace(/\n?$/, '\x1b[0m$&') : shown).split('\n');
      const asked = helpOf(command);
      if (asked !== undefined && output.length) {
        const reason = whyUnavailable(asked);
        if (reason && reason !== note) notes.push(dim(reason));
        try {
          const marks = await commandMarks();
          output = markHelp(output, marks);
          const mark = marks.get(asked);
          if (mark) notes.push(dim(markText(asked, mark)));
        } catch (error) {
          notes.push(yellow(plainText((error as Error).message)));
        }
      }
    } catch (error) {
      failed = true;
      notes = [error instanceof DOMException ? yellow(error.message) : color('31', plainText(String(error)))];
    }
    if (this.engine !== engine) return;
    this.running = null;
    this.elapsed = Math.round(performance.now() - started);
    this.append(notes);
    if (failed || leaves) this.dropQueue();
    else if (refused && group && !loose) this.dropQueue(group);
    if (leaves) this.host?.close?.();
    if (output.length > PAGE_LINES) {
      this.hideCompletion();
      this.pager = { lines: output, next: 0, all: false };
      this.printPage();
    } else {
      this.append(output);
      const first = locked || again || this.queue.length ? undefined : preparation(advice);
      if (first) this.append([dim(`Enter runs ${first.command} and then this again. Esc leaves it.`)]);
      if (locked || first) {
        this.question = { ...queued, first };
        this.draw();
      } else this.next();
    }
    this.host?.changed();
  }

  private next() {
    const next = this.queue.shift();
    if (!next) return this.draw();
    this.append([this.painted(this.prompt()) + next.command]);
    void this.run(next);
  }

  private restarted() {
    this.question = null;
    const lost = this.running ? quote(this.running.command) + ' did not finish. ' : '';
    this.running = null;
    this.append([yellow(lost + 'The engine was restarted.')]);
    this.dropQueue();
  }

  private dropQueue(group?: object) {
    const dropped = this.queue.filter(item => !group || item.group === group);
    this.queue = this.queue.filter(item => !dropped.includes(item));
    if (dropped.length) this.append([yellow('Not run: ' + dropped.map(({ command }) => quote(command)).join(', '))]);
  }

  // true when the pager used the key. any other key ends it and counts as input.
  private pagerKey(data: string) {
    const { all } = this.pager!;
    const key = data.toLowerCase();
    if (key === '\x03') this.dropQueue();
    if (all && this.input) return key === '\x03' && this.endPager();
    if (key === 'q' || key === '\x03') return this.endPager();
    if (all) return false;
    if (key === '\r' || key === '\n') return this.endPager();
    if (key === 'm') {
      this.printPage();
      return true;
    }
    if (key === 'a') {
      const { lines, next } = this.pager!;
      this.pager!.all = true;
      this.append([dim(`Showing the other ${lines.length - next} lines. q stops.`)]);
      this.printRest();
      return true;
    }
    this.endPager();
    return false;
  }

  private endPager() {
    this.pager = null;
    this.next();
    return true;
  }

  private printPage() {
    const pager = this.pager!;
    const { lines, next } = pager;
    const end = Math.min(next + PAGE_LINES, lines.length);
    this.append(lines.slice(next, end));
    pager.next = end;
    if (end === lines.length) return this.finishPager();
    const left = lines.length - end;
    this.append([
      dim(`Lines ${next + 1} to ${end} of ${lines.length}, ${left} more ${left === 1 ? 'line' : 'lines'}.`),
      dim(`m shows the next ${Math.min(left, PAGE_LINES)}, a shows all, q ends here.`),
    ]);
  }

  // waits for the terminal between chunks, so a key can stop it.
  private printRest() {
    const pager = this.pager!;
    const { lines, next } = pager;
    pager.next = this.host ? Math.min(next + CHUNK_LINES, lines.length) : lines.length;
    this.append(lines.slice(next, pager.next), () => {
      if (this.pager === pager && pager.next < lines.length) this.printRest();
    });
    if (pager.next === lines.length) this.finishPager();
  }

  private finishPager() {
    this.append([dim(`End of the output, ${this.pager!.lines.length} lines.`)]);
    this.endPager();
  }

  private hideCompletion() {
    this.request++;
    if (!this.completion) return;
    this.completion = null;
    this.host?.changed();
  }

  private async complete(force: boolean) {
    const { minChars, maxResults } = this.host!.completion();
    const word = this.input.slice(0, this.cursor).split(/[\s;|(),]+/).pop()!;
    if (!force && word.length < minChars) return this.hideCompletion();
    const request = ++this.request;
    const found = await this.engine!.getAutocomplete(this.input, this.cursor, maxResults).catch(() => null);
    if (request !== this.request) return;
    if (!found?.options.length) return this.hideCompletion();
    const start = Math.max(0, Math.min(found.start, this.input.length));
    this.completion = {
      options: found.options,
      selected: Math.min(this.completion?.selected ?? 0, found.options.length - 1),
      picked: false,
      start,
      end: Math.max(start, Math.min(found.end, this.input.length)),
      suffix: found.endString,
    };
    this.host?.changed();
    return this.completion;
  }

  private async completeWord() {
    const popup = await this.complete(true);
    if (!popup) return;
    if (popup.options.length === 1) return this.accept();
    const prefix = sharedPrefix(popup.options);
    if (prefix.length <= popup.end - popup.start) return;
    this.replace(popup.start, popup.end, prefix);
    void this.complete(true);
  }
}
