import { toast } from './toast';

// puts a text on the clipboard. an old browser, or one that allows no more, copies a selection, and the text takes its place.
export async function toClipboard(text: string): Promise<void> {
  if (navigator.clipboard) {
    try {
      return await navigator.clipboard.writeText(text);
    } catch {
      // the older way needs no permission.
    }
  }
  const selection = getSelection()!;
  const before = Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index));
  const field = document.activeElement as Partial<HTMLInputElement> | null;
  const { selectionStart, selectionEnd } = field ?? {};
  const held = document.createElement('span');
  held.textContent = '.';
  held.style.cssText = 'position: fixed; top: 0; opacity: 0; -webkit-user-select: text; user-select: text';
  const give = (event: ClipboardEvent) => {
    event.stopImmediatePropagation();
    event.preventDefault();
    event.clipboardData!.setData('text/plain', text);
  };
  document.body.append(held);
  selection.selectAllChildren(held);
  document.addEventListener('copy', give, true);
  const copied = document.execCommand('copy');
  document.removeEventListener('copy', give, true);
  held.remove();
  selection.removeAllRanges();
  for (const range of before) selection.addRange(range);
  if (selectionStart != null) field!.setSelectionRange!(selectionStart, selectionEnd!);
  if (!copied) throw new Error('The browser did not allow the copy.');
}

// copies a text and says so. shown is what the message names, for a long text.
export async function copyText(text: string, shown = text): Promise<void> {
  try {
    await toClipboard(text);
    toast.success('Copied ' + (shown.length > 60 ? shown.slice(0, 60) + '\u2026' : shown), { duration: 1500 });
  } catch {
    toast.error('Could not access the clipboard.');
  }
}
