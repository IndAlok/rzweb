import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stripAnsi } from '../../utils/format';
import { parseNativeJson } from '../nativeJson';
import { containers, fixtures, later, native, parity, reference, runtime, startSession } from './engine';
import { hasPlugin } from '../../../../mcp/src/runtimeManifest';
import { literal } from '../../../../mcp/src/command';

it.skipIf(!runtime || !native || !containers)(
  'reads an exact high virtual address without moving the current seek',
  async () => {
    const path = resolve(containers!, 'high.elf');
    const session = await startSession();
    try {
      await session.open(
        { name: 'high.elf', data: Uint8Array.from(readFileSync(path)) },
        { noAnalysis: true, enableCache: false },
      );
      const address = '0xffff800000001001';
      const before = await session.executeCommand('s');
      const page = session.mappedPage(address);
      const [bytes, ops] = reference(path, [
        'pxj ' + page.bytes.length + ' @ ' + address,
        'pdj 1 @ ' + address,
      ]);
      expect(page.address).toBe(address);
      expect(page.fileOffset).toBe('0x1001');
      expect(page.bytes.length).toBeGreaterThan(1);
      expect([...page.bytes]).toEqual(parseNativeJson(bytes));
      expect(page.instructions[0]).toMatchObject({ address, bytes: parseNativeJson(ops)[0].bytes });
      expect(await session.executeCommand('s')).toBe(before);
      expect(() => session.mappedPage('0xffff800000001001; s 0')).toThrow('unsigned');
    } finally {
      await session.close();
    }
  },
);

it.skipIf(!runtime || !native || !containers)(
  'preserves adjacent high addresses in analyzed instructions, graphs, scripts, comments and checkpoints',
  async () => {
    const path = resolve(containers!, 'high.elf');
    const session = await startSession();
    const startAt = '0xffff800000001000';
    const second = '0xffff800000001001';
    const [functions, disasm, graph, memory, refs, commands] = reference(path, [
      'aa;aflj', 'pdfj @ ' + startAt, 'agf json @ ' + startAt, 'pxj 8 @ ' + second, 'afxj @ ' + startAt,
      'CCu high-note @ ' + second + ';CClj',
    ], ['-e', 'scr.color=3', '-e', 'scr.color.args=true', '-e', 'scr.color.bytes=true', '-e', 'scr.utf8=false']);
    const entry = parseNativeJson(functions)[0];
    expect(entry.offset).toBe(String(BigInt(startAt)));
    try {
      const { createContext } = await import('../contextStore');
      const file = { name: 'high.elf', data: Uint8Array.from(readFileSync(path)) };
      const context = await createContext(file);
      await session.open(file, { contextId: context.id, deferAnalysis: true, analysisDepth: 1 });
      expect((await session.startAnalysisJob())?.phase).toBe('idle');
      const summary = session.listFunctions({ query: startAt }).items[0];
      expect(summary).toMatchObject({ addr: entry.offset, address: startAt, name: entry.name, size: entry.size });
      const detail = await session.getFunctionDetails(summary.addr, false, true);
      expect(detail.disasm).toEqual(parseNativeJson(disasm));
      expect(detail.graph).toEqual(parseNativeJson(graph));
      expect([...session.readMemory(second, 8)]).toEqual(parseNativeJson(memory));
      const linear = await session.getFunctionDetails(second, true);
      expect((linear.disasm as Array<{ offset: string }>)[0].offset).toBe(String(BigInt(second)));
      expect(session.getXrefs(second, 'function')).toMatchObject({
        scope: 'function', address: entry.offset, from: parseNativeJson(refs),
      });
      expect(session.getXrefs(second, 'instruction')).toMatchObject({
        scope: 'instruction', address: String(BigInt(second)), from: [], to: [],
      });
      expect(session.getCallGraph(second, 'neighborhood').nodes[0]?.offset).toBe(entry.offset);
      expect(session.functionBriefing(second).summary).toEqual(summary);
      expect((await session.runScript('return rz.functionBriefing("0xffff800000001001").summary.address', 'js')).output).toBe(startAt);
      const edit = { kind: 'comment' as const, address: second, value: 'high-note' };
      expect((await session.editAnnotation(edit)).changed).toBe(true);
      const comments = () => session.executeCommand('CClj').then(parseNativeJson);
      expect(await comments()).toEqual(parseNativeJson(commands));
      const { readProject } = await import('../projectBundle');
      const bundle = await readProject(await session.exportProject());
      await session.editAnnotation({ ...edit, value: '' });
      expect(await comments()).not.toEqual(parseNativeJson(commands));
      await session.importProject(bundle!.rzdb);
      expect(await comments()).toEqual(parseNativeJson(commands));
      expect(session.functionBriefing(second).summary).toEqual(summary);
    } finally {
      await session.close();
    }
  },
);

