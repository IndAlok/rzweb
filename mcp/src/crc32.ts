// eight tables, so that eight bytes take one step.
const tables = new Int32Array(256 * 8);
for (let i = 0; i < 256; i++) {
  let value = i;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  tables[i] = value;
}
for (let i = 256; i < tables.length; i++) tables[i] = (tables[i - 256] >>> 8) ^ tables[tables[i - 256] & 0xff];

// the checksum of zip files and debug links. a long file is given in pieces, each with the result of the ones before it.
export function crc32(data: Uint8Array, before = 0) {
  const t = tables;
  let value = ~before;
  let at = 0;
  for (const end = data.length - 7; at < end; at += 8) {
    const a = value ^ (data[at] | data[at + 1] << 8 | data[at + 2] << 16 | data[at + 3] << 24);
    value = t[1792 + (a & 0xff)] ^ t[1536 + (a >>> 8 & 0xff)] ^ t[1280 + (a >>> 16 & 0xff)] ^ t[1024 + (a >>> 24)] ^
      t[768 + data[at + 4]] ^ t[512 + data[at + 5]] ^ t[256 + data[at + 6]] ^ t[data[at + 7]];
  }
  for (; at < data.length; at++) value = (value >>> 8) ^ t[(value ^ data[at]) & 0xff];
  return ~value >>> 0;
}
