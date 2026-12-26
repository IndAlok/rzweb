import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeRecord } from '../../../../mcp/src/analysisRecord';
import { decodeExtras, encodeExtras, packProject, previewProject, type ProjectExtras } from '../../../../mcp/src/projectExtras';
import { computeFileHash } from '../analysisCache';
import { openBytes } from '../blobSource';
import { EditHistory } from '../../../../mcp/src/editHistory';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { decodeProjectBundle, encodeProjectBundle, isProjectBundle, readProject, writeProject } from '../projectBundle';
import { FileReaderSync, largeFile } from './fileReaderSync';

afterEach(() => vi.unstubAllGlobals());

describe('projectBundle', () => {
  it('round-trips name, binary, and rzdb', () => {
    const binary = new Uint8Array([1, 2, 3, 4]);
    const rzdb = new Uint8Array([9, 8, 7]);
    const encoded = encodeProjectBundle('hello.bin', binary, rzdb);
    expect(isProjectBundle(encoded)).toBe(true);
    const decoded = decodeProjectBundle(encoded);
    expect(decoded?.name).toBe('hello.bin');
    expect(Array.from(decoded!.binary)).toEqual([1, 2, 3, 4]);
    expect(Array.from(decoded!.rzdb)).toEqual([9, 8, 7]);
  });

  it('returns null for a raw rzdb', () => {
    expect(decodeProjectBundle(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull();
  });
});

it('rejects trailing data and every incomplete prefix', () => {
  const bundle = encodeProjectBundle('文.bin', Uint8Array.of(2), Uint8Array.of(8));
  for (let end = 0; end < bundle.length; end++) {
    expect(decodeProjectBundle(bundle.slice(0, end))).toBeNull();
  }
  expect(decodeProjectBundle(Uint8Array.from([...bundle, 0]))).toBeNull();
});

it('reads a name without the characters that hide or reorder text', async () => {
  const args = ['fdp\u202eexe.größe\n', Uint8Array.of(1), Uint8Array.of(2)] as const;
  const origin = { kind: 'import' as const, name: 'a\u2066b' };
  const project = await readProject(await writeProject(...args, { runtime: 'test', achievedDepth: 0, origin }));
  expect([project!.name, project!.metadata!.origin!.name]).toEqual(['fdpexe.größe', 'ab']);
  expect(decodeProjectBundle(encodeProjectBundle(...args))!.name).toBe('fdpexe.größe');
});

it('carries the ending of a renamed file and refuses any other text', async () => {
  const written = (ending?: string) => writeProject('x', Uint8Array.of(1), Uint8Array.of(2), { runtime: 'test', achievedDepth: 0, ending });
  for (const ending of ['.bf', '.mdt', '', undefined]) expect((await readProject(await written(ending)))!.metadata!.ending).toBe(ending);
  for (const ending of ['.BF', '.exe', '/../x.bf', 'bf']) await expect(written(ending)).rejects.toThrow('Invalid ending');
});

it('says so when what a project tells about itself is no text or no json', async () => {
  const bytes = await writeProject('x', Uint8Array.of(1), Uint8Array.of(2), { runtime: 'test', achievedDepth: 0 });
  const at = bytes.indexOf('{'.charCodeAt(0));
  for (const wrong of [0xff, 0x5b]) {
    bytes[at] = wrong;
    bytes.set(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice(0, -32))), bytes.length - 32);
    await expect(readProject(bytes)).rejects.toThrow('Invalid project metadata.');
  }
});

it('verifies the header, metadata and both payloads and still opens v1', async () => {
  const metadata = { runtime: 'test', achievedDepth: 2 };
  const args = ['тест.bin', Uint8Array.of(1, 2), Uint8Array.of(3, 4)] as const;
  const encoded = await writeProject(...args, metadata);
  const legacy = await readProject(encodeProjectBundle(...args));
  const expected = await readProject(encoded);
  expect(expected).toMatchObject({ ...legacy, metadata });
  expect(expected!.metadata!.workingHash).toMatch(/^[0-9a-f]{64}$/);
  expect(expected!.metadata!.databaseHash).toMatch(/^[0-9a-f]{64}$/);
  const stale = encoded.slice();
  stale[stale.length - 33] ^= 1;
  const checksum = await crypto.subtle.digest('SHA-256', stale.subarray(0, -32));
  stale.set(new Uint8Array(checksum), stale.length - 32);
  await expect(readProject(stale)).rejects.toThrow('payload hashes');
  for (const i of [8, 9, 15, encoded.length - 34, encoded.length - 40, encoded.length - 1]) {
    const bad = encoded.slice();
    bad[i] ^= 1;
    await expect(readProject(bad)).rejects.toThrow();
  }
  await expect(readProject(encoded.subarray(0, -1))).rejects.toThrow();
});

