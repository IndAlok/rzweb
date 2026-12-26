// everything that reads what others wrote. each one reads a changed sample completely or refuses it in plain words.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import zlib from 'node:zlib';
import { readRecord } from '../dist/analysisRecord.js';
import { readExpression } from '../dist/calculator.js';
import { statements, writesBytes, decodeOutput, literal } from '../dist/command.js';
import { Archive } from '../dist/containers/archive.js';
import { crc32 } from '../dist/containers/checksums.js';
import { lookAt } from '../dist/containers/look.js';
import { hexText, isLayout, writeText } from '../dist/containers/hexText.js';
import { debugNote, matchDebugFile, mayBeDebugFile, wantedDebug } from '../dist/debugMatch.js';
import { EditHistory } from '../dist/editHistory.js';
import { readElfDebugIdentity, splitNote } from '../dist/elfCompanion.js';
import { readElfNotes } from '../dist/elfNotes.js';
import { FileBytes } from '../dist/fileBytes.js';
import { fileHeader } from '../dist/fileHeader.js';
import { bytePattern, parsePattern } from '../dist/fileSearch.js';
import { joinHeaders } from '../dist/headerText.js';
import { addressValue, address64 } from '../dist/location.js';
import { cleanName, projectName, shownName } from '../dist/names.js';
import { parseNativeJson } from '../dist/nativeJson.js';
import { packProject, decodeExtras, previewProject } from '../dist/projectExtras.js';
import { encodeProjectBundle, readProject, writeProject } from '../dist/projectBundle.js';
import { findMarks } from '../dist/raw/marks.js';
import { readReferenceData } from '../dist/referenceData.js';
import { imageHash } from '../dist/revisionImage.js';
import { readLink } from '../dist/tabLink.js';
import { textSize } from '../dist/reply.js';
import { mutate, mutateValue, texts } from './random.mjs';
import { archives, formats } from './samples.mjs';

const encode = text => new TextEncoder().encode(text ?? 'null');
const decode = bytes => new TextDecoder().decode(bytes);
const sha256 = data => createHash('sha256').update(data).digest('hex');
const u32 = value => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(value); return bytes; };
const joined = (...parts) => new Uint8Array(Buffer.concat(parts));

function drain(work) {
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}

// lists the file and what is in its files, and unpacks the beginning of each.
function open(archive, depth = 0) {
  drain(archive.list());
  drain(archive.identify());
  for (let i = 0; i < Math.min(archive.members.length, 12); i++) {
    let content;
    try {
      content = archive.content(i);
      let left = 1 << 20;
      for (const chunk of content.unpack()) if ((left -= chunk.length) < 0) break;
      content.placement?.();
      const next = depth < 3 && archive.enter(i);
      drain(archive.standing(i));
      if (next) open(next, depth + 1);
    } catch (error) {
      // one member that is refused does not close the others.
      if (error.constructor.name !== 'ToolError') throw error;
    }
  }
}

