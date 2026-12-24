import { visibleParts } from '@/lib/visibleText';

// a text out of a file. characters that nobody would see show as escapes.
export function VisibleText({ text }: { text: string }) {
  const parts = visibleParts(text);
  return parts.length === 1 ? text : parts.map((part, i) => i % 2 ? <span key={i} className="text-ink-3">{part}</span> : part);
}
