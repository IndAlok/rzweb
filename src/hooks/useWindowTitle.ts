import { useEffect } from 'react';
import { plainText } from '@/lib/utils/format';

// tells windows and tabs apart. the browser keeps titles in its history, so a private file stays unnamed.
export function useWindowTitle(name?: string, temporary?: boolean) {
  useEffect(() => {
    if (!name) return;
    const usual = document.title;
    document.title = (temporary ? 'Private file' : plainText(name)) + ' - RzWeb';
    return () => { document.title = usual; };
  }, [name, temporary]);
}
