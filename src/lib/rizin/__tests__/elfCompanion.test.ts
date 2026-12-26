import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { matchElfCompanion, readElfDebugIdentity, splitNote } from '../../../../mcp/src/elfCompanion';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { containers } from './engine';

// a 64-bit x86 file with one section of this name.
function elf(name: string, content: string) {
  const bytes = new TextEncoder().encode(content + `\0.names\0${name}\0`);
  const data = new Uint8Array(64 + bytes.length + 3 * 64);
  const view = new DataView(data.buffer);
  const table = 64 + bytes.length;
  data.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]);
  data.set(bytes, 64);
  view.setUint16(18, 62, true);
  view.setBigUint64(40, BigInt(table), true);
  [64, 3, 2].forEach((value, i) => view.setUint16(58 + 2 * i, value, true));
  const at = content.length + 1;
  [[at + 7, 0, content.length + 1], [at, 0, bytes.length]].forEach(([nameIndex, start, size], i) => {
    const row = table + 64 * (i + 1);
    view.setUint32(row, nameIndex, true);
    view.setUint32(row + 4, 1, true);
    view.setBigUint64(row + 24, BigInt(64 + start), true);
    view.setBigUint64(row + 32, BigInt(size), true);
  });
  return data;
}

it('names the split debug files of a program and refuses to read one', () => {
  const program = FileBytes.of(elf('.debug_str', ['main.c', 'a.dwo', 'x', 'lib/b.dwo', 'a.dwo'].join('\0')));
  const note = (data: Uint8Array) => splitNote(FileBytes.of(data));
  const unread = 'Rizin does not read split debug files. Use a file with complete debug information.';
  expect(splitNote(program)).toBe('The names and types of this program are in a.dwo, lib/b.dwo. ' + unread);
  expect(note(elf('.debug_str', ['a', 'b', 'c', 'd', 'e'].join('.dwo\0') + '.dwo'))).toContain('in a.dwo, b.dwo, c.dwo and 2 more. ');
  expect(note(elf('.debug_str', 'main.c'))).toBeNull();
  expect(note(new Uint8Array(80))).toBeNull();
  for (const name of ['.debug_info.dwo', '.zdebug_info.dwo']) expect(() => matchElfCompanion(program, elf(name, 'x'))).toThrow(unread);
});

it.skipIf(!containers || !existsSync(resolve(containers, 'split.dwo')))('refuses a split debug file of a compiler', () => {
  const [program, split] = ['shapes-stripped', 'split.dwo'].map(name => Uint8Array.from(readFileSync(resolve(containers!, name))));
  expect(() => matchElfCompanion(FileBytes.of(program), split)).toThrow('does not read split debug files');
});

it('reads a program whose section names are not utf-8', () => {
  const data = elf('.debug_str?', 'a.dwo');
  data[data.indexOf(0x3f)] = 0xff;
  expect(readElfDebugIdentity(FileBytes.of(data))).toMatchObject({ debugLink: null, hasDebugInfo: false, strings: null });
});
