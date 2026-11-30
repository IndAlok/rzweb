import type { ByteSource } from '../fileBytes.js';
import { Archive, type Step } from './archive.js';

// the containers that are open inside one file, each under the steps that lead to it.
export class Levels {
  private readonly open = new Map<string, Archive>();

  constructor(private readonly source: ByteSource, private readonly name: string) {}

  // undefined when the file is no container. with `search` or steps, known files are looked for inside.
  // the last level is not listed yet.
  *at(steps: Step[], search = steps.length > 0): Generator<undefined, Archive | undefined, void> {
    const { source, name } = this;
    let archive = yield* this.once([], function* () {
      return Archive.open(source, name) ?? (search ? Archive.search(source, name) : undefined);
    });
    for (let i = 0; i < steps.length && archive; i++) {
      const outer: Archive = archive;
      const step = steps[i];
      // a known member need not wait for the rest of a long list, except a link.
      const known = typeof step === 'number' ? outer.members[step] : undefined;
      // of several names for one file only the last has its bytes.
      if (!known?.size || known.kind === 'link') yield* outer.list();
      archive = yield* this.once(steps.slice(0, i + 1), () => outer.enter(outer.resolve(step), true));
    }
    return archive;
  }

  private *once(steps: Step[], make: () => Generator<undefined, Archive | undefined, void>): Generator<undefined, Archive | undefined, void> {
    const key = JSON.stringify(steps);
    const known = this.open.get(key);
    if (known) return known;
    const made = yield* make();
    const archive = made && (yield* made.unwrapped());
    if (archive) this.open.set(key, archive);
    return archive;
  }
}
