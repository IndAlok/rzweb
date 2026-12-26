// every tool of the server with arguments from its own schema, one after the other and many at once, with cancels between.
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { argumentsFrom } from './arguments.mjs';
import { start } from './client.mjs';
import { randomFrom, texts } from './random.mjs';

const program = process.env.RZWEB_TEST_ELF ?? fileURLToPath(new URL('../../samples/harbour.elf', import.meta.url));
// what a program says about itself instead of about the request.
export const internal = /TypeError|ReferenceError|SyntaxError|RangeError|Cannot read|is not a function|is not iterable|is not defined|undefined|NaN|\[object |unreachable|memory access|Maximum call stack|Invalid (?:array length|count value|time value|typed array)|\bat [\w.]+ \([^)]*:\d+|file:\/\/|BigInt|Unexpected token|in JSON at/;
const moving = new Set(['storage_report', 'runtime_info', 'analysis_status', 'context_list']);
const commands = ['aaa', 'afl', 'pd 5', 'px 16', 's main', 's 0', 'wx 90', 'wx 90 @ 0', 'w hello', 'CC note', 'f here', 'f-here', 'afn other', 'e asm.bits=16', 'iI', '?', 'pdf @ main', 'axt main', 'omb', 'r 10', 'r', 'to a.h', 'ps', 'px 1e9', 'pd -5', '/x 90', 'af', 'afl;afl', '!ls', 'o', 'o-*', 'q'];

export async function toolRuns({ seconds, seed, only = '' }) {
  const random = randomFrom(seed);
  const root = await mkdtemp(join(tmpdir(), 'rzweb-tools-'));
  const files = join(root, 'files'), library = join(root, 'library');
  await mkdir(files);
  await cp(program, join(files, 'program'));
  await writeFile(join(files, 'empty'), '');
  await writeFile(join(files, 'raw.bin'), Buffer.from(Array.from({ length: 3000 }, () => random.below(256))));
  await writeFile(join(files, 'program.gz'), zlib.gzipSync(await (await import('node:fs/promises')).readFile(program)));
  await writeFile(join(files, 'a.h'), 'struct point { int x; int y; };\nint add(int a, struct point *p);\n');
  await writeFile(join(files, 'a.zrf'), 'pfn point "dd x y"\n');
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
    path: ['program', 'empty', 'raw.bin', 'program.gz', 'a.h', 'a.zrf', 'out.rzwebprj', 'nothing', '../library', '.', '/etc/hostname'].map(name => name.startsWith('/') ? name : join(files, name)),
    command: [...commands, ...texts.slice(0, 30)],
  };
  known.file = known.out_path = known.source = known.path;
  const make = argumentsFrom(random, known);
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
        // an own text can come back in a message.
        const own = JSON.stringify(args);
        const bad = internal.exec(said);
        if ((bad && !own.includes(bad[0])) || value.code === 'failed' || !value.message) fault('unclear', tool.name, said, args);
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
        for (const [name, args] of [['context_create', { path: join(files, 'program') }], ['context_create', { path: join(files, 'raw.bin'), target: { arch: 'x86', bits: 32, bigEndian: false, base: '0x1000' } }]]) {
          if (known.context_id.length > 4) break;
          const { context_id } = JSON.parse(await ask(find(name), args));
          known.context_id.push(context_id);
          if (random.chance(0.7)) await ask(find('analysis_start'), { context_id, depth: 1 });
        }
        for (let turn = 0; turn < 150 && Date.now() < finish; turn++) {
          const listed = JSON.parse(await ask(find('context_list'), {}));
          if (listed.unreadable) fault('damaged library', 'context_list', JSON.stringify(listed.unreadable), known.last);
          known.context_id = listed.items.map(({ id }) => id);
          if (!known.context_id.length) break;
          const share = random.pick([0, 0, 0, 0.05, 0.2]);
          const next = () => {
            const tool = random.pick(chosen);
            return [tool, make(tool.inputSchema, share)];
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
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
  const never = Object.entries(total.tools).filter(([, [, worked]]) => !worked).map(([name]) => name);
  console.log(`tools: ${total.calls} calls to ${Object.keys(total.tools).length} tools, ${total.refused} refused by their schema, ${total.failed} failed, ${total.cancelled} cancelled, ${total.servers} servers, ${faults.size} faults.`
    + (never.length ? ` never worked: ${never.join(', ')}` : ''));
  return faults.size;
}

function difference(a, b) {
  let at = 0;
  while (at < a.length && a[at] === b[at]) at++;
  return `at ${at}: ${JSON.stringify(a.slice(Math.max(0, at - 80), at + 120))} and then ${JSON.stringify(b.slice(Math.max(0, at - 80), at + 120))}`;
}