const workspace = {
  notes: 'first line\nвторая 😀', log: [{ at: 1, text: 'Comment at 0x1: тест' }],
  tags: ['тег'], bookmarks: [{ address: '0xffff800000001000', name: 'high' }, { address: 0, name: 'start' }],
  searches: [
    { name: 'calls', query: { mode: 'records', search: { domain: 'functions', query: 'sym', start: 16 } } },
    { name: 'header', query: { mode: 'bytes', pattern: { text: '7f 45', kind: 'hex' }, alignment: 4 } },
  ],
} satisfies ProjectExtras;

type Extras = Omit<ProjectExtras, 'original'> & { original?: Uint8Array };

async function pack(image: Uint8Array, { original = image, ...extras }: Omit<Extras, 'image'>, change?: (section: Uint8Array) => Uint8Array) {
  const section = encodeExtras({ ...extras, original: FileBytes.of(original) }, FileBytes.of(image));
  const metadata = { runtime: 'test', achievedDepth: 0, originalHash: await computeFileHash(original) };
  return writeProject('a.bin', image, Uint8Array.of(1), metadata, section && change ? change(section) : section);
}
const unpack = async (file: Uint8Array): Promise<Extras> => {
  const bundle = (await readProject(file))!;
  const { original, ...extras } = await decodeExtras(bundle, FileBytes.of(bundle.binary!));
  return original ? { ...extras, original: original.whole() } : extras;
};

it('carries the original, the undo list and the workspace of an edited file', async () => {
  const original = Uint8Array.from({ length: 5000 }, (_, i) => i);
  const sparse = original.slice();
  sparse.set([1, 2], 1023);
  const dense = original.map((byte) => byte ^ 255);
  for (const image of [sparse, dense, original.subarray(0, 4000).slice(), Uint8Array.from([...original, 9])]) {
    const history = new EditHistory();
    history.record(FileBytes.of(original), FileBytes.of(image));
    const extras = { ...workspace, original, edits: history.snapshot() };
    const file = await pack(image, extras);
    expect(file[8]).toBe(3);
    const read = await unpack(file);
    expect(read).toMatchObject(extras);
    new EditHistory().restore(read.edits, FileBytes.of(image));
  }
  expect((await pack(sparse, { original })).length).toBeLessThan(original.length + 3000);
});

it('stays on the second version while there is nothing else to carry', async () => {
  const image = Uint8Array.of(5, 6);
  const file = await pack(image, { original: image, notes: '', tags: [], edits: { edits: [], index: 0 } });
  expect(file[8]).toBe(2);
  expect(await unpack(file)).toEqual({});
  const newer = file.slice();
  newer[8] = 6;
  await expect(readProject(newer)).rejects.toThrow('newer version');
});

it('leaves the file out when asked, and names the one that it needs', async () => {
  const image = Uint8Array.from({ length: 1300 }, (_, i) => i * 7);
  const file = FileBytes.of(image);
  const hash = await computeFileHash(image);
  const metadata = { runtime: 'test', achievedDepth: 2, originalHash: hash };
  for (const extras of [encodeExtras(workspace, file), undefined]) {
    const packed = await writeProject('demo.bin', image, Uint8Array.of(3, 4), metadata, extras, false);
    expect(packed[8]).toBe(4);
    expect(Buffer.from(packed).includes(image.subarray(8, 24))).toBe(false);
    await expect(readProject(packed)).rejects.toThrow('This project was exported without its file. Open demo.bin first and import the project again. '
      + 'The file has 1,300 bytes and the SHA-256 ' + hash + '.');
    await expect(readProject(packed, async () => image.subarray(1))).rejects.toThrow('payload hashes');
    const asked: string[] = [];
    const read = (await readProject(packed, async wanted => {
      asked.push(wanted);
      return image;
    }))!;
    expect(asked).toEqual([hash]);
    expect(read).toMatchObject({ name: 'demo.bin', binary: image, rzdb: Uint8Array.of(3, 4), metadata });
    expect(await decodeExtras(read, file)).toEqual(extras ? workspace : {});
    for (const i of [9, 15, packed.length - 40, packed.length - 1]) {
      await expect(readProject(packed.map((byte, at) => byte ^ Number(at === i)), async () => image)).rejects.toThrow();
    }
  }
});

