import { bytePattern, decodeText, textEncodings, type TextEncoding } from '../fileSearch';
import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import { unzipSync } from 'fflate';
import { EditHistory } from '../../../../mcp/src/editHistory';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { compareImages, everyChange } from '../changes';
import { parsePattern, PAGE_HITS, scanBytes as scanFile } from '../fileSearch';
import {
  createContext,
  deleteContext,
  forkContext,
  listContexts,
  getContext,
  saveMarks,
  toggleBookmark,
  updateContext,
} from '../contextStore';
import { parseTags, filterProjects, exportLibrary } from '../library';
import { readProject } from '../projectBundle';
import { createTemporarySession } from '../../../stores/sessionStore';
import { createTemporaryScript } from '../../../stores/scriptStore';
import { fileLinks } from '../../../../mcp/src/fileLinks';
import type { OpenFile } from '../../../../mcp/src/mappedPage';
import { locationPath } from '../../../../mcp/src/locationPath';
import { addressValue, type Address } from '../analysisModel';
import { neighbour, noTrail, parseLocation, splitTypes, stay, visit, type Place } from '../navigation';
import { graphComponents, indexGraph, shortestPath } from '../graphIndex';
import { parseNativeJson } from '../../../../mcp/src/nativeJson';
import { searchRecords } from '../../../../mcp/src/workspaceSearch';
import { fixture, parity, reference, startSession, withEngine } from './engine';

const file = (...values: number[]) => FileBytes.of(Uint8Array.from(values));
const unzip = async (zip: Blob) => unzipSync(new Uint8Array(await zip.arrayBuffer()));
const scanBytes = (data: Uint8Array, ...rest: Parameters<typeof scanFile> extends [unknown, ...infer Rest] ? Rest : never) =>
  scanFile(FileBytes.of(data), ...rest);

it('preserves overlapping edits across failures, clears redo on a branch and respects the budget', () => {
  const history = new EditHistory(8);
  const a = Uint8Array.of(1, 2, 3);
  const b = Uint8Array.of(4, 5, 3);
  const c = Uint8Array.of(4, 6, 7);
  history.record(FileBytes.of(a), FileBytes.of(b));
  history.record(FileBytes.of(b), FileBytes.of(c));
  const image = c.slice();
  const write = (offset: number, bytes: Uint8Array) => image.set(bytes, offset);
  expect(() =>
    history.apply('undo', () => {
      throw Error('failed');
    }),
  ).toThrow('failed');
  expect(history.apply('undo', write)).toBe(1);
  expect(image).toEqual(b);
  history.apply('undo', write);
  expect(image).toEqual(a);
  history.apply('redo', write);
  expect(image).toEqual(b);
  history.record(FileBytes.of(b), FileBytes.of(a));
  expect(history.state.redo).toBe(false);
  history.record(file(0, 0, 0, 0, 0), file(1, 1, 1, 1, 1));
  expect(history.state.undo).toBe(false);
});

it('counts all changes while limiting previews, including at both boundaries', async () => {
  const diff = await compareImages(file(1, 2, 3), file(0, 2, 4, 5), { limit: 1 });
  expect(diff).toEqual({
    changed: 3,
    count: 2,
    truncated: true,
    ranges: [{ offset: 0, length: 1, before: '01', after: '00' }],
  });
});

it('scans overlapping, masked and aligned patterns with an exclusive upper bound', async () => {
  const data = Uint8Array.of(65, 65, 65, 65, 65);
  expect((await scanBytes(data, Uint8Array.of(97, 97), true)).matches).toEqual([0, 1, 2, 3]);
  const pattern = parsePattern('4? ?1')!;
  expect(
    (await scanBytes(data, pattern.needle, false, { mask: pattern.mask, reverse: true, alignment: 2 }))
      .matches,
  ).toEqual([2, 0]);
  expect(
    (await scanBytes(data, pattern.needle, false, { mask: pattern.mask, start: 1, end: 4 })).matches,
  ).toEqual([1, 2]);
  expect(parsePattern('４？ ?1')).toEqual(pattern);
  expect(parsePattern('aa?')).toBeNull();
  expect(parsePattern('gg')).toBeNull();
  await expect(scanBytes(data, data, false, { alignment: 0 })).rejects.toThrow();
});

