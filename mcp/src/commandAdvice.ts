import type { CommandReport } from './command.js';
import { hashAdvice } from './fileHashes.js';
import { pluginFolder } from './ownPlugins.js';
import { noMemory, shortOfMemory, withoutFormat } from './toolError.js';

type Run = (command: string) => string;
interface Asked { name: string; args: string; at: string; run: Run; said: string; failed: boolean }
type Rule = [names: RegExp, when: (asked: Asked) => boolean, text: string | ((asked: Asked) => string | undefined)];

const silent = ({ failed }: Asked) => !failed;
const quiet = ({ failed, said }: Asked) => !failed && !said;
const says = (words: RegExp) => ({ said }: Asked) => words.test(said);
const unexplained = ({ failed, said }: Asked) => failed && /^(?:Command failed|error)?$/.test(said.trim());
const analyzed = (run: Run) => Number(run('aflc').trim()) > 0;
const unanalyzed = 'The file is not analyzed yet, aaa does that.';
const find = ({ run }: Asked) => analyzed(run) ? '' : ' ' + unanalyzed;

const unselected = 'No program is selected: its file was closed, or Rizin could not load it. ol lists the open files with their numbers, ou <number> selects one.';
const noSignatures = ({ run }: Asked) => run('e flirt.sigdb.load.system').trim() === 'false'
  ? 'The signatures of the engine are turned off. e flirt.sigdb.load.system=true turns them on.'
  : 'Rizin has no signatures for this processor and file format. Attach a signature file (.sig or .pat) to the project, then Fs <file> applies it.';
const projectFiles = 'Commands read the files of the project. ls lists them by name. Attach the file to the project first when it is not among them.';
const ready = 'aei; aeim; aeip prepares the emulator at the current address. Then run this again.';

export interface Preparation { command: string; reason: string }
// what has to run before the command that got this advice works.
export function preparation(advice = ''): Preparation | undefined {
  if (advice.includes(unanalyzed)) return { command: 'aaa', reason: 'The file is not analyzed yet.' };
  if (advice.includes(ready)) return { command: 'aei; aeim; aeip', reason: 'The emulator is not prepared.' };
}

const committed = 'Changes reach the working copy at once, so none wait here. ';

const kinds: Record<string, [marks: string, how: string]> = {
  C: ['comments', 'CC <text> adds one'],
  s: ['strings', 'Cs marks one'],
  d: ['data marks', 'Cd <size> sets one'],
  f: ['formats', 'Cf <size> <format> sets one'],
  h: ['hidden bytes', 'Ch <size> hides some'],
  m: ['magic marks', 'Cm <size> <format> sets one'],
  t: ['type comments', 'Ct <text> adds one'],
};

