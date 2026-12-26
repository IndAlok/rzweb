// every tool of the server with arguments from its own schema, one after the other and many at once, with cancels between.
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { argumentsFrom } from './arguments.mjs';
import { chip } from '../test/chip.mjs';
import { start } from './client.mjs';
import { randomFrom, texts } from './random.mjs';

const program = process.env.RZWEB_TEST_ELF ?? fileURLToPath(new URL('../../samples/harbour.elf', import.meta.url));
// what a program says about itself instead of about the request.
export const internal = /TypeError|ReferenceError|SyntaxError|RangeError|Cannot read|is not a function|is not iterable|is not defined|undefined|NaN|\[object |unreachable|memory access|Maximum call stack|Invalid (?:array length|count value|time value|typed array)|\bat [\w.]+ \([^)]*:\d+|file:\/\/|BigInt|Unexpected token|in JSON at/;
const moving = new Set(['storage_report', 'runtime_info', 'analysis_status', 'context_list']);
const commands = ['aaa', 'afl', 'pd 5', 'px 16', 's main', 's 0', 'wx 90', 'wx 90 @ 0', 'w hello', 'CC note', 'f here', 'f-here', 'afn other', 'e asm.bits=16', 'iI', '?', 'pdf @ main', 'axt main', 'omb', 'r 10', 'r', 'to a.h', 'ps', 'px 1e9', 'pd -5', '/x 90', 'af', 'afl;afl', '!ls', 'o', 'o-*', 'q'];

// more programs, when they are there: one with the lines of its source, one with its debug file, one with its library.
const { RZWEB_FIXTURES = '', RZWEB_CONTAINERS = '' } = process.env;
const more = Object.fromEntries([['shapes', RZWEB_FIXTURES, 'dwarf4'], ['bare', RZWEB_CONTAINERS, 'shapes-stripped'], ['shapes.debug', RZWEB_CONTAINERS, 'shapes.debug'], ['greeter', RZWEB_CONTAINERS, 'greeter'], ['libgreet.so', RZWEB_CONTAINERS, 'libgreet.so']]
  .map(([name, folder, file]) => [name, join(folder, file)]).filter(([, path]) => existsSync(path)));

// a symbol server of this computer. it has one debug file for everybody and is often broken.
async function symbolServer(random, file) {
  const data = file ? await readFile(file) : Buffer.from('nothing');
  const server = createServer((request, response) => {
    const send = (status, headers, body) => { response.writeHead(status, headers); response.end(request.method === 'HEAD' ? undefined : body); };
    random.pick([
      ...Array(4).fill(() => send(200, { 'content-length': data.length }, data)),
      () => send(200, { 'content-encoding': 'gzip' }, zlib.gzipSync(data)),
      () => send(200, { 'content-encoding': 'gzip' }, zlib.gzipSync(data).subarray(0, 900)),
      () => send(200, {}, data.subarray(0, random.below(data.length))),
      () => send(200, { 'content-length': random.pick(['0', '99999999999999', '1e3']) }, ''),
      () => send(302, { location: random.pick(['/again', 'file:///etc/hostname', 'http://127.0.0.1:1/', '']) }),
      () => send(random.pick([404, 403, 429, 500, 204]), {}, 'no\u0000<b>'),
      () => { response.writeHead(200, { 'content-length': data.length }); response.write(data.subarray(0, 500)); setTimeout(() => response.destroy(), 50); },
      () => request.socket.destroy(),
    ])();
  });
  server.on('clientError', (_, socket) => socket.destroy());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

export async function toolRuns({ seconds, seed, only = '' }) {
  const random = randomFrom(seed);
  const root = await mkdtemp(join(tmpdir(), 'rzweb-tools-'));
  const files = join(root, 'files'), library = join(root, 'library');
  await mkdir(files);
  await cp(program, join(files, 'program'));
  await writeFile(join(files, 'empty'), '');
  await writeFile(join(files, 'raw.bin'), Buffer.from(Array.from({ length: 3000 }, () => random.below(256))));
  await writeFile(join(files, 'program.gz'), zlib.gzipSync(await readFile(program)));
  await writeFile(join(files, 'a.h'), 'struct point { int x; int y; };\nint add(int a, struct point *p);\n');
  await writeFile(join(files, 'a.zrf'), 'pfn point "dd x y"\n');
  await writeFile(join(files, 'own.pat'), '4883EC084883C408C3' + '.'.repeat(46) + ' 00 0000 0009 :0000 _fini \n');
  await writeFile(join(files, 'chip.svd'), chip);
  await writeFile(join(files, 'cut.svd'), chip.slice(0, 200 + random.below(chip.length - 200)));
  await writeFile(join(files, 'shapes.c'), 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n');
  for (const [name, path] of Object.entries(more)) await cp(path, join(files, name));
  const symbols = await symbolServer(random, more['shapes.debug']);
  const network = ['--allow-network', '--debuginfod', symbols.url, '--pdb-server', symbols.url];
  const faults = new Map();
  const total = { calls: 0, refused: 0, failed: 0, cancelled: 0, servers: 0, tools: {} };
  const fault = (kind, tool, text, args) => {
    const key = `${kind} ${tool} ${text.replace(/0x[0-9a-f]+|\d+|"[^"]*"/g, '').slice(0, 90)}`;
    if (faults.has(key)) return;
    faults.set(key, { kind, tool, text, args });
    console.log(`${kind}: ${tool} ${JSON.stringify(args)?.slice(0, 700)}\n  ${text.slice(0, 900)}`);
  };
  const known = {
    addresses: new Set(['0x401020']), names: new Set(['main', 'sym._init', 'entry0']), context_id: [], revision_id: [],
    baseline_id: [], project_id: [], project: {},
    path: ['program', 'empty', 'raw.bin', 'program.gz', 'a.h', 'a.zrf', 'out.rzwebprj', 'rows.csv', 'rows.json', 'rows.md', 'own.pat', 'chip.svd', 'cut.svd', 'shapes.c', ...Object.keys(more), 'nothing', '../library', '.', '/etc/hostname'].map(name => name.startsWith('/') ? name : join(files, name)),
    command: [...commands, ...texts.slice(0, 30)],
  };
  known.file = known.out_path = known.source = known.path;
  const make = argumentsFrom(random, known);
  // what only works when several values fit together.
  const of = (name, otherwise) => Object.keys(known.project).find(id => known.project[id] === name) ?? otherwise;
  const source = () => random.pick(['struct p { int x; };', 'struct p { int x; long y; };', 'typedef unsigned int u;', 'union v { int a; char b[4]; };', 'enum e { A, B = 7 };', 'int add(int a, struct p *b);']);
  const fitting = {
    find_debug_file: ({ context_id }) => ({ context_id: of('bare', context_id) }),
    context_delete: ({ context_id }) => ({ name: known.project[context_id] ?? 'program' }),
    export_table: () => ({ path: join(files, random.pick(['rows.csv', 'rows.json', 'rows.md'])) }),
    apply_signatures: ({ context_id }) => ({ context_id: of('program', context_id), path: 'own.pat' }),
    load_registers: ({ context_id }) => ({ context_id: of('raw.bin', context_id), path: random.pick(['chip.svd', 'cut.svd']) }),
    link_library: ({ context_id }) => ({ context_id: of('greeter', context_id), library: random.pick(['libc.so.6', 'libgreet.so']) }),
    detach_file: () => ({ path: random.pick(['own.pat', 'chip.svd', '/fixture/shapes.c', 'shapes.debug', 'libc.so.6', 'libgreet.so', 'a.h']) }),
    debug_companion_records: ({ context_id }) => ({ context_id: of('bare', context_id), path: random.chance(0.5) ? undefined : join(files, 'shapes.debug'), offset: undefined }),
    source_lines: ({ context_id }) => ({ context_id: of('shapes', context_id), address: '0x' + (0x401106 + random.below(40)).toString(16), root: random.chance(0.5) ? undefined : files }),
    edit_type: () => ({ change: random.pick([{ kind: 'import', source: source(), confirm: true }, { kind: 'import', files: [{ name: 'a.h', text: '#include "b.h"\n' + source() }, { name: 'b.h', text: source() }] },
      { kind: 'rename', name: 'p', next: 'q' + random.below(9), confirm: random.chance(0.7) }, { kind: 'replace', name: 'p', source: 'struct p { char z[8]; };', confirm: random.chance(0.7) }, { kind: 'remove', name: random.pick(['p', 'u', 'v', 'e']), confirm: true }]) }),
    edit_typed_address: () => ({ change: random.pick([{ kind: 'set', type: random.pick(['int', 'char', 'struct p', 'int[3]']), name: 'place' + random.below(5) }, { kind: 'remove' }]) }),
  };
  const learn = text => {
    for (const [address] of text.matchAll(/0x[0-9a-f]{3,16}\b/g)) if (known.addresses.size < 400) known.addresses.add(address);
    for (const [, name] of text.matchAll(/"name": "([^"\\]{1,60})"/g)) if (known.names.size < 400) known.names.add(name);
    for (const [, id] of text.matchAll(/"(?:revision_id|currentRevisionId)": "([\w-]+)"/g)) known.revision_id = [...new Set([id, ...known.revision_id])].slice(0, 30);
  };

  const finish = Date.now() + seconds * 1000;
  try {
    while (Date.now() < finish && faults.size < 60) {
      total.servers++;
      const flags = random.chance(0.8) ? ['--allow-write', '--allow-raw'] : random.chance(0.5) ? ['--allow-write'] : [];
      if (random.chance(0.8)) flags.push(...network);
      const server = await start(library, ['--files', files, ...flags]);
      const { result: { tools } } = await server.request('tools/list');
      const chosen = tools.filter(({ name }) => name.includes(only));
      // what an answer has to be, whatever was asked.
      const judge = (tool, args, answer) => {
        total.calls++;
        total.tools[tool.name] ??= [0, 0];
        total.tools[tool.name][0]++;
        if (answer.cancelled) return void total.cancelled++;
        if (answer.error) return fault('error of the protocol', tool.name, JSON.stringify(answer.error), args);
        const { content: [{ text }], isError } = answer.result;
        if (!isError) {
          total.tools[tool.name][1]++;
          learn(text);
          try { JSON.parse(text); } catch { fault('no json', tool.name, text, args); }
          return text;
        }
        if (/^MCP error -32602/.test(text)) return void total.refused++;
        total.failed++;
        let value;
        try { value = JSON.parse(text); } catch { return fault('no json', tool.name, text, args); }
        const said = `${value.code}: ${value.message} ${typeof value.detail === 'string' ? value.detail : ''}`;
        total.tools[tool.name][2] = said;
        // an own text can come back in a message.
        const own = JSON.stringify(args);
        // projects are called like that on purpose, and the symbol server here cuts its answers off.
        const bad = internal.exec(said.replace(/The name of this project is ".*"/, ''));
        const meant = /^failed: The download from 127\.0\.0\.1:\d+ was cut off/.test(said);
        if ((bad && !own.includes(bad[0])) || (value.code === 'failed' && !meant) || !value.message) fault('unclear', tool.name, said, args);
      };
      const ask = async (tool, args) => {
        try {
          return judge(tool, args, await server.call(tool.name, args));
        } catch (error) {
          fault('no answer', tool.name, String(error.message), args);
          throw error;
        }
      };
      const find = name => tools.find(tool => tool.name === name);
      try {
        const added = { program: ['own.pat', 'a.zrf'], 'raw.bin': ['chip.svd', 'cut.svd'], shapes: ['shapes.c'], bare: ['shapes.debug'], greeter: [] };
        for (const name of ['program', 'raw.bin', ...Object.keys(more).filter(name => name in added || name === 'libgreet.so')]) {
          if (known.context_id.length > 5) break;
          const { context_id } = JSON.parse(await ask(find('context_create'), { path: join(files, name), ...name === 'raw.bin' && { target: { arch: 'x86', bits: 32, bigEndian: false, base: '0x1000' } } }));
          known.context_id.push(context_id);
          if (random.chance(0.7)) await ask(find('analysis_start'), { context_id, depth: 1 });
          if (flags.includes('--allow-write')) for (const file of added[name] ?? []) await ask(find('attach_file'), { context_id, path: join(files, file), ...file === 'shapes.c' && { as: '/fixture/shapes.c', role: 'source' } });
        }
        for (let turn = 0; turn < 150 && Date.now() < finish; turn++) {
          const listed = JSON.parse(await ask(find('context_list'), {}));
          if (listed.unreadable) fault('damaged library', 'context_list', JSON.stringify(listed.unreadable), known.last);
          known.context_id = known.baseline_id = known.project_id = listed.items.map(({ id }) => id);
          known.project = Object.fromEntries(listed.items.map(({ id, name }) => [id, name]));
          if (!known.context_id.length) break;
          const share = random.pick([0, 0, 0, 0.05, 0.2]);
          const next = () => {
            const tool = random.pick(chosen);
            const args = make(tool.inputSchema, share);
            return [tool, share === 0 && fitting[tool.name] && random.chance(0.7) ? { ...args, ...fitting[tool.name](args) } : args];
          };
          if (random.chance(0.15)) {
            const calls = Array.from({ length: 2 + random.below(12) }, () => {
              const [tool, args] = next();
              const answer = server.call(tool.name, args);
              return answer.then(found => judge(tool, args, found), error => { fault('no answer', tool.name, String(error.message), args); }).then(() => undefined, () => undefined) && { id: answer.id, answer };
            });
            for (const { id } of calls) if (random.chance(0.3)) {
              if (random.chance(0.5)) await new Promise(resolve => setTimeout(resolve, random.below(60)));
              server.cancel(id);
            }
            await Promise.allSettled(calls.map(({ answer }) => answer));
            continue;
          }
          const [tool, args] = next();
          known.last = { tool: tool.name, args };
          const reads = tool.annotations.readOnlyHint;
          const context_id = args?.context_id;
          const state = async () => {
            if (typeof context_id !== 'string') return undefined;
            const { result } = await server.call('context_get', { context_id });
            return result.isError ? undefined : JSON.parse(result.content[0].text).currentRevisionId;
          };
          const before = reads && await state();
          const text = await ask(tool, args);
          if (!reads) continue;
          if (await state() !== before) fault('a read changed the project', tool.name, `${before} is no longer the current revision`, args);
          if (text && !moving.has(tool.name) && !args?.diagnostics) {
            const again = await ask(tool, args);
            if (again !== text) fault('two answers', tool.name, difference(text, again ?? 'refused'), args);
          }
        }
        for (const context_id of known.context_id.slice(0, 4)) {
          const text = await ask(find('disasm'), { context_id, address: 'entry0', count: 2 }).catch(() => '');
          if (text === '') throw new Error('the server does not go on');
        }
      } catch (error) {
        if (![...faults.values()].some(({ text }) => text === error.message)) fault('stopped', known.last?.tool ?? '', error.stack, known.last?.args);
        known.context_id = [];
      }
      const memory = server.memory();
      if (memory > 2500) fault('memory', known.last?.tool ?? '', `the server holds ${Math.round(memory)} MiB`, known.last?.args);
      for (const text of server.wrong) fault('stream', '', text);
      const ending = await server.close();
      if (ending) fault('end', known.last?.tool ?? '', ending, known.last?.args);
      if (server.errors().trim()) fault('log', known.last?.tool ?? '', server.errors().slice(0, 900), known.last?.args);
      const left = (await readdir(library, { recursive: true })).filter(name => /\.tmp|\.part|~$|\.lock$/.test(name));
      if (left.length) fault('left over', '', left.slice(0, 5).join(', '));
      if (known.context_id.length > 12 || !known.context_id.length) {
        await rm(library, { recursive: true, force: true });
        known.context_id = [];
      }
    }
  } finally {
    symbols.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
  const never = Object.entries(total.tools).filter(([, [, worked]]) => !worked).map(([name, [,, said]]) => said ? `${name} (${said.slice(0, 100).trim()})` : name);
  console.log(`tools: ${total.calls} calls to ${Object.keys(total.tools).length} tools, ${total.refused} refused by their schema, ${total.failed} failed, ${total.cancelled} cancelled, ${total.servers} servers, ${faults.size} faults.`
    + (never.length ? ` never worked: ${never.join(', ')}` : ''));
  return faults.size;
}

function difference(a, b) {
  let at = 0;
  while (at < a.length && a[at] === b[at]) at++;
  return `at ${at}: ${JSON.stringify(a.slice(Math.max(0, at - 80), at + 120))} and then ${JSON.stringify(b.slice(Math.max(0, at - 80), at + 120))}`;
}