it('paginates without losing counts and stops scanning on cancellation', async () => {
  const data = new Uint8Array(PAGE_HITS + 2);
  expect(await scanBytes(data, Uint8Array.of(0), false, { page: 1 })).toEqual({
    count: data.length,
    matches: [PAGE_HITS, PAGE_HITS + 1],
  });
  expect((await scanBytes(data, Uint8Array.of(0), false, { pages: 2 })).matches).toHaveLength(data.length);
  const told = vi.fn();
  await expect(scanBytes(new Uint8Array(600000), Uint8Array.of(0), false, {}, () => true, told)).rejects.toThrow(
    'cancelled',
  );
  expect(told).not.toHaveBeenCalled();
});

it('says how far it is, from either end', async () => {
  const data = new Uint8Array(300_000);
  for (const reverse of [false, true]) {
    const steps: number[] = [];
    await scanBytes(data, Uint8Array.of(1), false, { reverse }, undefined, done => { steps.push(done); });
    expect(steps.length).toBeGreaterThan(3);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(steps.every(done => done >= 0 && done <= data.length)).toBe(true);
  }
});

it('finds what lies across two parts of a long file', async () => {
  const data = new Uint8Array(3 * 2 ** 20 + 5);
  const needle = Uint8Array.from({ length: 40 }, (_, i) => i + 1);
  // the parts of a search from the end lie elsewhere.
  const places = [2 ** 20 - 7, 2 ** 20 + 5 - 7 + 2 ** 20];
  for (const at of places) data.set(needle, at);
  for (const reverse of [false, true])
    expect(await scanBytes(data, needle, false, { reverse })).toEqual({ matches: reverse ? [...places].reverse() : places, count: 2 });
});

it('finds what a plain comparison finds, and repeated data costs no more', async () => {
  let seed = 7;
  const random = (limit: number) => (seed = Math.imul(seed, 1103515245) + 12345 >>> 1, (seed >>> 8) % limit);
  const bytes = (length: number, of: () => number) => Uint8Array.from({ length }, of);
  for (let round = 0; round < 3000; round++) {
    const kinds = [2, 3, 256][random(3)];
    const byte = () => (kinds === 256 ? 0 : 88) + random(kinds);
    const data = bytes(random(120), byte);
    const from = random(data.length + 1);
    const needle = bytes(1 + random(70), byte).map((value, i) => (random(20) ? data[from + i] ?? value : value));
    const mask = random(3) ? undefined : bytes(needle.length, () => [255, 240, 15, 0][random(4)]);
    const start = random(data.length + 1);
    const options = { mask, start, end: start + random(data.length - start + 1), alignment: 1 + random(4), reverse: !random(2) };
    const fold = !random(2);
    const lower = (value: number) => (fold && value >= 65 && value <= 90 ? value + 32 : value);
    const expected = [...data.keys()].filter(at => at >= options.start && at + needle.length <= options.end && at % options.alignment === 0
      && needle.every((value, i) => ((lower(value) ^ lower(data[at + i])) & (mask?.[i] ?? 255)) === 0));
    const found = await scanBytes(data, needle, fold, options);
    expect(found).toEqual({ matches: options.reverse ? expected.reverse() : expected, count: expected.length });
  }
  const blank = new Uint8Array(1 << 20).fill(255);
  const started = performance.now();
  expect((await scanBytes(blank, blank.slice(0, 256), false)).count).toBe(blank.length - 255);
  let asked = 0;
  await expect(scanBytes(blank, blank.slice(0, 4096), false, {}, () => ++asked === 2)).rejects.toThrow('cancelled');
  expect(performance.now() - started).toBeLessThan(5000);
});

it('tells how much of a file a search has gone through', async () => {
  const size = 2.5 * 2 ** 20;
  for (const reverse of [false, true]) {
    const told: number[][] = [];
    await scanBytes(new Uint8Array(size + 9), Uint8Array.of(1), false, { start: 4, end: size + 4, reverse }, undefined,
      (done, all) => { told.push([done, all]); });
    expect(told).toEqual(expect.arrayContaining([[2 ** 20, size], [2 ** 21, size]]));
    expect(told.every(([done, all], i) => all === size && done < size && (!i || done > told[i - 1][0]))).toBe(true);
  }
});

