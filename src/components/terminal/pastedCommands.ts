import { plainText } from '@/lib/utils/format';

// rizin ignores the rest of a line after # outside quotes.
export function pastedCommands(text: string) {
  return text.split(/[\r\n]+/)
    .map(line => line.replace(/^((?:\\.|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^#"'\\])*)#(?!!).*$/, '$1'))
    .map(line => plainText(line).trim())
    .filter(Boolean);
}
