import '../compat';
import type { Archive } from '../../../mcp/src/containers/archive';
import { grows } from '../../../mcp/src/containers/container';
import { Levels } from '../../../mcp/src/containers/levels';
import type { ByteSource } from '../../../mcp/src/fileBytes';
import { codeOf, ToolError } from '../../../mcp/src/toolError';
import { openBytes } from './blobSource';
import type { Answer, Request, Requests } from './containers';
import { sha256 } from './runtimeAssets';

// how long it works before it looks for messages.
const SLICE = 30;
const PIECE = 1 << 20;

interface Job {
  id: number;
  stopped?: boolean;
  // set while it waits for an answer.
  goOn?: () => void;
  progress?: () => { done: number; total?: number };
}

const jobs: Job[] = [];
const { port1, port2 } = new MessageChannel();
const turns: (() => void)[] = [];
port1.onmessage = () => turns.shift()?.();
const turn = () => new Promise<void>((resolve) => {
  turns.push(resolve);
  port2.postMessage(null);
});

const answer = (message: Answer) => self.postMessage(message);

// the newest job goes first. the others wait for it.
async function drive<T>(job: Job, work: Generator<undefined, T, void>): Promise<T> {
  for (let told = 0; ;) {
    const until = performance.now() + SLICE;
    do {
      const step = work.next();
      if (step.done) return step.value;
    } while (performance.now() < until);
    if (job.progress && until - told > 150) {
      told = until;
      answer({ id: job.id, progress: job.progress() });
    }
    do await turn(); while (!job.stopped && jobs[jobs.length - 1] !== job);
    if (job.stopped) throw new ToolError('cancelled', 'Stopped.');
  }
}

let levels: Levels;
let size = 0;
// the picked file as long as it is in memory, and its hash. a larger one would make everybody wait.
let picked: Uint8Array | undefined;
let hash: Promise<string> | undefined;
// how far into the file it has read.
let reached = 0;
const found = new Map<string, number[]>();

async function begin(file: File) {
  const { source } = await openBytes(file);
  size = file.size;
  picked = source.data;
  const counted: ByteSource = {
    ...source,
    read(at, target) {
      reached = Math.max(reached, at + target.length);
      source.read(at, target);
    },
  };
  // a source that is in memory is used without asking.
  levels = new Levels(picked ? source : counted, file.name);
}

// the pieces of a file, put together to larger ones.
function* gather(chunks: Generator<Uint8Array, void, void>, count: (bytes: number) => void): Generator<undefined, Uint8Array | undefined, void> {
  const pieces: Uint8Array[] = [];
  let filled = 0;
  while (filled < PIECE) {
    const { value, done } = chunks.next();
    if (done) break;
    if (value.length) {
      pieces.push(value.slice());
      filled += value.length;
      count(value.length);
    }
    yield;
  }
  if (!filled) return undefined;
  const joined = new Uint8Array(filled);
  let at = 0;
  for (const piece of pieces) {
    joined.set(piece, at);
    at += piece.length;
  }
  return joined;
}

async function unpack(job: Job, archive: Archive, index: number, most: number) {
  const { name } = archive.row(index);
  const content = archive.content(index);
  const chunks = content.unpack();
  const { packed = size } = content;
  let done = 0;
  let asked = false;
  job.progress = () => ({ done, total: content.size });
  const consider = async (expected: number) => {
    if (expected > most) throw new ToolError('storage-full', `There is no room for ${name}. It takes ${Math.ceil(expected / 2 ** 20).toLocaleString('en')} MiB when it is unpacked.`);
    if (asked || !grows(expected, packed)) return;
    asked = true;
    answer({ id: job.id, grows: { size: expected, packed } });
    await new Promise<void>((resolve) => { job.goOn = resolve; });
    if (job.stopped) throw new ToolError('cancelled', 'Stopped.');
  };
  await consider(content.size ?? 0);
  const next = async () => {
    const piece = await drive(job, gather(chunks, (bytes) => { done += bytes; }));
    await consider(done);
    return piece;
  };
  // a stored file is only read for its checksum.
  if (content.stored?.blob) {
    while (await next());
    return content.stored.blob;
  }
  let problem: unknown;
  // the browser moves what comes out of a stream to the disk when it is large.
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      try {
        const piece = await next();
        if (piece) controller.enqueue(piece as Uint8Array<ArrayBuffer>);
        else controller.close();
      } catch (error) {
        problem = error;
        controller.error(error);
      }
    },
  });
  return new Response(stream).blob().catch((error) => { throw problem ?? error; });
}

