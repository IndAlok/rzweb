// what stands in quotes is left out.
const bare = (text: string) => text.replace(/\\./g, '').replace(/"[^"]*"|'[^']*'/g, '""');

const mistakes: [(line: string, bare: string) => boolean, string][] = [
  [line => /^\s*\?\s+\S/.test(line), '`% 1+1` evaluates a number, `pd?` shows the help of pd and `?*~word` searches all help.'],
  [line => /^\s*(["'])[^"']*\1\s*$/.test(line), 'Quotes are for arguments. Write the command without them.'],
  [(_, text) => /["']/.test(text.replace(/""/g, '')), 'A quote is not closed. Write \\" or \\\' for the character itself.'],
  [(_, text) => (text.match(/`/g)?.length ?? 0) % 2 === 1, 'A ` is not closed.'],
  [(_, text) => /^\s*`/.test(text), 'A line cannot begin with the output of a command. `.cmd` runs what cmd prints.'],
  [(_, text) => (text.match(/\(/g)?.length ?? 0) !== (text.match(/\)/g)?.length ?? 0), 'A bracket is not closed.'],
  [(_, text) => /^\s*0+(?!x[\da-f])[a-z]/i.test(text), 'A number before a command says how often it runs, from 1 on.'],
  [(_, text) => /^\s*\((?!-)[^;)]*\)/.test(text), '`(name; pi 1)` makes a macro, `.(name)` runs it and `(` lists them.'],
  [(_, text) => /~\s*$/.test(text), 'A filter belongs behind ~, as in `~word`. `~?` lists the ways.'],
  [(_, text) => /@@@(?=[^\s=])/.test(text), 'With three @ there are only `@@@=main 16` for addresses with a size and `@@@c:cmd` for the output of a command. `@@?` lists all loops.'],
  [(_, text) => /@@\s+\S/.test(text), 'A loop names what it goes through: `@@f:sym*` for flags, `@@=main entry0` for addresses. `@@?` lists all.'],
  [(_, text) => /@@/.test(text), '`@@?` lists the loops.'],
  [(_, text) => /@\s*(?:$|[;~|>])/.test(text), 'An address belongs behind @.'],
  [(_, text) => /[^\s@]@/.test(text), 'Write a space before @.'],
  [(_, text) => /@[{(]/.test(text), '`@?` lists the ways to give an address.'],
  [(_, text) => />\s*(?:$|;)/.test(text), 'The name of a file belongs behind >.'],
  [(_, text) => /^\s*(?:0x[\da-f]+|\d+)\s*$/i.test(text), '`s 0x1000` goes to an address, `% 5` evaluates a number.'],
];

// lines that rizin reads and then gives up without a reason.
const failures: [RegExp, string][] = [
  [/^\s*#\S*\?/, '# begins a comment. `?` lists the commands and `;?` what else a line can have.'],
  [/@@@\?/, '`@@?` lists these loops too.'],
  [/^\s*\$\S*\?/, '`$` lists the aliases with what they run, `$?` shows their help and `%$?` the variables.'],
  [/@@s:/, 'This loop needs a start, an end and a step, as in `@@s:main main+16 4`.'],
  [/^\s*[^\s?]+\?+\s*$/, 'No command has this name. `?` lists all, `?*~word` searches them.'],
];

// what is wrong in a line that rizin cannot read, or that failed with this error alone.
export function syntaxHint(source: string, error = 'parsing'): string | undefined {
  const text = bare(source);
  if (/Wrong number of arguments passed to `%if`/.test(error) && /[<>]/.test(text)) return 'A comparison with < or > stands in quotes, as in `%if "5>3"`.';
  if (error.includes('Error while executing command')) return failures.find(([rule]) => rule.test(text))?.[1];
  if (/^Command '[a-z]\w{2,}' does not exist/i.test(error)) return `\`?*~${/^Command '(\w+)/.exec(error)![1]}\` searches the help.`;
  return error.includes('parsing') ? mistakes.find(([rule]) => rule(source, text))?.[1] : undefined;
}
