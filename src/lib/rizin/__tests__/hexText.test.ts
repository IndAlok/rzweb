import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Archive } from '../../../../mcp/src/containers/archive';
import type { Placement } from '../../../../mcp/src/containers/container';
import { finish, whole } from '../../../../mcp/src/containers/container';
import { isLayout, writeText, type TextLayout } from '../../../../mcp/src/containers/hexText';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { placedTarget } from '../../../../mcp/src/target';
import { draftOf, readDraft } from '../rawMapping';
import { native, parity, startSession, unless } from './engine';

let folder = '';
beforeAll(() => { folder = mkdtempSync(path.join(tmpdir(), 'rzweb-hex-')); });
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const latin = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));
const string = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');
const data = Uint8Array.from({ length: 700 }, (_, i) => i * 37 ^ i >> 3);
const digits = (bytes: ArrayLike<number>) => Array.from(bytes, (byte) => byte.toString(16).toUpperCase().padStart(2, '0'));

function read(text: string, name = 'board.hex') {
  const source = latin(text);
  const archive = Archive.open({ data: source, size: source.length, read: (at, target) => target.set(source.subarray(at, at + target.length)) }, name);
  if (!archive) return undefined;
  finish(archive.list());
  const place = archive.placement(0)!;
  return { format: archive.format.id, name: archive.row(0).name, notes: archive.notes, image: whole(archive.content(0).unpack()), place, layout: place.text! };
}
const write = (layout: TextLayout, before: Uint8Array, now = before) => string(whole(writeText(layout, FileBytes.of(before), FileBytes.of(now)), 1 << 26));

const intel = (records: [type: number, address: number, data: ArrayLike<number>][], { newline = '\r\n', lower = false } = {}) => records.map(([type, address, bytes]) => {
  const all = [bytes.length, address >> 8, address & 255, type, ...Array.from(bytes)];
  const line = ':' + digits([...all, -all.reduce((a, b) => a + b, 0) & 255]).join('');
  return (lower ? line.toLowerCase() : line) + newline;
}).join('');
const motorola = (records: [kind: number, address: number, data: ArrayLike<number>][]) => records.map(([kind, address, bytes]) => {
  const width = [2, 2, 3, 4, 2, 2, 3, 4, 3, 2][kind];
  const all = [bytes.length + width + 1, ...Array.from({ length: width }, (_, i) => address / 256 ** (width - 1 - i) & 255), ...Array.from(bytes)];
  return 'S' + kind + digits([...all, ~all.reduce((a, b) => a + b, 0) & 255]).join('') + '\n';
}).join('');
const ti = (parts: [address: number, data: Uint8Array][], end = '\r\n') => parts.map(([address, bytes]) => '@' + address.toString(16).toUpperCase() + '\r\n' +
  Array.from({ length: Math.ceil(bytes.length / 16) }, (_, i) => digits(bytes.subarray(i * 16, i * 16 + 16)).join(' ') + end).join('')).join('') + 'q\r\n';

const twoParts = intel([[4, 0, [8, 0]], [0, 0xfff0, data.slice(0, 16)], [4, 0, [8, 1]], [0, 0, data.slice(16, 48)], [4, 0, [0x20, 0]], [0, 0x100, data.slice(48, 61)], [5, 0, [8, 0, 0xff, 0xf1]], [1, 0, []]]);

