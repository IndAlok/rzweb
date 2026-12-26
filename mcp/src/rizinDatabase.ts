import { Input } from './containers/bytes.js';
import { gunzip } from './containers/packed.js';
import { FileBytes, joinBytes } from './fileBytes.js';
import { inMiB, notProject, projectLimit } from './projectBundle.js';
import { codeOf, reasonOf, ToolError } from './toolError.js';

const databaseDamaged = (error: unknown) => new ToolError('damaged-project',
  'This Rizin project was cut off or changed. Copy or download it again, or save it again in Rizin. ' + reasonOf(error));

// a project of rizin has no checksum: that it is not whole only shows while it is read.
export async function takeDatabase<T>(take: () => Promise<T>) {
  try {
    return await take();
  } catch (error) {
    throw codeOf(error) === 'damaged-project' ? databaseDamaged(error) : error;
  }
}

const isPacked = (start: Uint8Array) => start[0] === 0x1f && start[1] === 0x8b;

function unpack(name: string, packed: Uint8Array) {
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (const chunk of gunzip(new Input(FileBytes.of(packed).source))) {
      const wrong = parts.length ? undefined : notProject(name, chunk);
      if (wrong) throw wrong;
      size += chunk.length;
      if (size > projectLimit) throw tooLarge(name, size);
      parts.push(chunk.slice());
    }
  } catch (error) {
    throw codeOf(error) === 'open-failed' ? databaseDamaged(error) : error;
  }
  return joinBytes(parts);
}

const tooLarge = (name: string, size: number) =>
  new ToolError('too-large', `${name} has ${inMiB(size)}. A Rizin project can have up to ${inMiB(projectLimit)}.`);

// the text of a .rzdb. rizin compresses it when prj.compress is on.
export async function readDatabase(name: string, file: Blob | FileBytes) {
  const part = async (start: number, end: number) => file instanceof FileBytes ? file.slice(start, end) : new Uint8Array(await file.slice(start, end).arrayBuffer());
  const start = await part(0, 256);
  const wrong = isPacked(start) ? undefined : notProject(name, start);
  if (wrong) throw wrong;
  if (file.size > projectLimit) throw tooLarge(name, file.size);
  const data = await part(0, file.size);
  return isPacked(start) ? unpack(name, data) : data;
}
