import { expect, it } from 'vitest';
import { commandNotes } from '../commandNotes';

const notes = (stderr: string, error?: string) => commandNotes({
  output: '', stderr, error, status: error ? 'error' : 'ok', outputBytes: 0, truncated: false, invalidUtf8: false, durationMs: 0,
});
const red = (text: string) => `\x1b[31m${text}\x1b[0m`;
const yellow = (text: string) => `\x1b[33m${text}\x1b[0m`;

it('shows warnings in yellow and errors in red, with the lines that continue them', () => {
  expect(notes([
    '\r\rWARNING: The string encoding for the search is set to "guess".',
    'The search will consume vastly more resources.',
    '',
    'ERROR: core: Invalid address (zzz)',
    'try another one',
    '\rWARNING: |in| < search.str.min_length so some search hits may be hidden.',
  ].join('\n'))).toEqual([
    yellow('WARNING: The string encoding for the search is set to "guess".'),
    yellow('The search will consume vastly more resources.'),
    red('ERROR: core: Invalid address (zzz)'),
    red('try another one'),
    yellow('WARNING: |in| < search.str.min_length so some search hits may be hidden.'),
  ]);
});

it('prints an error once when the log already has it', () => {
  expect(notes("ERROR: Command 'x' does not exist.", "Command 'x' does not exist.")).toEqual([
    red("ERROR: Command 'x' does not exist."),
  ]);
  expect(notes('WARNING: something else', 'Command failed')).toEqual([
    red('Command failed'), yellow('WARNING: something else'),
  ]);
});

it('hides what the loader repeats for every file, but never an error', () => {
  expect(notes([
    'WARNING: Neither hash nor gnu_hash exist. Falling back to heuristics',
    'INFO: Cannot open directory /usr/share/plugins',
    "ERROR: Cannot open directory '/work/missing'",
  ].join('\n'))).toEqual([red("ERROR: Cannot open directory '/work/missing'")]);
});

it('says when the output is cut or damaged', () => {
  const text = commandNotes({
    output: 'é'.repeat(1024), stderr: '', status: 'ok', outputBytes: 5000, truncated: true, invalidUtf8: true, durationMs: 0,
  }).join('\n');
  expect(text).toMatch(/longer than 2(\.0)? KiB.*first part.*keep all of it/);
  expect(text).toMatch(/invalid UTF-8/);
});
