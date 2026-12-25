import { useEffect, useState } from 'react';
import { storageRefused } from '@/lib/rizin/contextStore';

// true where the browser keeps nothing for this site. files open in memory there.
let known = false;
export function useStorageRefused() {
  const [refused, setRefused] = useState(known);
  useEffect(() => { void storageRefused().then(answer => setRefused(known = answer)); }, []);
  return refused;
}