parity(
  'keeps function-wide references separate from instruction queries at the same address',
  async () => {
    const path = resolve(fixtures!, 'debug-pie');
    const [functions, to, from, calls] = reference(path, [
      'aa;aflj', 'axtj @ main', 'axfj @ main', 'afxj @ main',
    ]);
    const main = parseNativeJson(functions).find((fn: { name: string }) => fn.name === 'main');
    const session = await startSession();
    try {
      await session.open({ name: 'debug-pie', data: Uint8Array.from(readFileSync(path)) },
        { deferAnalysis: true, analysisDepth: 1, enableCache: false });
      await session.startAnalysisJob();
      const instruction = session.getXrefs(main.offset, 'instruction');
      expect(instruction.to).toMatchObject(parseNativeJson(to));
      expect(instruction.from).toMatchObject(parseNativeJson(from));
      const inside = session.getXrefs(main.offset + 1, 'function');
      expect(session.getXrefs(main.offset)).toEqual(inside);
      expect(inside.address).toBe(main.offset);
      const callSites = parseNativeJson(calls).filter((ref: { type: string }) => ref.type === 'CALL');
      expect(callSites.length).toBeGreaterThan(0);
      expect(inside.from.filter(ref => ref.type === 'CALL')).toMatchObject(callSites);
      for (const ref of callSites) {
        const [report] = reference(path, ['aa;pdj 1 @ ' + ref.from]);
        expect(inside.from.find(item => item.from === ref.from)?.opcode).toBe(parseNativeJson(report)[0].opcode);
      }
      expect(session.getXrefs(0, 'function').error).toContain('No analyzed function');
    } finally {
      await session.close();
    }
  },
);

