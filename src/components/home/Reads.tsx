import { fileFormats, processors } from '../../../mcp/src/formatList';

const known = (rows: [id: string, name: string, ...rest: unknown[]][], ids: string[]) =>
  ids.flatMap(id => rows.filter(row => row[0] === id)).map(([, name]) => name.split(/ \(|\//)[0]).join(', ');

export function Reads({ showAll }: { showAll: () => void }) {
  return (
    <p className="mt-auto border-t border-rule pt-3 text-ink-2 sm:max-md:col-span-2">
      Reads {fileFormats.length} file formats ({known(fileFormats, ['elf', 'pe', 'mach0', 'dex', 'wasm'])} and more) and code
      for {processors.length} processors ({known(processors, ['x86', 'arm', 'mips', 'ppc', 'riscv'])} and more).{' '}
      <button type="button" className="relative text-ink underline underline-offset-2 hover:decoration-2 pointer-coarse:after:absolute pointer-coarse:after:-inset-3 pointer-coarse:after:content-['']" onClick={showAll}>Show all</button>
    </p>
  );
}
