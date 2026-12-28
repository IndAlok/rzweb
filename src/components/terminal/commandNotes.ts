import type { TimedCommand } from '../../../mcp/src/command';
import { formatSize, plainText } from '@/lib/utils/format';

export const color = (code: string, text: string) => `\x1b[${code}m${text}\x1b[0m`;
const RED = '31';
const YELLOW = '33';
const CYAN = '36';

// the loader repeats these for every file with the property.
const repeated = (line: string) =>
  !line.startsWith('ERROR:') && /Neither hash nor gnu_hash exist|Cannot open directory/.test(line);

export const writtenText = (files: string[]) => `Wrote ${files.join(', ')}. The Explorer view has ${files.length === 1 ? 'it' : 'them'} for download.`;

export function commandNotes(report: TimedCommand): string[] {
  const notes: string[] = [];
  let shade = YELLOW;
  const log = report.stderr.replace(/\r/g, '').split('\n').filter(line => line.trim() && !repeated(line));
  // the error can add a hint to the logged line.
  const said = log.findIndex(line => /^ERROR: ./.test(line) && report.error?.startsWith(line.slice(7).trimEnd()));
  if (said >= 0) log[said] = 'ERROR: ' + report.error;
  if (report.error && !log.some(line => line.trimEnd().endsWith(report.error!.trimEnd()))) {
    notes.push(...report.error.split('\n').map(line => color(report.interrupted ? YELLOW : RED, plainText(line))));
  }
  if (report.truncated) notes.push(color(YELLOW, `The output is longer than ${formatSize(new TextEncoder().encode(report.output).length)}. This is its first part. Put > and a file name behind the command to keep all of it.`));
  if (report.invalidUtf8) notes.push(color(YELLOW, 'Output contains invalid UTF-8.'));
  for (const line of log) {
    if (line.startsWith('ERROR:')) shade = RED;
    else if (line.startsWith('WARNING:')) shade = YELLOW;
    notes.push(color(/^(Usage:|\|)/.test(line) ? CYAN : shade, line));
  }
  if (report.advice) notes.push(color(CYAN, plainText(report.advice)));
  if (report.written?.length) notes.push(plainText(writtenText(report.written)));
  return notes;
}

// a write command on a read-only file. if it ran, the engine's words count.
export const lockedNotes = (command: string, report: TimedCommand): string[] => [
  ...(report.stderr.trim() ? commandNotes({ ...report, error: undefined }) : []),
  color(YELLOW, `${plainText(command.length > 60 ? command.slice(0, 60) + '…' : command)} changes the file, which is open read-only.`),
  color(YELLOW, 'Enter unlocks editing and runs it. Esc leaves the file as it is.'),
];
