import { address64 } from './location.js';

type Op = Record<string, unknown>;

export interface ArmLead {
  // the opcode with the operand taken out.
  shape: string;
  address?: string;
  // a number that was loaded and is no address.
  constant?: string;
  slot?: string;
}

interface Held {
  value: bigint;
  // instructions that made the value, with the operand that each one added.
  from: { op: Op; operand: string }[];
  // aarch64 loads a page first and adds the rest later.
  page?: boolean;
  slot?: string;
}

const hex = (value: bigint) => '0x' + BigInt.asUintN(64, value).toString(16);
const number = (text?: string) => text && /^-?(?:0x[0-9a-f]+|\d+)$/i.test(text) ? (text[0] === '-' ? -BigInt(text.slice(1)) : BigInt(text)) : null;
// w8 is the lower half of x8.
const register = (text = '') => text.replace(/^w(?=\d)/, 'x');
const reads = /^(?:st|cmp|cmn|tst|teq|ccm|cb|tb|push|prfm)/;

function without(opcode: string, operand: string) {
  if (operand.startsWith('[')) return opcode.replace(operand, operand.slice(0, -1) + ', <pointer>]');
  const at = opcode.lastIndexOf(operand);
  return opcode.slice(0, at) + '<pointer>' + opcode.slice(at + operand.length);
}

// arm builds an address in two instructions or keeps it behind the function, so the text of one instruction changes whenever
// the code or the data moves. this finds what each instruction leads to in the end. bits is 16 for thumb and 64 for aarch64.
export function armLeads(ops: Op[], bits: number, word: (address: string, size: number) => bigint | null, isPlace: (address: string) => boolean) {
  const leads = new Map<Op, ArmLead>();
  const held = new Map<string, Held>();
  const wide = bits === 64;
  const lead = (parts: Held['from'], found: Omit<ArmLead, 'shape'>, again = true) => {
    for (const { op, operand } of parts) if (again || !leads.has(op)) leads.set(op, { ...found, shape: without(String(op.opcode), operand) });
  };
  const settle = ({ from, value, slot }: Held) => {
    if (isPlace(hex(value))) lead(from, { address: hex(value) });
    else if (slot) lead(from, { constant: hex(value), slot });
  };
  const relative = (source: Held | undefined, pc: bigint) => {
    if (source && !source.page) lead(source.from, { address: hex(BigInt.asUintN(32, source.value + pc)) });
  };
  for (const op of ops) {
    const at = BigInt(address64(op.offset) ?? 0);
    const [, name = '', rest = ''] = /^(\S+)\s*(.*)$/.exec(String(op.opcode)) ?? [];
    const parts = rest.split(/,\s*(?![^[{]*[\]}])/);
    const [first, second, third] = parts.map(register);
    const pc = at + (bits === 16 ? 4n : 8n);
    const near = pc & ~3n;
    const memory = /\[([a-z]\w*)(?:, (-?(?:0x)?[0-9a-f]+))?\]/.exec(rest);
    let next: Held | undefined;

    if (wide && name === 'adrp') next = { value: number(second) ?? 0n, page: true, from: [{ op, operand: parts[1] }] };
    else if (name === 'adr') lead([{ op, operand: parts[1] }], { address: address64(op.ptr) ?? undefined });
    else if (!wide && /^(?:add|sub)w?$/.test(name) && second === 'pc' && number(third) !== null) {
      lead([{ op, operand: parts[2] }], { address: hex(name.startsWith('add') ? near + number(third)! : near - number(third)!) });
    } else if (!wide && name === 'add' && (second === 'pc' || third === 'pc')) relative(held.get(second === 'pc' ? third ?? first : second), pc);
    else if (!wide && /^ldr/.test(name) && /^\[pc, [a-z]/.test(second)) relative(held.get(second.slice(5, -1)), pc);
    else if (!wide && name === 'movw' && number(second) !== null) next = { value: number(second)!, from: [{ op, operand: parts[1] }] };
    else if (!wide && name === 'movt' && number(second) !== null && held.has(first)) {
      const low = held.get(first)!;
      next = { value: (low.value & 0xffffn) | number(second)! << 16n, from: [...low.from, { op, operand: parts[1] }] };
      settle(next);
    } else if (/^ldr(?:sw)?$/.test(name) && (wide ? number(second) !== null : /^\[pc(?:, -?(?:0x)?[0-9a-f]+)?\]$/.test(second))) {
      const slot = address64(op.ptr);
      const size = wide && name === 'ldr' && !/^[ws]/.test(parts[0]) ? 8 : 4;
      const value = slot && !/^q/.test(parts[0]) ? word(slot, size) : null;
      const operand = wide ? parts[1] : parts[1].slice(1, -1);
      if (value === null) lead([{ op, operand }], { address: slot ?? undefined });
      else settle(next = { value, slot: slot!, from: [{ op, operand }] });
    } else if (wide) {
      const base = held.get(name === 'add' ? second : register(memory?.[1]));
      const offset = name === 'add' ? number(third) : memory && (memory[2] ? number(memory[2]) : 0n);
      if (base?.page && offset != null && offset >= 0n) {
        const address = hex(base.value + offset);
        lead([{ op, operand: name === 'add' ? parts[2] : memory![2] ?? memory![0] }], { address });
        lead(base.from, { address }, false);
      }
    }

    // a later part belongs to the value only as long as its register keeps it.
    if (/^bl/.test(name)) for (const key of [...held.keys()]) if (wide ? /^x(?:\d|1[0-8])$/.test(key) : /^(?:r[0-3]|r12|ip|lr)$/.test(key)) held.delete(key);
    if (!reads.test(name)) for (const key of name.startsWith('ldp') ? [first, second] : /^(?:pop|ldm)/.test(name) ? rest.match(/\b[a-z]\w*/g) ?? [] : [first]) held.delete(key);
    if (memory && /\]!|\], /.test(rest)) held.delete(register(memory[1]));
    if (next) held.set(first, next);
  }
  return leads;
}
