import type { CommandReport } from './command.js';

type Run = (command: string) => string;
interface Asked { name: string; args: string; at: string; run: Run; said: string; failed: boolean }
type Rule = [names: RegExp, when: (asked: Asked) => boolean, text: string | ((asked: Asked) => string)];

const silent = ({ failed }: Asked) => !failed;
const says = (words: RegExp) => ({ said }: Asked) => words.test(said);
const unexplained = ({ failed, said }: Asked) => failed && /^(?:Command failed|error)?$/.test(said.trim());
const analyzed = (run: Run) => Number(run('aflc').trim()) > 0;
const find = ({ run }: Asked) => analyzed(run) ? '' : ' The file is not analyzed yet, aaa does that.';

const ready = 'aei; aeim; aeip prepares the emulator at the current address. Then run this again.';

// what to do when a command failed or had nothing to show. the first rule that fits counts.
const rules: Rule[] = [
  [/^a/, says(/no function found|cannot find function|no function (?:at|in)\b/i), asked =>
    `There is no function at ${asked.at}. af creates one there, afl lists the known ones.` + find(asked)],
  [/^a/, says(/no basic block|cannot find basic block/i), asked =>
    `No block of a function is at ${/0x[\da-f]+/i.exec(asked.said)?.[0] ?? asked.at}. afb lists the blocks of the current function.` + find(asked)],
  [/^af/, says(/cannot find var/i), 'afvl lists the variables of the current function. Add @ and an address for another function.'],
  [/^ae(?!z|k)|^aft$/, says(/cannot (?:write|read) at 0x|failed to decode at current pc|stack isn't initialized|run aeim first/i), ready],
  [/^aes?b$|^aecb$/, ({ said, failed }) => !failed || /cannot (?:step|continue) back/.test(said),
    'Only recorded steps can be undone. aets+ starts the recording, then step with aes. aecb goes back to a breakpoint, db sets one.'],
  [/^aek$/, says(/esil\.stats is empty/), 'The emulator counts only after e esil.stats=true; aei.'],
  [/^aez/, says(/storew mem|lifting not implemented/i), 'aei; aeim gives it a stack, aezi starts again at the current address. An address inside an instruction is never reached.'],
  [/^agw$/, says(/graphviz not found/i), 'No picture was written, because Graphviz cannot run here. The graph is in a.dot as text. The graph view exports pictures.'],
  [/^ag/, says(/invalid graph format|interactive graph mode/i), 'The formats are ascii, cmd, dot, gml, json, json_disasm and sdb.'],
  [/^abtj?$/, unexplained, ({ at }) => `No way leads there from the block at ${at}. abt takes the first address of a block in the same function, afb lists them.`],
  [/^anj?$/, unexplained, ({ at }) => `The instruction at ${at} uses no name. an <name> gives one to the function or flag there.`],
  [/^afna$/, unexplained, ({ at }) => `Nothing in the function at ${at} suggests a name. afn <name> sets one.`],
  [/^aht$/, unexplained, ({ at }) => `The instruction at ${at} has no offset that fits this member. ahts <offset> lists the members that fit.`],
  [/^avx[jt]?$/, says(/cannot find virtual xrefs/i), 'avD @ <function> looks for virtual calls in one function. Run it on the function that makes the calls, then name the method as afl shows it.'],
  [/^afal?$/, silent, 'It shows the arguments of a call. Go to the call instruction, then aei; aeim; aeip prepares the emulator there.'],
  [/^arF$/, ({ args, failed }) => !args && !failed, 'arF <register> shows one register, for example arF st0.'],
  [/^arpcj?$/, silent, 'This register profile has no comments.'],
  [/^aeli$/, ({ args, failed }) => !args && !failed, 'No interrupt handlers are loaded. They are native libraries, which cannot be loaded here.'],
  [/^afs!$/, () => true, 'It opens a text editor, which is not available here. afs shows the signature, afs <signature> changes it.'],
  [/^aLc$/, silent, 'This plugin names no processors. aL lists the plugins.'],
  [/^axt[jql]?$/, silent, asked => `Nothing is known to refer to ${asked.at}.` + find(asked)],
  [/^axf[jq]?$/, silent, ({ at }) => `The instruction at ${at} refers to nothing.`],
  [/^axl[jq]?$/, silent, asked => 'No references are known.' + find(asked)],
  [/^afl(?!c|\+)|^abl/, silent, asked => 'No functions are known.' + find(asked)],
  [/^afv(?:[lfsr][jlt]?|=j?)$/, ({ args, failed }) => !args && !failed, ({ at }) => `The function at ${at} has no such variables. afva looks for them again.`],
  [/^a(?:fv|vg)cj?$/, silent, 'No limits are set for the values. afvcs and avgcs set them.'],
  [/^afns$/, silent, ({ at }) => `The function at ${at} uses no strings.`],
  [/^(?:afii|aii)$/, ({ args, failed }) => !args && !failed, 'No imports were added by hand. ii lists the imports of the file.'],
  [/^avgl[jqt]?$/, silent, 'No global variables are known. avga <name> <type> adds one.'],
  [/^acl/, silent, 'No classes are known. aaC takes them from the file, ac <name> adds one.'],
  [/^ahl/, silent, 'No hints are set here.'],
  [/^av[jr]?$|^avraj?$/, silent, 'No tables of virtual functions were found.'],
  [/^aau$/, silent, 'Functions cover all of the code.'],
  [/^aaT$/, silent, 'No code follows a trap here.'],
  [/^aat$/, silent, 'Only offsets into types that are linked to an address change. tl <type> = <address> links one.'],
  [/^adt$/, silent, 'No jumps between these two addresses were found in this block. b sets its size.'],
  [/^ag/, silent, 'There is nothing to draw here.'],
  [/^a/, unexplained, ({ name }) => `Rizin gives no reason. ${name}? shows what the command takes.`],
];

// only for one plain command. what a filter or a file took away is not missing.
export function commandAdvice(run: Run, command: string, report: Pick<CommandReport, 'output' | 'error'>, log: string): string | undefined {
  const [, name, args = '', where] = /^\s*([^\s@~;|>"'`\\?]+)(?:\s+([^@~;|>"'`\\]*?))?\s*(?:@\s*([^@~;|>"'`\\\s]+))?\s*$/.exec(command) ?? [];
  if (!name?.startsWith('a')) return undefined;
  const found = report.output.trim();
  const said = [report.error, log].filter(Boolean).join('\n');
  if (found && found !== '[]' && found !== '{}' && !said) return undefined;
  const asked = {
    name, args, run, said, failed: Boolean(report.error),
    get at() { return run('s' + (where ? ' @ ' + where : '')).trim(); },
  };
  // a warning beside an answer is not a reason to give advice, a silent failure in it is.
  const rule = rules.find(([names, when]) => names.test(name) && when(asked) && (!found || found === '[]' || asked.failed || says(/graphviz|graph format/i)(asked)));
  return rule && (typeof rule[2] === 'string' ? rule[2] : rule[2](asked));
}
