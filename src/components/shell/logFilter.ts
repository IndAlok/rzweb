import type { LoggedRequest } from '@/lib/rizin/engineLog';

const SLOW = 100;
export const logFilters = { all: 'All', slow: `Slower than ${SLOW} ms`, failed: 'Failed' };
export type LogFilter = keyof typeof logFilters;

// the last request first.
export function filterLog(requests: readonly LoggedRequest[], filter: LogFilter, text: string) {
  const wanted = text.trim().toLowerCase();
  return requests.filter(({ ms, failed, commands }) =>
    (filter === 'all' || (filter === 'slow' ? ms > SLOW : failed)) && (!wanted || commands.some(({ command }) => command.toLowerCase().includes(wanted)))).reverse();
}
