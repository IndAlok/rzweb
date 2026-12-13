import { resolve } from 'node:path';
import { expect, onTestFinished } from 'vitest';
import { addressValue, requireAddress, type Address } from '../analysisModel';
import { readGraph, readListing } from '../listing';
import { findName } from '../navigation';
import { parseNativeJson } from '../nativeJson';
import { fixture, fixtures, parity, reference, startSession, withSample } from './engine';

type Row = { offset: Address; size: number; disasm: string; type: string };

async function open(name: string, analysisDepth = 1) {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name, data: fixture(name) }, { deferAnalysis: true, analysisDepth, enableCache: false });
  await session.startAnalysisJob();
  const start = (fn: string) => session.listFunctions().items.find(item => item.name === fn)!.addr;
  const page = async (address: Address) => readListing(await session.getFunctionDetails(address, true));
  const whole = async (address: Address) => readListing(await session.getFunctionDetails(address));
  return { session, start, page, whole };
}

const printed = (text: string) => [...text.matchAll(/^\W+(0x[0-9a-f]{8,}) [ ~]*(.*)$/gm)].map(([, at, rest]) =>
  ({ at: requireAddress(at), text: rest }));
// native reads past the end of a map.
const inside = (text: string, end: number) => text.split('\n').filter(line => !(Number(/0x[0-9a-f]{8,}/.exec(line)?.[0]) >= end)).join('\n');

function expectPrinted(lines: Row[], text: string) {
  const native = printed(text);
  expect(lines.map(line => requireAddress(line.offset))).toEqual(native.map(row => row.at));
  lines.forEach((line, i) => {
    if (line.type === 'data') expect([native[i].text.startsWith(line.disasm.split('\n')[0]), text.includes(line.disasm)]).toEqual([true, true]);
    else expect(native[i].text).not.toMatch(/^\.(string|byte|word|dword|qword) /);
  });
}

parity('names the labels and references that native reports for every row', async () => {
  const { start, whole } = await open('debug-pie');
  const { ops } = parseNativeJson(reference(resolve(fixtures!, 'debug-pie'), ['aa;pdfj @ main'])[0]);
  const { lines } = await whole(start('main'));
  const refs = (rows?: { addr: Address; type: string }[]) => (rows ?? []).map(({ addr, type }) => ({ addr, type }));
  expect(lines.map(line => [line.offset, line.xrefs, line.flags, line.fn])).toEqual(ops.map((op: Record<string, never>) =>
    [op.offset, refs(op.xrefs_to), op.flags ?? [], op.fcn_addr]));
  expect(lines.map(line => line.refs)).toEqual(ops.map((op: Record<string, never>) =>
    refs(op.xrefs_from).filter(ref => ref.addr !== op.jump && (ref.addr !== op.fail || op.type === 'call'))));
  expect(lines.flatMap(line => line.refs).some(ref => ref.type === 'DATA')).toBe(true);
});

parity('separates typed globals from the strings behind them', async () => {
  const { page } = await open('tables', 2);
  const [text] = reference(resolve(fixtures!, 'tables'), ['aaa;pd 64 @ 0x402000']);
  const { lines } = await page(0x402000);
  // native starts the line of a global with its address.
  const native = [...text.matchAll(/^(?:\W+(0x[0-9a-f]{8}) [ ~]*(.*)|(0x[0-9a-f]{8}) : .*)$/gm)];
  expect(lines.map(line => requireAddress(line.offset))).toEqual(native.map(([, row, , global]) => requireAddress(row ?? global)));
  lines.forEach((line, i) => {
    const [global, , row] = native[i];
    if (!row) expect([line.type, line.disasm.split('\n')[1]]).toEqual(['data', global]);
    else if (/^\./.test(row)) expect([line.type, row.startsWith(line.disasm)]).toEqual(['data', true]);
    else expect(line.type).not.toBe('data');
  });
  expect(lines.find(line => line.flags.includes('str.north'))!.disasm).toBe('.string "north" ; len=6');
});

parity('steps back as native does and meets the same pages again', async () => {
  const { start, page } = await open('debug-pie');
  const main = start('main');
  const { previous } = await page(main);
  const [back, maps] = reference(resolve(fixtures!, 'debug-pie'), ['aa;pdj -64 @ main', 'omlj']);
  const text = parseNativeJson(maps).find((map: { from: number; to: number }) => map.from <= Number(main) && Number(main) < map.to);
  expect(previous).toBe(parseNativeJson(back).find((op: Row) => op.offset >= text.from).offset);

  const first = await page(text.from);
  const pages = [first];
  while (Number(pages[pages.length - 1].next) < text.to) pages.push(await page(pages[pages.length - 1].next!));
  expect(pages.length).toBeGreaterThan(2);
  const last = pages[pages.length - 1];
  expect(Number(last.next)).toBeGreaterThanOrEqual(text.to);
  const beyond = await page(last.next!);
  expect(beyond.lines[0].offset).toBe(last.next);
  const before = await page(beyond.previous!);
  const end = before.lines[before.lines.length - 1];
  expect(Number(end.offset) + end.size).toBe(text.to);
  expect((await page(first.next!)).previous).toBe(first.lines[0].offset);
});

