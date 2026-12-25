import { readExpression, type Calculation } from '../../../mcp/src/calculator';
import type { Address } from './analysisModel';
import { address64 } from './mappedPage';
import type { Located } from './navigation';
import type { RizinInstance } from './RizinInstance';

export interface Reading {
  title: string;
  rows: { name: string; text: string }[];
}

// a value the ways it can be written.
export function writings(hex: string) {
  const value = BigInt(hex);
  const bits = value >> 32n ? 64 : 32;
  const signed = BigInt.asIntN(bits, value);
  return [
    { name: 'hex', text: hex }, { name: 'decimal', text: String(value) },
    ...signed < 0n ? [{ name: `signed, ${bits} bits`, text: String(signed) }] : [],
    { name: 'octal', text: '0' + value.toString(8) }, { name: 'binary', text: '0b' + value.toString(2) },
  ];
}

const group = ({ hex, bytes, instructions }: Calculation): Reading[] => [
  ...hex ? [{ title: 'Copy the value', rows: writings(hex) }] : [],
  ...bytes ? [{ title: 'Copy the bytes', rows: [{ name: bytes.length / 2 + (bytes.length === 2 ? ' byte' : ' bytes'), text: bytes }] }] : [],
  ...instructions ? [{ title: 'Copy the instructions', rows: [{ name: '', text: instructions.join('; ') }] }] : [],
];

// what a line says as a sum, an instruction or bytes. address is where the instruction would stand.
export async function readLine(rizin: RizinInstance, text: string, address: Address, locate: (name: string) => Promise<Located>) {
  const parts = readExpression(text);
  let unknown = '';
  const known = await Promise.all((parts ?? []).map(async part => {
    if (part.kind !== 'name') return part.text;
    const place = await locate(part.text).catch(() => undefined);
    const at = place && !('shared' in place) && place.address !== undefined ? address64(place.address) : null;
    if (!at) unknown = unknown || part.text;
    return at ?? part.text;
  }));
  const found = await rizin.calculate(text, parts && !unknown ? known.join(' ') : undefined, address);
  const readings = group(found);
  return { readings, problem: readings.length ? '' : found.problem ?? (unknown ? `This file has no single place with the name ${unknown}, and Rizin reads no instruction in this.` : 'Rizin reads no number, instruction or bytes in this.') };
}
