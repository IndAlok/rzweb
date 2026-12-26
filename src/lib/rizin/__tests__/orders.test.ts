// random orders of edit, undo, restore, copy, close and reopen on the page, against a simple model. RZWEB_ORDERS=<seconds>,<seed> goes on for longer.
import { expect } from 'vitest';
import { createContext, deleteContext, getContext, getRevision } from '../contextStore';
import { stripAnsi } from '../../utils/format';
import { downloaded, fixture, startSession, withEngine } from './engine';

const base = 0x400000, code = [0x1115, 0x1125];
interface Model { bytes: Uint8Array; past: Uint8Array[]; at: number; comments: Record<string, string>; names: Record<string, string> }

// mulberry32
function randomFrom(seed: number) {
  const next = () => {
    let t = seed += 0x6d2b79f5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 2 ** 32;
  };
  const below = (count: number) => Math.floor(next() * count);
  return { below, pick: <T>(list: readonly T[]) => list[below(list.length)] };
}

const steps = ['patch', 'patch', 'patch', 'command', 'command', 'undo', 'undo', 'undo', 'redo', 'redo', 'comment', 'comment', 'uncomment', 'rename', 'save', 'save', 'restore', 'restore', 'copy', 'reopen', 'reopen', 'other', 'reopen', 'unlock', 'lock', 'delete'] as const;
// one change between a save and the end of the session is what gets lost first.
const after: Record<string, typeof steps[number]> = { save: 'undo', undo: 'reopen', redo: 'reopen' };

