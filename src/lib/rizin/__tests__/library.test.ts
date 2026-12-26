import 'fake-indexeddb/auto';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { openDB } from 'idb';
import { expect, it, vi } from 'vitest';
import { emptyRecord, writeRecord } from '../../../../mcp/src/analysisRecord';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { computeFileHash } from '../analysisCache';
import {
  createContext, deleteContext, getArtifact, getContext, getRevision, listContexts, listRevisionMeta, readDebugCompanion, readWorkspace, updateContext,
} from '../contextStore';
import { exportLibrary, importLibrary, originText } from '../library';
import { decodeProjectBundle } from '../projectBundle';

// the engine that checks an imported database only runs in a browser worker.
vi.mock('../RizinLoader', () => ({ createRizinWorker: async () => ({}) }));
// a database that begins with 5 belongs to a moved file.
vi.mock('../RizinInstance', () => ({
  RizinInstance: class {
    loadBase: string | null = null;
    open = async (_file: unknown, _config: unknown, database: Uint8Array) => { if (database[0] === 5) this.loadBase = '0x500000'; };
    discard = () => {};
  },
}));

const original = Uint8Array.from({ length: 4000 }, (_, i) => i);
const unzip = async (zip: Blob) => unzipSync(new Uint8Array(await zip.arrayBuffer()));
const index = async (zip: Blob) => JSON.parse(new TextDecoder().decode((await unzip(zip))['projects.json']));
const zipped = (files: Record<string, Uint8Array>) => new Blob([zipSync(files) as Uint8Array<ArrayBuffer>]);

async function library() {
  const image = FileBytes.of(original).copy().write(100, Uint8Array.of(7));
  const edits = { edits: [{ offset: 100, before: original.slice(100, 101), after: Uint8Array.of(7) }], index: 1 };
  const searches = [{ name: 'all', query: { mode: 'records' as const, search: { domain: 'functions' as const, query: '' } } }];
  const edited = await createContext({
    name: 'edited', data: original, image, editHistory: edits, rzdb: Uint8Array.of(1), achievedDepth: 2,
    notes: 'key at 0x40\nключ', tags: ['work'], bookmarks: [{ address: 16, name: 'here' }], searches, seek: '0x40', archived: true,
  });
  const plain = await createContext({ name: 'plain', data: Uint8Array.of(1, 2), notes: 'no analysis yet', tags: ['raw'], searches });
  await updateContext(plain.id, { pinned: true });
  return [edited, (await getContext(plain.id))!];
}

it('restores an exported library with its originals, undo lists and workspaces, and only once', async () => {
  const projects = await library();
  const { data, skipped } = await exportLibrary(projects);
  expect(skipped).toEqual([]);
  expect(await importLibrary(data, 2)).toEqual({ added: 0, known: 2, skipped: [] });
  for (const { id } of projects) await deleteContext(id);
  expect(await importLibrary(data, 2)).toEqual({ added: 2, known: 0, skipped: [] });
  for (const before of projects) {
    const after = (await listContexts()).find((ctx) => ctx.name === before.name)!;
    const { notes, tags, bookmarks, searches, pinned, archived, seek, artifactHash, editedFrom } = before;
    expect(after).toMatchObject({ notes, tags, searches, artifactHash });
    expect([after.bookmarks, !!after.pinned, !!after.archived, after.seek, after.editedFrom])
      .toEqual([bookmarks, !!pinned, !!archived, seek, editedFrom]);
  }
  const edited = (await listContexts()).find((ctx) => ctx.name === 'edited')!;
  expect((await getArtifact(edited.artifactHash))?.data).toEqual(original);
  const [head] = await listRevisionMeta(edited.id);
  const saved = (await getRevision(head.id))!;
  expect(saved.image?.slice(100, 101)).toEqual(Uint8Array.of(7));
  expect(saved.editHistory?.edits[0].before).toEqual(original.slice(100, 101));
});

