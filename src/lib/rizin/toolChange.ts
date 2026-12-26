import { describeFunction } from '../../../mcp/src/analysisInspection';
import { functionName, readHighlights } from '../../../mcp/src/annotation';
import { functionVariables } from '../../../mcp/src/analysisModel';
import { writesBytes } from '../../../mcp/src/command';
import { readFlags } from '../../../mcp/src/flags';
import { addressValue } from '../../../mcp/src/location';
import { inspectType } from '../../../mcp/src/typeWorkspace';

type Run = (command: string) => string;
type Args = Record<string, any>;

// these save nothing but one revision of the project, so they can run once without it.
export const tried = ['rename_function', 'set_comment', 'set_highlight', 'edit_flag', 'edit_type', 'edit_typed_address', 'edit_mapping', 'edit_decode_overrides',
  'edit_function_analysis', 'edit_setting', 'apply_signatures', 'load_registers', 'detach_file'];

const listing = (run: Run, address: string) => run('pd 1 @ ' + address);
const looks: Record<string, (run: Run, args: Args, renamed: boolean) => string> = {
  rename_function: (run, { address }) => functionName(run, address),
  set_comment: (run, { address }) => run('CC. @ ' + address),
  set_highlight: (run, { address }) => readHighlights(run('ecHj')).get(addressValue(address)!) ?? '',
  edit_flag: (run, { space, change }, renamed) => {
    const name = renamed && change.kind === 'rename' ? change.next : change.name;
    const flag = change.kind.endsWith('space') ? undefined : readFlags(run, space ?? '*').flags.find(row => row.name === name);
    return flag ? [flag.name, flag.alias ?? '0x' + BigInt(flag.offset ?? 0).toString(16), `size ${flag.size}`, flag.realname !== flag.name && flag.realname, flag.comment].filter(Boolean).join('\n') : '';
  },
  edit_type: (run, { change }, renamed) => change.kind === 'import' ? '' : inspectType(run, 'type', renamed && change.kind === 'rename' ? change.next : change.name).declaration ?? '',
  edit_typed_address: (run, { address }) => listing(run, address),
  edit_decode_overrides: (run, { address }) => listing(run, address),
  edit_function_analysis: (run, { address }) => {
    const fn = describeFunction(run, address);
    return fn ? [fn.signature, `${fn.blocks.length} blocks, ${fn.blocks.reduce((sum, { size }) => sum + Number(size), 0)} bytes`,
      ...functionVariables<{ name?: string; type?: string }>(fn.record as object).map(({ type, name }) => `${type} ${name}`)].join('\n') : '';
  },
  edit_setting: (run, { name }) => run('e ' + name),
  // only a patch that names its place.
  command: (run, { command }) => {
    const at = writesBytes(command) && /^[^@;\r\n]*@\s*([\w.]+)\s*$/.exec(command)?.[1];
    return at ? run('p8 16 @ ' + at) : '';
  },
};

export function look(run: Run, name: string, args: Args, renamed = false): string {
  const address = typeof args.address === 'string' && !/^0x/i.test(args.address) ? '0x' + args.address : args.address;
  try {
    return looks[name]?.(run, { ...args, address }, renamed).trimEnd() ?? '';
  } catch {
    // what is not there yet, or not any more. the tool itself says what is wrong with its arguments.
    return '';
  }
}

// only the lines that differ.
export function differing(before: string, after: string): { before?: string; after?: string } {
  const [old, now] = [before, after].map(text => text.split('\n'));
  const left = old.filter(line => !now.includes(line)).join('\n'), right = now.filter(line => !old.includes(line)).join('\n');
  return before === after ? {} : { before: left, after: right };
}