// what to do when a command failed or had nothing to show. the first rule that fits counts.
const rules: Rule[] = [
  [/^[apC]/, says(/no function found|cannot find (?:the )?function|no function (?:at|in)\b/i), asked =>
    `There is no function at ${asked.at}. af creates one there, afl lists the known ones.` + find(asked)],
  [/^pi(?:f|fc|r|b)[.j]*$/, unexplained, asked => `There is no function at ${asked.at}. af creates one there, afl lists the known ones.` + find(asked)],
  [/^[ap]/, says(/no basic block|cannot find (?:basic )?block/i), asked =>
    `No block of a function is at ${/0x[\da-f]+/i.exec(asked.said)?.[0] ?? asked.at}. afb lists the blocks of the current function.` + find(asked)],
  [/^ac/, says(/class does not exist/i), 'acl lists the classes. aaC takes them from the file, ac <name> adds one.'],
  [/^acm/, says(/method does not exist/i), 'aci <class> lists the methods of a class.'],
  [/^avg/, says(/no global variable found|global variable '.*' does not exist/i), 'avgl lists the global variables, avga <name> <type> @ <address> adds one.'],
  [/^aLc$/, says(/unknown asm plugin/i), 'aL lists the plugins.'],
  [/^afbet$/, says(/does not have a switch/i), 'It needs the address of a jump through a table, with its cases. afbe <block> <address> adds a case, afj <table> <number> reads a table of them.'],
  [/^(?:goresym|pdz)/, says(/no file is open/), withoutFormat],
  [/^(?:goresym|pdz)/, says(shortOfMemory), noMemory],
  [/^(?:aalg|goresym[j*]?)$/, says(/cannot recover golang|no valid pclntab|unrecognized object file/i), 'It works only on programs written in Go. aaa finds the functions of other programs.'],
  [/^aalo[sr]$/, ({ said, failed }) => failed || /not found/.test(said), 'It works only on programs of Apple systems written in Objective-C.'],
  [/^aod$/, says(/has no description/i), 'Rizin has no words for this instruction. ao shows what it does.'],
  [/^aI[af]$/, says(/could not apply analysis result/i), 'Functions that existed before stay as they are.'],
  [/^aez/, says(/run 'aezi' first/i), 'aei; aeim gives the emulator a stack, aezi starts it at the current address. Then run this again.'],
  [/^aeaj?$/, says(/unhandled option/i), 'It takes a number of instructions, for example aea 8.'],
  [/^af\+$/, says(/already defined|duplicated/i), 'afn <name> gives the function that is there another name, af- removes it.'],
  [/^af/, says(/cannot find var|variable ".*" not found/i), 'afvl lists the variables of the current function. Add @ and an address for another function.'],
  [/^ae(?!z|k)|^aft$|^aafe$/, says(/cannot (?:write|read) at 0x|failed to decode at current pc|stack isn't initialized|run aeim first/i), ready],
  [/^ae[cs]b$/, says(/cannot (?:step|continue) back/),
    'Only recorded steps can be undone. aets+ starts the recording, then step with aes. aecb goes back to a breakpoint, db sets one.'],
  [/^aek$/, says(/esil\.stats is empty/), 'The emulator counts only after e esil.stats=true; aei.'],
  [/^aez/, says(/storew mem|lifting not implemented/i), 'aei; aeim gives it a stack, aezi starts again at the current address. An address inside an instruction is never reached.'],
  [/^agw$/, says(/graphviz not found/i), 'No picture was written, because Graphviz cannot run here. The graph is in a.dot as text. In the page, the Graph view exports pictures.'],
  [/^ag/, says(/invalid graph format|interactive graph mode/i), 'The formats are ascii, cmd, dot, gml, json, json_disasm and sdb.'],
  [/^abtj?$/, unexplained, ({ at }) => `No way leads there from the block at ${at}. abt <address> takes the first address of a block in the same function, afb lists them.`],
  [/^anj?$/, unexplained, ({ at }) => `The instruction at ${at} uses no name. an <name> gives one to the function or flag there.`],
  [/^afna$/, unexplained, ({ at }) => `Nothing in the function at ${at} suggests a name. afn <name> sets one.`],
  [/^aht$/, unexplained, ({ at }) => `The instruction at ${at} has no offset that fits this member. ahts <offset> lists the members that fit.`],
  [/^avx[jt]?$/, says(/cannot find virtual xrefs/i), 'avD @ <function> looks for virtual calls in one function. Run it on the function that makes the calls, then name the method as afl shows it.'],
  [/^afal?$/, silent, 'It shows the arguments of a call. Go to the call instruction, then aei; aeim; aeip prepares the emulator there.'],
  [/^arF$/, ({ args, failed }) => !args && !failed, 'arF <register> shows one register, for example arF st0.'],
  [/^arpcj?$/, silent, 'This register profile has no comments.'],
  [/^aLc$/, silent, 'This plugin names no processors. aL lists the plugins.'],
  [/^axt[jql]?$/, silent, asked => `Nothing is known to refer to ${asked.at}.` + find(asked)],
  [/^axf[jq]?$/, silent, ({ at }) => `The instruction at ${at} refers to nothing.`],
  [/^axl[jq]?$/, silent, asked => 'No references are known.' + find(asked)],
  [/^afl(?!c|\+)|^abl/, silent, asked => 'No functions are known.' + find(asked)],
  [/^afv(?:[lfsr][jlt]?|=j?)$/, ({ args, failed }) => !args && !failed, ({ at }) => `The function at ${at} has no such variables. afva looks for them again.`],
  [/^a(?:fv|vg)cj?$/, silent, 'No limits are set for the values. afvcs <variable> ">0" and avgcs <variable> ">0" set them.'],
  [/^afns$/, silent, ({ at }) => `The function at ${at} uses no strings.`],
  [/^(?:afii|aii)$/, ({ args, failed }) => !args && !failed, 'No imports were added by hand. ii lists the imports of the file.'],
  [/^avgl[jqt]?$/, silent, 'No global variables are known. avga <name> <type> adds one.'],
  [/^acl/, silent, 'No classes are known. aaC takes them from the file, ac <name> adds one.'],
  [/^ahl/, silent, 'No hints are set here.'],
  [/^av[jr]?$|^avraj?$/, silent, 'No tables of virtual functions were found.'],
  [/^aau$/, silent, ({ args }) => args ? 'No larger part of the code is outside of functions.' : 'Only parts of 16 bytes and more are listed. aau 1 lists all of them.'],
  [/^aaT$/, silent, 'No code follows a trap here.'],
  [/^aat$/, silent, 'Only offsets into global variables whose type is a structure change. avga <name> "struct <type>" @ <address> adds one. ahl lists what changed.'],
  [/^adt$/, silent, 'No jumps between these two addresses were found in this block. b sets its size.'],
  [/^ag(?![ne]|v?-)/, silent, 'There is nothing to draw here.'],
  [/^(?:wo.|w[b0fz]|yy)$/, asked => {
    const lost = /cannot write at (0x[\da-f]+)/i.exec(asked.said)?.[1];
    return lost !== undefined && BigInt(lost) !== BigInt(asked.at);
  }, 'The range ends there, the bytes before it were written. @!16 makes the block 16 bytes for one command, b 16 for all of them.'],
  [/^(?:[wyr]|pfw$)/, says(/cannot write at 0x|failed to write|could not write block operation/i), 'Nothing that can be written is mapped there. oml lists the mapped ranges and their permissions. After ou, oo+ maps the program for writing again.'],
  [/^wao/, says(/invalid operation|analysis op fail|not conditional|invalid conditional/i), 'It fits only some instructions, for example wao jnz on a jz. wa <instruction> writes any other.'],
  [/^y(?:[jqpsxy])?$/, asked => says(/no buffer yanked/i)(asked) || asked.name === 'yy' && unexplained(asked), 'The clipboard of Rizin is empty. y 16 copies 16 bytes from the current address, ywx <hex> takes the bytes you type.'],
  [/^(?:cat|cfj?|cp|mv|rm|sort|uniq|waf|wu|wff|wxf|yfa?|on?\+?)$/, asked => says(/no such file|does not exist|(?:cannot|failed to) (?:open|move|remove|read (?!\d))/i)(asked) || /^(?:mv|rm)$/.test(asked.name) && unexplained(asked), projectFiles],
  [/^c(?:fj?|[cu]\d?|[cu]d)$/, says(/cannot read \d+ bytes/i), 'The block reaches beyond what is mapped. @!16 makes it 16 bytes for one command, b 16 for all of them.'],
  [/^c(?:[j1248X]|xj?|Xj|aj?)?$/, says(/cannot read \d+ bytes/i), 'Not all of these bytes are mapped. oml lists the mapped ranges.'],
  [/^wcp?j?$/, silent, ({ name }) => committed + (name.startsWith('wcp') ? 'e io.pcache=true keeps them back until wcpi.' : 'In the page, the Hex view lists them under Changes.')],
  [/^wc(?:i|\+|-\*?)$/, silent, ({ name }) => committed + (name.startsWith('wc-') ? 'In the page, Undo takes them back.' : 'They are saved with the project.')],
  [/^wcpi$/, unexplained, 'No changes wait to be written. They only wait after e io.pcache=true.'],
  [/^cw[rux]$/, unexplained, ({ at }) => `Nothing at ${at} is watched. cw <size> <command> watches the bytes there, cwl lists what is watched.`],
  [/^cwlj?$/, silent, 'Nothing is watched. cw <size> <command> watches the bytes at the current address.'],
  [/^m/, says(/cannot find (?:the |matching )?mark/i), 'ml lists the marks. m <name> <end> sets one from the current address to the end.'],
  [/^m/, says(/because there is already/i), 'm+ <name> <end> sets a mark over another one.'],
  [/^ml[jqt]?$/, silent, 'No marks are set. m <name> <end> sets one from the current address to the end.'],
  [/^m(?:[di][jqt]?|l\.[jqt]?)$/, silent, ({ at }) => `No mark covers ${at}. ml lists the marks.`],
  [/^ob/, says(/binary file (?:with|for)/i), 'obl lists the binary files with their numbers.'],
  [/^obs$/, () => true, ({ args, run }) => run('obs').trim()
    ? `No program of this file is called ${args}. obs lists them.` : 'This file holds one program. obs chooses between the programs of a universal binary.'],
  [/^i/, says(/no binary object currently selected/i), unselected],
  [/^ij?$/, unexplained, unselected],
  [/^oob?$/, says(/no file opened to reopen/i), 'The selected file was closed. ol lists the open files with their numbers, ou <number> selects one.'],
  [/^op[npr]$/, says(/wrong file descriptor/i), 'No other file follows in this direction. ol lists them, op <fd> goes to one.'],
  [/^o[pux-]$/, says(/\bfd\b|file descriptor/i), 'ol lists the open files with their numbers.'],
  [/^om/, says(/\b(?:io )?map\b/i), 'oml lists the mapped ranges with their numbers.'],
  [/^oml/, ({ args, failed }) => !failed && Boolean(args), ({ args }) => `No range of file ${args} is mapped. ol lists the open files, oml every mapped range.`],
  [/^sf$/, ({ args, failed }) => failed && Boolean(args), ({ args, run }) =>
    `No function is called ${args}. afl lists the names, s ${args} also goes to flags and addresses.` + (analyzed(run) ? '' : ' ' + unanalyzed)],
  [/^s(?:f\.?|b)$/, unexplained, asked => `There is no function at ${asked.at}. afl lists the known ones.` + find(asked)],
  [/^sh[ur]$/, unexplained, ({ name }) => `There is no place to go ${name === 'shu' ? 'back' : 'forward'} to. sh lists the places.`],
  [/^sp$/, says(/seek_prev \(opc\)/), 'Rizin cannot step back by instructions. so -1 does that inside a function.'],
  [/^s[np]$/, ({ args, failed }) => failed && args.includes('hit'), ({ name }) => `No search result lies ${name === 'sn' ? 'behind' : 'before'} this address. /x <hex> and /z <text> search.`],
  [/^s[np]$/, ({ failed }) => failed, ({ name, args }) => `There is no ${args.includes('fun') ? 'function' : 'flag'} ${name === 'sn' ? 'behind' : 'before'} this address.`],
  [/^sr$/, ({ args, run }) => Boolean(args) && /^0xf{16}$/.test(run('s').trim()), ({ args }) => `No register is called ${args}. ar lists the registers, shu goes back.`],
  [/^sa$/, unexplained, 'The alignment has to be 2 or more, for example sa 16.'],
  [/^pfw$/, says(/write mode requires|write mode: field/), 'It takes a named format, one of its fields and a value, as in pfn pair d4d4 x y and then pfw pair.x 7. pfn lists the formats.'],
  [/^pf[as]$/, says(/could not be found|name not found/), ({ args }) => `No format is called ${args}. pfn ${args} x4d4 one two makes one with these fields, pfn lists the known ones.`],
  [/^pf\.[^jq]/, says(/does not exist/), ({ name }) => `The name of the format follows after a space, as in pf. ${name.slice(3)}.`],
  [/^C(?:[Csdfhmt]?l[jlq]*|j)?$/, silent, ({ name }) => {
    const [marks, how] = kinds[name[1] ?? ''] ?? ['notes or marks', 'CC <text> adds a comment'];
    return `No ${marks} are set. ${how} at the current address.`;
  }],
  [/^C(?:C|s|d|t)?\.[jlq]*$/, silent, ({ name, at }) => {
    const [marks, how] = kinds[name[1]] ?? ['notes or marks', 'CC <text> adds a comment'];
    return `There are no ${marks} at ${at}. ${how} there.`;
  }],
  [/^CCfl?j?$/, silent, ({ at }) => `The function at ${at} has no comments. CCl lists all of them.`],
  [/^CCF$/, ({ args, failed }) => !args && !failed, ({ at }) => `No comment file is linked at ${at}. CCF <file> links one.`],
  [/^Cv[lrs]j?$/, silent, ({ at }) => `The variables of the function at ${at} have no comments. Cv <name> <text> adds one.`],
  [/^pds/, quiet, ({ at }) => `No strings, calls or comments were found at ${at}. pdsf goes through the whole function.`],
  [/^ps/, quiet, ({ at }) => `No text was found at ${at}. izz lists the strings of the whole file.`],
  [/^p(?!f[-now]|r$|c\*|dga$)/, quiet, ({ name, at }) => `Nothing was found to print at ${at}. ${name}? shows what the command reads.`],
  [/^L/, says(/no such file/), projectFiles],
  [/^L/, says(/dynamic linking not enabled/), 'Plugins from files cannot be loaded here, because this engine was built without them.'],
  [/^idp[ij]?$/, says(/cannot find the right pdb/i), 'Attach the pdb file to the project, then run this with its name.'],
  [/^id[jq]?$/, unexplained, 'This file has no debug information. Attach its debug file to the project to get it.'],
  [/^icc$/, unexplained, ({ args }) => args ? `There is no class ${args}. ic lists the classes.` : 'ic lists the classes, icc <class> shows one.'],
  [/^iT[jqt]?$/, says(/computing file hashes failed/i), ({ run }) => hashAdvice(run)],
  [/^iM/, unexplained, 'Rizin knows no main function in this file.'],
  [/^Fa$/, says(/no signature file found/i), noSignatures],
  [/^Fl[jt]?$/, silent, noSignatures],
  [/^Ff$/, says(/invalid address|cannot find function/i), ({ at }) => `No function is at ${at}. af creates one there, aa finds them all.`],
  [/^fe$/, silent, ({ args }) => `The flag ${args} exists.`],
  [/^fs-\*$/, unexplained, 'There are no flag spaces to remove.'],
  [/^fss-$/, unexplained, 'No flag space is on the stack. fss+ <name> puts one there.'],
  [/^Lacj?$/, silent, 'This plugin names no processors. La lists the plugins.'],
  [/^L-$/, says(/no plugin was loaded from/), ({ args }) => args.includes('/') ? undefined
    : `If ${args} was loaded with the engine, L- ${pluginFolder}/${args} unloads it until the file is opened again.`],
  [/^\/r/, says(/cannot find null references/i), ({ args }) => `${args || 'This'} is no known name, or it stands for address 0. fl lists the names.`],
  [/^(?:tos?|ko|idp[ijx]?|F[sd]|\/F[jqt]?)$/, asked => says(/cannot|can't|does not exist|no such file|failed to/i)(asked) && !asked.said.startsWith('Command '),
    projectFiles],
  [/^[abcCfgikmoprstuwxyFL/]/, unexplained, ({ name }) => `Rizin gives no reason. ${name}? shows what the command takes.`],
];

// only for one plain command. what a filter or a file took away is not missing.
export function commandAdvice(run: Run, command: string, report: Pick<CommandReport, 'output' | 'error'>, log: string): string | undefined {
  if (report.error) {
    if (/^\s*"?td\s/.test(command) && /while parsing/.test(report.error)) return 'Quotes keep a definition together: td "struct name { int a; };"';
    if (/^\s*\/ad\S*\s[^"]*;/.test(command)) return 'A ; ends the command. Quotes keep the instructions together: /ad "push;mov"';
  }
  const [, name, args = '', where] = /^\s*([^\s@~;|>"'`\\?]+)(?:\s+(?!\s)([^@~;|>"'`\\]*))?(?:(@\s*[^@~;|>"'`\\\s]+)\s*)?$/.exec(command) ?? [];
  if (!name) return undefined;
  const found = report.output.trim();
  const said = [report.error, log].filter(Boolean).join('\n');
  if (found && found !== '[]' && found !== '{}' && !said) return undefined;
  const asked = {
    name, args: args.trimEnd(), run, said, failed: Boolean(report.error),
    get at() { return run(where ? 's ' + where : 's').trim(); },
  };
  // a warning beside an answer is not a reason to give advice, a silent failure in it is.
  const rule = rules.find(([names, when]) => names.test(name) && when(asked) && (!found || found === '[]' || found === '{}' || asked.failed || says(/graphviz|graph format/i)(asked)));
  return rule && (typeof rule[2] === 'string' ? rule[2] : rule[2](asked));
}
