import { parseNativeJson } from './nativeJson.js';
import { statements } from './command.js';

const visual = 'Visual mode draws on a whole terminal, which rizin does not have here.';
const panels = 'Panels draw on a whole terminal, which rizin does not have here. In the page, the View menu puts a second pane beside the view.';
export const plugins = 'Plug-ins from files are native libraries, which cannot be loaded here.';
const editor = 'An editor program cannot be started here.';

// commands of rizin that nothing here can run, and what does the same.
const reasons = new Map(Object.entries({
  ...Object.fromEntries(['V', 'Vp', 'Vpp'].map(name => [name, `${visual} px prints the bytes, pd the instructions and agf the graph. In the page, these are the Hex, Disasm and Graph views.`])),
  VV: `${visual} agf prints the graph of a function. In the page, the Graph view shows it.`,
  Vv: `${visual} afl lists the functions, afvl the variables and axl the references. In the page, these are lists of their own.`,
  Ve: `${visual} e lists the settings and e name=value changes one.`,
  v: panels, vl: panels, vs: panels,
  ...Object.fromEntries([...'0FaAceCIMSijmpsz', ''].map(kind => [`p==${kind}v`, `An interactive histogram draws on a whole terminal, which rizin does not have here. p==${kind} prints it.`])),
  CCe: `${editor} CC- removes the comment at an address and CC <text> writes a new one.`,
  Cve: `${editor} Cv- <name> removes the comment of a variable and Cv <name> <text> writes a new one.`,
  pCD: 'This shows the registers and the stack of a running program, and nothing runs here. ar shows the emulated registers.',
  ...Object.fromEntries(['ood', 'oodf', 'oodr'].map(name => [name, 'This starts the program in a debugger, and no program can run here. aei; aeim; aeip prepares the emulator and aes takes a step in it.'])),
  oom: 'The open file is a copy in memory already, so the original never changes here. oo+ opens it for writing.',
  'o--': 'The open program cannot be closed from here. ol lists the files and o- <fd> closes one that was opened beside it.',
  oc: 'Another program cannot take the place of the open one here. Open the other file as a project of its own, or beside this one with o <file> <address>.',
  ye: `${editor} ywx <hex> puts bytes into the clipboard and yx shows them.`,
  wfs: 'This writes what arrives over a network connection, which commands cannot open here. wff <file> writes the bytes of a file and wx those you type.',
  'afs!': `${editor} afs shows the signature of a function and afs <signature> changes it.`,
  ...Object.fromEntries(['aeli', 'aelir'].map(name => [name, 'Interrupt handlers of the emulator are native libraries, which cannot be loaded here, so there is none to list or remove. aeip @ <address> sets the emulator behind an interrupt.'])),
  ...Object.fromEntries(['L', 'L-'].map(name => [name, `${plugins} La lists the processors that are built in, Lc the extensions, Ld the debuggers and Lo the ways to open files.`])),
  toe: `${editor} tc <type> shows a type as C code and td "struct name { int a; };" defines one. In the page, the Types view edits them.`,
  ks: 'A query shell waits for typed lines, and commands here run without them. k <name>/* lists what is in a namespace, k <name>/<key> reads a value and k <name>/<key>=<value> sets one.',
  ...Object.fromEntries(['idpd', 'idpdj'].map(name => [name, 'Rizin has no network connection here. Attach the pdb file to the project, then idp <file> loads it. In the page, Find debug file in the Explorer view looks for it.'])),
  fortune: 'The tips of Rizin are not in this build. ? lists its commands, and ?*~<word> searches their help.',
  pkill: 'Other programs of this computer are out of reach here, so none can be ended.',
}));

