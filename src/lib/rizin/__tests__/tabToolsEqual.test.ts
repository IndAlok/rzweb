import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { ProjectOrigin } from '../../../../mcp/src/projectBundle';
import type { RawTarget } from '../../../../mcp/src/target';
import { answerAside } from '../aside';
import { createContext } from '../contextStore';
import { startTabTools } from '../tabTools';
import { leftOut } from '../../../../mcp/src/tabTable';
import type { ListedTool } from '../toolHost';
import { fixture, fixtures, runtime, startSession } from './engine';

// the real server, as npm --prefix mcp run build leaves it.
const program = resolve('mcp/dist/index.js');
const withServer = it.skipIf(!runtime || !fixtures || !existsSync(program));
const folder = mkdtempSync(join(tmpdir(), 'rzweb-equal-'));

type Answer = { content: { text: string }[]; isError?: boolean };
let ask: <T>(method: string, params: object) => Promise<T>;
let server: ReturnType<typeof spawn> | undefined;

beforeAll(async () => {
  if (!runtime || !fixtures || !existsSync(program)) return;
  server = spawn(process.execPath, [program, '--allow-write', '--allow-raw'], {
    stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, RZWEB_CONTEXT_DIR: join(folder, 'library') },
  });
  const waiting = new Map<number, (answer: { result: never }) => void>();
  createInterface(server.stdout!).on('line', line => {
    const answer = JSON.parse(line);
    waiting.get(answer.id)?.(answer);
  });
  let last = 0;
  const send = (message: object) => server!.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  ask = (method, params) => new Promise(done => {
    const id = ++last;
    waiting.set(id, ({ result }) => done(result));
    send({ id, method, params });
  });
  await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'equal', version: '1' } });
  send({ method: 'notifications/initialized' });
});
afterAll(() => {
  server?.kill();
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

// ids, times and durations are new in every run, and the page keeps the project as it was opened as a revision of its own.
// it also leaves empty lines out of what rizin reports.
const own = ['milliseconds', 'databaseHash', 'databaseBytes', 'currentRevisionId', 'revisions'];
function comparable({ content: [{ text }], isError = false }: Answer) {
  const plain = text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}/g, 'id').replace(/\/work\/([0-9a-f]{16})-[^"\s]+/g, '/work/$1')
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, 'time').replace(/\b1[789]\d{11}(\.\d+)?\b/g, '0').replace(/(\\n)+/g, '\\n').replace(/\bTook [^"\\]*? s\./g, 'Took time.');
  if (!plain.startsWith('{')) return { isError, plain };
  return JSON.parse(plain, (key, value) => own.includes(key) ? undefined
    : value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([one], [other]) => one < other ? -1 : 1)) : value);
}
const shown = (answer: Answer) => `${answer.isError ? 'failed ' : ''}${JSON.stringify(comparable(answer), null, 1)}`;

async function openTab(name: string, data: Uint8Array, target?: RawTarget, origin?: ProjectOrigin) {
  const session = await startSession();
  const context = await createContext({ name, data, target, origin });
  await session.open({ name, data, target }, { contextId: context.id, enableCache: false, deferAnalysis: true, analysisDepth: 2 });
  const tools = startTabTools(session.toolHost, {
    canStop: true,
    aside: async ({ file, project, ...rest }) => {
      const probe = await startSession(runtime, true);
      try {
        const bytes = file.data instanceof Blob ? new Uint8Array(await file.data.arrayBuffer()) : file.data;
        await probe.open({ ...file, data: bytes }, { deferAnalysis: true, noAnalysis: true, enableCache: false }, project);
        return await answerAside(probe as unknown as Parameters<typeof answerAside>[0], rest);
      } finally {
        await probe.close();
      }
    },
  });
  let last = 0;
  const call = (tool: string, args: Record<string, unknown>) => tools.call(tool, args, { requestId: ++last, signal: new AbortController().signal });
  return { session, tools, call };
}

type Step = [string, (Record<string, unknown> | ((at: string) => Record<string, unknown>))?];
const steps = (raw: boolean): Step[] => [
  ['context_get'], ['analysis_status'], ['analysis_start', { depth: 2 }], ['analysis_status'], ['context_get'], ['binary_info'], ['list_functions', { limit: 100 }],
  ['list_strings', { limit: 50 }], ['list_flags', { limit: 30 }],
  ...['iSj', 'isj', 'iij', 'iEj', 'axlj', 'tsj', 'avglj', 'ilj', 'omlj'].map((table): Step => ['list_records', { table, limit: 40 }]),
  ['function_briefing', address => ({ address })], ['decompile', address => ({ address })], ['disasm', address => ({ address, count: 40 })],
  ['read_bytes', { space: 'file', address: '0x0', length: 128 }], ['read_bytes', address => ({ space: 'mapped', address, length: 32 })],
  ['checksum', address => ({ space: 'mapped', address, length: 32 })], ['function_graph', address => ({ address })], ['call_graph'],
  ['call_graph', address => ({ address, direction: 'callers' })], ['search_file', { query: '00', kind: 'hex' }],
  ['describe_location', address => ({ address, kind: 'function' })], ['describe_location', address => ({ address, kind: 'instruction' })],
  ['evaluate_instructions', address => ({ address, steps: 4 })], ['inspect_type', { category: 'type', name: 'int' }], ['decode_overrides', address => ({ address })],
  ['xrefs', address => ({ address })], ['list_settings', { limit: 200 }], ['command_help', { query: 'af', limit: 20 }], ['read_format'],
  ['rename_function', address => ({ address, name: 'start_here' })], ['set_comment', address => ({ address, text: 'first line\nzweite Zeile \u00fc\u4e2d' })],
  ['set_highlight', address => ({ address, color: 'green' })], ['edit_flag', address => ({ change: { kind: 'add', name: 'spot', address, size: 4 } })],
  ['edit_type', { change: { kind: 'import', source: 'struct pair { int a; long b; };' } }],
  ['edit_typed_address', address => ({ address, change: { kind: 'set', type: 'int', name: 'count' } })],
  ['edit_decode_overrides', address => ({ address, change: { kind: 'bits', bits: 32 } })], ['edit_decode_overrides', address => ({ address, change: { kind: 'bits', bits: null } })],
  ['edit_function_analysis', address => ({ address, change: { kind: 'no-return', value: true } })], ['edit_setting', { name: 'asm.syntax', value: 'att' }],
  ['context_update', address => ({ name: 'renamed', notes: 'some notes', tags: ['a', 'b'], pinned: true,
    bookmarks: [{ address, name: 'start' }], searches: [{ name: 'magic', tool: 'search_file', arguments: { query: 'ELF', kind: 'string' } }] })], ['context_checkpoint'],
  ['command', address => ({ command: 'afl;axt @ ' + address + ';e asm.syntax' })], ['command', address => ({ command: 'CCu other @ ' + address })],
  ['command', address => ({ command: 'wx 90 @ ' + address })], ['read_bytes', address => ({ space: 'mapped', address, length: 4 })],
  ['search_records', { domain: 'comments', query: 'other' }], ['search_records', { domain: 'functions', query: 'start' }], ['list_records', { table: 'CClj' }],
  ['disasm', address => ({ address, count: 10 })], ['context_get'], ['project_files'],
  ...raw ? [] : [['edit_mapping', { change: { kind: 'add', offset: 0, address: '0x10000000', size: 64 } }] as Step, ['list_records', { table: 'omlj' }] as Step],
  // what cannot be answered.
  ['debug_companion_records'], ['apply_signatures', { path: 'nothing' }], ['load_registers', { path: 'nothing' }], ['detach_file', { path: 'nothing' }], ['source_lines', address => ({ address })],
  ['context_pin_revision', { revision_id: 'nothing', pinned: true }], ['context_restore_revision', { revision_id: 'nothing' }],
  ['disasm', { address: 'somewhere' }], ['disasm', { address: '0xffffffffffff', count: 3 }], ['rename_function', { address: '0xfffffff0', name: 'nothing' }],
  ['edit_type', { change: { kind: 'import', source: 'struct {{' } }], ['list_records', { table: 'nope' }], ['command', { command: 'thereisnosuchcommand' }],
  ['command', { command: '!ls' }], ['command', { command: 'o /etc/passwd' }], ['binary_info', { more: 1 }], ['no_such_tool'], ['analysis_cancel'],
];

const raw: RawTarget = { arch: 'arm', bits: 32, bigEndian: false, base: '0x4000' } as unknown as RawTarget;
const samples: { name: string; file: string; target?: RawTarget; member?: true }[] = [
  { name: 'tiny', file: 'tiny' }, { name: 'pe64.exe', file: 'pe64.exe' }, { name: 'mac.o', file: 'mac.o' },
  { name: 'raw.bin', file: 'raw.bin', target: raw }, { name: 'optimized', file: 'optimized', member: true },
];

const compared = (tools: ListedTool[]) => tools.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations }));
withServer('a tab has the tools of the server, except those that need the computer or other projects', async () => {
  const { session, tools } = await openTab('tiny', fixture('tiny'));
  const { tools: known } = await ask<{ tools: ListedTool[] }>('tools/list', {});
  expect(compared(tools.list)).toEqual(compared(known.filter(({ name }) => !leftOut.includes(name))));
  expect(leftOut.filter(name => !known.some(tool => tool.name === name))).toEqual([]);
  const effects = (effect: string) => tools.list.filter(tool => tool.effect === effect).map(({ name }) => name);
  expect(effects('raw')).toEqual(['command']);
  expect(effects('reads')).toContain('decompile');
  expect(effects('changes')).toContain('rename_function');
  await session.close();
});

