import { useEffect, useState } from 'react';
import { onlineServer } from '@/lib/server/client';

// the hash holds the key, so it is removed from the address at once.
export function useShareLink() {
  const [hash, setHash] = useState<string | null>(null);
  useEffect(() => {
    const read = () => {
      if (!onlineServer() || !location.hash.startsWith('#share=')) return;
      setHash(location.hash);
      history.replaceState(history.state, '', location.pathname + location.search);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  return [hash, () => setHash(null)] as const;
}