// the same for whole families of names. a name that is not in them does not exist, and the engine says so.
const emulate = '`aei; aeim; aeip` starts the emulation at the current address';
const families: [RegExp, string][] = [
  [/^!!?$|^R!$/, 'Programs of the computer cannot be started here. `ls`, `cat` and `sort` are commands of Rizin, `~word` filters output and `> file` writes it.'],
  [/^#!$/, 'Script interpreters are programs of the computer, which cannot be started here. The scripts of this app run JavaScript and Rizin commands.'],
  [/^%(?:i[enykpm]?|_)$/, 'This command waits for a key or a typed answer, and commands here run without one. `%= 5` sets the value and `ywx 4142` fills the clipboard.'],
  [/^&b$/, 'A task is finished here before the next command is read, so none is left to interrupt. `& <cmd>` runs one, `&` lists them and `&- <number>` removes one.'],
  [/^%[01]$/, 'These tabs belong to the visual mode of a terminal. The views of this app take its place.'],
  [/^<$/, 'This command types keys into full-screen views, and there are none of those here.'],
  [/^\?\*\*\*?e?$/, 'This search needs a full-screen terminal. `?*~word` searches all commands, `el~word` all settings.'],
  [/^(?:ee|doe|\.-)$/, 'This command opens a text editor of the computer. `e key=value` changes a setting, `. file` runs a script.'],
  [/^\.\.$/, 'This command starts the file as a program, which is not possible here. `. file` runs a Rizin script.'],
  [/^dbm$/, 'A module has no address before a process loads it. `db @ address` marks a place in the open file.'],
];
const members = new Map(([
  ['R R< R+ R- R= R!= R=! Rg Rg! Rh Rh* Rh-- Rt',
    'There are no network connections here, so no remote sessions, web servers or gdb servers. Commands run on the open file.'],
  ['dr drj drq drt dr= drr drrj dri drA drAj drcc drd dro droj droq drot drF drf drf- dra draj dra+ dra- draS dras dra0 drab draw drp drpj drpc drpcj drpo drpg drc drx drx-',
    'This command reads the registers of a running process. `ar` shows and sets the registers of the emulation, ' + emulate + '.'],
  ['de de-* del delj delt dec des desu',
    'These watchpoints belong to a running process. `aes` steps the emulation, `aesue` steps until an expression matches, ' + emulate + '.'],
  ['dsb dsf dsi dsl dso dsp dss dsu dsui dsuir dsue dsuf',
    'This command steps a running process. `aes` steps the emulation, `aeso` steps over a call, `aesu` goes on to an address, ' + emulate + '.'],
  ['dc dcb dcc dcco dccu dce dcf dck dcp dcr dcs dct dcu',
    'This command continues a running process. `aec` continues the emulation, `aecu` up to an address, ' + emulate + '.'],
  ['dm dmj dmq dmt dm+ dm= dm. dmm dmmj dmm. dmm.j dm- dmd dmda dmdw dmhg dmhgj dmhgl dmhga dmhgb dmhgbj dmhgbg dmhgc dmhgd dmhgdj dmhgf dmhgg dmhgi dmhgm dmhgmj dmhgt dmhw dmhwj dmhwt dmhwb dmhwbj dmhwbt dmhwbf dmhja dmhjb dmhjc dmhje dmhjei dmi dmij dmiq dmiQ dmia dmiaj dmiaq dmiaQ dml dmp dmL dmS dmSj dmh dmhj',
    'This command reads the memory of a running process. `oml` lists what is mapped here, `iS` the sections and `ii` the imports of the file.'],
  ['dbt dbtj dbtq dbtt dbt= dbtv dbta',
    'A backtrace needs a running process. `axt` lists who calls an address and `agc` draws the calls.'],
  ['dtg dtgi',
    'This graph has the calls that a running process made. `agc` draws the calls of the open file.'],
  ['dbW dW dWi',
    'Window messages need a running Windows process, and nothing runs here.'],
  ['dx dxa dxe dxr dxs',
    'This command runs code inside a process. `aex` runs an instruction in the emulation, ' + emulate + '.'],
  ['dd dd- ddl ddlj ddlt dds ddd ddr ddw',
    'These are the open files of a running process. `ol` lists the files that are open here, `on` opens another one.'],
  ['dg dor doe doc dtc dts+ dts- dtst dtsf dtsm di dij diq dk dl dp dpj dpt dpl dplj dplt dpa dp- dp= dpc dpc* dpe dpf dpk dpT dpTj dpTt dpt= dw do dts',
    'No process can be started, attached to or signalled here. The emulation runs code of the file instead, ' + emulate + '.'],
] as const).flatMap(([names, reason]) => names.split(' ').map(name => [name, reason] as const)));

// the programs that come with rizin, typed as in a shell.
const alone = 'is a program of its own, which cannot be started here.';
const programs = new Map([
  ['rizin', 'Rizin runs already. Its start options are in the dialog that opens a file, `on <file>` adds another one.'],
  ['rz-ax', `rz-ax ${alone} \`% 10\` shows a number in every form, \`%x text\` gives the bytes of a text.`],
  ['rz-bin', `rz-bin ${alone} \`iI\`, \`iS\`, \`ii\`, \`iE\`, \`is\` and \`iz\` show the same of the open file, \`i?\` lists all.`],
  ['rz-asm', `rz-asm ${alone} \`pa nop\` assembles, \`pad 90\` disassembles, \`La\` lists the processors.`],
  ['rz-hash', `rz-hash ${alone} \`ph sha256 @! 16\` takes the digest of 16 bytes, \`phl\` lists the algorithms.`],
  ['rz-find', `rz-find ${alone} \`/z text\` searches text, \`/x 7f45\` bytes and \`/m\` known file formats.`],
  ['rz-diff', `rz-diff ${alone} \`c?\` compares inside the open file. \`cf <file>\` compares with a file. Two files that are open beside each other are compared with Compare analysis in the page and with compare_contexts on the server.`],
  ['rz-sign', `rz-sign ${alone} \`Fs <file>\` applies FLIRT signatures, \`F?\` lists the rest.`],
  ['rz-ar', `rz-ar ${alone} An archive is unpacked when it is opened.`],
  ['rz-gg', `rz-gg ${alone} \`pa\` assembles instructions.`],
  ['rz-run', `rz-run starts programs, which is not possible here. The emulation runs code of the file instead, ${emulate}.`],
]);

const pager = '`~..` and `~...` open a full-screen list, which rizin does not have here. Long output is shown page by page, `~word` filters it.';
const loops = 'This loop goes through the threads, the calls or the memory of a running process, and nothing runs here. `@@F` goes through the functions, `@@i` the instructions and `@@om` what is mapped here.';
const pipe = 'Programs cannot be started here, so there is nothing to pipe into. `~word` filters lines, `~:0..9` takes some of them, `~?` counts them and `> file` writes them.';

export const whyUnavailable = (name: string): string | undefined =>
  reasons.get(name) ?? programs.get(name) ?? members.get(name.trim()) ?? families.find(([rule]) => rule.test(name.trim()))?.[1];

// the first command of a line that cannot run here. asking for its help is fine.
export function unavailableIn(source: string): string | undefined {
  if (/^\s*#!(?!\?)/m.test(source)) return whyUnavailable('#!');
  for (const command of statements(source)) {
    const [, name = '', rest = ''] = /^(?:\d+\s*)?(!!?|<|\?\*{2,3}e?|\.\.(?=\s)|\.-|[^\s?~@|>]+)(.*)$/.exec(command) ?? [];
    const program = /^!!?$/.test(name) ? /^\s*(\S+)/.exec(rest)?.[1] ?? '' : '';
    const reason = rest.startsWith('?') ? undefined : programs.get(program) ?? whyUnavailable(name);
    if (reason) return reason;
    if (/~[^|>]*\.\.\.?$/.test(rest) && !/(?:^|[^{]):-?\d*\.\.$/.test(rest)) return pager;
    if (/@@@?(?:dbt[abs]?|dmb?|t)(?![\w:])/.test(rest)) return loops;
    if (/\|\s*(?![HT.](?:\s|$))[^\s|]/.test(rest)) return pipe;
  }
}

// closing the program leaves nothing that can be read or saved, and in another place its own bytes are read for ever.
// files opened beside it can go and be exchanged.
export function losesProgram(source: string, path: string, files: () => string): string | undefined {
  const all = statements(source);
  const numbers = (rule: RegExp) => all.flatMap(command => rule.exec(command)?.slice(1).map(Number) ?? []);
  const closed = numbers(/^o- *(0x[\da-f]+|\d+)\s*$/i), exchanged = numbers(/^ox +(0x[\da-f]+|\d+) +(0x[\da-f]+|\d+)\s*$/i);
  if (!closed.length && !exchanged.length) return undefined;
  const program = (parseNativeJson(files()) as { fd: number; uri: string }[]).find(({ uri }) => uri === path)?.fd;
  if (program === undefined) return undefined;
  if (closed.includes(program)) return `${program} is the open program, which cannot be closed from here. ol lists the files and o- <fd> closes one that was opened beside it.`;
  return exchanged.includes(program) ? `${program} is the open program, which keeps its place here. ol lists the files and ox <fd> <fd> exchanges two that were opened beside it.` : undefined;
}