parity(
  'selects the packaged decompiler and preserves the current seek',
  async () => {
    const session = await startSession();
    try {
      const path = resolve(fixtures!, 'tiny');
      const manifest = JSON.parse(readFileSync(resolve(runtime!, 'manifest.json'), 'utf8'));
      await session.open(
        { name: 'tiny', data: Uint8Array.from(readFileSync(path)) },
        { noAnalysis: true, enableCache: false },
      );
      await session.executeCommand('aa');
      const before = await session.executeCommand('s');
      const [functions] = reference(path, ['aa;aflj']);
      const main = parseNativeJson(functions).find((fn: { name: string }) => fn.name === 'main');
      if (hasPlugin(manifest, 'ghidra')) expect(session.getDecompilation(main.offset).engine).toBe('pdg');
      const jsdec = hasPlugin(manifest, 'jsdec');
      const output = session.getDecompilation(main.offset, jsdec ? 'pdd' : 'auto');
      expect(output.engine).toBe(jsdec ? 'pdd' : 'pseudo');
      expect(output.pseudo).toBe(!jsdec);
      expect(output.code).toContain('main');
      if (jsdec) {
        expect(output.code).toContain('inc (');
        const lines = parseNativeJson(await session.executeCommand('pddj @ main')).lines;
        expect(output.addresses).toEqual(lines.map((line: { offset: number }) => '0x' + line.offset.toString(16)));
        // jsdec names the file by its path in the engine.
        expect(output.code).toBe(lines.map((line: { str: string }) => stripAnsi(line.str)).join('\n').replace(/^\/\* \/work\/\S+ @ /m, '/* tiny @ '));
      } else {
        expect(output.notice).toContain('pseudo-disassembly');
        expect(() => session.getDecompilation(main.offset, 'pdd')).toThrow('unavailable');
      }
      const keys = ['asm.pseudo', 'asm.offset', 'asm.bytes', 'asm.lines', 'asm.xrefs', 'asm.sub.names', 'asm.sub.var'];
      const options = () => Promise.all(keys.map((key) => session.executeCommand('e ' + key)));
      const old = await options();
      const pseudo = session.getDecompilation(String(main.offset), 'pseudo');
      expect(pseudo.addresses.length).toBe(pseudo.code.split('\n').length);
      const [nativeListing] = reference(path, ['aa;e asm.pseudo=true;e asm.offset=true;e asm.bytes=false;e asm.lines=false;e asm.xrefs=false;e asm.sub.names=true;e asm.sub.var=true;pdf @ main'], ['-e', 'scr.utf8=false']);
      const offsets = Array.from(nativeListing.matchAll(/^\s*(0x[0-9a-f]+)/gmi), (m) => '0x' + BigInt(m[1]).toString(16));
      expect(offsets.length).toBeGreaterThan(2);
      expect(pseudo.addresses.filter(Boolean)).toEqual(offsets);
      expect(await options()).toEqual(old);
      expect((await session.runScript('return rz.capabilities().checkedCommands', 'js')).output).toContain('true');
      expect((await session.runScript('return rz.help("aflj").name', 'js')).output).toContain('aflj');
      expect(await session.executeCommand('s')).toBe(before);
    } finally {
      await session.close();
    }
  },
);

parity(
  'keeps two high raw maps exact across native reads, checkpoints and project export',
  async () => {
    const path = resolve(fixtures!, 'raw.bin');
    const data = Uint8Array.from(readFileSync(path));
    const base = '0xffff800000001001';
    const second = '0xffff800000002001';
    const target = {
      arch: 'x86', bits: 64, bigEndian: false, base,
      regions: [
        { offset: 0, address: base, size: 64 },
        { offset: 96, address: second, size: 128 },
      ],
    };
    const { createContext } = await import('../contextStore');
    const { readProject } = await import('../projectBundle');
    const ctx = await createContext({ name: 'raw.bin', data, target });
    const commands = ['omlj', 'pxj 8 @ ' + base, 'pxj 8 @ ' + second, 'pdj 4 @ ' + second];
    const expected = reference(path, commands, [
      '-n', '-a', 'x86', '-b', '64', '-m', base, '-c', 'omr 1 64', '-c', 'om 3 ' + second + ' 128 96 r-x',
    ]);
    const session = await startSession();
    try {
      for (let round = 0; round < 2; round++) {
        await session.open({ name: 'raw.bin', data }, { contextId: ctx.id, noAnalysis: true, enableCache: false });
        expect(session.getCurrentAddress()).toBe(base);
        for (const [i, report] of commands.entries()) {
          expect(parseNativeJson(stripAnsi(await session.executeCommand(report)))).toEqual(parseNativeJson(expected[i]));
        }
        expect(session.mappedPage('0xffff800000002002').fileOffset).toBe('0x61');
        expect(() => session.mappedPage('0xffff800000001041')).toThrow('No mapping');
        if (!round) expect(await session.checkpoint()).toBe(true);
      }
      expect((await readProject(await session.exportProject()))?.metadata?.target).toEqual(target);
    } finally {
      await session.close();
    }
  },
);