it('gives every project of an export back, also two of one file and name', async () => {
  const data = Uint8Array.of(4, 4, 4, 4);
  const same = { name: 'fw.bin', data };
  const way = (arch: string) => ({ loader: 2, arch, bits: 32, bigEndian: false, base: '0x0' }) as never;
  const projects = [
    await createContext({ ...same, target: way('arm') }), await createContext({ ...same, target: way('mips') }),
    await createContext({ ...same, rzdb: Uint8Array.of(3), notes: 'boot' }), await createContext({ ...same, rzdb: Uint8Array.of(3), notes: 'update' }),
  ];
  const { data: zip } = await exportLibrary(projects);
  expect(await importLibrary(zip, 2)).toEqual({ added: 0, known: 4, skipped: [] });
  // the first is still there, the others are not.
  for (const { id } of projects.slice(1)) await deleteContext(id);
  expect(await importLibrary(zip, 2)).toEqual({ added: 3, known: 1, skipped: [] });
  const back = (await listContexts()).filter(({ name }) => name === 'fw.bin');
  expect(back.map(({ target, notes }) => target?.arch ?? notes).sort()).toEqual(['arm', 'boot', 'mips', 'update']);
});

it('exports the healthy projects and names the damaged ones', async () => {
  const good = await createContext({ name: 'good', data: Uint8Array.of(5), rzdb: Uint8Array.of(6) });
  const bad = await createContext({ name: 'bad', data: Uint8Array.of(7), rzdb: Uint8Array.of(8) });
  const lost = await createContext({ name: 'lost', data: Uint8Array.of(9) });
  const db = await openDB('rzweb-contexts');
  await db.put('revisions', { ...(await db.get('revisions', bad.currentRevisionId!)), rzdb: Uint8Array.of(9) });
  await db.delete('artifacts', lost.artifactHash);
  db.close();
  const { data, skipped } = await exportLibrary([good, bad, lost]);
  expect(skipped.map((row) => row.name)).toEqual(['bad', 'lost']);
  expect(skipped[1].reason).toContain('original file is missing');
  expect((await index(data)).map((row: any) => [row.name, !!row.path, !!row.skipped]))
    .toEqual([['good', true, false], ['bad', false, true], ['lost', false, true]]);
  await deleteContext(good.id);
  const result = await importLibrary(data, 2);
  expect([result.added, result.skipped.map((row) => row.name)]).toEqual([1, ['bad', 'lost']]);
});

it('keeps going past broken entries of a zip and refuses one that is no export', async () => {
  const project = await createContext({ name: 'kept', data: Uint8Array.of(21), rzdb: Uint8Array.of(22) });
  const { data } = await exportLibrary([project]);
  await deleteContext(project.id);
  const files = await unzip(data);
  const [row] = await index(data);
  const rows = [
    null, { name: 'no file', path: '../../etc/passwd' }, { name: 'proto', path: '__proto__' },
    { name: 'wrong bytes', path: 'raw.bin', originalHash: 'ab' }, { ...row, name: 'cut', path: 'cut.rzwebprj' }, row,
  ];
  const zip = zipped({ ...files, 'raw.bin': Uint8Array.of(1), 'cut.rzwebprj': files[row.path].subarray(0, -1),
    'projects.json': strToU8(JSON.stringify(rows)) });
  const result = await importLibrary(zip, 2);
  expect([result.added, result.skipped.map((item) => item.name)])
    .toEqual([1, ['Project 1', 'no file', 'proto', 'wrong bytes', 'cut']]);
  await expect(importLibrary(zipped({ 'a.txt': strToU8('x') }), 2)).rejects.toThrow('not an RzWeb library export');
  await expect(importLibrary(zip, 2, { signal: AbortSignal.abort(new Error('stopped')) })).rejects.toThrow('stopped');
});

it('keeps the hash of an original that an older project file did not include', async () => {
  const { importProjectContext } = await import('../projectImport');
  const { readProject, writeProject } = await import('../projectBundle');
  const hash = 'a'.repeat(64);
  const file = await writeProject('older', Uint8Array.of(31), Uint8Array.of(1), { runtime: 'x', achievedDepth: 1, originalHash: hash });
  const context = await importProjectContext((await readProject(file))!, 2);
  expect(context.editedFrom).toBe(hash);
  const { data } = await exportLibrary([context]);
  await deleteContext(context.id);
  await importLibrary(data, 2);
  expect((await listContexts()).find((ctx) => ctx.name === 'older')?.editedFrom).toBe(hash);
  expect(await readDebugCompanion(context.id)).toBeNull();
});

