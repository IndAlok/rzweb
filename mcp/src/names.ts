// for names and messages that did not pass the engine's output cleaning.
export function plainText(text: string): string {
  return text.replace(/[\t\n\r]+/g, ' ').replace(/\p{Cc}/gu, '');
}

const direction = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

// marks that change the direction of writing can make .exe look like .pdf.
export const straightName = (name: string) => plainText(name.replace(/[\u2028\u2029]/g, ' ')).replace(direction, '').trim();

// names come from files of others.
export function cleanName(name: string): string {
  return Array.from(straightName(name)).slice(0, 255).join('').trimEnd();
}

export const projectName = (name: string) => cleanName(name) || 'unnamed';

// the name of a file inside another one. what can't be seen or turns the direction of writing is made visible.
export const shownName = (name: string) => name.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '\ufffd').slice(0, 4096) || '\ufffd';

// for a file that is written.
export const asFileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '_');
// foo.exe becomes foo.patched.exe so the ending stays valid. a file that was read from text is saved as bytes.
export function changedName(name: string, fromText = false) {
  const safe = asFileName(fromText ? name.replace(/\.\w+$/, '') + '.bin' : name);
  const dot = safe.lastIndexOf('.');
  return dot > 0 ? `${safe.slice(0, dot)}.patched${safe.slice(dot)}` : `${safe}.patched`;
}

export const programPath = (contextId: string, hash?: string, ending = '.bin') => `/work/${hash ? hash.slice(0, 16) + '-' : ''}${contextId}${ending}`;
// rizin knows these files by the ending of their name alone.
export const endingOf = (name: string) => /\.(bf|mdt)$/i.exec(name)?.[0].toLowerCase();
// a project that was renamed keeps the ending that its file was opened with. an empty one is none, a missing one is not known.
export const programName = (name: string, ending = endingOf(name) ?? '') => (endingOf(name) ?? '') === ending ? name : name + (ending || '.bin');
