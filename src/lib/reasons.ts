import { reasonOf as told } from '../../mcp/src/toolError';

// rizin puts the name of its part before a message. nobody can do anything with it.
const parts = /(^|[.:] )(?:core|search|config|assembler|disassembler|analysis|debug|esil|RzIL|io|bin|reg|flag|type|types|pf|table|basefind|rz_\w+): (\S)/g;

export const plainReason = (text: string) => text
  .replace(parts, (_, before: string, first: string) => before + (before === ': ' ? first : first.toUpperCase()))
  .replace(/another function is named (\S.*)$/i, 'Another function is already named $1. Choose another name.');

export const reasonOf = (error: unknown) => plainReason(told(error));

// what a field that needs a name gives.
export function namedText(text: string) {
  const name = text.trim();
  if (!name) throw new Error('Enter a name.');
  return name;
}