it('refuses workspace data that is cut off, inconsistent or of the wrong type', async () => {
  const original = Uint8Array.from({ length: 3000 }, (_, i) => i % 7);
  const image = original.slice();
  image[2050] = 99;
  const edits = { edits: [{ offset: 2050, before: original.slice(2050, 2051), after: Uint8Array.of(99) }], index: 1 };
  const full = { ...workspace, original, edits };
  const size = encodeExtras({ ...full, original: FileBytes.of(original) }, FileBytes.of(image))!.length;
  for (const cut of [1, 2, 40, size - 5]) {
    await expect(unpack(await pack(image, full, (section) => section.subarray(0, size - cut)))).rejects.toThrow('invalid workspace');
  }
  await expect(unpack(await pack(image, full, (section) => Uint8Array.from([...section, 0])))).rejects.toThrow('invalid workspace');
  await expect(unpack(await pack(image, full, (section) => section.map((byte, i) => i === size - 3 ? byte ^ 1 : byte))))
    .rejects.toThrow('does not match its hash');
  const wrong: unknown[] = [
    { notes: ['a'] }, { notes: 'a'.repeat(65537) }, { tags: 'a' }, { tags: [1] }, { bookmarks: [{ name: 'x', address: -1 }] }, { bookmarks: [null] },
    { searches: [{ name: 'x', query: { mode: 'records', search: { domain: 'toString', query: '' } } }] },
    { searches: [{ name: 'x', query: { mode: 'bytes', pattern: { kind: 'hex' } } }] },
    { searches: [{ name: 'x', query: { mode: 'bytes', pattern: { kind: 'hex', text: '00' }, alignment: 0 } }] },
    { debug: { fileName: 'x', reports: {}, identity: {} } }, { log: [{ at: 'now', text: 'x' }] }, { log: [{ at: 1 }] },
  ];
  for (const extras of wrong) await expect(unpack(await pack(image, extras as Extras))).rejects.toThrow();
});

it('carries the bytes of attached files on request and checks each one', async () => {
  const program = Uint8Array.of(1, 2, 3);
  const image = FileBytes.of(program);
  const [one, two] = await Promise.all([[5, 6], [7]].map(async bytes => {
    const data = Uint8Array.from(bytes);
    return { hash: await computeFileHash(data), data };
  }));
  const files = [one, two].map(({ hash, data }, i) => ({ path: 'f' + i, role: 'other' as const, sha256: hash, size: data.length, addedAt: 1 }));
  const rzdb = writeRecord(new TextEncoder().encode('; rizin\n/core\n'), { removed: [], runs: {}, files });
  const packed = async (attached: { hash: string; data: Uint8Array }[], database = rzdb) => {
    const metadata = { runtime: 'test', achievedDepth: 0, originalHash: await computeFileHash(program) };
    return decodeExtras((await readProject(await writeProject('a.bin', program, database, metadata, encodeExtras({ attached }, image))))!, image);
  };
  expect((await packed([one, two])).attached).toEqual([one, two]);
  expect((await packed([two])).attached).toEqual([two]);
  expect(await packed([])).toEqual({});
  await expect(packed([{ hash: one.hash, data: two.data }])).rejects.toThrow('An attached file in the project does not match its hash.');
  await expect(packed([one], new TextEncoder().encode('; rizin\n'))).rejects.toThrow('invalid workspace');
  await expect(packed([one, one])).rejects.toThrow('invalid workspace');
  const large = { hash: one.hash, data: new Uint8Array(60 * 1024 * 1024) };
  expect(() => encodeExtras({ attached: [large, large] }, image)).toThrow('The attached files have 120 MiB together. A project file can hold 100 MiB of them.');
});

