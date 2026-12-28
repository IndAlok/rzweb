import { expect, it } from 'vitest';
import { tables } from '@/lib/rizin/records';
import { recordGroups } from '../recordTypes';

it('lists every type of record once', () => {
  const listed = recordGroups.flatMap(([, types]) => types);
  expect([...listed].sort()).toEqual(Object.keys(tables).sort());
});
