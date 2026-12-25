import { useEffect, useState } from 'react';
import { onlineServer } from '@/lib/server/client';

// the part of the address that opens a shared project. it holds the key, so it leaves the address at once.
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
