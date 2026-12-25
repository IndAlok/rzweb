import type { ByteSource } from '../fileBytes.js';
import { shownName } from '../names.js';
import { ToolError } from '../toolError.js';
import { check, damaged } from './bytes.js';
import { chunksOf, HEAD, headOf, Room, type Container, type Content, type Format, type Member, type Placement, type Tools } from './container.js';
import { formatBehind, formatOf, isPacker } from './formats.js';
import { inside } from './inside.js';
import { kindOf, type Kind } from './kind.js';

// how many files in files.
const DEPTH = 8;
// the longest list that is kept.
const MOST = 1_000_000;

export interface Row {
  index: number;
  name: string;
  size?: number;
  offset?: number;
  link?: string;
  // why it can't be opened.
  closed?: string;
  // what its first bytes say. absent when it was not looked at.
  kind?: Kind;
}

// how to get from a file to one inside it: a name or a number for each level.
export type Step = string | number;

// where an archive was found.
interface Origin {
  archive: Archive;
  index: number;
}

export class Archive {
  readonly members: Member[] = [];
  readonly notes: string[] = [];
  // everything is listed.
  complete = false;
  private readonly kinds: (Kind | undefined)[] = [];
  // how many of them were looked at.
  looked = 0;
  private readonly container: Container;
  private readonly running: ReturnType<Container['members']>;

  private constructor(readonly format: Format, readonly name: string, readonly source: ByteSource, private readonly room: Room, readonly origin?: Origin) {
    const hold = (content: Content) => room.hold(content);
    const tools: Tools = {
      name,
      hold,
      unwrap(source) {
        const format = formatOf(source);
        if (!format || !isPacker(format)) return undefined;
        const inner = format.open(source, tools);
        return hold(inner.open(inner.members().next().value!));
      },
    };
    this.container = format.open(source, tools);
    this.running = this.container.members();
  }

  // undefined when it is no container.
  static open(source: ByteSource, name: string) {
    const format = formatOf(source) ?? formatBehind(source);
    return format && new Archive(format, name, source, new Room());
  }

  // what lies somewhere in a file that is no container.
  static search(source: ByteSource, name: string) {
    return new Archive(inside, name, source, new Room());
  }

  // it begins with something else, such as a program that unpacks it.
  get behind() {
    return !this.format.matches(headOf(this.source), this.source);
  }

  // the names of the files that lead here from the first one.
  get trail(): string[] {
    return this.origin ? [...this.origin.archive.trail, shownName(this.origin.archive.members[this.origin.index].name)] : [];
  }

  // it holds just one file, and what that is says more.
  get wraps() {
    return isPacker(this.format) || !!this.format.wraps && this.complete && this.members.length === 1;
  }

  // reads the directory. it can be left at any time and goes on from there.
  *list(): Generator<undefined, void, void> {
    while (!this.complete) {
      let step;
      try {
        step = this.running.next();
      } catch (error) {
        if (!(error instanceof ToolError) || error.code !== 'open-failed' || !this.members.length) throw error;
        // what was found so far is still good.
        this.notes.push(error.message + ' The list ends there.');
        break;
      }
      if (step.done) break;
      // an empty name is the root of a tape or a package.
      if (step.value && step.value.kind !== 'folder') {
        if (this.members.length === MOST) {
          this.notes.push(`Only the first ${MOST.toLocaleString('en')} files are listed.`);
          break;
        }
        this.members.push(step.value);
      }
      yield;
    }
    this.notes.push(...this.container.notes ?? []);
    this.complete = true;
  }

  // looks at the first bytes of everything, in the order in which it lies in the file.
  *identify(): Generator<undefined, void, void> {
    for (; this.looked < this.members.length; this.looked++) {
      yield* this.look(this.looked);
      yield;
    }
  }

  get identified() {
    return this.complete && this.looked >= this.members.length;
  }

  *look(index: number): Generator<undefined, void, void> {
    const member = this.members[index];
    if (this.kinds[index] || member.kind || member.closed) return;
    const head = new Uint8Array(HEAD);
    let filled = 0;
    try {
      const { stored, unpack } = this.container.open(member);
      for (const chunk of stored ? chunksOf(stored, 0, Math.min(HEAD, stored.size)) : unpack()) {
        const piece = chunk.subarray(0, HEAD - filled);
        head.set(piece, filled);
        filled += piece.length;
        if (filled === HEAD) break;
        if (!chunk.length) yield;
      }
      this.kinds[index] = kindOf(head.subarray(0, filled));
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
      this.kinds[index] = { name: 'Damaged', damaged: error.message };
    }
  }

