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