parity('lists strings as strings, with their labels', async () => {
  const { session, page } = await open('tables');
  const { lines, next } = await page(0x402000);
  const path = resolve(fixtures!, 'tables');
  expectPrinted(lines, reference(path, ['aa;pd 64 @ 0x402000'])[0]);
  const north = lines.find(line => line.flags.includes('str.north'))!;
  expect(north).toMatchObject({ offset: 0x402012, size: 6, bytes: '6e6f72746800', type: 'data', disasm: '.string "north" ; len=6' });
  expect([north.jump, north.fail, north.refs]).toEqual([undefined, undefined, []]);
  expect(lines.some(line => Number(line.offset) > 0x402012 && Number(line.offset) < 0x402018)).toBe(false);
  expect(next).toBe(Number(lines[63].offset) + lines[63].size);
  expect(session.mappedPage('0x401106').instructions[0].text).toBe('push rbp');
});

parity('shows a range that was marked as data like native, and the code again without the mark', async () => {
  const { session, start, page, whole } = await open('tables');
  const path = resolve(fixtures!, 'tables');
  const main = start('main');
  const before = [await page(main), await whole(main)];
  const second = before[0].lines[1].offset;
  const at = requireAddress(second);
  for (const bytes of [8, 12]) {
    await session.editInstruction(second, { kind: 'mark-data', bytes });
    const [linear, listed] = reference(path, [`aa;Cd ${bytes} @ ${at};pd 64 @ main`, 'pdf @ main']);
    const after = [await page(main), await whole(main)];
    expectPrinted(after[0].lines, inside(linear, 0x40119d));
    expectPrinted(after[1].lines, listed);
    for (const { lines } of after) {
      expect(lines[1]).toMatchObject({ offset: second, size: bytes, type: 'data' });
      expect(lines[1].bytes).toHaveLength(bytes * 2);
    }
    await session.editInstruction(second, { kind: 'clear-data' });
  }
  expect((await page(main)).lines).toEqual(before[0].lines);
  expect((await whole(main)).lines).toEqual(before[1].lines);

  await session.editInstruction(second, { kind: 'mark-data', bytes: 8 });
  expect(session.mappedPage(at).instructions[0]).toMatchObject({ address: at, text: '.qword 0x8948fc7d89e58948', jump: null });
});

parity('keeps comments, labels and references on a data row', async () => {
  const { session, page } = await open('tables');
  await session.editAnnotation({ kind: 'comment', address: 0x402012, value: 'café\nfirst name' });
  const { lines } = await page(0x402012);
  expect(lines[0]).toMatchObject({ comment: 'café\nfirst name', flags: ['str.north'] });
  const path = resolve(fixtures!, 'tables');
  const [pointers] = reference(path, ['aa;axtj @ 0x404020']);
  const table = (await page(0x404000)).lines.find(line => line.offset === 0x404020)!;
  expect(table.flags).toContain('obj.names');
  expect(table.xrefs).toEqual(parseNativeJson(pointers).map((ref: { from: number; type: string }) => ({ addr: ref.from, type: ref.type })));
});

parity('steps over undecodable words as native does, and back from a small map', async () => {
  const { page } = await open('mips.o');
  const [text] = reference(resolve(fixtures!, 'mips.o'), ['aa;pd 5 @ 0x8000000']);
  const { lines, next } = await page(0x8000000);
  expect(lines.slice(0, 5).map(line => requireAddress(line.offset))).toEqual(printed(text).map(row => row.at));
  expect(lines[0]).toMatchObject({ size: 4, bytes: '7f454c46', disasm: 'invalid' });
  expect(Number((await page(next!)).previous)).toBeLessThan(Number(next));
});

parity('gives a typed global variable its own row', async () => {
  const { page } = await open('dwarf4');
  const path = resolve(fixtures!, 'dwarf4');
  const [global, text] = reference(path, ['aa;avglj', 'pD 12 @ obj.origin']);
  const [{ addr, size }] = parseNativeJson(global);
  const at = addressValue(addr)!;
  const { lines, next } = await page(Number(at) - 8);
  const row = lines.find(line => line.offset === at)!;
  expect(row).toMatchObject({ size, type: 'data', disasm: text });
  expect(row.flags).toContain('obj.origin');
  expect([lines[lines.length - 1], next]).toEqual([row, Number(at) + size]);
  expect((await page(at)).lines).toEqual([row]);
});