for (const { name, file, target, member } of samples) {
  withServer(`a tab answers for ${name}${member ? ' out of a container' : ''} what the server answers`, async () => {
    const data = fixture(file);
    const path = join(folder, member ? name + '.gz' : name);
    writeFileSync(path, member ? gzipSync(data) : data);
    const made = await ask<Answer>('tools/call', { name: 'context_create', arguments: { path, target, analysis_depth: 2 } });
    const { context_id } = JSON.parse(made.content[0].text);
    const { session, call } = await openTab(member ? name + '.gz' : name, data, target, member && JSON.parse((await ask<Answer>('tools/call', { name: 'context_get', arguments: { context_id } })).content[0].text).origin);
    const different: string[] = [];
    let at = '0x0';
    for (const [tool, given = {}] of steps(!!target)) {
      const args = typeof given === 'function' ? given(at) : given;
      const known = await ask<Answer>('tools/call', { name: tool, arguments: { context_id, ...args } });
      const answer = await call(tool, args);
      const [one, other] = [shown(known), shown(answer)];
      if (tool === 'list_functions') at = JSON.parse(known.content[0].text).items[0]?.address ?? at;
      if (one === other) continue;
      const from = Math.max(0, Array.from(one).findIndex((letter, place) => letter !== other[place]) - 80);
      different.push(`${tool} ${JSON.stringify(args)}\n  server: ${one.slice(from, from + 300)}\n  tab:    ${other.slice(from, from + 300)}`);
    }
    expect(different.join('\n')).toBe('');
    await session.close();
  });
}