it('gives up between the rows of a long list', () => {
  const rows = JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ string: 'text ' + i, vaddr: i, paddr: i })));
  const search = { domain: 'strings', query: 'text 499' } as const;
  expect(searchRecords(() => rows, search).total).toBe(11);
  const labels = searchRecords(() => rows, search).hits.map(hit => hit.label);
  expect(searchRecords(() => rows, { ...search, pageSize: 2, page: 1, pages: 3 }).hits.map(hit => hit.label)).toEqual(labels.slice(2, 8));
  expect(() => searchRecords(() => rows, search, { cancelled: () => true })).toThrow('cancelled');
});

it('isolates temporary command and script storage', () => {
  const a = createTemporarySession();
  a.getState().addToHistory('first');
  expect(createTemporarySession().getState().commandHistory).toEqual([]);
  const scripts = createTemporaryScript();
  scripts.getState().upsertScript('private.rz', 'i');
  expect(
    createTemporaryScript()
      .getState()
      .scripts.some((s) => s.name === 'private.rz'),
  ).toBe(false);
});

it('exports matching heads with current bytes and separate archive paths', async () => {
  const data = Uint8Array.of(4, 5);
  const image = Uint8Array.of(6, 7);
  const params = { name: '../same.bin', data, image: FileBytes.of(image), rzdb: Uint8Array.of(1), achievedDepth: 1 };
  const a = await createContext(params);
  const b = await createContext(params);
  await Promise.all([toggleBookmark(a.id, 0, 'header'), toggleBookmark(a.id, 32, 'table')]);
  expect((await getContext(a.id))?.bookmarks).toHaveLength(2);
  expect(await toggleBookmark(a.id, 0, null)).toEqual([{ address: 32, name: 'table' }]);
  await toggleBookmark(a.id, '18446603336221200385', 'high');
  await toggleBookmark(a.id, '0xffff800000001000', 'adjacent');
  await toggleBookmark(a.id, '0xffff800000001001', null);
  expect((await getContext(a.id))?.bookmarks).toEqual([
    { address: 32, name: 'table' },
    { address: '0xffff800000001000', name: 'adjacent' },
  ]);
  await expect(toggleBookmark(a.id, 2 ** 53, 'rounded')).rejects.toThrow('Invalid bookmark');
  expect((await getContext(b.id))?.bookmarks).toBeUndefined();
  const tags = parseTags(' alpha, beta,alpha,  ');
  expect(tags).toEqual(['alpha', 'beta']);
  await updateContext(a.id, { tags, pinned: true });
  const updated = (await getContext(a.id))!;
  expect(filterProjects([b, updated], 'same ALPHA', false)).toEqual([updated]);
  expect(filterProjects([b, updated], '', false)[0].id).toBe(a.id);
  expect(filterProjects([{ ...updated, archived: true }], '', false)).toHaveLength(0);
  const files = await unzip((await exportLibrary([updated, b])).data);
  const projects = JSON.parse(new TextDecoder().decode(files['projects.json']));
  expect(projects[0].path).not.toContain('/');
  expect(projects[0].path).not.toEqual(projects[1].path);
  expect((await readProject(files[projects[0].path]))?.binary).toEqual(image);
});

it('keeps the notes that another tab wrote in the meantime', async () => {
  const project = await createContext({ name: 'noted', data: Uint8Array.of(11) });
  await saveMarks(project.id, { notes: { text: 'one', seen: '' } });
  await expect(saveMarks(project.id, { notes: { text: 'two', seen: '' } })).rejects.toThrow('changed in another tab');
  expect((await getContext(project.id))?.notes).toBe('one');
  await saveMarks(project.id, { notes: { text: '', seen: 'one' } });
  await saveMarks(project.id, { notes: { text: 'two', seen: '' } });
  await deleteContext(project.id);
  await expect(saveMarks(project.id, { notes: { text: 'late', seen: 'two' } })).rejects.toThrow('no longer exists');
});

