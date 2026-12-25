import type { StartState } from '../../../mcp/src/instructionState';
import { withReadOnlyFile } from './compareProject';
import type { RizinInstance } from './RizinInstance';

function assignments(text: string): [string, string][] {
  return text.split(/[\n,;]/).filter(part => part.trim()).map(part => {
    const [, name, value] = /^\s*([^\s=]+)\s*=\s*(\S.*?)\s*$/.exec(part) ?? [];
    if (!value) throw new Error(`Write "${part.trim()}" as a name, an equals sign and a value.`);
    return [name, value];
  });
}

// registers read "rdi = 0x70000" and memory reads "0x70000 = 68 69 00" or "0x70000 = 64 bytes".
export function readStart(registers: string, memory: string): Pick<StartState, 'registers' | 'memory'> {
  return {
    registers: assignments(registers).map(([name, value]) => ({ name, value })),
    memory: assignments(memory).map(([address, value]) => {
      const size = /^(\d+) bytes?$/.exec(value)?.[1];
      return size ? { address, size: Number(size) } : { address, bytes: value };
    }),
  };
}

export async function evaluateCode(rizin: RizinInstance, start: StartState, signal: AbortSignal) {
  const { file, project } = await rizin.copyProject();
  return withReadOnlyFile(file, copy => copy.evaluate(start), signal, project);
}
