import { useEffect } from 'react';
import { plainText } from '@/lib/utils/format';

export function useWindowTitle(name?: string, temporary?: boolean) {
  useEffect(() => {
    if (!name) return;
    const usual = document.title;
    document.title = (temporary ? 'Private file' : plainText(name)) + ' - RzWeb';
    return () => { document.title = usual; };
  }, [name, temporary]);
}