parity('a function takes every name that native rizin takes, also after a save', async () => {
  const path = resolve(fixtures!, 'tiny');
  const taken = ['שלום', 'مرحبا', '函数', 'a b', 'it;s @ 0', "q'r", 'x`y`|z~a', 'one\\r', 'two\\\\r', "slash\\'quote", "two\\\\'quote"];
  const session = await startSession();
  try {
    const { createContext } = await import('../contextStore');
    const file = { name: 'tiny', data: Uint8Array.from(readFileSync(path)) };
    await session.open(file, { contextId: (await createContext(file)).id, deferAnalysis: true, analysisDepth: 1 });
    await session.startAnalysisJob();
    const { address } = session.listFunctions({ query: 'main' }).items[0];
    const { readProject } = await import('../projectBundle');
    const names = async () => parseNativeJson(await session.executeCommand('afij @ ' + address))[0].name;
    for (const name of taken) {
      const [native] = reference(path, [`aa;afn ${literal(name)} @ ${address};afij @ ${address}`]);
      expect(parseNativeJson(native)[0].name).toBe(name);
      expect(await session.editAnnotation({ kind: 'function', address, value: name })).toMatchObject({ changed: true, value: name });
      expect(await names()).toBe(name);
      const saved = await readProject(await session.exportProject());
      await session.editAnnotation({ kind: 'function', address, value: 'main' });
      await session.importProject(saved!.rzdb);
      expect(await names()).toBe(name);
    }
  } finally {
    await session.close();
  }
});

parity('reads the function list again after a new name, and not after a comment', async () => {
  const session = await startSession();
  try {
    await session.open({ name: 'tiny', data: Uint8Array.from(readFileSync(resolve(fixtures!, 'tiny'))) }, { noAnalysis: true, enableCache: false });
    await session.executeCommand('aa');
    const read = vi.spyOn(session as unknown as { loadArrayIntoAnalysis: (name: string) => object }, 'loadArrayIntoAnalysis');
    await session.executeCommand('CCu a note @ main');
    expect(await session.executeCommand('CC. @ main')).toContain('a note');
    expect(read).not.toHaveBeenCalled();
    await session.executeCommand('CCu other @ main; afn start @ main');
    expect(read.mock.calls.map(([name]) => name)).toEqual(['functions']);
  } finally {
    await session.close();
  }
});

parity(
  'reports native status, UTF-8 limits and completion byte indices through the browser session',
  async () => {
    const path = resolve(fixtures!, 'tiny');
    const session = await startSession();
    try {
      await session.open({ name: 'tiny', data: Uint8Array.from(readFileSync(path)) },
        { noAnalysis: true, enableCache: false, maxOutputBytes: 1024 });
      expect(await session.executeCommandDetailed('e asm.bytes=false')).toMatchObject({
        status: 'ok', outputBytes: 0, output: '', truncated: false,
      });
      const read = vi.spyOn(session as unknown as { refreshAnalysisData: (plan: object) => Promise<object> }, 'refreshAnalysisData');
      expect(await session.executeCommandDetailed('zznotarealcommand @ main')).toMatchObject({
        status: 'unknown', error: "Command 'zznotarealcommand' does not exist. `?*~zznotarealcommand` searches the help.", output: '',
      });
      expect(read.mock.calls[0][0]).toMatchObject({ refreshFunctions: false, refreshStrings: false });
      await expect(session.executeCommand('zznotarealcommand')).rejects.toThrow('does not exist');
      const text = '界'.repeat(350);
      const result = await session.executeCommandDetailed('echo ' + text);
      expect(result).toMatchObject({
        status: 'ok', output: '界'.repeat(341), outputBytes: 1051, truncated: true, invalidUtf8: false,
      });
      await expect(session.executeCommand('echo ' + text)).rejects.toThrow('truncated');
      expect((await session.runScript('return rz.result("zznotarealcommand").status', 'js')).output).toContain('unknown');
      expect((await session.runScript('return rz.cmd("zznotarealcommand")', 'js')).error).toContain('does not exist');
      for (const prefix of ['echo café; ', 'echo 🐶; ', 'echo 蘭; ']) {
        const input = prefix + 'afl';
        const completion = session.getAutocomplete(input, input.length, 3);
        expect(completion).toMatchObject({ start: prefix.length, end: input.length });
        expect(completion?.options).toContain('aflj');
      }
      const value = await session.executeCommandDetailed('echo café');
      expect(value).toMatchObject({ status: 'ok', outputBytes: 6, output: 'café\n', truncated: false });
    } finally {
      await session.close();
    }
  },
  90000,
);

