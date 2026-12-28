import { stripAnsi, textWindow } from './command.js';
import { parseNativeJson } from './nativeJson.js';
import type { ProjectFile } from './projectFiles.js';
import type { DataFile } from './referenceData.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

export interface RuleMatch {
  rule: string;
  // a rule that matched without a string stands at the start of the file.
  string?: string;
  address?: string;
  file_offset?: string;
  size: number;
}

export interface SearchReceipt {
  changed: boolean;
  matches: RuleMatch[];
  said?: string;
  warnings?: string[];
}

const ruleFile = /\.yara?$/i;
export const isRuleFile = (path: string) => ruleFile.test(path);

// comments, strings and expressions are skipped, unterminated ones too. yara takes no string over 8192 bytes.
const words = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:\\.|[^"\\\n]){0,8192}"?|\/(?:\\.|[^/\\\n]){1,8192}\/?|\brule\s+([A-Za-z_]\w*)/g;
export const rulesIn = (data: Uint8Array) => [...new TextDecoder().decode(data).matchAll(words)].flatMap(([, name]) => name ?? []);

const listed = (run: Run) => (parseNativeJson(run('yaraMj').trim() || '[]') as { name: string; offset: number | string; size: number }[]);

function ruleOf(text: string, rules: ReadonlySet<string>) {
  for (let end = text.length; end > 0; end = text.lastIndexOf('_', end - 1)) if (rules.has(text.slice(0, end))) return text.slice(0, end);
  return text;
}

// yara.match.<va or pa>.<rule>[_<string>]_<place>. only the rules tell where a rule's name ends.
function matchOf({ name, offset, size }: ReturnType<typeof listed>[number], rules: ReadonlySet<string>): RuleMatch {
  const [, kind, whole] = /^yara\.match\.(va|pa)\.(.*)_[0-9a-f]+$/.exec(name) ?? ['', 'va', name];
  const rule = ruleOf(whole, rules);
  const place = '0x' + BigInt(offset).toString(16);
  return { rule, ...(rule !== whole && { string: whole.slice(rule.length + 1) }), ...(kind === 'pa' ? { file_offset: place } : { address: place }), size };
}

// an include finds the other rule files of the folder. matches of an earlier search go.
// rules can print without end, so the output is capped.
const mostSaid = 64 * 1024;
const mostNamed = 20;
const firstOf = (texts: string[]) => texts.length > mostNamed ? [...texts.slice(0, mostNamed), `${(texts.length - mostNamed).toLocaleString('en')} more like these`] : texts;

export function searchRules(run: Run, report: (command: string) => { output: string; log: string }, folder: string, files: readonly DataFile[], path: string): SearchReceipt {
  const before = run('yaraMj');
  run('f- yara.match.*');
  const { output, log } = report(`yaral "${`${folder}/${path}`.replace(/["`$]/g, '\\$&')}"`);
  const lines = (level: string) => [...stripAnsi(log).matchAll(new RegExp(`^${level}: (?:YARA: )?(.+)`, 'gm'))].map(([, text]) => text.split(folder + '/').join(''));
  const errors = lines('ERROR'), warnings = lines('WARNING');
  const failed = errors.find(text => /^(?:the search |the \d+ bytes |there (?:is|are) |cannot read )/.test(text));
  if (failed === 'the search was stopped') throw new ToolError('cancelled', 'The search was stopped. The matches of the search before are back.');
  if (failed) throw new ToolError('failed', `The search with ${path} failed: ${failed}.`);
  if (errors.length) throw new ToolError('invalid-argument', `Yara cannot use ${path}. ${firstOf(errors).join('. ')}`);
  const rules = new Set(files.flatMap(({ data }) => rulesIn(data)));
  const printed = textWindow(stripAnsi(output).replace(/^\d+ matches \(check yaraM\)\s*$/m, '').trim(), mostSaid);
  const said = printed.output + (printed.truncated ? '\nThe rest of what the rules printed is left out.' : '');
  return {
    changed: run('yaraMj') !== before, matches: listed(run).map(row => matchOf(row, rules)),
    ...(said && { said }), ...(warnings.length && { warnings: firstOf(warnings) }),
  };
}

export const searchedWith = (files: ProjectFile[], path: string | undefined, { matches }: SearchReceipt) => files.map(file => {
  if (file.rules === undefined) return file;
  const { matched: _before, ...rest } = file;
  return file.path === path ? { ...rest, matched: matches.length } : rest;
});