it('keeps bounded per-tab history and branches from a previous location', () => {
  const at = (address: Address, change: Partial<Place> = {}): Place =>
    ({ view: 'disasm', address, listing: { address, linear: false }, offset: 0, filter: '', ...change });
  let trail = noTrail;
  for (let i = 0; i < 130; i++) trail = visit(trail, at(i));
  expect(trail.places).toHaveLength(128);
  expect(trail.places[0].address).toBe(2);
  expect(visit(trail, at(129))).toBe(trail);
  expect(visit({ ...trail, index: 1 }, at(0)).places.map(({ address }) => address)).toEqual([2, 3, 0]);

  // each of these shows something else at the same address.
  const main = at(0x1000);
  const others = [
    { ...main, view: 'hex' as const, offset: 0x10 }, { ...main, view: 'hex' as const, offset: 0x11 },
    { ...main, view: 'flags' as const }, { ...main, view: 'flags' as const, filter: 'sym' },
    { ...main, listing: { address: 0x1000, linear: true } },
  ];
  const path = others.reduce(visit, visit(noTrail, main));
  expect(path.places).toEqual([main, ...others]);
  expect(visit(path, { ...others[4], listing: { address: 0x1000 } })).toBe(path);
  expect(visit(visit(noTrail, main), { ...main, offset: 5 }).places).toHaveLength(1);
  expect(visit(visit(noTrail, at('18446603336221200385')), at('0xffff800000001001', { listing: { address: 0 } })).places).toHaveLength(1);

  // keys moved on from the entry, so going back finds what was on screen.
  const moved = stay(visit(visit(noTrail, main), others[0]), { ...others[0], offset: 0x40 });
  expect(moved.places).toEqual([main, { ...others[0], offset: 0x40 }]);
  expect(moved.index).toBe(1);
  expect(stay(noTrail, main)).toEqual({ places: [main], index: 0 });
  // an entry that shows the same is no step.
  const again = stay(visit(visit(visit(noTrail, at(1)), at(2)), at(3)), at(2));
  expect([neighbour(again, -1), neighbour(again, 1)]).toEqual([0, null]);

  expect(parseLocation(' 0xff ')).toBe(255);
  expect(parseLocation('010')).toBe(10);
  for (const input of ['', '-1', '1e3', '0x20000000000000', 'ff']) expect(parseLocation(input)).toBeNull();
});

it('finds directed shortest paths with cycles, dangling edges and isolated nodes', () => {
  const rows = indexGraph(
    ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, label: id })),
    ['aa', 'az', 'ab', 'bc', 'cd', 'ac', 'ca', 'ab'].map(([source, target]) => ({ source, target })),
  );
  const groups = graphComponents(rows);
  expect(groups.sizes).toEqual([4, 1]);
  expect(groups.membership.has('z')).toBe(false);
  expect(groups.membership.get('d')).toBe(groups.membership.get('a'));
  expect(rows.get('b')?.incoming).toHaveLength(2);
  expect(shortestPath(rows, 'a', 'd').map((n) => n.id)).toEqual(['a', 'c', 'd']);
  expect(shortestPath(rows, 'd', 'a')).toEqual([]);
  expect(shortestPath(rows, 'a', 'z')).toEqual([]);
  expect(shortestPath(rows, 'e', 'e')).toHaveLength(1);
});

it('finds an older project among thirty and reopens its exported fork after deletion', async () => {
  const data = Uint8Array.of(8, 9);
  const rzdb = Uint8Array.of(10);
  const source = await createContext({ name: 'series-0', data, rzdb });
  await updateContext(source.id, { tags: ['old'], pinned: true });
  await toggleBookmark(source.id, 1, 'start');
  await saveMarks(source.id, { notes: { text: 'packed with upx', seen: '' } });
  for (let i = 1; i < 30; i++) await createContext({ name: 'series-' + i, data });
  const list = await listContexts();
  expect(filterProjects(list, 'series-', false)).toHaveLength(30);
  expect(filterProjects(list, 'series- old', false).map((p) => p.id)).toEqual([source.id]);
  const fork = (await forkContext(source.id))!;
  expect(fork.pinned).toBeFalsy();
  expect(fork.tags).toEqual(['old']);
  expect(fork.notes).toBe('packed with upx');
  expect(fork.bookmarks).toEqual([{ address: 1, name: 'start' }]);
  const { data: archive } = await exportLibrary([fork]);
  await deleteContext(source.id);
  await deleteContext(fork.id);
  const files = await unzip(archive);
  const [entry] = JSON.parse(new TextDecoder().decode(files['projects.json']));
  const bundle = (await readProject(files[entry.path]))!;
  expect(bundle.binary).toEqual(data);
  expect(bundle.rzdb).toEqual(rzdb);
  const reopened = await createContext({ name: bundle.name, data: bundle.binary!, rzdb: bundle.rzdb });
  expect(reopened.currentRevisionId).toBeTruthy();
});

