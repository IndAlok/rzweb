import { visibleParts } from '@/lib/visibleText';

export function VisibleText({ text }: { text: string }) {
  const parts = visibleParts(text);
  return parts.length === 1 ? text : parts.map((part, i) => i % 2 ? <span key={i} className="text-ink-3">{part}</span> : part);
}
