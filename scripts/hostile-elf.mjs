// texts that mean something to html, svg, spreadsheets, markdown, terminals, readers from right to left and rizin itself.
// a page that takes one as more than text gets an element with data-hostile, a call of hostile() or a flag that begins with hostile.
export const texts = [
  '"><b data-hostile onclick=hostile()>', "'><img data-hostile src=x onerror=hostile()>", '</script><script data-hostile>hostile()</script>', '</title></text></style><svg data-hostile onload=hostile()>',
  '&lt;b data-hostile&gt;', '{{constructor.constructor("hostile()")()}}${hostile()}', '=HYPERLINK("https://hostile.test/","open")', '@SUM(1+1)*cmd', '\uff1d1+1',
  '![x](https://hostile.test/a.png)[y](javascript:hostile())', '`</code>```\n# hostile\n<b data-hostile>', '\x1b]8;;https://hostile.test/\x07link\x1b]8;;\x07\x1b]0;hostile\x07\x1b[2J\x1b[6n', 'a\rb\x9b6n\x08\x08',
  '\u202egnp.exe\u2066\u200b\u2028', 'a;f hostile1 @ 1', 'a`f hostile2 @ 2`', 'a"; f hostile3 @ 3; "', 'a\nf hostile4 @ 4\n', 'a @ `f hostile5 @ 5`#', "a'\\\";f hostile6 @ 6;'", 'a|f hostile7 @ 7', 'a > hostile8', '$(f hostile9 @ 9)', '%s%n%99999s', '__proto__', 'constructor', '../../hostile', 'CON', '',
];

const bytes = text => new TextEncoder().encode(text);
const join = parts => {
  const all = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; }
  return all;
};
// texts with a zero after each, and where they begin.
function table(names) {
  const starts = [], parts = [Uint8Array.of(0)];
  let at = 1;
  for (const name of names) {
    const part = join([bytes(name), Uint8Array.of(0)]);
    starts.push(at);
    parts.push(part);
    at += part.length;
  }
  return { starts, data: join(parts) };
}
function struct(...fields) {
  const data = new Uint8Array(fields.reduce((size, [width]) => size + width, 0)), view = new DataView(data.buffer);
  let at = 0;
  for (const [width, value] of fields) {
    if (width === 8) view.setBigUint64(at, BigInt(value), true);
    else if (width === 4) view.setUint32(at, value, true);
    else if (width === 2) view.setUint16(at, value, true);
    else view.setUint8(at, value);
    at += width;
  }
  return data;
}

// a program whose functions, imports, exports, libraries, sections and strings have these names. main uses each string and calls each function.
export function hostileElf(names = texts) {
  const base = 0x400000, codeAt = 0x1000, code = [], functions = [];
  const strings = table(names), dataAt = 0x4000;
  const main = names.length * 12 + 1;
  names.forEach((_, i) => {
    const at = i * 12, call = main + (main % 16 ? 16 - main % 16 : 0) + i * 16;
    functions.push(call);
    // lea rdi, [string] and call.
    code.push(struct([1, 0x48], [1, 0x8d], [1, 0x3d], [4, dataAt + strings.starts[i] - (codeAt + at + 7) >>> 0]), struct([1, 0xe8], [4, call - (at + 12)]));
  });
  code.push(Uint8Array.of(0xc3), new Uint8Array(functions[0] - main).fill(0x90));
  names.forEach((_, i) => code.push(struct([1, 0xb8], [4, i], [1, 0xc3]), new Uint8Array(10).fill(0x90)));
  const text = join(code);
  const symbols = table(['main', ...names]);
  const dynamic = table([...names, ...names, ...names, 'hostile.so']);
  const symbol = (name, info, section, value, size) => struct([4, name], [1, info], [1, 0], [2, section], [8, value], [8, size]);
  const own = [symbol(0, 0, 0, 0, 0), symbol(symbols.starts[0], 0x12, 1, base + codeAt, main), ...names.map((_, i) => symbol(symbols.starts[i + 1], 0x12, 1, base + codeAt + functions[i], 6))];
  const n = names.length;
  const shared = [symbol(0, 0, 0, 0, 0), ...names.map((_, i) => symbol(dynamic.starts[i], 0x12, 0, 0, 0)), ...names.map((_, i) => symbol(dynamic.starts[n + i], 0x12, 1, base + codeAt + functions[i], 6))];
  const places = { text: codeAt, data: dataAt, dynstr: 0x8000, dynsym: 0xc000, dynamic: 0x10000, symtab: 0x12000, strtab: 0x16000, shstrtab: 0x1a000, sections: 0x1e000 };
  const entries = join([...names.map((_, i) => struct([8, 1], [8, dynamic.starts[2 * n + i]])), struct([8, 14], [8, dynamic.starts[3 * n]]), struct([8, 5], [8, base + places.dynstr]), struct([8, 6], [8, base + places.dynsym]),
    struct([8, 10], [8, dynamic.data.length]), struct([8, 11], [8, 24]), struct([8, 0], [8, 0])]);
  const heads = table(['.text', '.rodata', '.dynstr', '.dynsym', '.dynamic', '.symtab', '.strtab', '.shstrtab', ...names]);
  const section = (name, type, flags, at, size, link = 0, info = 0, entry = 0) => struct([4, name], [4, type], [8, flags], [8, flags ? base + at : 0], [8, at], [8, size], [4, link], [4, info], [8, 1], [8, entry]);
  const [textName, dataName, dynstrName, dynsymName, dynamicName, symtabName, strtabName, shstrtabName, ...hostile] = heads.starts;
  const list = [section(0, 0, 0, 0, 0), section(textName, 1, 6, places.text, text.length), section(dataName, 1, 2, places.data, strings.data.length),
    section(dynstrName, 3, 2, places.dynstr, dynamic.data.length), section(dynsymName, 11, 2, places.dynsym, shared.length * 24, 3, 1, 24), section(dynamicName, 6, 2, places.dynamic, entries.length, 3, 0, 16),
    section(symtabName, 2, 0, places.symtab, own.length * 24, 7, 1, 24), section(strtabName, 3, 0, places.strtab, symbols.data.length), section(shstrtabName, 3, 0, places.shstrtab, heads.data.length),
    ...hostile.map((name, i) => section(name, 1, 2, places.data + strings.starts[i], bytes(names[i]).length + 1))];
  const segment = (type, at, size) => struct([4, type], [4, 7], [8, at], [8, base + at], [8, base + at], [8, size], [8, size], [8, 0x1000]);
  const file = new Uint8Array(places.sections + list.length * 64);
  file.set(join([bytes('\x7fELF'), Uint8Array.of(2, 1, 1), new Uint8Array(9), struct([2, 2], [2, 62], [4, 1], [8, base + codeAt], [8, 64], [8, places.sections], [4, 0], [2, 64], [2, 56], [2, 2], [2, 64], [2, list.length], [2, 8]),
    segment(1, 0, places.symtab), segment(2, places.dynamic, entries.length)]));
  for (const [name, data] of Object.entries({ text, data: strings.data, dynstr: dynamic.data, dynsym: join(shared), dynamic: entries, symtab: join(own), strtab: symbols.data, shstrtab: heads.data, sections: join(list) })) file.set(data, places[name]);
  return file;
}
