import type { RizinMethod } from './rizinProtocol';

export interface EngineCommand {
  command: string;
  ms: number;
  size: number;
  failed: boolean;
}

export interface Trace {
  commands: EngineCommand[];
  more: number;
}

const LONGEST = 400;

export class CommandTrace {
  private commands: EngineCommand[] = [];
  private count = 0;

  constructor(private readonly limit = 100) {}

  add(command: EngineCommand) {
    this.count++;
    const text = command.command;
    const row = text.length > LONGEST ? { ...command, command: text.slice(0, LONGEST) + '\u2026' } : command;
    if (this.commands.push(row) <= this.limit) return;
    const least = this.commands.reduce((at, { ms }, i, all) => ms < all[at].ms ? i : at, 0);
    this.commands.splice(least, 1);
  }

  take(): Trace | undefined {
    if (!this.count) return undefined;
    const trace = { commands: this.commands, more: this.count - this.commands.length };
    this.commands = [];
    this.count = 0;
    return trace;
  }
}

export const mainCommand = (commands: readonly EngineCommand[]): EngineCommand | undefined =>
  commands.length ? commands.reduce((main, next) => next.size > main.size || (next.size === main.size && next.ms > main.ms) ? next : main) : undefined;

export interface LoggedRequest extends Trace {
  id: number;
  method: RizinMethod | null;
  at: number;
  ms: number;
  size: number;
  failed: boolean;
}

export class EngineLog {
  requests: readonly LoggedRequest[] = [];
  private next = 0;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly limit = 200) {}

  add(method: RizinMethod | null, trace: Trace) {
    const sum = (key: 'ms' | 'size') => trace.commands.reduce((total, command) => total + command[key], 0);
    this.requests = [...this.requests.slice(1 - this.limit), {
      ...trace, id: ++this.next, method, at: Date.now(), ms: sum('ms'), size: sum('size'), failed: trace.commands.some(({ failed }) => failed),
    }];
    this.listeners.forEach(tell => tell());
  }

  last(methods: readonly (RizinMethod | null)[]): LoggedRequest | undefined {
    for (let i = this.requests.length - 1; i >= 0; i--) if (methods.includes(this.requests[i].method)) return this.requests[i];
    return undefined;
  }

  clear() {
    this.requests = [];
    this.listeners.forEach(tell => tell());
  }

  listen(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
}
