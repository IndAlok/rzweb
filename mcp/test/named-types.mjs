export const languages = { c: 0x1d, 'c++': 0x21, rust: 0x1c };
export const kinds = ['struct', 'union', 'enum', 'typedef'];

const uleb = value => {
  const bytes = [];
  do bytes.push((value & 0x7f) | (value > 0x7f ? 0x80 : 0)); while (value >>>= 7);
  return bytes;
};
const text = value => [...Buffer.from(value + '\0')];
const u32 = value => [value & 0xff, value >> 8 & 0xff, value >> 16 & 0xff, value >>> 24];

// each row: tag, has children, attributes with forms (name string, size data1, type ref4, language data1).
const abbreviations = [
  [0x11, 1, [0x03, 0x08, 0x13, 0x0b]],
  [0x24, 0, [0x03, 0x08, 0x0b, 0x0b, 0x3e, 0x0b]],
  [0x13, 0, [0x03, 0x08, 0x3c, 0x19]],
  [0x17, 0, [0x03, 0x08, 0x3c, 0x19]],
  [0x04, 0, [0x03, 0x08, 0x3c, 0x19]],
  [0x16, 0, [0x03, 0x08]],
  [0x13, 1, [0x03, 0x08, 0x0b, 0x0b]],
  [0x17, 1, [0x03, 0x08, 0x0b, 0x0b]],
  [0x04, 1, [0x03, 0x08, 0x0b, 0x0b, 0x49, 0x13]],
  [0x16, 0, [0x03, 0x08, 0x49, 0x13]],
  [0x0d, 0, [0x03, 0x08, 0x49, 0x13, 0x38, 0x0b]],
  [0x28, 0, [0x03, 0x08, 0x1c, 0x0b]],
];

export function namedTypes(rows, { language = 'c', whole = false } = {}) {
  const unit = [1, 0, languages[language], 2, ...text(language === 'rust' ? 'i32' : 'int'), 4, 5];
  const int = 14;
  const body = rows.flatMap(({ name, kind }) => {
    const at = kinds.indexOf(kind);
    if (!whole) return [3 + at, ...text(name)];
    const row = [7 + at, ...text(name)];
    if (kind === 'typedef') return [...row, ...u32(int)];
    if (kind === 'enum') return [...row, 4, ...u32(int), 12, ...text(name + '_one'), 1, 0];
    return [...row, 4, 11, ...text('only'), ...u32(int), 0, 0];
  });
  const head = [4, 0, 0, 0, 0, 0, 8];
  const info = Buffer.from([...u32(head.length + unit.length + body.length + 1), ...head, ...unit, ...body, 0]);
  const abbrev = Buffer.from([...abbreviations.flatMap(([tag, children, attributes], i) => [i + 1, ...uleb(tag), children, ...attributes, 0, 0]), 0]);
  const parts = [
    ['', Buffer.alloc(0)], ['.text', Buffer.from([0x31, 0xc0, 0xc3])], ['.debug_info', info], ['.debug_abbrev', abbrev],
  ];
  const names = Buffer.from(['', '.text', '.debug_info', '.debug_abbrev', '.shstrtab'].map(name => name + '\0').join(''));
  parts.push(['.shstrtab', names]);
  const header = Buffer.alloc(64);
  header.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]);
  let offset = 64;
  const table = Buffer.concat(parts.map(([name, data], i) => {
    const row = Buffer.alloc(64);
    if (!i) return row;
    row.writeUInt32LE(names.indexOf('\0' + name + '\0') + 1, 0);
    row.writeUInt32LE(name === '.shstrtab' ? 3 : 1, 4);
    row.writeBigUInt64LE(name === '.text' ? 6n : 0n, 8);
    row.writeBigUInt64LE(BigInt(offset), 24);
    row.writeBigUInt64LE(BigInt(data.length), 32);
    row.writeBigUInt64LE(1n, 48);
    offset += data.length;
    return row;
  }));
  header.writeUInt16LE(1, 16);
  header.writeUInt16LE(62, 18);
  header.writeUInt32LE(1, 20);
  header.writeBigUInt64LE(BigInt(offset), 40);
  header.writeUInt16LE(64, 52);
  header.writeUInt16LE(64, 58);
  header.writeUInt16LE(parts.length, 60);
  header.writeUInt16LE(parts.length - 1, 62);
  return Buffer.concat([header, ...parts.map(([, data]) => data), table]);
}