it('ends the project of a large file with its original and holds the changes in front of it', async () => {
  vi.stubGlobal('FileReaderSync', FileReaderSync);
  const MiB = 2 ** 20;
  const disk = largeFile(101 * MiB + 5);
  const original = await openBytes(disk);
  const image = original.copy().write(MiB, Uint8Array.of(1, 2, 3)).resize(102 * MiB);
  const history = new EditHistory();
  history.record(original, image);
  const metadata = { runtime: 'test', achievedDepth: 1, originalHash: 'a'.repeat(64) };
  const project = { name: 'диск.img', rzdb: Uint8Array.of(3, 4), original, image, metadata, extras: { ...workspace, edits: history.snapshot() } };
  const [head, tail] = await packProject(project) as [Uint8Array<ArrayBuffer>, FileBytes];
  expect([head[8], tail]).toEqual([5, original]);
  expect(head.length).toBeLessThan(20000);

  const file = new Blob([head, disk]);
  const bundle = (await readProject(file))!;
  expect(bundle).toMatchObject({
    name: 'диск.img', rzdb: project.rzdb,
    metadata: { ...metadata, fileSize: disk.size, workingHash: expect.stringMatching(/^changed-blocks:[0-9a-f]{64}$/) },
  });
  expect([bundle.binary, bundle.original!.size]).toEqual([undefined, disk.size]);
  const read = await decodeExtras(bundle, await openBytes(bundle.original!));
  expect(read).toMatchObject({ ...workspace, edits: project.extras.edits, original: undefined });
  expect([...read.image!.slice(MiB - 1, MiB + 5)]).toEqual([0x90, 1, 2, 3, 0, 0x90]);
  expect(read.image!.size).toBe(102 * MiB);
  new EditHistory().restore(read.edits, read.image!);

  // the head is checked before anything of the file is read.
  const parts = (change: (head: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>) => new Blob([change(head.slice()), disk]);
  for (const at of [9, 13, 40, head.length - 40, head.length - 1])
    await expect(readProject(parts(bytes => { bytes[at] ^= 1; return bytes; }))).rejects.toThrow();
  for (const end of [20, head.length, file.size - 1])
    await expect(readProject(file.slice(0, end))).rejects.toThrow('This project file is incomplete. Copy or download it again.');
});

it('names a large file that was left out, and takes it from the library without reading it', async () => {
  vi.stubGlobal('FileReaderSync', FileReaderSync);
  const original = await openBytes(largeFile(101 * 2 ** 20));
  const metadata = { runtime: 'test', achievedDepth: 1, originalHash: 'b'.repeat(64) };
  const project = { name: 'disk.img', rzdb: Uint8Array.of(3, 4), original, image: original, metadata, extras: { notes: 'left out' } };
  const [bare, tail] = await packProject(project, false) as Uint8Array[];
  expect([bare[8], tail]).toEqual([4, undefined]);
  await expect(readProject(bare)).rejects.toThrow('The file has 105,906,176 bytes and the SHA-256 ' + metadata.originalHash + '.');
  const found = (await readProject(bare, async () => original))!;
  expect([found.name, found.binary, found.original, found.metadata!.fileSize]).toEqual(['disk.img', undefined, undefined, original.size]);
  const image = original.copy().write(5, Uint8Array.of(1));
  await expect(packProject({ ...project, image }, false)).rejects.toThrow('This project has changed bytes');
});

it('refuses a project of an earlier version that is larger than any of them could be', async () => {
  const small = await writeProject('a', Uint8Array.of(1), Uint8Array.of(2), { runtime: 'test', achievedDepth: 0 });
  const file = new Blob([small as Uint8Array<ArrayBuffer>, largeFile(300 * 2 ** 20)]);
  await expect(readProject(file)).rejects.toThrow('A project file of this version can have up to 300 MiB.');
});

it('looks at a project whose comments are damaged without a fault of its own', async () => {
  const original = FileBytes.of(Uint8Array.of(1, 2, 3));
  const preview = async (rows: string) => previewProject((await packProject({
    name: 'x', rzdb: new TextEncoder().encode(`\n/core/analysis/meta\n0x10=${rows}\n`), original, image: original,
    metadata: { runtime: 'test', achievedDepth: 0, originalHash: await computeFileHash(original.whole()) }, extras: {},
  }, false) as Uint8Array[])[0]);
  expect((await preview('[null,{"type":"C","str":"note"}]')).comments).toBe(1);
  await expect(preview('undefined')).rejects.toThrow('The project file has invalid workspace data.');
});

it('counts the digest of a file without changes only once, and again of a changed one', async () => {
  const original = FileBytes.of(new Uint8Array(5000).fill(7));
  const originalHash = await computeFileHash(original.whole());
  const digest = vi.spyOn(crypto.subtle, 'digest');
  const pack = async (image: FileBytes) => {
    digest.mockClear();
    const [file] = await packProject({ name: 'x', rzdb: Uint8Array.of(3), original, image, metadata: { runtime: 'test', achievedDepth: 0, originalHash }, extras: {} }) as Uint8Array[];
    const large = digest.mock.calls.filter(([, bytes]) => bytes.byteLength >= 5000).length;
    return [large, (await readProject(file))!.metadata!.workingHash];
  };
  expect(await pack(original)).toEqual([1, originalHash]);
  const changed = original.copy().write(9, Uint8Array.of(1));
  const changedHash = await computeFileHash(changed.whole());
  expect(await pack(changed)).toEqual([2, changedHash]);
  digest.mockRestore();
  const older = { runtime: 'test', achievedDepth: 0, originalHash, workingHash: originalHash };
  const project = await readProject(await writeProject('x', changed.whole(), Uint8Array.of(3), older));
  expect(project!.metadata!.workingHash).toBe(changedHash);
});
