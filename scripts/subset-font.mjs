// subset-font.mjs <in.ttf> <out.woff2> <ranges>: keeps the characters of the ranges (20-7e,a0-17f) and their kerning.
// glyph numbers stay, so the kerning table can be copied. a font without a needed character is no error.
import fs from 'node:fs';
import zlib from 'node:zlib';

const [input, output, ranges] = process.argv.slice(2);
const font = fs.readFileSync(input);
const tables = new Map();
for (let i = 0; i < font.readUInt16BE(4); i++) {
  const at = 12 + 16 * i;
  tables.set(font.toString('latin1', at, at + 4), font.subarray(font.readUInt32BE(at + 8), font.readUInt32BE(at + 8) + font.readUInt32BE(at + 12)));
}
const wanted = ranges.split(',').map(range => range.split('-').map(value => parseInt(value, 16))).map(([from, to = from]) => [from, to]);
const inRange = code => wanted.some(([from, to]) => code >= from && code <= to);

const glyphs = new Map();
const cmap = tables.get('cmap');
for (let i = 0; i < cmap.readUInt16BE(2); i++) {
  const sub = cmap.subarray(cmap.readUInt32BE(8 + 8 * i));
  if (sub.readUInt16BE(0) === 4) {
    const count = sub.readUInt16BE(6) / 2;
    for (let s = 0; s < count; s++) {
      const end = sub.readUInt16BE(14 + 2 * s), start = sub.readUInt16BE(16 + 2 * count + 2 * s);
      const delta = sub.readUInt16BE(16 + 4 * count + 2 * s), at = 16 + 6 * count + 2 * s, offset = sub.readUInt16BE(at);
      for (let code = start; code <= end && code < 0xffff; code++) {
        let glyph = offset ? sub.readUInt16BE(at + offset + 2 * (code - start)) : code;
        if (glyph || !offset) glyph = (glyph + delta) & 0xffff;
        if (glyph && inRange(code)) glyphs.set(code, glyph);
      }
    }
  }
}

const long = tables.get('head').readInt16BE(50) === 1;
const loca = tables.get('loca'), glyf = tables.get('glyf'), total = tables.get('maxp').readUInt16BE(4);
const place = glyph => long ? loca.readUInt32BE(4 * glyph) : 2 * loca.readUInt16BE(2 * glyph);
const keep = new Set([0, ...glyphs.values()]);
for (const glyph of keep) {
  const data = glyf.subarray(place(glyph), place(glyph + 1));
  if (data.length && data.readInt16BE(0) < 0) {
    for (let at = 10, more = true; more;) {
      const flags = data.readUInt16BE(at);
      keep.add(data.readUInt16BE(at + 2));
      at += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
      more = Boolean(flags & 0x20);
    }
  }
}

const parts = [], places = Buffer.alloc(4 * (total + 1));
let size = 0;
for (let glyph = 0; glyph < total; glyph++) {
  places.writeUInt32BE(size, 4 * glyph);
  if (!keep.has(glyph)) continue;
  const data = glyf.subarray(place(glyph), place(glyph + 1)), padded = Buffer.alloc((data.length + 3) & ~3);
  data.copy(padded);
  parts.push(padded);
  size += padded.length;
}
places.writeUInt32BE(size, 4 * total);

const runs = [];
for (const [code, glyph] of [...glyphs].sort(([a], [b]) => a - b)) {
  const last = runs.at(-1);
  if (last && last.end === code - 1 && last.delta === ((glyph - code) & 0xffff)) last.end = code;
  else runs.push({ start: code, end: code, delta: (glyph - code) & 0xffff });
}
runs.push({ start: 0xffff, end: 0xffff, delta: 1 });
const count = runs.length, map = Buffer.alloc(12 + 16 + 8 * count), power = 2 ** Math.floor(Math.log2(count));
map.writeUInt16BE(1, 2); map.writeUInt16BE(3, 4); map.writeUInt16BE(1, 6); map.writeUInt32BE(12, 8);
map.writeUInt16BE(4, 12); map.writeUInt16BE(16 + 8 * count, 14); map.writeUInt16BE(2 * count, 18);
map.writeUInt16BE(2 * power, 20); map.writeUInt16BE(Math.log2(power), 22); map.writeUInt16BE(2 * (count - power), 24);
runs.forEach(({ start, end, delta }, i) => {
  map.writeUInt16BE(end, 26 + 2 * i);
  map.writeUInt16BE(start, 28 + 2 * count + 2 * i);
  map.writeUInt16BE(delta, 28 + 4 * count + 2 * i);
});

const head = Buffer.from(tables.get('head')), post = Buffer.from(tables.get('post').subarray(0, 32));
head.writeInt16BE(1, 50);
post.writeUInt32BE(0x00030000, 0);
const result = new Map([['cmap', map], ['glyf', Buffer.concat(parts)], ['loca', places], ['head', head], ['post', post]]);
for (const name of ['hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'cvt ', 'fpgm', 'prep', 'gasp', 'GPOS', 'GDEF']) if (tables.has(name)) result.set(name, tables.get(name));

const known = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB'];
const base128 = value => { const bytes = [value & 127]; while (value >>= 7) bytes.unshift(128 | (value & 127)); return bytes; };
const order = [...result].sort(([a], [b]) => known.indexOf(a) - known.indexOf(b));
// 3 in the upper bits marks an outline table without the format's own packing.
const directory = Buffer.from(order.flatMap(([name, data]) => [known.indexOf(name) | (name === 'glyf' || name === 'loca' ? 0xc0 : 0), ...base128(data.length)]));
const body = zlib.brotliCompressSync(Buffer.concat(order.map(([, data]) => data)), { params: { [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_FONT, [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_LGWIN]: 24 } });
const start = Buffer.alloc(48), length = (48 + directory.length + body.length + 3) & ~3;
start.write('wOF2', 0, 'latin1'); font.copy(start, 4, 0, 4); start.writeUInt32BE(length, 8); start.writeUInt16BE(order.length, 12);
start.writeUInt32BE(12 + 16 * order.length + order.reduce((sum, [, data]) => sum + ((data.length + 3) & ~3), 0), 16); start.writeUInt32BE(body.length, 20); start.writeUInt16BE(1, 24);
const file = Buffer.alloc(length);
Buffer.concat([start, directory, body]).copy(file);
fs.writeFileSync(output, file);
console.log(`${output}: ${glyphs.size} characters, ${keep.size} outlines, ${file.length} bytes`);
