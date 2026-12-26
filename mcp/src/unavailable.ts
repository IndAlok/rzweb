import { parseNativeJson } from './nativeJson.js';
import { statements } from './command.js';

const visual = 'Visual mode draws on a whole terminal, which rizin does not have here.';
const panels = 'Panels draw on a whole terminal, which rizin does not have here. In the page, the View menu puts a second pane beside the view.';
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
  pkill: 'Other programs of this computer are out of reach here, so none can be ended.',
}));

export const whyUnavailable = (name: string): string | undefined => reasons.get(name);

// the first command of a line that cannot run here. asking for its help is fine.
export function unavailableIn(source: string): string | undefined {
  for (const command of statements(source)) {
    const reason = whyUnavailable(/^[^\s@~|>]*/.exec(command)![0]);
    if (reason) return reason;
  }
}

// closing the program leaves nothing that can be read or saved. a file opened beside it can go.
export function closesProgram(source: string, path: string, files: () => string): string | undefined {
  const closed = statements(source).flatMap(command => /^o- *(0x[\da-f]+|\d+)\s*$/i.exec(command)?.slice(1).map(Number) ?? []);
  if (!closed.length) return undefined;
  const program = (parseNativeJson(files()) as { fd: number; uri: string }[]).find(({ uri }) => uri === path);
  return program && closed.includes(program.fd) ? `${program.fd} is the open program, which cannot be closed from here. ol lists the files and o- <fd> closes one that was opened beside it.` : undefined;
}