it('paginates byte ranges without losing counts or inventing bytes beyond the file', async () => {
  const diff = await compareImages(file(1, 2, 3, 4), file(0, 2), { limit: 1, skip: 1 });
  expect(diff.changed).toBe(3);
  expect(diff.count).toBe(2);
  expect(diff.ranges).toEqual([{ offset: 2, length: 2, before: '03 04', after: '' }]);
  await expect(compareImages(file(), file(), { skip: -1 })).rejects.toThrow('page');
});

it('exports every changed byte, so that the export turns one file into the other', async () => {
  const before = Uint8Array.from({ length: 0x4000 }, (_, i) => i & 0xff);
  const after = Uint8Array.from({ length: 0x3ff0 }, (_, i) => before[i] ^ Number(i % 16 === 3 || (i >= 0x100 && i < 0x128)));
  const { count, changed, ranges, truncated } = await everyChange(FileBytes.of(before), FileBytes.of(after));
  expect({ count, changed, truncated }).toEqual({ count: ranges.length, changed: 1023 - 3 + 40 + 16, truncated: false });
  expect(ranges.length).toBeGreaterThan(1000);
  expect(ranges[16]).toMatchObject({ offset: 0x100, length: 40 });
  const applied = before.slice(0, after.length);
  for (const { offset, after: bytes } of ranges) applied.set(bytes.split(' ').filter(Boolean).map(byte => parseInt(byte, 16)), offset);
  expect(applied).toEqual(after);
  const large = 6 << 20;
  await expect(everyChange(FileBytes.of(new Uint8Array(large)), FileBytes.of(new Uint8Array(large).fill(1)))).rejects.toThrow(`${large} bytes in 1 ranges differ. That is too much for one export`);
});

it('maps physical and virtual positions only where the file is read', () => {
  const map = { delta: 16, from: 4096, to: 4128, fd: 3, name: 'fmap.LOAD0' };
  const filled = { ...map, delta: 0, from: 4128, to: 4160, fd: 4, name: 'mmap.LOAD0' };
  const { addressesOf, offsetOf } = fileLinks([map, filled], [], 60);
  expect(addressesOf(16)).toEqual(['0x1000']);
  expect(addressesOf(48)).toEqual([]);
  expect(offsetOf(4100)).toBe(20);
  expect(offsetOf(4128)).toBeNull();
  expect(fileLinks([map], [], 16).offsetOf(4096)).toBeNull();
  expect(fileLinks([map], [], 20).offsetOf(4099)).toBe(19);
  expect(fileLinks([map], [], 20).offsetOf(4100)).toBeNull();
  expect(fileLinks([map, { ...map, from: 8192, to: 8224 }], [], 60).addressesOf(16)).toEqual(['0x1000', '0x2000']);
});

it('finds the byte of an address of any width exactly', () => {
  const at = (from: bigint, size: number, delta: number) => ({ delta, from: String(from), to: String(from + BigInt(size)), fd: 3, name: 'fmap.a' });
  const edge = BigInt(Number.MAX_SAFE_INTEGER);
  const starts = [0x1000n, edge - 64n, 0xffffffff81000000n, 0xffffffffffff0000n];
  const { offsetOf } = fileLinks(starts.map((from, i) => at(from, 128, 0x100 * (i + 1))), [], 0x1000);
  for (const [i, from] of starts.entries()) {
    for (const by of [-4097n, -1n, 0n, 1n, 63n, 64n, 65n, 127n, 128n, 4096n]) {
      const place = from + by;
      const expected = by >= 0n && by < 128n ? 0x100 * (i + 1) + Number(by) : null;
      expect(offsetOf('0x' + place.toString(16)), from + '+' + by).toBe(expected);
      expect(offsetOf(String(place))).toBe(expected);
      if (place <= edge) expect(offsetOf(Number(place))).toBe(expected);
    }
  }
  for (const wrong of [-1, 1.5, 2 ** 60, NaN, '', 'main', '0x', '-0x1000', ' 4096', '0x10000000000001000']) expect(offsetOf(wrong)).toBeNull();
});