parity(
  'records CFG edge kinds, recursion, loops and independent functions exactly as native Rizin',
  async () => {
    const { buildCfgElements } = await import('../graphs');
    const path = resolve(fixtures!, 'debug-pie');
    const [functions, mainBlocks, calls] = reference(path, ['aa;aflj', 'afbj @ main', 'agC json']);
    const nativeFunctions = parseNativeJson(functions);
    const main = nativeFunctions.find((fn: {name: string}) => fn.name === 'main');
    const blocks = parseNativeJson(mainBlocks);
    const session = await startSession();
    try {
      await session.open({ name: 'debug-pie', data: Uint8Array.from(readFileSync(path)) },
        { deferAnalysis: true, analysisDepth: 1, enableCache: false });
      await session.startAnalysisJob();
      const detail = await session.getFunctionDetails(main.offset, false, true);
      expect(detail.blocks).toEqual(blocks);
      const graph = buildCfgElements(detail.graph, undefined, detail.blocks);
      const address = (id: string) => graph.nodes.find(node => node.id === id)?.offset;
      const edges = graph.edges.map(edge => [address(edge.source), address(edge.target), edge.type]);
      const expected = [];
      for (const block of blocks) {
        for (const kind of ['jump', 'fail']) if (block[kind] != null) expected.push([block.addr, block[kind], kind]);
      }
      expect(expected.some(([from, to]) => to < from)).toBe(true);
      expect(edges.sort()).toEqual(expected.sort());
      const global = session.getCallGraph(main.offset, 'global');
      expect(global.truncated).toBe(false);
      const titles = new Map(parseNativeJson(calls).nodes.map((node: {offset: number, title: string}) => [node.offset, node.title]));
      expect(global.nodes.map(node => node.label)).toEqual(global.nodes.map(node => titles.get(node.offset as number)));
      expect(global.nodes.some(node => node.label.startsWith('reloc.'))).toBe(true);
      const allCalls = [];
      const starts = new Set(nativeFunctions.map((fn: {offset: number}) => fn.offset));
      for (const fn of nativeFunctions) {
        for (const ref of fn.callrefs ?? []) {
          if (ref.type === 'CALL') allCalls.push([String(fn.offset), String(ref.to), ref.from, 'call']);
          else if (ref.type === 'CODE' && ref.to !== fn.offset && starts.has(ref.to)) allCalls.push([String(fn.offset), String(ref.to), ref.from, 'jump']);
        }
      }
      expect(allCalls.some(([, , , kind]) => kind === 'jump')).toBe(true);
      expect(allCalls.some(([from, to]) => from === to)).toBe(true);
      expect(global.edges.map(e => [e.source, e.target, e.site, e.type]).sort()).toEqual(allCalls.sort());
    } finally {
      await session.close();
    }
  },
);

parity(
  'lists code that is nearer to the end of its map than one block',
  async () => {
    const file = resolve(fixtures!, 'arm.o');
    const session = await startSession();
    try {
      await session.open({ name: 'arm.o', data: Uint8Array.from(readFileSync(file)) },
        { noAnalysis: true, enableCache: false });
      const seek = session.getCurrentAddress();
      const at = '0x800013c';
      const page = await session.getFunctionDetails(at, true);
      const report = page.report!;
      // rizin 0.9's default block prints nothing here, and native lists more rows unless given a size.
      const [, size] = report.match(/^pdj 64 @! (\d+) @ /)!;
      expect(reference(file, ['pdj 64 @ ' + at])[0] === '').toBe(!later);
      const [expected] = reference(file, [`pDj ${size} @ ${at}`], ['-e', 'scr.color=3', '-e', 'scr.color.args=true',
        '-e', 'scr.color.bytes=true', '-e', 'scr.utf8=false']);
      expect(page.disasm).toEqual(parseNativeJson(expected));
      expect((page.disasm as unknown[]).length).toBeGreaterThan(0);
      expect(session.mappedPage(at).instructions.length).toBeGreaterThan(0);
      expect(session.getCurrentAddress()).toBe(seek);
    } finally {
      await session.close();
    }
  },
);
