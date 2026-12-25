// an x86-64 executable of [name, code] pairs with a symbol for each function, from 0x401000 on in steps of 16 bytes.
// code is hex, and call:name in it calls another function.
export function elf(functions) {
  const base = 0x400000, code = 0x1000;
  let end = code;
  const rows = functions.map(([name, text]) => {
    const parts = text.split(' ');
    const row = { name, parts, at: end, size: parts.reduce((sum, part) => sum + (part.startsWith('call:') ? 5 : part.length / 2), 0) };
    end += Math.ceil(row.size / 16) * 16;
    return row;
  });
  const utf8 = text => new TextEncoder().encode(text);
  const strings = utf8('\0' + rows.map(row => row.name).join('\0') + '\0');
  const titles = utf8('\0.text\0.symtab\0.strtab\0.shstrtab\0');
  const symbols = end, text = symbols + (rows.length + 1) * 24, title = text + strings.length;
  const table = Math.ceil((title + titles.length) / 8) * 8;
  const file = new Uint8Array(table + 5 * 64);
  const view = new DataView(file.buffer);
  const words = (at, ...values) => values.forEach((value, i) => view.setUint32(at + i * 4, value, true));
  const longs = (at, ...values) => values.map(BigInt).forEach((value, i) => words(at + i * 8, Number(value & 0xffffffffn), Number(value >> 32n)));
  file.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]);
  words(16, 2 | 62 << 16, 1);
  longs(24, base + code, 64, table);
  words(52, 64 | 56 << 16, 1 | 64 << 16, 5 | 4 << 16);
  words(64, 1, 5);
  longs(72, 0, base, base, symbols, symbols, 4096);
  const places = new Map(rows.map(row => [row.name, row.at]));
  let name = 1;
  rows.forEach((row, i) => {
    let at = row.at;
    for (const part of row.parts) {
      if (part.startsWith('call:')) {
        file[at] = 0xe8;
        view.setInt32(at + 1, places.get(part.slice(5)) - at - 5, true);
        at += 5;
      } else for (let digit = 0; digit < part.length; digit += 2) file[at++] = parseInt(part.slice(digit, digit + 2), 16);
    }
    words(symbols + (i + 1) * 24, name, 0x12 | 1 << 16);
    longs(symbols + (i + 1) * 24 + 8, base + row.at, row.size);
    name += utf8(row.name).length + 1;
  });
  file.set(strings, text);
  file.set(titles, title);
  const section = (n, id, type, flags, address, offset, size, link, info, align, entry) => {
    words(table + n * 64, id, type);
    longs(table + n * 64 + 8, flags, address, offset, size);
    words(table + n * 64 + 40, link, info);
    longs(table + n * 64 + 48, align, entry);
  };
  section(1, 1, 1, 6, base + code, code, end - code, 0, 0, 16, 0);
  section(2, 7, 2, 0, 0, symbols, (rows.length + 1) * 24, 3, 1, 8, 24);
  section(3, 15, 3, 0, 0, text, strings.length, 0, 0, 1, 0);
  section(4, 23, 3, 0, 0, title, titles.length, 0, 0, 1, 0);
  return file;
}

// one program in two builds. a branch of pick leads somewhere else, round_up is called align_up,
// legacy is gone, and extra is new and longer, so that total starts 16 bytes later.
const same = {
  _start: 'call:main 89c7 b83c000000 0f05',
  roundUp: '8d470f 83e0f0 c3',
  total: '55 4889e5 57 call:pick 5f 01f8 5d c3',
};
const main = rounds => '55 4889e5 bf05000000 call:pick 89c7 call:' + rounds + ' 89c7 call:total 5d c3';
const pick = branch => '85ff ' + branch + ' 83ff01 7409 b801000000 83c002 c3 b803000000 ebf5';

export const before = () => elf([['_start', same._start], ['main', main('round_up')], ['pick', pick('740a')],
  ['round_up', same.roundUp], ['legacy', 'b807000000 c3'], ['total', same.total]]);
export const after = () => elf([['_start', same._start], ['main', main('align_up')], ['pick', pick('740e')],
  ['align_up', same.roundUp], ['extra', 'b801000000 c1e004 83c009 83c007 83e803 c3'], ['total', same.total]]);

// what a comparison has to say about them, from reading the source above.
export const expected = {
  functions: [
    'changed pick', // one branch
    'changed round_up align_up',
    'added extra',
    'moved main', // the call of total is 16 bytes longer
    'moved total',
    'removed legacy',
  ],
  symbols: ['added extra', 'changed round_up align_up', 'moved total', 'removed legacy'],
};