it('checks the changing end of a file on both sides of saved edit history', () => {
  const history = new EditHistory(6);
  const a = file(1, 2);
  const b = file(1, 2, 3, 4);
  const c = file(1);
  history.record(a, b);
  history.record(b, c);
  const restored = new EditHistory(6);
  restored.restore(history.snapshot(), c);
  restored.apply('undo', (offset, bytes, removed) => {
    expect([offset, ...bytes, removed]).toEqual([1, 2, 3, 4, 0]);
  });
  const middle = restored.snapshot()!;
  const next = new EditHistory(6);
  next.restore(middle, b);
  expect(next.state).toEqual({ undo: true, redo: true });
  expect(() => next.restore(middle, file(1, 2, 3, 4, 5))).toThrow('Invalid');
  expect(() => next.restore(middle, file(1, 8, 3, 4))).toThrow('Invalid');
  expect(() => next.restore({ ...middle, edits: [{ offset: 99999999, before: a.whole(), after: b.whole() }] }, a)).toThrow(
    'Invalid',
  );
});

it('round trips adjacent wide locations without duplicate history or sentinel visits', () => {
  const at = (address: Address | null): Place => ({ view: 'disasm', address: address!, listing: { address: 0 }, offset: 0, filter: '' });
  const first = visit(noTrail, at(addressValue('0xffff800000001000')));
  expect(visit(first, at('0xffff800000001000'))).toBe(first);
  // the last address means that there is none, so no jump leads there.
  expect(addressValue('0xffffffffffffffff')).toBeNull();
  const second = visit(first, at(addressValue('0xffff800000001001')));
  expect(second.places.map(({ address }) => address)).toEqual(['18446603336221200384', '18446603336221200385']);
  expect(visit({ ...second, index: 0 }, at(0)).places.map(({ address }) => address)).toEqual(['18446603336221200384', 0]);
});

it('folds ASCII text without equating distinct non-ASCII UTF-16 and UTF-32 units', async () => {
  const encode = (text: string, encoding: TextEncoding) =>
    bytePattern({ text, kind: 'string', encoding, caseInsensitive: true })!;
  for (const [encoding, unit] of [['utf16le', 2], ['utf16be', 2], ['utf32le', 4], ['utf32be', 4]] as const) {
    const data = encode('šŁaA', encoding).needle;
    const wide = encode('Ł', encoding);
    expect(await scanBytes(data, wide.needle, true, { encoding: wide.encoding })).toEqual({ matches: [unit], count: 1 });
    const ascii = encode('A', encoding);
    expect(await scanBytes(data, ascii.needle, true, { encoding: ascii.encoding, reverse: true })).toEqual({ matches: [3 * unit, 2 * unit], count: 2 });
  }
  expect(bytePattern({ text: '9e100', kind: 'float', floatWidth: 32 })).toBeNull();
});

it('finds characters above U+FFFF as UTF-32 in both byte orders at an odd offset', async () => {
  for (const encoding of ['utf32le', 'utf32be'] as const) {
    const { needle } = bytePattern({ text: 'a\u{1f600}B', kind: 'string', encoding })!;
    const view = new DataView(needle.buffer);
    expect([0, 4, 8].map(at => view.getUint32(at, encoding === 'utf32le'))).toEqual([0x61, 0x1f600, 0x42]);
    const data = new Uint8Array(40);
    data.set(needle, 5);
    expect(await scanBytes(data, needle, false, { encoding })).toEqual({ matches: [5], count: 1 });
    const folded = bytePattern({ text: 'A\u{1f600}b', kind: 'string', encoding })!;
    expect(await scanBytes(data, folded.needle, true, { encoding })).toEqual({ matches: [5], count: 1 });
    expect(await scanBytes(data, folded.needle, false, { encoding })).toEqual({ matches: [], count: 0 });
  }
});

it('decodes bytes as text only when all of them fit the encoding', () => {
  for (const encoding of Object.keys(textEncodings) as TextEncoding[]) {
    const text = encoding === 'ascii' ? 'plain\n' : '\ufeffgr\u00fc\u00dfe \u{1f600}';
    expect(decodeText(bytePattern({ text, kind: 'string', encoding })!.needle, encoding), encoding).toBe(text);
  }
  const broken: [TextEncoding, number[]][] = [['ascii', [0x80]], ['utf8', [0xc3]], ['utf16le', [0x41]], ['utf16le', [0, 0xd8]],
    ['utf16be', [0xdc, 0]], ['utf32le', [0, 0, 0x11, 0]], ['utf32be', [0, 0, 0xd8, 0]], ['utf32le', [0x41, 0, 0]]];
  for (const [encoding, bytes] of broken) expect(() => decodeText(Uint8Array.from(bytes), encoding), encoding + ' ' + bytes).toThrow(TypeError);
});