it('exports the library in the format of earlier releases and names what it cannot hold', async () => {
  const [edited, plain] = await library();
  const target = { arch: 'x86', bits: 64, bigEndian: false, base: 0 };
  const raw = await createContext({ name: 'raw', data: Uint8Array.of(3, 4), rzdb: Uint8Array.of(5), target });
  const { data, skipped } = await exportLibrary([edited, plain, raw], { legacy: true });
  expect(skipped).toEqual([{ name: 'raw', reason: expect.stringContaining('address mapping') }]);
  const files = await unzip(data);
  const bundle = decodeProjectBundle(files['0001-edited.rzwebprj'])!;
  expect([bundle.name, bundle.binary[100], bundle.rzdb[0]]).toEqual(['edited', 7, 1]);
  expect([...files['0002-plain.bin']]).toEqual([1, 2]);
});

it('says what a v1 export leaves out, in the answer, the list and the file, and takes it back from the list', async () => {
  const context = await createContext({ name: 'full', data: Uint8Array.of(8, 9), rzdb: Uint8Array.of(1, 10), notes: 'look at main', tags: ['one', 'two'] });
  const lost = ['the notes of the project', '2 tags'];
  const { data, exported, reduced } = await exportLibrary([context], { legacy: true });
  expect([exported, reduced]).toEqual([1, [{ name: 'full', lost }]]);
  const files = await unzip(data);
  expect(JSON.parse(new TextDecoder().decode(files['projects.json']))[0].not_kept).toEqual(lost);
  const { rzdb } = decodeProjectBundle(files['0001-full.rzwebprj'])!;
  expect(new TextDecoder().decode(rzdb)).toContain('/rzweb/earlier\nlost.1=the notes of the project\nlost.2=2 tags\n');
  await deleteContext(context.id);
  expect(await importLibrary(data, 1)).toMatchObject({ added: 1, skipped: [] });
  const [again] = (await listContexts()).filter(row => row.name === 'full');
  expect(await readWorkspace(again.id)).toMatchObject({ notes: 'look at main', tags: ['one', 'two'] });
});

it('refuses v1 for files that the earlier releases cannot open', async () => {
  const text = (arch: string) => new TextEncoder().encode(`/core/config\nasm.arch=${arch}\n`);
  const { skipped, exported } = await exportLibrary([
    await createContext({ name: 'script', data: Uint8Array.of(1), rzdb: text('luac') }),
    await createContext({ name: 'modem', data: Uint8Array.of(0x88, 0x16, 0x88, 0x58), rzdb: text('arm') }),
  ], { legacy: true });
  expect(exported).toBe(0);
  expect(skipped).toEqual([{ name: 'script', reason: expect.stringContaining('Lua') }, { name: 'modem', reason: expect.stringContaining('MediaTek') }]);
});

it('refuses an export above the limit before it reads a file', async () => {
  const ctx = await createContext({ name: 'huge', data: Uint8Array.of(200, 1) });
  await deleteContext((await createContext({ name: 'other', data: Uint8Array.of(200, 2) })).id);
  const small = Array(12).fill({ ...ctx, fileSize: 90 * 2 ** 20 });
  await expect(exportLibrary([ctx, ...small])).rejects.toThrow('These projects hold 1080 MiB. One export can hold 1024 MiB.');
});

it('says where a project came from', () => {
  expect(originText({ origin: { kind: 'fork', name: 'first' } })).toBe('Fork of first');
  expect(originText({ origin: { kind: 'member', name: 'samples.a' } })).toBe('From samples.a');
  expect(originText({ origin: { kind: 'import', name: 'x.rzwebprj' }, editedFrom: 'a'.repeat(64) }))
    .toBe('Imported from x.rzwebprj, edited before import, original not included');
  expect(originText({})).toBeUndefined();
});

it('carries the origin, the base and the analysis depth of a project', async () => {
  const data = Uint8Array.of(201, 1);
  const origin = { kind: 'member' as const, name: 'samples.a', hash: 'a'.repeat(64) };
  const projects = [
    await createContext({ name: 'part', data, rzdb: Uint8Array.of(1), origin, analysisDepth: 3 }),
    await createContext({ name: 'moved', data, loadBase: '0x500000', origin, analysisDepth: 0 }),
    await createContext({ name: 'moved and analyzed', data, rzdb: Uint8Array.of(5), loadBase: '0x500000' }),
  ];
  const { data: zip } = await exportLibrary(projects);
  for (const { id } of projects) await deleteContext(id);
  expect(await importLibrary(zip, 1)).toMatchObject({ added: 3, skipped: [] });
  const after = await listContexts();
  const find = (name: string) => after.find(ctx => ctx.name === name);
  expect(find('part')).toMatchObject({ origin, analysisDepth: 3 });
  expect(find('part')!.loadBase).toBeUndefined();
  expect(find('moved')).toMatchObject({ origin, loadBase: '0x500000', analysisDepth: 0 });
  expect(find('moved and analyzed')).toMatchObject({ loadBase: '0x500000', analysisDepth: 2 });
  // the older format would open these at their own base again.
  const { skipped } = await exportLibrary([find('part')!, find('moved')!, find('moved and analyzed')!], { legacy: true });
  expect(skipped.map(row => row.name)).toEqual(['moved and analyzed']);
});