describe('text that writes down memory', () => {
  const cases: [string, string, string, Partial<Placement>, Uint8Array][] = [
    ['intel hex with linear addresses', twoParts, 'ihex', { base: 0x0800fff0, entry: 0x0800fff1, regions: [{ offset: 0, address: 0x0800fff0, size: 48 }, { offset: 48, address: 0x20000100, size: 13 }] }, data.slice(0, 61)],
    ['intel hex with segments, lowercase', intel([[2, 0, [0x10, 0]], [0, 0x20, data.slice(0, 16)], [3, 0, [0x10, 0, 0, 0x24]], [1, 0, []]], { newline: '\n', lower: true }), 'ihex', { base: 0x10020, entry: 0x10024 }, data.slice(0, 16)],
    ['records out of order', motorola([[0, 0, latin('name')], [2, 0x20000, data.slice(16, 40)], [1, 0x100, data.slice(0, 16)], [5, 2, []], [8, 0x20000, []]]), 'srec',
      { base: 0x100, entry: 0x20000, regions: [{ offset: 0, address: 0x100, size: 16 }, { offset: 16, address: 0x20000, size: 24 }] }, data.slice(0, 40)],
    ['ti-txt', ti([[0xf000, data.slice(0, 40)], [0xfffe, data.slice(40, 42)]]), 'titxt', { base: 0xf000, regions: [{ offset: 0, address: 0xf000, size: 40 }, { offset: 40, address: 0xfffe, size: 2 }] }, data.slice(0, 42)],
    ['ti-txt with everything in one line', '@0200\n' + Array.from(data.slice(0, 256), (byte) => byte.toString(16).padStart(2, '0')).join(' ') + '\nq\n', 'titxt', { base: 0x200 }, data.slice(0, 256)],
    ['ti-txt with a space behind each byte', ti([[0x200, data.slice(0, 20)]], ' \r\n'), 'titxt', { base: 0x200 }, data.slice(0, 20)],
  ];
  it.each(cases)('%s', (_, text, format, place, bytes) => {
    const found = read(text)!;
    expect(found.format).toBe(format);
    expect(found.notes).toEqual([]);
    expect(string(found.image)).toBe(string(bytes));
    expect(found.place).toEqual({ entry: undefined, regions: undefined, ...place, text: found.layout });
    expect(write(found.layout, bytes)).toBe(text);
    expect(isLayout(JSON.parse(JSON.stringify(found.layout)), bytes.length)).toBe(true);
  });

  it('an edit changes the records that it touches and nothing else', () => {
    for (const [, text, , , bytes] of cases) {
      const { layout } = read(text)!;
      const edited = bytes.slice();
      edited[9] ^= 0x5a;
      edited[10] ^= 0xff;
      const lines = write(layout, bytes, edited).split('\n');
      expect(lines.filter((line, i) => line !== text.split('\n')[i])).toHaveLength(1);
      const again = read(lines.join('\n'))!;
      expect(string(again.image)).toBe(string(edited));
      expect(again.layout).toEqual(layout);
    }
  });

  it('odd lines, remarks and a missing newline stay as they are', () => {
    const lines = intel([[0, 0, data.slice(0, 16)], [0, 16, data.slice(16, 32)], [0, 32, data.slice(32, 48)], [1, 0, []]]).split('\r\n');
    const text = [lines[0], '; checked by hand', ' ' + lines[1].toLowerCase(), lines[2] + '  ', '', lines[3], 'more text'].join('\r\n');
    const { layout, image, notes } = read(text)!;
    expect(notes).toEqual(['There is more text behind the last record. It was not read.']);
    expect(write(layout, image)).toBe(text);
    const edited = image.slice();
    edited[20] = edited[40] = 0xab;
    const again = write(layout, image, edited);
    expect(string(read(again)!.image)).toBe(string(edited));
    expect(again.split('\r\n').map((line, i) => line === text.split('\r\n')[i])).toEqual([true, true, false, false, true, true, true]);
  });

  it('an address that is written twice holds the later bytes', () => {
    const text = intel([[0, 0, data.slice(0, 16)], [0, 8, data.slice(100, 116)], [1, 0, []]]);
    const { image, layout, notes } = read(text)!;
    expect(string(image)).toBe(string(data.slice(0, 8)) + string(data.slice(100, 116)));
    expect(notes[0]).toMatch(/more than once/);
    expect(write(layout, image)).toBe(text);
  });

  it('a damaged file says which line is wrong', () => {
    const wrong = (change: (lines: string[]) => void) => {
      const lines = twoParts.split('\r\n');
      change(lines);
      return () => read(lines.join('\r\n'));
    };
    expect(wrong((lines) => { lines[3] = lines[3].replace(/..$/, '00'); })).toThrow('Line 4 can\'t be read. Its checksum is wrong.');
    expect(wrong((lines) => { lines[3] = lines[3].slice(0, -4); })).toThrow('Line 4 can\'t be read. It is longer or shorter than it says.');
    expect(wrong((lines) => { lines[2] = 'hello'; })).toThrow('Line 3 can\'t be read. It is no record.');
    expect(read(twoParts.split('\r\n').slice(0, 4).join('\r\n'))!.notes[0]).toMatch(/may be cut off/);
    expect(read('@home\nq\n')).toBeUndefined();
    expect(read(':-)\n')).toBeUndefined();
  });

  it('a layout of somebody else is checked', () => {
    const { layout } = read(twoParts)!;
    const invalid: ((value: any) => void)[] = [
      (value) => { value.form = 'exe'; }, (value) => { value.end = 5; }, (value) => { value.items = {}; }, (value) => { value.items.push([1, 2]); }, (value) => { value.items.push([0, 0, 16, 1]); },
      (value) => { value.items[1] = [0x08000000, 0x0800fff0, 16, -1]; }, (value) => { value.items[1] = [0x08000000, 0x0800fff0, 16, 1e9]; }, (value) => { value.items[1] = [0x0800fff0, 'text']; },
    ];
    for (const change of invalid) {
      const copy = JSON.parse(JSON.stringify(layout));
      change(copy);
      expect(isLayout(copy, 61)).toBe(false);
    }
    expect(isLayout(layout, 62)).toBe(false);
  });

  it('the form for opening the file is filled in, and only the processor is asked for', () => {
    const { place, image } = read(twoParts)!;
    const draft = draftOf(place);
    expect(() => readDraft(draft, image.length)).toThrow('Choose a processor.');
    expect(readDraft({ ...draft, arch: 'arm', bits: 16 }, image.length).target).toEqual({ ...placedTarget({ arch: 'arm', bits: 16, bigEndian: false }, place), entry: 0x0800fff1 });
  });
});

