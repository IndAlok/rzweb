// types that stay at an address. rizin calls them global variables.
import { looseType, requireKnown, variableType } from './analysisInspection.js';
import { literal } from './command.js';
import { readFlags } from './flags.js';
import { address64, requireAddress, requireMapped, type Address } from './location.js';
import { parseNativeJson } from './nativeJson.js';
import { readSection } from './revision.js';
import { ToolError } from './toolError.js';
import { typeReader } from './typeLayout.js';

type Run = (command: string) => string;

export interface TypedAddress {
  name: string;
  type: string;
  address: string;
}

export type TypedAddressEdit =
  // without a name, a type that starts here keeps its own.
  | { kind: 'set'; type: string; name?: string }
  | { kind: 'remove' };

export interface TypedAddressReceipt {
  changed: boolean;
  before: TypedAddress | null;
  after: TypedAddress | null;
}

export const defaultName = (address: string) => 'data_' + address.slice(2);

function typedAddresses(run: Run): TypedAddress[] {
  const rows = parseNativeJson(run('avglj')) as { name: string; type: string; addr: string }[];
  return rows.map(({ name, type, addr }) => ({ name, type, address: address64(addr)! }));
}

const startingAt = (rows: TypedAddress[], address: string) => rows.find(row => row.address === address) ?? null;

function checkPlace(run: Run, project: () => string, others: TypedAddress[], address: string, type: string) {
  const { sizeOf } = typeReader(run, project);
  const size = sizeOf(type);
  if (!size) throw new ToolError('invalid-argument', 'Rizin does not know the size of ' + type + '. Import its declaration first, or choose another type.');
  requireMapped(parseNativeJson(run('omlj')) as unknown[], address, size, 'r');
  const start = BigInt(address);
  // the list is in the order of the addresses.
  const next = others.find(row => BigInt(row.address) > start);
  const last = others.filter(row => BigInt(row.address) < start).pop();
  const taken = next && BigInt(next.address) < start + BigInt(size) ? next
    : last && BigInt(last.address) + BigInt(sizeOf(last.type) ?? 0) > start ? last : undefined;
  if (taken) throw new ToolError('invalid-argument', `${size} bytes at ${address} overlap ${taken.name} (${taken.type}) at ${taken.address}. Change or remove that one first.`);
}

export function editTypedAddress(run: Run, project: () => string, input: Address, change: TypedAddressEdit): TypedAddressReceipt {
  const address = requireAddress(input);
  const all = typedAddresses(run);
  const before = startingAt(all, address);
  if (change.kind === 'remove') {
    if (!before) throw new ToolError('not-found', 'No type starts at ' + address + '.');
    run('avgm ' + literal(before.name));
    if (startingAt(typedAddresses(run), address)) throw new Error('Rizin did not remove the type at this address.');
    return { changed: true, before, after: null };
  }
  const name = change.name ?? before?.name ?? defaultName(address);
  // a callback has its name inside.
  const type = variableType(change.type, name.replace(/\W/g, '_'));
  if (name !== before?.name) {
    if (!/^[a-zA-Z_]\w{0,119}$/.test(name)) throw new ToolError('invalid-argument', 'Enter a C identifier as the name.');
    // rizin would move the flag here.
    if (all.some(row => row.name === name) || readFlags(run).flags.some(flag => flag.name === name)) {
      throw new ToolError('invalid-argument', 'The name ' + name + ' is already in use.');
    }
  }
  const sameType = before && looseType(before.type) === looseType(change.type);
  if (sameType && before.name === name) return { changed: false, before, after: before };
  if (!sameType) checkPlace(run, project, all.filter(row => row !== before), address, change.type);
  if (!before) run('avga ' + name + ' ' + type + ' @ ' + address);
  else {
    if (before.name !== name) run('avgn ' + literal(before.name) + ' ' + name);
    if (!sameType) run('avgt ' + literal(name) + ' ' + type);
  }
  const after = startingAt(typedAddresses(run), address);
  requireKnown(change.type, after?.type);
  if (after?.name !== name || looseType(after.type) !== looseType(change.type)) throw new Error('Rizin did not keep this type at the address.');
  return { changed: true, before, after };
}

// debug information gives an opened file its variables, and rizin prefers them to those of a project.
// so the ones that the project has otherwise go before it is loaded.
export function dropChangedVariables(run: Run, project: Uint8Array) {
  const rows = typedAddresses(run);
  const section = readSection(project, '/core/analysis/vars');
  // older projects have no such section.
  if (!rows.length || section === undefined) return;
  const key = ({ name, type, address }: TypedAddress) => JSON.stringify([name, type, address]);
  const saved = new Set(section.split('\n').map(line => {
    const value = /^0x[0-9a-f]+=(.*)$/.exec(line)?.[1].replace(/\\\\/g, '\\');
    if (!value) return '';
    const { name, type, addr } = parseNativeJson(value) as { name: string; type: string; addr: string };
    return key({ name, type, address: address64(addr)! });
  }));
  for (const row of rows) if (!saved.has(key(row))) run('avgm ' + literal(row.name));
}