// the release's text omits member gaps and mixes up array members.
withSample('globals', parity)('lists every member of a typed global where the compiler put it', async () => {
  const { page } = await open('globals');
  const names = ['padded', 'packed', 'points', 'count'];
  const [symbols, count] = reference(resolve(fixtures!, 'globals'), ['aa;isj', 'pD 4 @ obj.count']);
  const known = (parseNativeJson(symbols) as { name: string; vaddr: number; size: number }[]).filter(({ name }) => names.includes(name))
    .sort((a, b) => a.vaddr - b.vaddr);
  expect(known.map(({ name }) => name)).toEqual(names);
  const at = known.map(({ vaddr }) => vaddr);
  const { lines } = await page(at[0]);
  const rows = lines.filter(line => line.type === 'data');
  expect(rows.map(({ offset, size }) => [offset, size])).toEqual(known.map(({ vaddr, size }) => [vaddr, size]));
  expect(lines.map(({ offset, size }) => Number(offset) + size).slice(0, -1)).toEqual(lines.slice(1).map(({ offset }) => offset));
  const text = (title: string, start: number, members: [number, string][]) =>
    [title, ...members.map(([offset, member]) => '0x' + (start + offset).toString(16).padStart(8, '0') + ' : ' + member)].join('\n');
  expect(rows.map(line => line.disasm)).toEqual([
    text('(struct pad padded)', at[0], [[0, 'tag = "p"'], [4, 'x = 1'], [8, 's = 2']]),
    text('(struct tight [2] packed)', at[1], [[0, '[0].tag = "t"'], [1, '[0].x = 3'], [5, '[0].s = 4'], [7, '[1].tag = "u"'], [8, '[1].x = 5'], [12, '[1].s = 6']]),
    text('(struct point [2] points)', at[2], [[0, '[0].x = 7'], [4, '[0].y = 8'], [8, '[1].x = 9'], [12, '[1].y = -10']]),
    count,
  ]);
});

parity('draws the blocks and branches that native reports and marks the ones outside of the function', async () => {
  const { session, start } = await open('debug-pie');
  const names = ['main', 'sym.sum', 'entry.init0'];
  const reports = reference(resolve(fixtures!, 'debug-pie'), names.flatMap((name, i) => [(i ? '' : 'aa;') + 'agf json @ ' + name, 'afbj @ ' + name]));
  const outside: Address[][] = [];
  for (const [i, name] of names.entries()) {
    const { nodes } = parseNativeJson(reports[2 * i]) as { nodes: { id: number; offset: number; out_nodes: number[] }[] };
    const blocks = parseNativeJson(reports[2 * i + 1]) as { addr: number; jump?: number }[];
    const graph = readGraph(await session.getFunctionDetails(start(name), false, true));
    const offsets = (list: { offset?: Address }[]) => list.map(node => node.offset).sort();
    expect(offsets(graph.nodes)).toEqual(offsets(nodes));
    outside.push(graph.nodes.flatMap(({ offset, external }) => external ? [offset!] : []));
    expect(outside[i]).toEqual(nodes.map(node => node.offset).filter(at => blocks.every(block => block.addr !== at)));
    const at = new Map(nodes.map(node => [node.id, node.offset]));
    // agf gives a block without a branch a self edge.
    const branches = nodes.filter(node => blocks.some(block => block.addr === node.offset && block.jump !== undefined))
      .flatMap(node => node.out_nodes.map(id => [node.offset, at.get(id)].join()));
    const places = new Map(graph.nodes.map(node => [node.id, node.offset]));
    expect(graph.edges.map(edge => [places.get(edge.source), places.get(edge.target)].join()).sort()).toEqual(branches.sort());
  }
  expect(outside.map(list => list.length)).toEqual([0, 0, 1]);
});

// native names riscv functions after their first label, and misses auipc+jalr targets.
const riscv = {
  titles: { 'loc..L0(': 'sym.inc(', 'loc..L0_0x8000048()': 'int sym.main(int argc, char **argv, char **envp)', 'loc..L0_0x8000068(': 'sym.total(',
    'loc..L0_0x80000e8(': 'sym.choose(', 'loc..L0_0x8000168(': 'sym.run(' },
  calls: { '0x08000058': 'sym.inc', '0x08000194': 'sym.total', '0x0800019c': 'sym.choose' },
};
function withSymbols(text: string) {
  return text.split('\n').filter(line => !/^\s*;-- (main|run):$/.test(line)).map(line => {
    const title = Object.entries(riscv.titles).find(([label]) => line.trimStart().startsWith(label));
    if (title) return line.replace(...title);
    const call = Object.entries(riscv.calls).find(([at]) => line.startsWith(at));
    return call ? line.padEnd(71) + '; ' + call[1] : line;
  }).join('\n');
}

