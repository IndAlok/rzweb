import type { Address } from '@/lib/rizin/analysisModel';

export interface RzBinInfo {
  arch: string;
  baddr: Address;
  binsz: number;
  bintype: string;
  bits: number;
  canary: boolean;
  class: string;
  compiled: string;
  compiler: string;
  crypto: boolean;
  dbg_file: string;
  endian: string;
  havecode: boolean;
  guid: string;
  intrp: string;
  laddr: Address;
  lang: string;
  linenum: boolean;
  lsyms: boolean;
  machine: string;
  maxopsz: number;
  minopsz: number;
  nx: boolean;
  os: string;
  overlay: boolean;
  pic: boolean;
  relocs: boolean;
  rpath: string;
  sanitiz: boolean;
  static: boolean;
  stripped: boolean;
  subsys: string;
  va: boolean;
  checksums: Record<string, string>;
}

export interface RzFunction {
  offset: Address;
  name: string;
  size: number;
  is_pure: string;
  realsz: number;
  noreturn: boolean;
  stackframe: number;
  calltype: string;
  cost: number;
  cc: number;
  bits: number;
  type: string;
  nbbs: number;
  edges: number;
  ebbs: number;
  signature: string;
  minbound: Address;
  maxbound: Address;
  callrefs: RzCallRef[];
  datarefs: Address[];
  codexrefs: RzCodeXref[];
  dataxrefs: Address[];
  indegree: number;
  outdegree: number;
  nlocals: number;
  nargs: number;
  bpvars: RzVariable[];
  spvars: RzVariable[];
  regvars: RzVariable[];
  difftype: string;
}

export interface RzCallRef {
  addr: Address;
  type: string;
  at: Address;
}

export interface RzCodeXref {
  addr: Address;
  type: string;
  at: Address;
}

export interface RzVariable {
  name: string;
  kind: string;
  type: string;
  ref: { base: string; offset: number };
}

export interface RzSection {
  name: string;
  size: number;
  vsize: number;
  paddr: number;
  vaddr: Address;
  perm: string;
  type: string;
  flags: string[];
}

export interface RzString {
  vaddr?: Address;
  paddr: number;
  ordinal: number;
  size: number;
  length: number;
  section: string;
  type: string;
  string: string;
}

export interface RzImport {
  ordinal: number;
  bind: string;
  type: string;
  name: string;
  libname?: string;
  lib?: string;
  plt?: Address;
}

export interface RzExport {
  name: string;
  demname: string;
  flagname: string;
  ordinal: number;
  bind: string;
  size: number;
  type: string;
  vaddr?: Address;
  paddr?: number;
  is_imported: boolean;
}

export interface RzSymbol {
  name: string;
  demname: string;
  flagname: string;
  ordinal: number;
  bind: string;
  size: number;
  type: string;
  vaddr: Address;
  paddr: number;
  is_imported: boolean;
}

export interface RzXref {
  from: Address;
  to: Address;
  type: string;
  opcode?: string;
  fcn_addr?: Address;
  fcn_name?: string;
  refname?: string;
}

export interface RzReference {
  addr: Address;
  type: string;
}

export interface RzDisasmLine {
  offset: Address;
  size: number;
  disasm: string;
  bytes: string;
  // what the instruction does, or data.
  type: string;
  jump?: Address;
  fail?: Address;
  refs: RzReference[];
  xrefs: RzReference[];
  flags: string[];
  // null outside of functions. data does not say.
  fn?: Address | null;
  comment?: string;
}

export interface RzBasicBlock {
  addr: Address;
  size: number;
  jump: Address;
  fail: Address;
  opaddr: Address;
  inputs: number;
  outputs: number;
  ninstr: number;
  instrs: Address[];
  traced: boolean;
  folded: boolean;
  colorize: number;
  label?: string;
  switch_op?: RzSwitchOp;
}

export interface RzSwitchOp {
  addr: Address;
  min_val: number;
  max_val: number;
  def_val: number;
  cases: { addr: Address; jump: Address; value: number }[];
}

export interface RzGraphNode {
  id: string;
  offset: Address;
  title: string;
  body: string;
  out_nodes: string[];
}

export interface RzFlag {
  name: string;
  realname: string;
  offset: Address;
  size: number;
}

export interface RzMemoryMap {
  addr: Address;
  addr_end: Address;
  size: number;
  perm: string;
  name: string;
}

export interface RzRegister {
  name: string;
  type: number;
  type_str: string;
  size: number;
  value: number;
}

export interface RzAnalysis {
  functions: RzFunction[];
  xrefs: RzXref[];
  flags: RzFlag[];
}

export interface RzSessionState {
  file: {
    name: string;
    path: string;
    size: number;
  };
  seek: Address;
  blocksize: number;
  config: Record<string, string | number | boolean>;
  flags: RzFlag[];
  functions: RzFunction[];
  comments: Record<string, string>;
  analysis: RzAnalysis;
}

export interface RzVersion {
  version: string;
  date: string;
  tag: string;
  asset_url: string;
}