it('finds the saved copy of a project file', async () => {
  const { savedCopy } = await import('../library');
  const { readProject } = await import('../projectBundle');
  const read = async (ctx: Awaited<ReturnType<typeof createContext>>) => {
    const { data } = await exportLibrary([ctx]);
    return (await readProject((await unzip(data))[(await index(data))[0].path]))!;
  };
  const data = Uint8Array.of(202, 1);
  const saved = await createContext({ name: 'once', data, rzdb: Uint8Array.of(1), image: FileBytes.of(Uint8Array.of(202, 9)) });
  const bundle = await read(saved);
  expect((await savedCopy(bundle))?.id).toBe(saved.id);
  // another name, database or image is another project.
  expect(await savedCopy({ ...bundle, name: 'twice' })).toBeUndefined();
  for (const other of [{ rzdb: Uint8Array.of(2), image: FileBytes.of(Uint8Array.of(202, 9)) }, { rzdb: Uint8Array.of(1) }]) {
    expect(await savedCopy({ ...await read(await createContext({ name: 'other', data, ...other })), name: 'once' })).toBeUndefined();
  }
  await deleteContext(saved.id);
  expect(await savedCopy(bundle)).toBeUndefined();
});

it('finds the saved copy of a project file that was exported from another address', async () => {
  const { savedCopy } = await import('../library');
  const { readProject } = await import('../projectBundle');
  const data = Uint8Array.of(203, 1);
  const rzdb = (offset: string, name = 'main') => strToU8(`# project\n/core\noffset=${offset}\n\n/core/flags\n${name}=1\n\n/core/seek\n0=${offset}\n`);
  const read = async (database: Uint8Array) => {
    const { data: zip } = await exportLibrary([await createContext({ name: 'exported', data, rzdb: database })]);
    return { ...(await readProject((await unzip(zip))[(await index(zip))[0].path]))!, name: 'moved' };
  };
  const saved = await createContext({ name: 'moved', data, rzdb: rzdb('0x0') });
  expect((await savedCopy(await read(rzdb('0x40'))))?.id).toBe(saved.id);
  expect(await savedCopy(await read(rzdb('0x40', 'start')))).toBeUndefined();
});

it('takes the bytes of attached files that a saved project only lists', async () => {
  const note = Uint8Array.of(204, 7);
  const sha256 = await computeFileHash(note);
  const project = { name: 'beside', data: Uint8Array.of(204, 1),
    rzdb: writeRecord(Uint8Array.of(1, 10), { ...emptyRecord(), files: [{ path: 'src/a.c', role: 'source', sha256, size: 2, addedAt: 1 }] }) };
  const whole = await createContext({ ...project, attached: [{ hash: sha256, data: note }] });
  const { data } = await exportLibrary([whole]);
  await deleteContext(whole.id);
  await createContext(project);
  expect(await getArtifact(sha256)).toBeUndefined();
  expect(await importLibrary(data, 2)).toEqual({ added: 0, known: 1, skipped: [] });
  expect(await getArtifact(sha256)).toMatchObject({ data: note, fileName: 'src/a.c' });
});

it('finds the saved copy of a project file of an earlier release', async () => {
  const { savedCopy } = await import('../library');
  const { encodeProjectBundle, readProject } = await import('../projectBundle');
  const { importProjectContext } = await import('../projectImport');
  const data = Uint8Array.of(203, 1);
  const bundle = (await readProject(encodeProjectBundle('earlier', data, Uint8Array.of(1))))!;
  // the bare file is no copy of a project with an analysis.
  await createContext({ name: 'earlier', data });
  expect(await savedCopy(bundle)).toBeUndefined();
  const context = await importProjectContext(bundle, 2);
  expect((await savedCopy(bundle))?.id).toBe(context.id);
});
