import { beforeEach, expect, it, vi } from 'vitest';
import { useScriptStore } from '@/stores/scriptStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { lineOfForm } from '../../../../mcp/src/startOptions';
import { draftOf, emptyDraft, readDraft } from '../rawMapping';
import { readLine, takeOptions } from '../startLine';

const now = { draft: emptyDraft, depth: 2 };

beforeEach(() => {
  vi.stubGlobal('window', { localStorage: { getItem: () => null, setItem: () => undefined } });
  useSettingsStore.setState({ startScript: '' });
  useScriptStore.setState({ scripts: [{ id: '1', name: 'names.rz', content: 'f here', updatedAt: 0 }] });
});

it('fills the form from a line and writes the same line from the form', () => {
  const line = '-w -AA -n -a arm -b 32 -E little -m 0x8000 -e bin.strings=false -M';
  const { draft, depth, writable, rest } = readLine(line, now);
  expect({ depth, writable, rest }).toEqual({ depth: 3, writable: true, rest: '-e bin.strings=false -M' });
  const { target } = readDraft(draft, 4096);
  expect(target).toMatchObject({ arch: 'arm', bits: 32, bigEndian: false, base: 0x8000 });
  expect(lineOfForm({ target, depth, writable, options: rest })).toBe(line);
});

it('keeps what a line cannot say, and takes the rest from the line alone', () => {
  const target = { arch: 'arm', bits: 32, bigEndian: false, cpu: 'cortex', base: 0x8000, entry: 0x8004 };
  const draft = draftOf(target);
  expect(readLine(lineOfForm({ target, depth: 1 }) + ' -M', { draft, target, depth: 1 })).toMatchObject({ draft, depth: 1, rest: '-M' });
  expect(readLine('-M', { draft, target, depth: 2 })).toMatchObject({ draft: emptyDraft, depth: 0, writable: false });
});

it('takes scripts from the saved ones and names one that is missing', () => {
  expect(takeOptions('-I names.rz -i names.rz -c afl -q')).toEqual({
    options: { line: '-I names.rz', before: [{ name: 'names.rz', text: 'f here' }] },
    starting: { scripts: [{ name: 'names.rz', text: 'f here' }], commands: ['afl'], silent: false, quiet: true },
  });
  expect(takeOptions('-I old.rz', [{ name: 'old.rz', text: 's 0' }]).options?.before).toEqual([{ name: 'old.rz', text: 's 0' }]);
  expect(() => takeOptions('-i none.rz')).toThrow('-i: No saved script is called none.rz.');
  expect(() => takeOptions('-i list.js')).toThrow('-i: list.js is JavaScript.');
  expect(() => readLine('-A other.exe', now)).toThrow('Leave other.exe out of the options.');
});

it('puts the start script first, once, and leaves it out with -N or when it is deleted', () => {
  const [names] = useScriptStore.getState().scripts;
  useScriptStore.setState({ scripts: [names, { id: '2', name: 'my start.rz', content: 'e asm.bytes=true', updatedAt: 0 }] });
  useSettingsStore.setState({ startScript: '2' });
  const start = { name: 'my start.rz', text: 'e asm.bytes=true' };
  expect(takeOptions('').options).toEqual({ line: "-I 'my start.rz'", before: [start] });
  expect(takeOptions('-M -I names.rz').options?.before).toEqual([start, { name: 'names.rz', text: 'f here' }]);
  expect(takeOptions("-I names.rz -I 'my start.rz'").options?.before?.map(({ name }) => name)).toEqual(['names.rz', 'my start.rz']);
  expect(takeOptions('-N').options).toBeUndefined();
  useScriptStore.setState({ scripts: [names] });
  expect(takeOptions('').options).toBeUndefined();
});