async function round(seed: number, count: number, until: number) {
  const random = randomFrom(seed);
  const data = fixture('tiny');
  const history: string[] = [];
  const projects = new Map<string, { now: Model; saved: Map<string, Model> }>();
  const { id: first } = await createContext({ name: 'tiny', data });
  const session = await startSession();
  const engine = async (command: string) => stripAnsi(await session.executeCommand(command)).trim();
  let id = first, unlocked = false, done = 0, last = '';
  const open = async (next: string) => {
    id = next;
    unlocked = false;
    await session.open({ name: 'tiny', data }, { enableCache: false, deferAnalysis: true, contextId: id });
  };
  const functions = async () => Object.fromEntries((JSON.parse(await engine('aflj')) as { offset: number; name: string }[]).map(({ offset, name }) => [offset, name]));
  const notes = async () => Object.fromEntries((JSON.parse(await engine('CClj') || '[]') as { offset: number; name: string; type: string }[]).filter(({ type }) => type === 'CCu').map(({ offset, name }) => [offset, name]));
  const keep = () => { const { now, saved } = projects.get(id)!, { head } = session.snapshot(); if (head) saved.set(head, structuredClone(now)); };
  const look = async () => {
    const { now } = projects.get(id)!, state = session.snapshot();
    expect(Buffer.from(await downloaded(session)).equals(now.bytes), 'the bytes').toBe(true);
    expect(await engine(`p8 16 @ ${base + code[0]}`)).toBe(Buffer.from(now.bytes.subarray(...code)).toString('hex'));
    expect({ comments: await notes(), names: await functions(), edits: state.edits, writeMode: state.writeMode })
      .toEqual({ comments: now.comments, names: now.names, edits: { undo: now.at > 0, redo: now.at < now.past.length - 1 }, writeMode: unlocked });
  };
  try {
    await open(first);
    await session.startAnalysisJob();
    projects.set(first, { now: { bytes: data.slice(), past: [data.slice()], at: 0, comments: await notes(), names: await functions() }, saved: new Map() });
    for (; done < count && Date.now() < until; done++) {
      const step: string = !unlocked && random.below(2) ? 'unlock' : random.below(2) && after[last] || random.pick(steps), { now, saved } = projects.get(id)!;
      history.push(last = step);
      const change = (offset: number, bytes: number[]) => {
        const next = now.bytes.slice();
        next.set(bytes, offset);
        if (Buffer.from(next).equals(now.bytes)) return;
        now.past = [...now.past.slice(0, now.at + 1), next];
        now.at++;
        now.bytes = next;
      };
      const offset = code[0] + random.below(12), bytes = Array.from({ length: 1 + random.below(4) }, () => random.below(256)), hex = Buffer.from(bytes).toString('hex');
      const at = base + code[0] + random.below(4);
      if (step === 'patch') {
        history.push(`${hex} at ${offset}`);
        expect(session.patchFile(offset, hex).ok).toBe(unlocked);
        if (unlocked) change(offset, bytes);
      } else if (step === 'command') {
        history.push(`${hex} at ${offset}`);
        await session.executeCommand(`wx ${hex} @ ${base + offset}`).catch(() => undefined);
        if (unlocked) change(offset, bytes);
      } else if (step === 'undo' || step === 'redo') {
        const next = now.at + (step === 'undo' ? -1 : 1);
        if (!unlocked || !now.past[next]) expect(() => session.replayEdit(step)).toThrow();
        else {
          session.replayEdit(step);
          now.at = next;
          now.bytes = now.past[next];
        }
      } else if (step === 'comment') {
        now.comments[at] = 'note ' + done;
        await session.editAnnotation({ kind: 'comment', address: '0x' + at.toString(16), value: now.comments[at] });
      } else if (step === 'uncomment') {
        const [there] = Object.keys(now.comments);
        if (there) await session.editAnnotation({ kind: 'comment', address: '0x' + Number(there).toString(16), value: '' });
        delete now.comments[there];
      } else if (step === 'rename') {
        const there = random.pick(Object.keys(now.names));
        now.names[there] = 'name_' + done;
        await session.editAnnotation({ kind: 'function', address: '0x' + Number(there).toString(16), value: now.names[there] });
      } else if (step === 'save') {
        expect(await session.checkpoint()).toBe(true);
        keep();
      } else if (step === 'restore') {
        const revision = random.pick([...saved.keys()]);
        const stored = revision && await getRevision(revision);
        if (!stored) continue;
        await session.importProject(stored.rzdb, revision);
        projects.get(id)!.now = structuredClone(saved.get(revision)!);
        unlocked = false;
        keep();
      } else if (step === 'copy') {
        if (projects.size > 4) continue;
        const source = id, { now: before } = projects.get(id)!;
        const unsaved = session.snapshot().pendingSave || session.snapshot().isDirty;
        if (unsaved) expect(await session.checkpoint()).toBe(true);
        keep();
        const copy = await session.forkLive('copy ' + done);
        expect(copy.id).not.toBe(source);
        id = copy.id;
        projects.set(id, { now: structuredClone(before), saved: new Map() });
        keep();
      } else if (step === 'reopen' || step === 'other') {
        await session.close();
        await open(step === 'other' ? random.pick([...projects.keys()]) : id);
      } else if (step === 'delete') {
        const other = [...projects.keys()].find(key => key !== id);
        if (!other) continue;
        await deleteContext(other);
        projects.delete(other);
        expect(await getContext(other)).toBeFalsy();
      } else {
        unlocked = step === 'unlock';
        session.setWriteMode(unlocked);
      }
      await look();
    }
  } catch (error) {
    throw new Error(`seed ${seed}, step ${done}: ${history.slice(-14).join(', ')}\n${(error as Error).message}`, { cause: error });
  } finally {
    await session.close();
    for (const key of projects.keys()) await deleteContext(key).catch(() => undefined);
  }
  return done;
}

const [seconds, seed] = (process.env.RZWEB_ORDERS ?? '').split(',').map(Number);

withEngine('keeps what was changed through any order of edit, undo, restore, copy, close and reopen', async () => {
  if (!seconds) {
    for (const each of [1, 2, 3]) expect(await round(each, 100, Infinity)).toBe(100);
    return;
  }
  const until = Date.now() + seconds * 1000;
  let total = 0, rounds = 0;
  while (Date.now() < until) total += await round(seed * 1000 + rounds++, 150, until);
  console.log(`${total} steps in ${rounds} rounds`);
}, (seconds || 280) * 1000 + 60_000);
