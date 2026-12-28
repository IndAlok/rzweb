// advice is what to do first, as the start of a sentence.
export class UnreadError extends Error {
  constructor(message: string, readonly advice: string) { super(message); }
}

// old browsers' webassembly refuses the plugin, so retrying is useless.
export const tooOld = () => new UnreadError('this browser is too old for it', 'Use Safari 15 or newer, Chrome or Firefox');
export const isTooOld = (reason: string) => reason === tooOld().message;

export interface Unread { name: string; reason: string; advice: string }

export const unreadFile = (name: string, error: unknown): Unread => ({
  name, reason: error instanceof Error ? error.message : String(error), advice: error instanceof UnreadError ? error.advice : '',
});

const titles: Record<string, string> = { ghidra: 'The decompiler of Ghidra', jsdec: 'The decompiler jsdec', retdec: 'The decompiler RetDec', goresym: 'GoReSym', yara: 'YARA', keystone: 'Keystone' };

export const isSignature = ({ name }: Pick<Unread, 'name'>) => name.startsWith('sigdb/');
const partOf = (name: string) => /^(?:plugins\/)?(\w+?)(?:-js)?(?:\.|\/|$)/.exec(name)?.[1] ?? name;

function signaturesText(files: Unread[]) {
  const sets = [...new Set(files.map(({ name }) => name.split('/').slice(1, 4).join('/')))];
  return `Library functions may have no names, because ${files.length === 1 ? 'a signature file' : files.length + ' signature files'} for ${sets.join(', ')} could not be read.`;
}

export const signatureSet = 'sigdb';
export interface UnreadNotice { part: string; files: string[]; message: string; detail: string }

export function unreadNotices(files: Unread[]): UnreadNotice[] {
  const groups = new Map<string, Unread[]>();
  for (const file of new Map(files.map(file => [file.name, file])).values()) {
    const part = isSignature(file) ? signatureSet : partOf(file.name);
    groups.set(part, [...groups.get(part) ?? [], file]);
  }
  return [...groups].map(([part, group]) => {
    const signatures = part === signatureSet;
    const old = group.find(({ reason }) => isTooOld(reason));
    if (old) return { part, files: group.map(({ name }) => name), message: `${titles[part] ?? part} cannot be used, because ${old.reason}.`, detail: old.advice + '.' };
    const again = signatures ? 'run the analysis again' : 'try again';
    const reasons = new Map(group.map(({ reason, advice }) => [reason, advice]));
    return {
      part, files: group.map(({ name }) => name), message: signatures ? signaturesText(group) : `${titles[part] ?? part} cannot be used, because its files could not be read.`,
      detail: [...reasons].map(([reason, advice]) => `${reason[0].toUpperCase()}${reason.slice(1)}. ${advice ? advice + ', then ' + again : again[0].toUpperCase() + again.slice(1)}.`).join(' '),
    };
  });
}

export const unreadText = (files: Unread[]) => unreadNotices(files).map(({ message, detail }) => message + ' ' + detail).join(' ') || undefined;
