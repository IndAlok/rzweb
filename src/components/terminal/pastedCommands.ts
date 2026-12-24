import { plainText } from '@/lib/utils/format';

// the commands of a pasted text. rizin skips the rest of a line after a # outside quotes.
export function pastedCommands(text: string) {
  return text.split(/[\r\n]+/)
    .map(line => line.replace(/^((?:\\.|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^#"'\\])*)#(?!!).*$/, '$1'))
    .map(line => plainText(line).trim())
    .filter(Boolean);
}
