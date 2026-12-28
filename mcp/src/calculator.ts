import { address64, type Address } from './location.js';
import { parseNativeJson } from './nativeJson.js';

// runs a command and returns what it printed and what it logged, also when it failed.
type Attempt = (command: string) => { stdout: string; stderr: string };

export interface Part {
  kind: 'number' | 'name' | 'sign';
  text: string;
}

export interface Calculation {
  // the value in 64 bits.
  hex?: string;
  // the instruction as bytes, for the address that was given.
  bytes?: string;
  // the bytes as instructions.
  instructions?: string[];
  // why there is no value.
  problem?: string;
}

const longest = 256;
const token = /\s*(?:(0x[\da-f]+|0b[01]+|0o[0-7]+|\d+)(?![\w.])|([a-z_][\w.]*)|(<<|>>|[-+*/%&|^~()]))/iy;

// the parts of a sum, or nothing when the text is something else. rizin itself takes an unknown name as 0 and leaves out what it cannot read.
export function readExpression(text: string): Part[] | undefined {
  const parts: Part[] = [];
  const typed = text.trim();
  token.lastIndex = 0;
  while (token.lastIndex < typed.length) {
    const [, number, name, sign] = token.exec(typed) ?? [];
    if (number) parts.push({ kind: 'number', text: number });
    else if (name) parts.push({ kind: 'name', text: name });
    else if (sign) parts.push({ kind: 'sign', text: sign });
    else return;
  }
  let shape = parts.map(({ kind, text: sign }) => kind !== 'sign' ? 'n' : /[-~()]/.test(sign) ? sign : 'o').join('');
  for (let before = ''; before !== shape;) {
    before = shape;
    shape = shape.replace(/\(n\)/g, 'n').replace(/(^|[(o-])[-~]n/g, '$1n').replace(/n[o-]n/g, 'n');
  }
  return shape === 'n' ? parts : undefined;
}

// quotes and line ends would end the text in quotes, or run a command inside it.
export const assembles = (typed: string) => /^[a-z.]/i.test(typed) && !/["`\\\r\n]|\$\(/.test(typed);

const said = (text: string) => /ERROR: (?:\w+: )?(?:RzNum ERROR: )?(.+)/.exec(text)?.[1] ?? text.trim().split('\n')[0];

// what a line means as a number, as an instruction and as bytes. expression is the line with the addresses of its names, when it is a sum.
export function calculate(attempt: Attempt, text: string, expression: string | undefined, address: Address): Calculation {
  const typed = text.trim();
  if (typed.length > longest) return { problem: `Use up to ${longest} characters.` };
  const at = address64(address);
  const found: Calculation = {};
  const parts = expression === undefined ? undefined : readExpression(expression);
  if (parts?.every(({ kind }) => kind !== 'name')) {
    if (parts.some(({ kind, text: number }) => kind === 'number' && BigInt(number) >> 64n)) found.problem = 'A number has up to 64 bits.';
    else {
      const { stdout, stderr } = attempt(`%j "${parts.map(part => part.text).join(' ')}"`);
      if (stdout.trim()) found.hex = address64((parseNativeJson(stdout) as { hex: string }).hex) ?? undefined;
      else found.problem = 'Rizin says: ' + said(stderr);
    }
  }
  if (/^(?:[\da-f]{2}\s*)+$/i.test(typed)) {
    const lines = attempt(`pad ${typed.replace(/\s+/g, '')} @ ${at}`).stdout.split('\n').map(line => line.trim()).filter(Boolean);
    if (lines.some(line => line !== 'invalid')) found.instructions = lines;
  }
  if (assembles(typed)) {
    const bytes = attempt(`pa "${typed}" @ ${at}`).stdout.trim();
    if (/^(?:[\da-f]{2})+$/i.test(bytes)) found.bytes = bytes;
  }
  return found;
}
