import { toast } from './toast';

// copies a text and says so. shown is what the message names, for a long text.
export async function copyText(text: string, shown = text): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('Copied ' + (shown.length > 60 ? shown.slice(0, 60) + '\u2026' : shown), { duration: 1500 });
  } catch {
    toast.error('Could not access the clipboard.');
  }
}
