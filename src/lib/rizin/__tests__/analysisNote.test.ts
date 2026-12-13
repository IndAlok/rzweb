import { expect, it } from 'vitest';
import { analysisNote } from '../analysisNote';

const quiet = { analyzed: { depth: 0, wanted: 2, runs: {} }, job: null, edited: false, stopped: false };
const aa = { at: 1, milliseconds: 60, functions: 1, references: 1370, coverage: 13 };
const failed = { status: 'failed', phase: 'failed' } as const;

it('says nothing while there is nothing to continue', () => {
  expect(analysisNote({ ...quiet, state: 'complete' })).toBeNull();
  expect(analysisNote({ ...quiet, state: 'new' })).toBeNull();
  expect(analysisNote({ ...quiet, state: 'complete', job: { status: 'idle', phase: 'idle', message: 'Analysis complete' } })).toBeNull();
});

it('keeps the reason of a failed or cancelled job', () => {
  const late = analysisNote({ ...quiet, state: 'partial', job: { ...failed, message: 'aaa failed: out of memory. The results of aa were kept.' } });
  expect(late?.text).toBe('aaa failed: out of memory. The results of aa were kept.');
  expect(analysisNote({ ...quiet, state: 'new', job: { ...failed, message: 'out of memory' } })?.text).toBe('Analysis failed. out of memory');
  const ended = 'Analysis ended unexpectedly during aaa.';
  expect(analysisNote({ ...quiet, state: 'partial', job: { ...failed, message: ended } })?.text).toBe(ended);
  expect(analysisNote({ ...quiet, state: 'partial', job: { status: 'idle', phase: 'cancelled', message: 'Analysis cancelled between stages' } })?.text)
    .toBe('Analysis cancelled between stages');
});

it('says that edits survive another run, but not in a file without results', () => {
  const edited = analysisNote({ ...quiet, state: 'partial', edited: true });
  expect(edited?.text).toContain('has been edited');
  expect(edited?.detail).toBe('What you named, marked or removed stays as it is.');
  expect(analysisNote({ ...quiet, state: 'partial' })?.text).not.toContain('has been edited');
  expect(analysisNote({ ...quiet, state: 'new', stopped: true })).toMatchObject({ detail: '' });
});

it('says which stage ran without all of its signatures', () => {
  const aaa = { ...aa, unread: true as const };
  expect(analysisNote({ ...quiet, state: 'partial', analyzed: { depth: 1, wanted: 2, runs: { aa, aaa } } })).toEqual({
    text: 'The analysis could not read all signatures.',
    detail: 'So far 1 function, 1,370 references, 13% of the code in functions. Still missing: names of library functions (aaa).',
  });
});

it('says that a project of an earlier engine goes on', () => {
  expect(analysisNote({ ...quiet, state: 'partial', analyzed: { depth: 0, wanted: 2, runs: { aa } } })).toEqual({
    text: 'This project was analyzed with an earlier engine or other settings.',
    detail: 'Everything it found is here. Continue the analysis to bring it up to date. What you named, marked or removed stays as it is.',
  });
});

it('tells what an unfinished analysis has and what it lacks', () => {
  const job = { status: 'idle', phase: 'cancelled', message: 'Analysis was stopped. The unfinished aaa was undone.' } as const;
  expect(analysisNote({ ...quiet, state: 'partial', job, analyzed: { depth: 1, wanted: 3, runs: { aa } } })).toEqual({
    text: job.message,
    detail: 'So far 1 function, 1,370 references, 13% of the code in functions. Still missing: functions that only calls lead to, '
      + 'references, names, variable types and classes (aaa), and functions that nothing leads to, found by their first instructions (aaaa).',
  });
  expect(analysisNote({ ...quiet, state: 'partial', analyzed: { depth: 2, wanted: 3, runs: {} } })?.detail)
    .toBe('Still missing: functions that nothing leads to, found by their first instructions (aaaa).');
});
