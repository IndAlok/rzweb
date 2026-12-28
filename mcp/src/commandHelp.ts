import { statements } from './command.js';
import { whyUnavailable } from './unavailable.js';

// rizin's help for one command, as `?*j` reports it.
export interface CommandHelp {
  name: string;
  args?: string;
  summary?: string;
  description?: string;
  // examples, options and other lists of its long help.
  details?: { title: string; lines: { text: string; comment: string }[] }[];
}

interface NativeHelp {
  cmd: string;
  args_str?: string;
  summary?: string;
  description?: string;
  details?: { name: string; entries: { text: string; arg_str?: string; comment?: string }[] }[];
}

export function readCatalog(catalog: unknown): Record<string, CommandHelp> {
  return Object.fromEntries(Object.values((catalog ?? {}) as Record<string, NativeHelp>).map(help => {
    const reason = whyUnavailable(help.cmd);
    return [help.cmd, {
      name: help.cmd, args: help.args_str,
      summary: reason ? 'Not possible here. ' + (help.summary ?? '') : help.summary,
      description: [reason, help.description].filter(Boolean).join('\n') || undefined,
      details: help.details?.length ? help.details.map(({ name, entries }) => ({
        title: name, lines: entries.map(({ text, arg_str = '', comment = '' }) => ({ text: text + arg_str, comment })),
      })) : undefined,
    }];
  }));
}

// the command of that name first, then those that begin with it, then those whose help has every word.
export function findCommands(catalog: Record<string, CommandHelp>, query: string): CommandHelp[] {
  const wanted = query.trim();
  const words = wanted.toLowerCase().split(/\s+/);
  const ranked: CommandHelp[][] = [[], [], [], []];
  if (wanted) for (const help of Object.values(catalog)) {
    const { name, summary = '', description = '' } = help;
    const text = `${name} ${summary} ${description}`.toLowerCase();
    const begins = () => {
      const prose = ' ' + text.slice(name.length).replace(/[^a-z0-9]+/g, ' ');
      return words.every(word => prose.includes(' ' + word));
    };
    if (name === wanted) ranked[0].push(help);
    else if (name.startsWith(wanted)) ranked[1].push(help);
    else if (words.every(word => text.includes(word))) ranked[begins() ? 2 : 3].push(help);
  }
  return ranked.flat();
}

const asks = /^(?:lists?|shows?|prints?|displays?|outputs?|gets?|queries|query|finds?|computes?|match|dumps?|search|info|information|describe|manage|alias)\b|\bsearch\b/i;
const changes = /\b(?:sets?|adds?|changes?|modify|writes?|creates?|renames?|removes?|deletes?|defines?|assign|seek|run|save|manage|alias)\b|\bto file\b/i;

// what a finished command leaves unsaid: that it found nothing, or that only its help works here.
// a command that changes something is silent when it worked, as in rizin.
export function answerNote(catalog: () => Record<string, unknown>, source: string, output: string): string | undefined {
  const [command, ...more] = statements(source);
  if (!command || more.length || /[>|]/.test(command)) return;
  const [, name, rest] = /^(?:\d+(?=\D))?\s*([^\s~@?]*)([^]*)$/.exec(command)!;
  if (rest.startsWith('?')) return whyUnavailable(name);
  if (/\s&&\s/.test(rest)) return 'Only the part before && ran. `;` separates commands.';
  if (/^%v/.test(name) && /^0(?:x0+)?$/.test(output.trim()) && /(?:^|[^\w.])[a-z_][\w.]*/i.test(rest)) return 'A name that does not exist counts as 0. `fl~word` looks for a flag.';
  if (name === '%' && /^hex +0x0$/m.test(output) && /^\s+[a-z_][\w.]*\s*$/i.test(rest)) return 'A name that does not exist counts as 0. `fl~word` looks for a flag.';
  if (output.trim()) return;
  if (/~/.test(rest)) return 'No line is left after the filter.';
  const { summary = '' } = (catalog()[name] ?? {}) as Pick<NativeHelp, 'summary'>;
  if (/^%(?:btw|==?|lq)$/.test(name)) return 'The result is in $?, `%v` shows it.';
  // `env NAME` asks, `env NAME=value` sets.
  if (/^ec$/.test(name) && /^\s+\S+\s+\S/.test(rest) || /^afs$/.test(name) && /^\s+[^@\s]/.test(rest)) return;
  const value = /^gets?\b/i.test(summary) && !rest.includes('=');
  if (asks.test(summary) && !(!value && changes.test(summary) && /^\s+[^@\s]/.test(rest))) return 'There is nothing to show.';
}
