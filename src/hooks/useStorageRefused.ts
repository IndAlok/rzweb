import { useEffect, useState } from 'react';
import { storageRefused } from '@/lib/rizin/contextList';

// true where the browser stores nothing for this site. files then stay in memory.
let known = false;
export function useStorageRefused() {
  const [refused, setRefused] = useState(known);
  useEffect(() => { void storageRefused().then(answer => setRefused(known = answer)); }, []);
  return refused;
}
