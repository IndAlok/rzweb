// random orders of edit, restore, fork, close, export, import and a new start, against a model of what each revision has to hold.
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from './client.mjs';
import { randomFrom, texts } from './random.mjs';

const program = process.env.RZWEB_TEST_ELF ?? fileURLToPath(new URL('../../samples/harbour.elf', import.meta.url));

// CCl writes everything else in its own way.
const plain = texts.filter(text => /^[ -~]*$/.test(text) && !text.includes('\\'));

export async function orderRuns({ seconds, seed }) {
  const random = randomFrom(seed);
  const root = await mkdtemp(join(tmpdir(), 'rzweb-orders-'));
  const library = join(root, 'library'), file = join(root, 'program');
  await cp(program, file);
  const finish = Date.now() + seconds * 1000;
  let steps = 0, checks = 0, faults = 0, server, call;
  const open = async () => {
    server = await start(library, ['--allow-write', '--allow-raw', '--files', root]);
    call = async (name, args) => {
      const { result, error } = await server.call(name, args);
      const { text } = result?.content[0] ?? { text: JSON.stringify(error) };
      if (error || result.isError) throw new Error(`${name} ${JSON.stringify(args)}: ${text.slice(0, 600)}`);
      return JSON.parse(text);
    };
  };
  await open();
  const run = async (context_id, command) => (await call('command', { context_id, command })).output;
  const read = async context_id => ({
    comments: Object.fromEntries(JSON.parse(await run(context_id, 'CClj')).map(({ offset, name, type }) => [`${type} ${offset}`, name])),
    names: Object.fromEntries(JSON.parse(await run(context_id, 'aflj')).map(({ offset, name }) => [offset, name])),
    bytes: (await run(context_id, 'p8 64 @ entry0')).trim(),
  });
  const sorted = value => JSON.stringify(value, (_, part) => part && typeof part === 'object' && !Array.isArray(part) ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => a < b ? -1 : 1)) : part);
  try {
    while (Date.now() < finish && faults < 10) {
      const history = [];
      const projects = new Map();
      // the state of every revision by its id. a removed revision only has to be refused.
      const make = async context_id => {
        const { currentRevisionId, revisions } = await call('context_get', { context_id });
        const project = { now: await read(context_id), saved: new Map(), known: new Set(revisions.map(({ id }) => id)) };
        projects.set(context_id, project);
        if (currentRevisionId) project.saved.set(currentRevisionId, project.now);
        return project;
      };
      try {
        const { context_id: first } = await call('context_create', { path: file });
        await call('analysis_start', { context_id: first, depth: 1 });
        const { now } = await make(first);
        const offsets = Object.keys(now.names);
        for (let turn = 0; turn < 60 && Date.now() < finish && projects.size; turn++) {
          const id = random.pick([...projects.keys()]), project = projects.get(id);
          const at = '0x' + Number(random.pick(offsets)).toString(16);
          const kind = random.pick(['comment', 'comment', 'comment', 'rename', 'rename', 'bytes', 'bytes', 'restore', 'restore', 'restore', 'fork', 'close', 'close', 'export', 'checkpoint', 'delete', 'again', 'kill']);
          history.push(`${kind} ${id.slice(0, 4)}`);
          steps++;
          const next = structuredClone(project.now);
          if (kind === 'comment') {
            const text = random.chance(0.2) ? '' : random.chance(0.4) ? random.pick(plain) : 'note ' + turn;
            history.push(JSON.stringify([at, text.slice(0, 60)]));
            const { value } = await call('set_comment', { context_id: id, address: at, text }).catch(error => { if (/invalid-annotation|32602|too-large/.test(error.message)) return { value: undefined }; throw error; });
            if (value) next.comments[`CCu ${Number(at)}`] = value;
            else if (text === '') delete next.comments[`CCu ${Number(at)}`];
          } else if (kind === 'rename') {
            const name = 'name_' + turn;
            history.push(at);
            await call('rename_function', { context_id: id, address: at, name });
            next.names[Number(at)] = name;
          } else if (kind === 'bytes') {
            const offset = random.below(60), byte = random.below(256).toString(16).padStart(2, '0');
            history.push(`${byte} at ${offset}`);
            await run(id, `wx ${byte} @ entry0+${offset}`);
            next.bytes = next.bytes.slice(0, offset * 2) + byte + next.bytes.slice(offset * 2 + 2);
          } else if (kind === 'restore') {
            const { revisions } = await call('context_get', { context_id: id });
            const known = revisions.filter(row => project.saved.has(row.id));
            if (!known.length) continue;
            const revision_id = random.pick(known).id;
            history.push(revision_id.slice(0, 4));
            await call('context_restore_revision', { context_id: id, revision_id });
            Object.assign(next, project.saved.get(revision_id));
          } else if (kind === 'fork') {
            const { revisions } = await call('context_get', { context_id: id });
            const known = revisions.filter(row => project.saved.has(row.id));
            const from = random.chance(0.5) && known.length ? random.pick(known).id : undefined;
            const { id: made } = await call('context_fork', { context_id: id, revision_id: from });
            const want = from ? project.saved.get(from) : project.now;
            history.push(`${from?.slice(0, 4)} to ${made.slice(0, 4)}`);
            const { now: got } = await make(made);
            if (sorted(got) !== sorted(want)) throw new Error(`a fork is different. ${difference(want, got)}`);
          } else if (kind === 'close') await call('context_close', { context_id: id });
          else if (kind === 'checkpoint') await call('context_checkpoint', { context_id: id });
          else if (kind === 'export') {
            const path = join(root, `out-${steps}.rzwebprj`);
            await call('context_export_bundle', { context_id: id, path });
            const { context_id: made } = await call('context_import', { path });
            await rm(path);
            history.push('to ' + made.slice(0, 4));
            const { now: got } = await make(made);
            if (sorted(got) !== sorted(project.now)) throw new Error(`an import is different. ${difference(project.now, got)}`);
          } else if (kind === 'delete') {
            if (projects.size < 3) continue;
            const { name } = await call('context_get', { context_id: id });
            await call('context_delete', { context_id: id, name });
            projects.delete(id);
            continue;
          } else {
            // the last answer has promised that everything before it is saved.
            if (kind === 'kill') server.child.kill('SIGKILL');
            else await server.close();
            await server.exit;
            await open();
          }
          // sometimes several changes go by before anybody looks.
          project.now = next;
          if (random.chance(0.3) && ['comment', 'rename', 'bytes'].includes(kind)) continue;
          for (const [context_id, { now: want }] of random.chance(0.25) ? projects : [[id, project]]) {
            const got = await read(context_id);
            checks++;
            if (sorted(got) !== sorted(want)) throw new Error(`${context_id.slice(0, 4)} is not what it has to be. ${difference(want, got)}`);
          }
          const { currentRevisionId } = await call('context_get', { context_id: id });
          const before = project.saved.get(currentRevisionId);
          if (before && sorted(before) !== sorted(next)) throw new Error(`a revision was changed after it was saved. ${difference(before, next)}`);
          if (currentRevisionId) project.saved.set(currentRevisionId, next);
        }
        const listed = (await call('context_list', { limit: 100 })).items.map(({ id }) => id).sort();
        if (String(listed) !== String([...projects.keys()].sort())) throw new Error(`the library holds ${listed} instead of ${[...projects.keys()].sort()}`);
      } catch (error) {
        faults++;
        console.log(`orders: ${error.message}\n  after ${history.slice(-60).join(', ')}\n  ${server.errors().slice(-600)}`);
      }
      const ending = await server.close();
      if (ending) { faults++; console.log('orders: ' + ending); }
      await rm(library, { recursive: true, force: true, maxRetries: 5 });
      await open();
    }
  } finally {
    await server.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  }
  console.log(`orders: ${steps} steps, ${checks} projects looked at, ${faults} faults`);
  return faults;
}

function difference(want, got) {
  for (const part of ['comments', 'names']) {
    for (const key of new Set([...Object.keys(want[part]), ...Object.keys(got[part])])) if (want[part][key] !== got[part][key]) return `${part} ${key}: ${JSON.stringify(got[part][key])} instead of ${JSON.stringify(want[part][key])}`;
  }
  return `bytes: ${got.bytes} instead of ${want.bytes}`;
}