const has = !spawnSync('objcopy', ['--version'], { stdio: 'ignore' }).error;
unless(!has && 'objcopy is not installed', parity)('bytes and addresses are the ones that native sees, also after an edit', async ({ onTestFinished }) => {
  const flat = path.join(folder, 'flat');
  writeFileSync(flat, data);
  const session = await startSession();
  onTestFinished(() => session.close());
  const nativeBytes = (file: string, scheme: string, address: number, size: number) => execFileSync(native!, [
    '-N', '-qq', '-e', 'scr.color=0', '-c', `p8 ${size} @ ${address}`, scheme + '://' + file,
  ], { encoding: 'utf8', timeout: 60_000 }).trim();
  for (const [kind, scheme, more] of [['ihex', 'ihex', []], ['srec', 'srec', []], ['srec', 'srec', ['--srec-forceS3', '--srec-len=33']]] as const) {
    const file = path.join(folder, 'board.' + kind);
    execFileSync('objcopy', ['-I', 'binary', '-O', kind, '--change-addresses', '0x0800fff0', ...more, flat, file]);
    const text = readFileSync(file, 'latin1');
    const { place, image, layout } = read(text, file)!;
    expect(string(image)).toBe(string(data));
    expect(place.base).toBe(0x0800fff0);
    expect(write(layout, image)).toBe(text);

    const target = placedTarget({ arch: 'arm', bits: 16, bigEndian: false }, place);
    await session.open({ name: 'board', data: image, target }, { deferAnalysis: true, enableCache: false });
    expect((await session.executeCommand(`p8 ${data.length} @ ${place.base}`)).trim()).toBe(nativeBytes(file, scheme, place.base, data.length));

    const edited = image.slice();
    edited[300] ^= 1;
    writeFileSync(file, write(layout, image, edited), 'latin1');
    expect(nativeBytes(file, scheme, place.base, data.length)).toBe(Buffer.from(edited).toString('hex'));
  }
});