it('does not search for zero when a number is too small for its width', () => {
  for (const [text, floatWidth] of [['1e-50', 32], ['-0.001e-60', 32], ['1e-400', 64]] as const) {
    expect(bytePattern({ text, kind: 'float', floatWidth }), text).toBeNull();
  }
  const encoded = (text: string, floatWidth: 32 | 64) => {
    const view = new DataView(bytePattern({ text, kind: 'float', floatWidth })!.needle.buffer);
    return floatWidth === 32 ? view.getFloat32(0, true) : view.getFloat64(0, true);
  };
  for (const text of ['0', '-0', '0.0', '0e5', '.0E-9']) expect([encoded(text, 32), encoded(text, 64)], text).toEqual([Number(text), Number(text)]);
  expect(encoded('1e-40', 32)).toBe(Math.fround(1e-40));
  expect(encoded('1e-320', 64)).toBe(1e-320);
});

parity('names section, function and offset of an address', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const names = async (file: string, addresses: Address[]) => {
    const data = fixture(file);
    await session.open({ name: file, data }, { deferAnalysis: true, enableCache: false });
    await session.startAnalysisJob();
    const { maps, files } = session.snapshotAnalysis()!.info as { maps: unknown[]; files: OpenFile[] };
    const around = addresses.map(address => session.describeAddress(address));
    const answers = reference(process.env.RZWEB_FIXTURES + '/' + file,
      ['aa', ...addresses.flatMap(address => ['iS.j', 'afij', 'fdj'].map(report => `${report} @ ${address}`))]).slice(1)
      .map(answer => (answer ? [parseNativeJson(answer)].flat() : []).map(row => ({ name: row.name, address: addressValue(row.vaddr ?? row.offset) })).find(row => row.address !== null) ?? null);
    expect(around.flatMap(({ section, fn, flag }) => [section, fn, flag])).toEqual(answers);
    return addresses.map((address, index) => {
      const path = locationPath(address, around[index], fileLinks(maps, files, data.length));
      expect(path.at(-1)!.address).toBe(address);
      return path.map(({ name }) => name).join(' ');
    });
  };

  expect(await names('tables', [0x401106, 0x40110a, 0x40104a, 0x402013, 0x402000, 0x404045, 0x400010])).toEqual([
    '.text main', '.text main +0x4', '.text entry0 +0x2a', '.rodata str.north +0x1', '.rodata', '.bss +0x5', 'segment.LOAD0 +0x10',
  ]);
  // nothing is there. the closest flag is a mark at 0, or the end of the program far below.
  expect(await names('tables', [0x10, 0, 0x500000, '18446744073709551360'])).toEqual(['0x10', '0x0', '0x500000', '0xffffffffffffff00']);
  // the first section of an elf file has no address, and rizin finds it at 0.
  expect(await names('debug-pie', [0])).toEqual(['segment.LOAD0']);
  expect(await names('high.elf', ['18446603336221200388', '18446603336221208576'])).toEqual(['.text entry0 +0x4', '0xffff800000003000']);
  expect(await names('raw.bin', [0, 0x3])).toEqual(['fcn.00000000', 'fcn.00000000 +0x3']);
});

withEngine('an address in a file without a header has a place but no section', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'raw.bin', data: Uint8Array.of(0x90, 0xc3), target: { arch: 'x86', bits: 64, bigEndian: false, base: 0x1000 } },
    { deferAnalysis: true, enableCache: false });
  expect(session.describeAddress('0x1001')).toEqual({ section: null, fn: null, flag: null });
});

it('finds the types with a record in a declaration', () => {
  const types = [...['Item', 'Ring<Item*, 4>', 'Point', 'stat', '&str'].map(type => ({ type, kind: 'struct', size: 64 })),
    { type: 'empty', kind: 'struct', size: 0 }, { type: 'int', kind: 'atomic', size: 32 }];
  const found = (text: string) => splitTypes(text, types).filter((_, i) => i % 2);
  expect(found('int stat (const struct stat *a, struct Ring<Item*, 4> *ring, Point (*rows)[3], struct empty *b)')).toEqual(['stat', 'Ring<Item*, 4>', 'Point']);
  expect(found('int stat(struct Ring<Item*, 8> *, struct &str)')).toEqual(['Item', '&str']);
  expect(found('Pointer *setPoint')).toEqual([]);
  expect(splitTypes('const Point *', types).join('')).toBe('const Point *');
});
