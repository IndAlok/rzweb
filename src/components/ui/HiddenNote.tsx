import { hiddenIn } from '@/lib/visibleText';

// below a field whose text is stored or runs.
export function HiddenNote({ text }: { text: string }) {
  const found = hiddenIn(text);
  return found && <p role="status" className="mt-1 text-xs text-ink-2 [overflow-wrap:anywhere]">Has characters that the field cannot show: <span translate="no" className="font-mono">{found}</span></p>;
}
