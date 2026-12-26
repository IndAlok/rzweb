// a program and its debug file with one source line for each byte of code. the section headers are at the end.
const text = 0x1000;
const ascii = value => new TextEncoder().encode(value);
const joined = parts => {
  const all = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  parts.reduce((at, part) => (all.set(part, at), at + part.length), 0);
  return all;
};
const int = (value, size) => {
  const bytes = new Uint8Array(size);
  new DataView(bytes.buffer).setUint16(0, value & 0xffff, true);
  if (size > 2) new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
};

export function withLines(rows) {
  const note = joined([int(4, 4), int(20, 4), int(3, 4), ascii('GNU\0'), new Uint8Array(20).fill(7)]);
  const head = joined([[1, 1, 0xfb, 14, 13, 0, 1, 1, 1, 1, 0, 0, 0, 1, 0, 0, 1], ascii('\0many.c\0\0\0\0\0')]);
  const program = joined([int(2, 2), int(head.length, 4), head, [0, 9, 2], int(text, 8), new Uint8Array(rows).fill(0x21), [2, 1, 0, 1, 1]]);
  const unit = joined([int(4, 2), int(0, 4), [8, 1], ascii('many.c\0'), int(0, 4), int(text, 8), int(rows, 8)]);
  const debug = [['.debug_info', joined([int(unit.length, 4), unit])], ['.debug_abbrev', Uint8Array.of(1, 0x11, 0, 3, 8, 0x10, 0x17, 0x11, 1, 0x12, 7, 0, 0, 0)],
    ['.debug_line', joined([int(program.length, 4), program])]];
  return [[], debug].map(more => {
    const sections = [['.note.gnu.build-id', note, 7], ['.text', new Uint8Array(more.length ? 0 : 64).fill(0x90), 1], ...more];
    const titles = '\0' + [...sections.map(([name]) => name), '.shstrtab'].join('\0') + '\0';
    const names = ascii(titles);
    let at = 64;
    const places = [...sections, ['.shstrtab', names, 3]].map(([name, data, kind = 1]) => {
      const code = name === '.text';
      const row = joined([int(titles.indexOf('\0' + name + '\0') + 1, 4), int(code && more.length ? 8 : kind, 4), int(code ? 6 : 0, 8), int(code ? text : 0, 8),
        int(at, 8), int(code ? rows : data.length, 8), int(0, 8), int(1, 8), int(0, 8)]);
      at += data.length;
      return row;
    });
    const header = joined([[0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0], int(2, 2), int(62, 2), int(1, 4), int(text, 8), int(0, 8), int(at, 8), int(0, 4),
      int(64, 2), int(0, 2), int(0, 2), int(64, 2), int(places.length + 1, 2), int(places.length, 2)]);
    return joined([header, ...sections.map(([, data]) => data), names, new Uint8Array(64), ...places]);
  });
}
