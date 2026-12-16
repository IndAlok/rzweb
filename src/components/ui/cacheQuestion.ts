import type { CacheStats } from '@/lib/rizin';
import { formatSize, plainText } from '@/lib/utils/format';

const LISTED = 10;

function shortName(name: string) {
  const text = plainText(name);
  return text.length > 60 ? text.slice(0, 59) + '…' : text;
}

export function cacheQuestion(entries: CacheStats['entries'], projectFiles: ReadonlySet<string>) {
  const only = entries.filter(({ hash, hasProject }) => hasProject && !projectFiles.has(hash));
  const single = entries.length === 1;
  const title = 'Delete ' + (single ? `the cached analysis of “${shortName(entries[0].fileName)}”` : `all ${entries.length} cached analyses`) + '?';
  if (!only.length) return { title, text: 'This cannot be undone.' };
  const it = only.length === 1 ? 'it' : 'them';
  const warning = single ? 'It belongs to no saved project, so this can be the only copy.' :
    [`${only.length} of them ${only.length === 1 ? 'belongs to no saved project, so this can be the only copy:'
      : 'belong to no saved project, so these can be the only copies:'}`,
      ...only.slice(0, LISTED).map(({ fileName, fileSize }) => `${shortName(fileName)} (${formatSize(fileSize)})`),
      ...(only.length > LISTED ? [`and ${only.length - LISTED} more`] : [])].join('\n');
  return { title, text: ['This cannot be undone.', warning, `To keep ${it}, cancel and recover ${it} under Project storage on the home page.`].join('\n\n') };
}
