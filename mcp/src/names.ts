import { ToolError } from './toolError.js';

export function plainText(text: string): string {
  return text.replace(/[\t\n\r]+/g, ' ').replace(/\p{Cc}/gu, '');
}

const direction = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

// bidi marks can make .exe look like .pdf.
export const straightName = (name: string) => plainText(name.replace(/[\u2028\u2029]/g, ' ')).replace(direction, '').trim();

export function cleanName(name: string): string {
  return Array.from(straightName(name)).slice(0, 255).join('').trimEnd();
}

export const projectName = (name: string) => cleanName(name) || 'unnamed';

export const shownName = (name: string) => name.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '\ufffd').slice(0, 4096) || '\ufffd';

export const asFileName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '_');
// foo.exe becomes foo.patched.exe. a file read from text is saved as bytes.
export function changedName(name: string, fromText = false) {
  const safe = asFileName(fromText ? name.replace(/\.\w+$/, '') + '.bin' : name);
  const dot = safe.lastIndexOf('.');
  return dot > 0 ? `${safe.slice(0, dot)}.patched${safe.slice(dot)}` : `${safe}.patched`;
}

export const programPath = (contextId: string, hash?: string, ending = '.bin') => `/work/${hash ? hash.slice(0, 16) + '-' : ''}${contextId}${ending}`;
// rizin knows these files only by their ending.
export const endingOf = (name: string) => /\.(bf|mdt)$/i.exec(name)?.[0].toLowerCase();
// a renamed project keeps its opening ending. empty means none, missing means unknown.
export const programName = (name: string, ending = endingOf(name) ?? '') => (endingOf(name) ?? '') === ending ? name : name + (ending || '.bin');

const keywords = new Set(('auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return '
  + 'short signed sizeof static struct switch typedef union unsigned void volatile while').split(' '));

export function checkIdentifier(name: string) {
  if (keywords.has(name)) throw new ToolError('invalid-name', `${name} is a keyword of C, so a declaration cannot use it as a name. Choose another one, such as ${name}_.`);
  if (!/^[a-zA-Z_]\w{0,119}$/.test(name)) throw new ToolError('invalid-name', 'Enter a C identifier: up to 120 of the letters a to z and A to Z, digits and underscores, and no digit first.');
  return name;
}
