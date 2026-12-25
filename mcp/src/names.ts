// for names and messages that did not pass the engine's output cleaning.
export function plainText(text: string): string {
  return text.replace(/[\t\n\r]+/g, ' ').replace(/\p{Cc}/gu, '');
}

const direction = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

// names come from files of others. marks that change the direction of writing can make .exe look like .pdf.
export function cleanName(name: string): string {
  const text = plainText(name.replace(/[\u2028\u2029]/g, ' ')).replace(direction, '').trim();
  return Array.from(text).slice(0, 255).join('').trimEnd();
}

export const projectName = (name: string) => cleanName(name) || 'unnamed';