// checksums of what is not packed itself, so that a changed header is read and not only refused.
function mend(random, bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const is = (at, ...values) => values.every((value, i) => bytes[at + i] === value);
  if (random.chance(0.1)) return bytes;
  if (is(0, 0x37, 0x7a, 0xbc, 0xaf) && bytes.length > 32) {
    const at = 32 + Number(view.getBigUint64(12, true)), size = Number(view.getBigUint64(20, true));
    if (at + size <= bytes.length) view.setUint32(28, crc32(bytes.subarray(at, at + size)), true);
    view.setUint32(8, crc32(bytes.subarray(12, 32)), true);
  } else if (is(0, 0xfd, 0x37, 0x7a, 0x58) && bytes.length > 32) {
    view.setUint32(8, crc32(bytes.subarray(6, 8)), true);
    const header = (bytes[12] + 1) * 4;
    if (12 + header <= bytes.length) view.setUint32(8 + header, crc32(bytes.subarray(12, 8 + header)), true);
    const end = bytes.length - 12, index = (view.getUint32(end + 4, true) + 1) * 4;
    view.setUint32(end, crc32(bytes.subarray(end + 4, end + 10)), true);
    if (end - index > 12) view.setUint32(end - 4, crc32(bytes.subarray(end - index, end - 4)), true);
  } else if (is(257, 0x75, 0x73, 0x74, 0x61, 0x72)) {
    for (let at = 0; at + 512 <= bytes.length;) {
      const block = bytes.subarray(at, at + 512);
      if (!block[0]) break;
      block.fill(32, 148, 156);
      block.set(encode(block.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 '), 148);
      at += 512 + Math.ceil((parseInt(decode(block.subarray(124, 135)), 8) || 0) / 512) * 512;
    }
  }
  return bytes;
}

// a project file of its parts, with all sums right.
function sealed({ version = 3, metadata, extras, blobs = [], name = 'sample.bin', binary, rzdb }) {
  // {length: 4294967295} would be copied as four billion bytes.
  if (!(binary instanceof Uint8Array && rzdb instanceof Uint8Array)) throw new TypeError('no bytes');
  const record = encode(JSON.stringify(metadata));
  const header = extras === undefined ? new Uint8Array() : joined(u32(encode(JSON.stringify(extras)).length), encode(JSON.stringify(extras)), ...blobs);
  const body = joined(encode('RZWEBPRJ').subarray(0, 0), start.subarray(0, mark), Uint8Array.of(version), u32(record.length), record,
    ...(version > 2 ? [u32(header.length), header] : []), encodeProjectBundle(name, binary, rzdb));
  return joined(body, createHash('sha256').update(body).digest());
}
const start = encodeProjectBundle('a', Uint8Array.of(1), Uint8Array.of(1));
const mark = start.indexOf(1);

const rzdbText = `# rizin rz-db project file\ntype=rizin rz-db project\nversion=18\n\n/core/analysis/functions\n0x1000={"name":"main"}\n\n/core/analysis/meta\n0x1000=[{"type":"C","str":"note"}]\n`;
const record = { removed: ['0x1000'], runs: { flags: { at: 1, milliseconds: 2, functions: 3, references: 4 } }, files: [], maps: { front: [], removed: [] } };

const projectParts = () => {
  const original = Uint8Array.from({ length: 6000 }, (_, i) => i * 7);
  const binary = Uint8Array.from(original);
  binary[4500] ^= 255;
  const attached = encode('int x;');
  const listed = { ...record, files: [{ path: 'a.h', role: 'header', sha256: sha256(attached), size: attached.length, addedAt: 5 }] };
  const rzdb = encode(rzdbText + `\n/rzweb\nanalysis=${JSON.stringify(listed)}\n`);
  return {
    version: 3, name: 'sample.bin', binary, rzdb, blobs: [original.subarray(4096, 5120), original.subarray(4500, 4501), binary.subarray(4500, 4501), attached],
    metadata: { runtime: '0.9.1', runtimeKey: 'a'.repeat(64) + ':' + 'b'.repeat(64), originalHash: sha256(original), achievedDepth: 2, analysisDepth: 1, analysisKey: 'c'.repeat(64),
      ending: '.bf', origin: { kind: 'member', name: 'a.zip', hash: 'd'.repeat(64), path: ['x', 'y'] },
      target: { arch: 'arm', cpu: 'cortex', bits: 32, bigEndian: false, base: '0x1000', entry: '0x1000', regions: [{ offset: 0, address: '0x1000', size: 6000 }] } },
    extras: {
      original: { size: 6000, pages: [4096] }, edits: { index: 1, spans: [[4500, 1, 1]] }, attached: [[sha256(attached), attached.length]],
      notes: 'text', tags: ['a'], bookmarks: [{ name: 'x', address: '0x1000' }], log: [{ at: 1, text: 'x' }],
      searches: [{ name: 's', query: { mode: 'bytes', pattern: { kind: 'hex', text: '00' }, start: '0x0' } }, { name: 'r', query: { mode: 'records', search: { domain: 'functions', query: 'x', start: '0x1' } } }],
    },
  };
};

async function readBundle(bytes) {
  const bundle = await readProject(bytes, async () => undefined);
  if (!bundle) return;
  const file = FileBytes.of(bundle.binary);
  readRecord(bundle.rzdb);
  const { original = file, image = file, edits, ...workspace } = await decodeExtras(bundle, file);
  const history = new EditHistory();
  history.restore(edits, image);
  if (history.state.canUndo) history.apply('undo', () => {});
  if (!bundle.metadata) return;
  // what was taken can be written and read again.
  const again = await packProject({ name: bundle.name, rzdb: bundle.rzdb, original, image, metadata: { ...bundle.metadata, originalHash: bundle.metadata.originalHash ?? sha256(original.whole()) }, extras: { ...workspace, edits } });
  await decodeExtras(await readProject(joined(...again.map(part => part instanceof FileBytes ? part.slice() : part))), image);
}

// a file above 100 mib keeps its changes in blocks beside itself. nothing in its project asks how large it really is.
const largeParts = () => {
  const { metadata, name, rzdb, extras: { notes, tags } } = projectParts();
  const original = Uint8Array.from({ length: 10000 }, (_, i) => i >> 3), block = original.slice(4096, 8192);
  block[5] ^= 255;
  return { name, rzdb, original, pages: [1, 3], blocks: [0, 0], bytes: block, image: { size: 14000, kept: 9000 },
    metadata: { ...metadata, originalHash: sha256(original), fileSize: original.length }, extras: { notes, tags } };
};
async function largeProject({ name, rzdb, original, pages, blocks, bytes, image, metadata, extras }) {
  const [at, which] = [pages, blocks].map(list => Uint32Array.from(list));
  const workingHash = await imageHash(metadata.originalHash, { ...image, format: 'pages-v2', artifactHash: metadata.originalHash, pages: at, blocks: which, bytes });
  const project = sealed({ version: 4, name, rzdb, binary: Uint8Array.of(0), metadata: { workingHash, ...metadata },
    extras: { ...extras, image: { ...image, blocks: at.length, bytes: bytes.length } }, blobs: [new Uint8Array(at.buffer), new Uint8Array(which.buffer), bytes] });
  return joined(start.subarray(0, mark), Uint8Array.of(5), u32(project.length), project, original);
}
async function readLarge(bytes) {
  for (const file of [new Blob([bytes]), FileBytes.of(bytes)]) {
    const bundle = await readProject(file, async () => undefined);
    if (!bundle) return;
    const original = FileBytes.of(bundle.original ? new Uint8Array(await bundle.original.arrayBuffer()) : bytes.subarray(-bundle.metadata.fileSize));
    const { image = original } = await decodeExtras(bundle, original);
    image.slice(0, 65536);
    image.slice(Math.max(0, image.size - 65536));
  }
}

// values of json that travel as bytes. binary parts are written as a list of numbers.
const packed = value => encode(JSON.stringify(value, (_, item) => item instanceof Uint8Array ? { base64: Buffer.from(item).toString('base64') } : item));
const unpacked = bytes => JSON.parse(decode(bytes), (_, item) => typeof item?.base64 === 'string' ? new Uint8Array(Buffer.from(item.base64, 'base64')) : item);
const asValue = (random, input) => {
  // most changes leave the whole readable.
  const value = JSON.parse(decode(input));
  return encode(JSON.stringify(mutateValue(random, value, random.pick([0.01, 0.03, 0.1]))));
};

const header = `#ifndef A\n#define A\n#include <stdint.h>\n#include "b.h"\n#define SIZE 4\n#define TWICE(x) ((x) * 2)\n#if defined(SIZE)\ntypedef struct point { int x, y[SIZE]; /* a */ } point_t;\n#elif 0\n#else\n#endif\nenum e { A1 = 1, B1 };\nint f(point_t *p, ...);\n#endif\n`;
const words = ['#define ', '#include ', '#if ', '#ifdef ', '#ifndef ', '#elif ', '#else', '#endif', '#undef ', 'defined(', '(', ')', '\\\n', '\n', '/*', '*/', '//', '"', "'", '##', '#', 'A', 'SIZE', 'TWICE', ',', ' && ', ' || ', ' > 3', '!', '0', '1', '"b.h"', '<stdint.h>'];
const mix = (list, most = 5) => (random, input) => {
  let text = decode(input);
  for (let left = 1 + random.few(most); left; left--) {
    const at = random.below(text.length + 1), end = at + (random.chance(0.5) ? random.few(20) : 0);
    text = text.slice(0, at) + random.pick(random.chance(0.8) ? list : texts) + text.slice(end);
  }
  return encode(text.slice(0, 100000));
};

const pack = () => {
  const format = encode('pfn point "xx a b"\n');
  const manifest = { format: 'rzweb-data', schema: 1, name: 'pack', version: '1', engine: '0.9.1', license: 'MIT', source: 'here', files: { 'format/a': { bytes: format.length, sha256: sha256(format) } } };
  return { manifest, files: { 'format/a': format } };
};

function zip(files) {
  const parts = [], list = [];
  let at = 0;
  for (const [name, data] of files) {
    const plain = encode(name), bytes = zlib.deflateRawSync(data);
    const common = Buffer.alloc(26);
    [[20, 0], [0x800, 2], [8, 4]].forEach(([value, offset]) => common.writeUInt16LE(value, offset));
    [[crc32(data), 10], [bytes.length, 14], [data.length, 18]].forEach(([value, offset]) => common.writeUInt32LE(value >>> 0, offset));
    common.writeUInt16LE(plain.length, 22);
    parts.push(u32(0x04034b50), common, plain, bytes);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    list.push(u32(0x02014b50), Buffer.from([20, 0]), common, tail, plain);
    at += 30 + plain.length + bytes.length;
  }
  const directory = Buffer.concat(list), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return joined(...parts, directory, end);
}

const containers = process.env.RZWEB_CONTAINERS;
const programs = () => formats.filter(({ length }) => length < 200000);
const sourceOf = data => ({ data, size: data.length, read: (at, target) => target.set(data.subarray(at, at + target.length)) });

export const targets = {
  archives: {
    samples: archives,
    change: (random, input, others) => mend(random, mutate(random, input, others)),
    read(bytes) {
      const archive = Archive.open(sourceOf(bytes), 'sample');
      if (archive) open(archive);
    },
  },
  inside: {
    samples: () => [...programs().slice(0, 12), ...archives().filter(({ length }) => length < 60000).slice(0, 25).map(data => joined(new Uint8Array(700).fill(9), data))],
    read(bytes) {
      open(Archive.search(sourceOf(bytes), 'sample'));
      lookAt(sourceOf(bytes));
    },
  },
  'project files': {
    async samples() {
      const parts = projectParts();
      return [sealed(parts), encodeProjectBundle('a', parts.binary, parts.rzdb), await writeProject('a', parts.binary, parts.rzdb, { runtime: '1', achievedDepth: 0 })];
    },
    change(random, input, others) {
      const bytes = mutate(random, input, others);
      if (bytes.length > 60) bytes.set(createHash('sha256').update(bytes.subarray(0, -32)).digest(), bytes.length - 32);
      return bytes;
    },
    read: readBundle,
  },
  'project values': {
    samples: () => [packed(projectParts())],
    change: asValue,
    async read(bytes) {
      let file;
      try {
        file = sealed(unpacked(bytes));
      } catch { return; }
      await readBundle(file);
    },
  },
  'large projects': {
    samples: async () => [await largeProject(largeParts())],
    change: mutate,
    read: readLarge,
  },
  'large project values': {
    samples: () => [packed(largeParts())],
    change: asValue,
    async read(bytes) {
      let file;
      try {
        file = await largeProject(unpacked(bytes));
      } catch { return; }
      await readLarge(file);
    },
  },
  'project previews': {
    samples: () => {
      const { binary, name, metadata, extras: { notes, bookmarks } } = projectParts();
      const meta = JSON.stringify([{ type: 'C', str: 'note' }, { type: 'd' }]);
      return [packed({ version: 4, name, binary: Uint8Array.of(0), metadata: { ...metadata, workingHash: metadata.originalHash, fileSize: binary.length }, extras: { notes, bookmarks }, text: rzdbText, meta })];
    },
    change: asValue,
    async read(bytes) {
      let file;
      try {
        const { text, meta, ...parts } = unpacked(bytes);
        file = sealed({ ...parts, rzdb: encode(text + `0x2000=${typeof meta === 'string' ? meta : JSON.stringify(meta)}\n`) });
      } catch { return; }
      await previewProject(file);
    },
  },
  'analysis records': {
    samples: () => [packed({ ...record, files: [{ path: 'a.h', role: 'header', sha256: 'a'.repeat(64), size: 5, addedAt: 5 }], work: { base: '0x1000', items: [{ kind: 'comment', address: '0x1000', offset: 5, value: 'x' }, { kind: 'prototype', address: '0x1000', offset: null, value: { returns: 'int', parameters: [] } }] },
      maps: { front: [{ fd: 3, offset: 0, address: '0x1000', size: 5, perm: 'r-x', name: 'a' }], removed: [] } })],
    change: asValue,
    read: bytes => { readRecord(joined(encode(rzdbText + '\n/rzweb\nanalysis='), bytes, encode('\n'))); },
  },
  'program headers': {
    samples: programs,
    read(bytes) {
      const file = FileBytes.of(bytes);
      const notes = readElfNotes(file);
      readElfDebugIdentity(file);
      wantedDebug(file);
      debugNote(file);
      splitNote(file);
      fileHeader(bytes.slice(0, 4096).buffer);
      findMarks(sourceOf(bytes));
      return notes;
    },
  },
  'debug files': {
    // a program and what belongs to it. without the samples of the page's tests only programs are left.
    samples: () => (containers ? [['point.exe', 'point.pdb'], ['point.macho', 'point.dsym'], ['shapes-stripped', 'shapes.debug']] : []).map(pair => pair.map(name => new Uint8Array(readFileSync(join(containers, name)))))
      .concat(programs().slice(0, 30).map(data => [data, data])).map(packed),
    change(random, input, others) {
      const pair = unpacked(input), at = random.below(2);
      pair[at] = mutate(random, pair[at], [unpacked(random.pick(others))[at]]);
      return packed(pair);
    },
    read(bytes) {
      const [program, debug] = unpacked(bytes);
      mayBeDebugFile(debug);
      matchDebugFile(FileBytes.of(program), debug);
    },
  },
  'headers of c': {
    samples: () => [encode(header)],
    change: mix(words, 8),
    read: bytes => { joinHeaders([{ name: 'a.h', text: decode(bytes) }, { name: 'b.h', text: '#include "a.h"\n#define THREE SIZE\nint three[THREE];\n' }]); },
  },
  'packs of signatures': {
    samples: () => [packed(pack())],
    change: asValue,
    async read(bytes) {
      let data;
      try {
        const { manifest, files } = unpacked(bytes);
        data = zip([['manifest.json', encode(JSON.stringify(manifest))], ...Object.entries(files)]);
      } catch { return; }
      await readReferenceData('a.zip', data, '0.9.1');
    },
  },
  'layouts of text': {
    samples: () => [packed({ form: 'ihex', end: '\n', items: [[0, 0, 4, 2], 'x', [16, ':0400100001020304E2']], size: 12 }), packed({ form: 'srec', end: '\n', lower: true, items: [[1, 0, 16, 3]], size: 48 })],
    change: asValue,
    read(bytes) {
      const { size, ...layout } = unpacked(bytes) ?? {};
      if (!Number.isSafeInteger(size) || size < 0 || size > 1 << 22 || !isLayout(layout, size)) return;
      const file = FileBytes.of(new Uint8Array(size));
      const parts = [];
      for (const part of writeText(layout, file, file)) parts.push(part);
      const format = hexText.find(({ id }) => id === layout.form);
      if (format) Archive.open(sourceOf(joined(...parts)), 'a');
    },
  },
  'small texts': {
    samples: () => ['1+2*(3-0x10)', '[0x10:4]+entry0', '"a b" c; s 0x10; pd 5 @ main', '{"a":18446744073709551615,"b":[1e400,"\\u0000"]}', '0x1000', 'de ad ?? be ef', '#link=near.80.' + 'a'.repeat(43)].map(encode),
    change: mix([...'0123456789abcdefx+-*/()[]{}:;@"\'\\|&^%~<>?!=., \n#$'], 6),
    read(bytes) {
      const text = decode(bytes);
      readExpression(text);
      statements(text);
      writesBytes(text);
      decodeOutput(bytes, 1 << 20);
      literal(text);
      addressValue(text);
      address64(text);
      readLink(text);
      for (const clean of [cleanName, projectName, shownName]) if (/[\u202e\x07]/.test(clean(text))) throw new TypeError('a name keeps a mark that hides something');
      for (const kind of ['hex', 'string', 'int', 'float']) {
        try { bytePattern({ kind, text }); } catch (error) { if (error.constructor !== Error && error.constructor.name !== 'ToolError') throw error; }
      }
      try { parsePattern(text); } catch (error) { if (error.constructor !== Error && error.constructor.name !== 'ToolError') throw error; }
      if (textSize(text) < 0) throw new TypeError();
      try { JSON.parse(text); } catch { return; }
      parseNativeJson(text);
    },
  },
};