// native has no msp430 relocations. the file's follow their code, labelled at the target.
const relocation = /; RELOC (TARGET )?0 (\S+)[^;]*/;
function withoutRelocations(rows: { at: Address | null; text: string }[]) {
  const names = rows.flatMap(({ text }) => { const found = relocation.exec(text); return found && !found[1] ? [found[2]] : []; });
  return { names, rows: rows.filter(({ text }) => !/^\s*;-- (inc|total|choose):$/.test(text))
    .map(row => relocation.test(row.text) ? { ...row, text: row.text.replace(relocation, '').trimEnd() } : row) };
}

parity('lists the instructions of an architecture without pseudo syntax as native does', async () => {
  const settings = 'e asm.pseudo=false;e asm.offset=true;e asm.bytes=false;e asm.lines=false;e asm.xrefs=false;e asm.sub.names=true;e asm.sub.var=true;';
  for (const name of ['rv.o', 'sparc.o', 'msp430.o', 'answer.class']) {
    const { session } = await open(name);
    const relocated: string[] = [];
    for (const { addr } of session.listFunctions().items) {
      const listing = session.getDecompilation(addr, 'pseudo');
      let ours: { at: Address | null; text: string }[] = listing.code.trimStart().split('\n').map((text, i) => ({ at: listing.addresses[i], text }));
      let [native] = reference(resolve(fixtures!, name), ['aa;' + settings + 'pdf @ ' + requireAddress(addr)], ['-e', 'scr.utf8=false']);
      if (name === 'rv.o') native = withSymbols(native);
      if (name === 'msp430.o') {
        const { names, rows } = withoutRelocations(ours);
        relocated.push(...names);
        ours = rows;
      }
      const rows = native.trimEnd().split('\n').map(line => /^(?:(0x[0-9a-f]+) {2,})?(.*)$/.exec(line)!);
      expect(listing.addresses, name).toHaveLength(listing.code.trimStart().split('\n').length);
      expect(ours.map(({ at }) => at), name).toEqual(rows.map(([, at]) => at ? requireAddress(at) : null));
      expect(ours.map(({ text }) => text), name).toEqual(rows.map(([, , text]) => text));
      expect(listing.notice).toContain('Showing plain disassembly.');
    }
    if (name === 'msp430.o') {
      expect(relocated.slice(0, 8)).toEqual(['inc', 'counter', 'counter', 'counter', 'counter', 'total', 'choose', '.rodata.str1.1']);
    }
    await session.close();
  }
});

parity('a name leads where native seeks, and a symbol to its address', async () => {
  const { session } = await open('tables');
  await session.executeCommand('fa mark entry0+4');
  const functions = session.listFunctions().items.map(({ name, addr }) => ({ name, offset: addr }));
  const names = [...new Set([...functions, ...(await session.flags('*')).flags].map(({ name }) => name))];
  expect(names).toEqual(expect.arrayContaining(['main', 'mark', 'str.north', 'section..text', 'sym.main']));
  const [native] = reference(resolve(fixtures!, 'tables'), ['aa;fa mark entry0+4;' + names.map(name => '%v ' + name).join(';')]);
  const places = [];
  for (const name of names) places.push(await findName(session, name, functions));
  expect(places).toEqual(native.trim().split('\n').map(at => [addressValue(at)]));

  // rizin flags this symbol obj.names, with no plain name.
  expect(await findName(session, 'names')).toEqual([0x404020]);
  expect(await findName(session, 'Names')).toBeNull();
  await session.close();

  // an import has its stub's address unless nothing calls it.
  const { session: imports } = await open('debug-pie');
  expect(await findName(imports, 'printf')).toEqual([0x1030]);
  expect(await findName(imports, '_ITM_deregisterTMCloneTable')).toEqual([]);
  await imports.close();
  const { session: shared } = await open('rv.o');
  expect(await findName(shared, '$d')).toEqual([0x80001b8, 0x80001cc, 0x80001d4, 0x80001d8, 0x80001f8]);
});

parity('shows each byte once behind a word that cannot be decoded', async () => {
  const { page } = await open('xtensa.o');
  const [text] = reference(resolve(fixtures!, 'xtensa.o'), ['aa;pd 4 @ 0x800006b']);
  const lines = (await page(0x800006b)).lines.slice(0, 4);
  expect(lines.map(line => [requireAddress(line.offset), line.bytes])).toEqual([
    ['0x800006b', '800000'], ['0x800006e', '3d'], ['0x800006f', 'f016b2'], ['0x8000070', '16b200'],
  ]);
  expect(lines.map(line => requireAddress(line.offset))).toEqual(printed(text).map(row => row.at));
});