// links lead to what they stand for, which can come later in the list.
async function resolved(job: Job, archive: Archive, index: number) {
  if (archive.members[index]?.kind === 'link') await drive(job, archive.list());
  return archive.resolve(index);
}

const requests: { [Name in keyof Requests]: (job: Job, ...args: Parameters<Requests[Name]>) => Promise<ReturnType<Requests[Name]>> } = {
  async list(job, level, search) {
    const archive = await drive(job, levels.at(level, search));
    if (!archive) return undefined;
    job.progress = () => ({ done: archive.members.length, total: undefined });
    await drive(job, archive.list());
    const { format, trail, notes, members, behind, wraps } = archive;
    return { format: format.name, trail, notes, total: members.length, behind, single: wraps && !members[0].closed };
  },
  async identify(job, level) {
    const archive = (await drive(job, levels.at(level)))!;
    job.progress = () => ({ done: archive.looked, total: archive.members.length });
    await drive(job, archive.identify());
  },
  async look(job, level, index) {
    const archive = (await drive(job, levels.at(level)))!;
    const real = await resolved(job, archive, index);
    await drive(job, archive.look(real));
    return archive.row(real).kind;
  },
  async find(job, level, wanted) {
    const archive = (await drive(job, levels.at(level)))!;
    const rows = archive.find(wanted);
    found.set(String(level), rows);
    return rows.length;
  },
  async rows(job, level, from, to) {
    const archive = (await drive(job, levels.at(level)))!;
    return (found.get(String(level)) ?? archive.find()).slice(from, to).map((index) => archive.row(index));
  },
  async wraps(job, level, index) {
    const archive = (await drive(job, levels.at(level)))!;
    const real = await resolved(job, archive, index);
    return (await drive(job, archive.standing(real))).archive !== archive;
  },
  async unpack(job, level, index, most, itself) {
    const outer = (await drive(job, levels.at(level)))!;
    const real = await resolved(job, outer, index);
    const { archive, index: inner } = itself ? { archive: outer, index: real } : await drive(job, outer.standing(real));
    const { name, offset } = archive.row(inner);
    if (picked) hash ??= sha256(picked as Uint8Array<ArrayBuffer>);
    const blob = await unpack(job, archive, inner, most);
    await drive(job, archive.look(inner));
    return {
      blob, hash: await hash, name, offset, trail: archive.trail, place: archive.placement(inner), single: outer.wraps,
      program: !!archive.row(inner).kind?.program, packed: archive === outer ? undefined : outer.row(real).name,
    };
  },
};

let ready: Promise<void> | undefined;
self.onmessage = async ({ data }: MessageEvent<File | Request>) => {
  if (data instanceof File) {
    ready = begin(data);
    ready.catch(() => undefined);
    return;
  }
  const { id } = data;
  if (data.name === 'stop' || data.name === 'go on') {
    const job = jobs.find((one) => one.id === id);
    if (job) {
      job.stopped = data.name === 'stop';
      job.goOn?.();
    }
    return;
  }
  const job: Job = { id };
  jobs.push(job);
  try {
    await ready;
    const run = requests[data.name] as (job: Job, ...args: unknown[]) => Promise<ReturnType<Requests[keyof Requests]>>;
    answer({ id, value: await run(job, ...data.args) });
  } catch (error) {
    answer({ id, error: error instanceof Error ? error.message : String(error), code: codeOf(error) });
  } finally {
    jobs.splice(jobs.indexOf(job), 1);
  }
};
