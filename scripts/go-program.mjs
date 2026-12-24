// a stripped 386 elf with the tables go 1.12 leaves. structs are [name, size, [field, type, offset][]].
export function goProgram(functions, structs = []) {
  const base = 0x10000, bytes = new Uint8Array(0x2000), view = new DataView(bytes.buffer), at = {};
  let end = 0x80;
  const put = (place, ...values) => values.forEach((value, i) => view.setUint32(place + i * 4, value, true));
  const write = (place, words) => bytes.set(new TextEncoder().encode(words), place);
  const take = size => { const place = end; end = (end + size + 15) & ~15; return place; };
  const named = words => { const place = take(words.length + 3); bytes[place + 2] = words.length; write(place + 3, words); return place; };
  write(0, '\x7fELF\x01\x01\x01');
  put(16, 0x30002, 1, base + 0x80, 52, 0x1f00, 0, 0x200034, 0x280001, 0x40005);
  put(52, 1, 0, base, base, 0x1e00, 0x1e00, 7, 0x1000);
  const code = take(functions.length * 16), stop = end;
  for (let i = 0; i < functions.length; i++) bytes.set([0x31, 0xc0, 0xc3], code + i * 16);
  write(take(16), 'go1.12.17');
  const lines = take(0x400);
  put(lines, 0xfffffffb, 0x04010000, functions.length);
  functions.forEach((name, i) => {
    const entry = 0x80 + i * 36, words = 0x200 + i * 64;
    put(lines + 12 + i * 8, base + code + i * 16, entry);
    put(lines + entry, base + code + i * 16, words);
    write(lines + words, name);
  });
  put(lines + 12 + functions.length * 8, base + stop, 0x1f0);
  put(lines + 0x1f0, 1);
  const types = take(16);
  const type = (kind, size, name, ...more) => {
    const place = take(32 + more.length * 4);
    put(place, size, 0, 0, (kind << 24) | 4, 0, 0, named(name) - types, 0, ...more);
    return place;
  };
  Object.assign(at, { int8: type(3, 1, 'int8'), int32: type(5, 4, 'int32'), string: type(24, 8, 'string') });
  for (const [name, size, fields] of structs) {
    const list = take(fields.length * 12);
    fields.forEach(([field, kind, offset], i) => put(list + i * 12, base + named(field), base + at[kind], offset * 2));
    at[name] = type(25, size, 'main.' + name, 0, base + list, fields.length, fields.length);
  }
  const links = take(structs.length * 4), data = take(144);
  put(links, ...structs.map(([name]) => at[name] - types));
  put(data, base + lines, 0x400, 0x400, base + lines + 12, functions.length + 1, functions.length + 1);
  put(data + 40, base + code, base + stop, base + code, base + stop);
  put(data + 100, base + types, base + data);
  put(data + 120, base + links, structs.length, structs.length);
  write(0x1e00, '\0.text\0.gopclntab\0.data\0.shstrtab\0');
  [[1, 1, 6, base + code, code, stop - code], [7, 1, 2, base + lines, lines, 0x400], [18, 1, 3, base + types, types, end - types], [24, 3, 0, 0, 0x1e00, 34]]
    .forEach((part, i) => put(0x1f28 + i * 40, ...part, 0, 0, 1));
  return bytes;
}