  row(index: number): Row {
    const { name, size, offset, link, closed, kind } = this.members[index];
    return {
      index, name: shownName(name), size, offset, kind: this.kinds[index],
      link: link === undefined ? undefined : shownName(link), closed: closed ?? (kind === 'device' ? 'It is a device or a pipe, not a file.' : undefined),
    };
  }

  // the numbers of the members that fit, programs first when they are known.
  find({ filter = '', programs = false } = {}): number[] {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    const first: number[] = [];
    const rest: number[] = [];
    this.members.forEach(({ name }, index) => {
      const program = this.kinds[index]?.program;
      if (programs && !program) return;
      if (words.length) {
        const text = shownName(name).toLowerCase();
        if (!words.every((word) => text.includes(word))) return;
      }
      (program ? first : rest).push(index);
    });
    return first.concat(rest);
  }

  // which member a step means. links lead to what they stand for.
  resolve(step: Step): number {
    const { members } = this;
    let index = typeof step === 'number' ? step : -1;
    if (typeof step === 'string') {
      const found: number[] = [];
      members.forEach(({ name }, i) => { if (name === step) found.push(i); });
      if (!found.length) members.forEach(({ name }, i) => { if (shownName(name) === step) found.push(i); });
      if (!found.length) throw new ToolError('not-found', `${shownName(this.name)} has no file named ${shownName(step)}.`);
      // the last one of a tape is what unpacking would leave.
      if (found.length > 1 && !this.format.streams)
        throw new ToolError('invalid-argument', `${found.length} files are named ${shownName(step)}. Give the number of the one you mean: ${found.slice(0, 20).join(', ')}.`);
      index = found[found.length - 1];
    }
    if (!members[index]) throw new ToolError('not-found', `${shownName(this.name)} has no file number ${step}.`);
    for (let hops = 0; members[index].kind === 'link'; hops++) {
      const { name, link = '' } = members[index];
      const target = hops < 40 ? this.follow(name, link) : -1;
      if (target < 0) throw new ToolError('not-found', `${shownName(name)} is a link to ${shownName(link)}, which is not in this file.`);
      index = target;
    }
    return index;
  }

  private follow(name: string, link: string) {
    const plain = (path: string) => {
      const parts: string[] = [];
      for (const part of path.split('/')) {
        if (part === '..') parts.pop();
        else if (part && part !== '.') parts.push(part);
      }
      return parts.join('/');
    };
    // most links start at their own folder.
    const wanted = plain(link.startsWith('/') ? link : name.replace(/[^/]*$/, '') + link);
    const find = (links: boolean) => this.members.findIndex((member) => (member.kind === 'link') === links && plain(member.name) === wanted);
    const file = find(false);
    return file < 0 ? find(true) : file;
  }

  // where the container wants it in memory.
  placement(index: number): Placement | undefined {
    const { wraps, origin } = this;
    return this.members[index].place ?? (wraps ? origin?.archive.placement(origin.index) : undefined);
  }

  content(index: number): Content {
    const member = this.members[index];
    check(member, 'There is no such file.');
    const { closed } = this.row(index);
    if (closed) throw damaged(`${shownName(member.name)} can't be opened. ${closed}`);
    return this.container.open(member);
  }

  // the member as a container of its own, or undefined when it is none. `search` looks for files in any other.
  enter(index: number, search = false): Archive | undefined {
    const { name } = this.members[index];
    const source = this.room.hold(this.content(index));
    const format = formatOf(source) ?? (search ? inside : undefined);
    if (!format) return undefined;
    if (this.trail.length + 1 >= DEPTH) throw new ToolError('too-large', `Files are opened up to ${DEPTH} levels deep.`);
    return new Archive(format, name.replace(/^.*\//, ''), source, this.room, { archive: this, index });
  }

  // the file that a member stands for: the one inside when the member only packs it or writes it down.
  *standing(index: number): Generator<undefined, { archive: Archive; index: number }, void> {
    yield* this.look(index);
    const inner = this.kinds[index]?.packs ? this.enter(index) : undefined;
    const last = inner && (yield* inner.unwrapped());
    return last?.wraps && !last.members[0].closed ? { archive: last, index: 0 } : { archive: this, index };
  }

  // a packed file that holds a container is opened at once: the tar in a tar.gz.
  *unwrapped(): Generator<undefined, Archive, void> {
    if (!isPacker(this.format) && !this.format.wraps) return this;
    yield* this.list();
    const inner = this.wraps ? this.enter(0) : undefined;
    return inner ? yield* inner.unwrapped() : this;
  }
}

export const memberRow = ({ index, name, size, link, closed, kind }: Row) =>
  ({ index, name, size, link, type: kind?.name, program: kind?.program, container: kind?.container ? true : undefined, closed: closed ?? kind?.damaged });
